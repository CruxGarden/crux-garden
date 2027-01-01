#pragma once
#include <QDir>
#include <limits>
#include <memory>
#include <QTemporaryDir>
#include <QDesktopServices>
#include <QUrl>
#include <QFile>
#include <QFileInfo>
#include <QLockFile>
#include <QProcess>
#include <QTimer>
#include <QJsonArray>
#include <QJsonDocument>
#include <QStandardPaths>
#include <QJsonObject>
#include "GyroPdf.h"
#include "DocumentPage.h"
#include <QFutureWatcher>
#include <QPromise>
#include <QThreadPool>
#include <QUuid>
#include "ExportVolumes.h"
#include "BackupVolumes.h"
#include "ConversationMedia.h"
#include "VisitDisplaySession.h"
#include "VisitLinkSession.h"
#include <QWindow>
#ifdef HOME_MAC_VISIT
#include "MacVisitPanel.h"
#endif
#ifdef HOME_QUIT_ALERTS
#include "QuitAlerts.h"
#include "QuitPlan.h"
#endif

// A single private child owns this isolated desktop profile. Qt never writes SQL.
class FileSession final : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool browserAvailable READ browserAvailable NOTIFY browserChanged)
    Q_PROPERTY(bool visitAvailable READ personalBrowserAvailable NOTIFY browserChanged)
    Q_PROPERTY(bool visitPaneOpen READ visitPaneOpen NOTIFY visitPaneChanged)
#ifdef HOME_MAC_VISIT
    MacVisitPanel visitPane;
#endif
    Q_PROPERTY(QObject* visitControls READ visitControls CONSTANT)
    Q_PROPERTY(bool visitTV READ visitTV NOTIFY browserChanged)
    Q_PROPERTY(QObject* visitLink READ visitLink CONSTANT)
    VisitDisplaySession display;
    ConversationMedia conversationMedia;
    VisitLinkSession screen;
    Q_PROPERTY(bool backupAvailable READ backupAvailable NOTIFY browserChanged)
    Q_PROPERTY(bool atlasBuilding READ atlasBuilding NOTIFY atlasBuildingChanged)
    Q_PROPERTY(int draftCount READ draftCount NOTIFY draftsChanged)
    // Interrupted editor text belongs to this desktop process only. Never
    // include it in the validation request, the URL or navigation history.
    struct NoteDraft {
        QString source, title, text;
        bool editing;
    };
    ExportVolumes exportPicker;
    BackupVolumes backupPicker;
    QString folderRequest;
    bool submitFolder(const QUrl &url,bool restore) {
        if (!backupAvailable() || !folderRequest.isEmpty()) return false;
        const auto path=BackupVolumes::localPath(url);
        if (!backupPicker.permits(path)) return false;
        const auto id=restore?QStringLiteral("restore-folder"):QStringLiteral("backup-folder");
        if (!navigate({{"v",1},{"op",restore?"restoreFolder":"backupFolder"},{"id",id},{"path",path}})) return false;
        folderRequest=id;
        return true;
    }
    QList<NoteDraft> drafts;
    int reviewing = -1;
    bool indexing = false;
    void setBuilding(bool active) {
        if (active == indexing) return;
        indexing = active;
        emit atlasBuildingChanged();
    }
    // Separate slots let a cancelled chat preview retire without affecting
    // Files. The owner only receives a generated subdirectory name.
    struct Reader {
        std::shared_ptr<QTemporaryDir> slot;
        QString document;
        bool rendering=false;
        void clear() { document.clear(); slot.reset(); rendering=false; }
        QString suffix;
        void prepare(QVariantMap &request) {
            static const QStringList suffixes={"jpeg","jpg","png","wav","aac","m4a","mp3","flac",
                                               "opus","ogg","oga","mp4","mov","mkv","webm","webp","pdf","heic","heif"};
            clear();
            suffix=request.take("mediaSuffix").toString().toLower();
            if (!suffixes.contains(suffix)) return;
            slot=std::make_shared<QTemporaryDir>(QDir::temp().filePath("crux-reader-XXXXXX"));
            request.insert("mediaSlot",slot->isValid() ? QFileInfo(slot->path()).fileName() : QString());
        }
        void receive(QVariantMap &response) {
            response.remove("media");
            const auto kind=response.take("mediaKind").toString();
            if (kind.isEmpty()) { slot.reset(); return; }
            bool still=false;
#ifdef Q_OS_MACOS
            still=kind=="image" && (suffix=="heic" || suffix=="heif" || suffix=="webp");
#endif
            if (slot && slot->isValid() && (still || (kind=="pdf" && suffix=="pdf"))) {
                document=QUuid::createUuid().toString(QUuid::WithoutBraces);
                response.insert("media",QVariantMap{{"kind",still?"still":"pdf"},{"document",document}});
                return;
            }
            if (slot && slot->isValid() && (kind=="image" || kind=="audio" || kind=="video")) {
                // AVFoundation needs a container suffix. Never use a user
                // title, remote URL or model string as a path.
                const QFileInfo file(slot->filePath("original"));
                const auto source=file.absoluteFilePath()+"."+suffix;
                if (file.isFile() && !file.isSymLink() && QFile::rename(file.absoluteFilePath(),source)) {
                    response.insert("media",QVariantMap{{"kind",kind},{"source",QUrl::fromLocalFile(source)}});
                    return;
                }
            }
            response.insert("error","Could not open this file.");
            slot.reset();
        }
    };
    Reader filesReader,chatReader;
    // Position changes stay in memory until pause, Back, or the next
    // checkpoint. Closing an unplayed or failed load sends no position.
    QString playbackToken;
    int playbackMs=-1;
    QTimer playbackTimer;
    void flushPlayback(bool close=false) {
        playbackTimer.stop();
        if (playbackToken.isEmpty()) return;
        if (child.state()==QProcess::Running) {
            QJsonObject update{{"op","mediaProgress"},{"token",playbackToken},{"close",close}};
            if (playbackMs>=0) update.insert("ms",playbackMs);
            child.write(QJsonDocument(update).toJson(QJsonDocument::Compact)+'\n');
        }
        if (close) playbackToken.clear();
        playbackMs=-1;
    }
    QThreadPool pageWorkers;
    Reader *activeDocument(const QString &token) {
        if (!token.isEmpty()) {
            for (auto *reader:{&filesReader,&chatReader})
                if (reader->slot && reader->document==token) return reader;
        }
        return nullptr;
    }
    int chatReadId=0;
    QProcess child;
    QUrl browserUrl;
    bool openPersonalVisit(const QString &invite={}) {
        if (!personalBrowserAvailable()) return false;
        const auto page=invite.isEmpty() ? QStringLiteral("visit") : "visit:"+invite;
#ifdef HOME_MAC_VISIT
        if (visitPane.active()) return false;
        if (visitPane.open(browserUrl,invite,[this,page]{
            if (personalBrowserAvailable() && child.state()==QProcess::Running)
                openOwnerPage(page);
        })) return true;
#endif
        return openOwnerPage(page);
    }
    bool openOwnerPage(const QString &page) const {
        if (!browserAvailable()) return false;
        // Only fixed native actions choose the page. Keep the owner credential
        // in the fragment, outside HTTP and QML.
        auto url=browserUrl;
        url.setFragment(page+":"+url.fragment());
        return QDesktopServices::openUrl(url);
    }
    QString expectedProfile;
    bool requireProfile = false;
    bool launched = false;
    QByteArray buffer;
    QString directory;
    QLockFile lock;
    bool pending = false, importing = false;
    QString migrationRevision, lastRevision;
    int shelfSerial = 0, tagSerial = 0;
    bool modelConnected = false, onlineModel = false;
    int authorizing = 0, connectionRequest = 0;
    void setModelConnected(bool value, bool online=false) {
        if (modelConnected==value && onlineModel==online) return;
        modelConnected=value;
        onlineModel=online;
        emit modelChanged();
    }
    // Drive operations are a local TV affordance, outside the browser,
    // paired device and inference APIs. Never accept a device or path.
    Q_PROPERTY(bool usbAvailable READ usbAvailable CONSTANT)
    Q_PROPERTY(bool usbBusy READ usbBusy NOTIFY usbChanged)
    Q_PROPERTY(QVariantList usbList READ usbList NOTIFY usbChanged)
    Q_PROPERTY(QString usbMessage READ usbMessage NOTIFY usbChanged)
    QProcess *usbProcess=nullptr;
    QVariantList drives;
    QString driveStatus;
    void runUsb(const QString &choice) {
        if (!usbAvailable() || usbProcess || importing) return;
        auto *proc=new QProcess(this);
        usbProcess=proc;
        drives.clear();
        driveStatus=choice.isEmpty()?"Looking for USB drives…":"Checking the selected drive…";
        emit usbChanged();
        auto done=[this,proc](bool success){
            if (usbProcess!=proc) return;
            usbProcess=nullptr;
            const auto output=proc->readAllStandardOutput();
            proc->deleteLater();
            if (success && output.size()<=32768) {
                const auto result=QJsonDocument::fromJson(output).object();
                drives=result.value("drives").toArray().toVariantList();
                driveStatus=result.value("message").toString();
            }
            if (!success || (drives.isEmpty() && driveStatus.isEmpty()))
                driveStatus="Storage is unavailable. Check the drive and refresh.";
            emit usbChanged();
        };
        connect(proc,&QProcess::finished,this,[done](int code,QProcess::ExitStatus status){
            done(status==QProcess::NormalExit && code==0);
        });
        connect(proc,&QProcess::errorOccurred,this,[done](QProcess::ProcessError problem){
            if (problem==QProcess::FailedToStart) done(false);
        });
        QTimer::singleShot(40000,proc,[proc]{
            if (proc->state()!=QProcess::NotRunning) proc->kill();
        });
        proc->start("/usr/bin/python3",{"-I","-B","/usr/libexec/crux-home/usb.py"});
        if (!choice.isEmpty()) proc->write(choice.toLatin1());
        proc->closeWriteChannel();
    }
    Q_PROPERTY(bool cloudAvailable READ cloudAvailable CONSTANT)
    Q_PROPERTY(bool deviceLocal READ deviceLocal CONSTANT)
    Q_PROPERTY(bool deviceCloud READ deviceCloud CONSTANT)
    Q_PROPERTY(bool cloudModel READ cloudModel NOTIFY modelChanged)
    Q_PROPERTY(bool localModel READ localModel NOTIFY modelChanged)
public:
    bool allowExternal=true, allowAI=true;
    void applyProfile(const QVariantMap &person) {
        allowExternal=person.value("external").toBool();
        allowAI=person.value("ai").toBool();
    }
    std::function<void(QProcessEnvironment&)> authorizeProfile;
    explicit FileSession(QString dir) : directory(dir), lock(dir+"/owner.lock") {
#ifdef HOME_MAC_VISIT
        connect(&visitPane,&MacVisitPanel::changed,this,&FileSession::visitPaneChanged);
        connect(this,&FileSession::failed,&visitPane,&MacVisitPanel::close);
#endif
        connect(&display,&VisitDisplaySession::changed,this,[this] {
            if (screen.linked() && !display.available()) screen.cancel();
            else if (screen.linked()) screen.displayChanged(display.stage());
        });
        screen.permitTV=[this] {
            return visitTV() && !display.available() && child.state()==QProcess::Running && TvCall::installed();
        };
        screen.postGardens=[this](const QJsonObject &request) {
            if (!visitTV() || child.state()!=QProcess::Running) return false;
            const auto line=QJsonDocument(QJsonObject{{"tvGardens",request}}).toJson(QJsonDocument::Compact)+'\n';
            return line.size()<=1024 && child.write(line)==line.size();
        };
        screen.post=[this](const QJsonObject &packet) {
            if (!visitTV() || child.state()!=QProcess::Running) return false;
            if ((packet.value("action")=="voice" || packet.value("action")=="camera") && child.bytesToWrite()>9600) return false;
            const auto line=QJsonDocument(QJsonObject{{"visitLink",packet}}).toJson(QJsonDocument::Compact)+'\n';
            return child.write(line)==line.size();
        };
        connect(&display,&VisitDisplaySession::command,this,[this](const QJsonObject &packet) {
            if ((!personalBrowserAvailable() && !visitTV()) || child.state()!=QProcess::Running) return display.reset();
            const auto line=QJsonDocument(QJsonObject{{"visitDisplay",packet}}).toJson(QJsonDocument::Compact)+'\n';
            if (child.write(line)!=line.size()) display.reset();
        });
        playbackTimer.setSingleShot(true);
        connect(&playbackTimer,&QTimer::timeout,this,[this]{ flushPlayback(); });
        pageWorkers.setMaxThreadCount(1);
        lock.setStaleLockTime(0);
        connect(&child,&QProcess::readyReadStandardOutput,this,[this]{
            buffer += child.readAllStandardOutput();
            while (buffer.contains('\n')) {
                const auto end = buffer.indexOf('\n');
                const auto reply = QJsonDocument::fromJson(buffer.left(end));
                buffer.remove(0,end+1);
                if (reply.object().contains("tvGardens")) {
                    if (visitTV() && reply.object().size()==1)
                        screen.receiveGardens(reply.object().value("tvGardens").toObject());
                    continue;
                }
                if (reply.object().contains("visitLink")) {
                    if (visitTV() && reply.object().size()==1) {
                        screen.receive(reply.object().value("visitLink").toObject(),display.available(),display.stage());
                        if (!screen.linked()) display.reset();
                    }
                    continue;
                }
                if (reply.object().contains("visitDisplay")) {
                    if ((personalBrowserAvailable() || (visitTV() && (screen.linked() || screen.awaitingApproval()))) && reply.object().size()==1)
                        display.receive(reply.object().value("visitDisplay").toObject());
                    continue;
                }
                if (reply.object().contains("chat")) {
                    const auto packet=reply.object()["chat"].toObject();
                    if (packet.contains("authorizeOpenAI")) {
                        if (!authorizing || packet["id"].toInt()!=authorizing || !cloudAvailable() || deviceCloud()) continue;
                        const QUrl url(packet["authorizeOpenAI"].toString(),QUrl::StrictMode);
                        if (!url.isValid() || url.scheme()!="https" || url.authority()!="auth.openai.com" ||
                            url.path()!="/api/accounts/authorize" || url.hasFragment() || !QDesktopServices::openUrl(url)) {
                            chat({{"op","cancel"},{"id",0},{"target",authorizing}});
                        }
                        continue;
                    }
                    if (packet["done"].toBool() && packet["id"].toInt()==authorizing) authorizing=0;
                    if (packet.contains("connected") && packet["id"].toInt()==connectionRequest) setModelConnected(packet["connected"].toBool(),packet["cloud"].toBool());
                    auto result=packet.toVariantMap();
                    if (packet.contains("reader")) {
                        if (chatReadId!=packet["id"].toInt() || !chatReadId) continue;
                        auto reader=result.take("reader").toMap();
                        chatReader.receive(reader);
                        if (reader.contains("error")) result.insert("error",reader["error"]);
                        else result.insert("reader",reader);
                    }
                    emit chatReply(result);
                    continue;
                }
                if (reply.object()["calendarChanged"].toBool()) {
                    emit calendarChanged();
                    continue;
                }
                if (reply.object().contains("atlasBuilding")) {
                    setBuilding(reply.object()["atlasBuilding"].toBool());
                    continue;
                }
                // Never consume a foreground edit, draft review or import
                // acknowledgement when a background shelf count returns.
                if (reply.object().contains("shelfCount")) {
                    emit shelfCounted(reply.object().toVariantMap());
                    continue;
                }
                if (reply.object().contains("navigation")) {
                    const auto packet = reply.object()["navigation"].toObject();
                    const auto id=packet["id"].toString();
                    if (id=="backup-folder" || id=="restore-folder") {
                        if (id!=folderRequest) continue;
                        folderRequest.clear();
                        const bool ok=packet["v"].toInt()==1 && packet["result"].toObject()["ok"].toBool();
                        emit backupFolderReady(ok && openAccount(),id=="restore-folder");
                        continue;
                    }
                    if (packet["id"].toString().startsWith("household-")) {
                        auto result=packet["result"].toObject().toVariantMap();
                        // Only the authenticated envelope supplies a panel location.
                        // Never trust a field inside a device or user payload.
                        result.remove("ownerLocation");
                        if (packet["v"].toInt()==1 && !result.contains("error") && packet["location"].isString())
                            result.insert("ownerLocation",packet["location"].toString());
                        emit householdReply(id,result);
                        continue;
                    }
                    emit navigationReply(packet);
                    if (packet["result"].toObject().contains("id")) emit changed();
                    continue;
                }
                if (reply.object().contains("web")) {
                    // Pin the first private owner for this process only. A
                    // reconnect must pass its check before issuing a URL.
                    const auto identity=reply.object()["profile"].toString();
                    if ((requireProfile && identity.size()!=64) ||
                        (!expectedProfile.isEmpty() && expectedProfile!=identity)) {
                        child.kill();
                        return;
                    }
                    expectedProfile=identity;
                    const QUrl url(reply.object()["web"].toString());
                    if (url.scheme()=="http" && url.host()=="127.0.0.1" && url.port()>0) {
                        browserUrl=url;
                        if (visitTV() && TvCall::installed()) screen.postGardens({{"action","init"}});
                        emit browserChanged();
                    }
                    continue;
                }
                if (reply.object().contains("authorizeDrive")) {
#ifdef HOME_GOOGLE_DRIVE
                    const QUrl url(reply.object()["authorizeDrive"].toString(),QUrl::StrictMode);
                    if (url.isValid() && url.scheme()=="https" && url.authority()=="accounts.google.com" &&
                        url.path()=="/o/oauth2/v2/auth" && !url.hasFragment())
                        QDesktopServices::openUrl(url);
#endif
                    continue;
                }
                if (reply.object().contains("authorizeDropbox")) {
#if defined(HOME_DROPBOX_APP_KEY) && !defined(HOME_DEVICE)
                    const QUrl url(reply.object()["authorizeDropbox"].toString(),QUrl::StrictMode);
                    if (url.isValid() && url.scheme()=="https" && url.authority()=="www.dropbox.com" &&
                        url.path()=="/oauth2/authorize" && !url.hasFragment())
                        QDesktopServices::openUrl(url);
#endif
                    continue;
                }
                if (reply.object().contains("changed")) { emit changed(); continue; }
                if (reply.object().contains("rechecking")) {
                    emit rechecking(reply.object()["rechecking"].toInt());
                    continue;
                }
                if (reply.object().contains("done")) {
                    emit progress(reply.object()["done"].toInt(),reply.object()["total"].toInt());
                    continue;
                }
                if (reply.object().contains("importResult")) {
                    importing = false;
                    migrationRevision.clear();
                } else {
                    pending = false;
                    if (!importing) migrationRevision.clear();
                }
                if (!reply.isObject()) emit failed();
                else {
                    const auto revision = reply.object()["revision"].toString();
                    if (!revision.isEmpty() && revision != lastRevision) {
                        lastRevision = revision;
                        emit revisionChanged();
                    }
                    auto response=reply.object().toVariantMap();
                    if (response.value("contentOnly").toBool()) {
                        filesReader.receive(response);
                        const auto playback=response.take("playback").toMap();
                        auto media=response.value("media").toMap();
                        if (!playback.isEmpty() && media.contains("source")) {
                            playbackToken=playback.value("token").toString();
                            media.insert("playback",playback);
                            response.insert("media",media);
                        }
                    } else response.remove("media");
                    if (reviewing>=0 && !reply.object().contains("importResult")) {
                        if (reviewing<draftCount() && reply.object()["draftAllowed"].toBool()) {
                            const auto &draft=drafts.at(reviewing);
                            response.insert("recovery",QVariantMap{{"slot",reviewing},{"title",draft.title},{"text",draft.text}});
                        }
                        reviewing=-1;
                    }
#ifdef HOME_GARDEN_TRIAL
                    if (response.contains("shelf")) emit shelfReceived();
#endif
                    emit result(response);
                }
            }
        });
        connect(this,&FileSession::browserChanged,this,&FileSession::draftsChanged);
        connect(this,&FileSession::failed,this,[this]{
            conversationMedia.clear();
            reviewing=-1;
            setBuilding(false);
            setModelConnected(false);
            releaseChatMedia();
            releaseMedia();
        });
        connect(&child,&QProcess::errorOccurred,this,[this]{ emit failed(); });
        connect(&child,&QProcess::finished,this,[this]{ folderRequest.clear(); browserUrl.clear(); screen.reset(); display.reset(); emit browserChanged(); emit failed(); });
        connect(&child,&QProcess::readyReadStandardError,this,[this]{child.readAllStandardError();});
    }
#ifdef HOME_QUIT_ALERTS
    QuitAlerts quitAlerts;
    std::optional<QuitAlerts::Shutdown> quitHandoff;
#endif
    ~FileSession() {
#ifdef HOME_MAC_VISIT
        visitPane.close();
#endif
        flushPlayback(true);
        child.disconnect(this);
#ifdef HOME_QUIT_ALERTS
        const bool exportAlerts=quitHandoff && quitAlerts.state()=="enabled" &&
            !expectedProfile.isEmpty() && child.state()==QProcess::Running;
        if (exportAlerts) child.write(quitHandoff->request());
#endif
        child.closeWriteChannel();
        if (child.state()!=QProcess::NotRunning && !child.waitForFinished(4000)) {
            child.kill();
            child.waitForFinished();
        }
#ifdef HOME_QUIT_ALERTS
        if (exportAlerts && child.exitStatus()==QProcess::NormalExit && child.exitCode()==0) {
            if (const auto plan=readQuitPlan(child.readAllStandardOutput()))
                quitAlerts.schedule(*plan,quitHandoff->sound,quitHandoff->requestedAtMs/1000);
        }
#endif
    }
#if defined(HOME_DEVICE) && defined(HOME_SERVICE)
    // C++ only. These checks own the disposable directory and child.
    bool interruptTestService(const QTemporaryDir &profile) {
        const auto args=QCoreApplication::arguments();
        if (!profile.isValid() || directory!=profile.path() ||
            qEnvironmentVariableIsSet("CRUX_OS_SESSION") || !args.contains("--check-home-navigation") ||
            !(args.contains("--check-startup") ||
#ifdef HOME_SETUP_CHECK
              args.contains("--check-setup-recovery") ||
#endif
#ifdef HOME_MIGRATE_CHECK
              (args.contains("--check-migrate-connections") && args.contains("--ai-off") && args.contains("--silent")) ||
#endif
              (args.contains("--check-media-reader") && args.contains("--check-transfer-resume") &&
               args.contains("--ai-off") && args.contains("--silent"))) ||
            child.state()!=QProcess::Running) return false;
        child.kill();
        return child.waitForFinished(5000);
    }
#endif
#ifdef HOME_GARDEN_TRIAL
private:
    int renames = 0, noteWrites = 0;
public:
    int trialNoteWrites() const { return noteWrites; }
    int trialRenames() const { return renames; }
    bool trialCommandPending() const { return pending; }
    // The pinned test stops only its own disposable service.
    bool stopTrialOwner() {
        if (directory!=QString::fromUtf8(HOME_GARDEN_TRIAL)+"/Home-v1" ||
            child.state()!=QProcess::Running) return false;
        child.kill();
        return child.waitForFinished(5000);
    }
#endif
    int draftCount() const { return browserUrl.isEmpty() ? 0 : int(drafts.size()); }
    Q_INVOKABLE bool keepDraft(int slot, QString source, bool editing, QString title, QString text) {
        if (expectedProfile.isEmpty() || source.isEmpty()) return false;
        if (slot>=drafts.size()) return false;
        if (slot>=0) {
            // A second failure while reviewing must retain the original
            // identity for the next permission check.
            drafts[slot].title=title;
            drafts[slot].text=text;
        } else {
            drafts.append(NoteDraft{source,title,text,editing});
        }
        emit draftsChanged();
        return true;
    }
    Q_INVOKABLE bool reviewDraft(int slot, QString revision) {
        if (slot<0 || slot>=draftCount() || pending || importing || revision.isEmpty()) return false;
        const auto &draft=drafts.at(slot);
        if (!send({{"op","checkDraft"},{"id",draft.source},{"editing",draft.editing},{"revision",revision}})) return false;
        reviewing=slot;
        return true;
    }
    Q_INVOKABLE void forgetDraft(int slot) {
        if (reviewing>=0 || slot<0 || slot>=draftCount()) return;
        drafts.removeAt(slot);
        emit draftsChanged();
    }
    bool atlasBuilding() const { return indexing; }
    QUrl localUrl() const { return browserUrl; }
    bool browserAvailable() const {
#ifdef HOME_DEVICE
        return false;
#else
        return !browserUrl.isEmpty();
#endif
    }
    bool usbAvailable() const {
#if defined(HOME_DEVICE) && defined(Q_OS_LINUX)
        return qEnvironmentVariable("CRUX_OS_SESSION")=="1" &&
               QFileInfo("/usr/libexec/crux-home/usb.py").isFile();
#else
        return false;
#endif
    }
    bool usbBusy() const { return usbProcess!=nullptr; }
    QVariantList usbList() const { return drives; }
    QString usbMessage() const { return driveStatus; }
    Q_INVOKABLE void scanUsb() { runUsb({}); }
    Q_INVOKABLE void changeUsb(const QString &key) {
        if (key.size()!=64 || usbBusy() || importing || pending) return;
        for (const auto &drive:std::as_const(drives)) {
            if (drive.toMap().value("key").toString()==key) {
                runUsb(key);
                return;
            }
        }
    }
    Q_INVOKABLE QVariantList exportVolumes() { return exportPicker.list(); }
    Q_INVOKABLE QString exportRoot(const QString &key) const { return exportPicker.root(key); }
    Q_INVOKABLE QString checkedExport(const QString &key,const QString &requested,
                                      const QString &current,const QString &selected) const {
        return exportPicker.checked(key,requested,current,selected);
    }
    Q_SIGNAL void backupFolderReady(bool ok,bool restore);
    QObject *visitLink() { return &screen; }
    bool tvCalling() const { return screen.tvCalling(); }
    bool visitTV() const {
#if defined(HOME_SERVICE) && defined(HOME_DEVICE) && defined(Q_OS_LINUX)
        return allowExternal && requireProfile && !browserUrl.isEmpty() && !expectedProfile.isEmpty() &&
            qEnvironmentVariable("CRUX_OS_SESSION")=="1";
#else
        return false;
#endif
    }
    bool personalBrowserAvailable() const {
        return browserAvailable() && requireProfile && !expectedProfile.isEmpty();
    }
    bool backupAvailable() const { return personalBrowserAvailable(); }
    Q_INVOKABLE QVariantList backupVolumes() {
        if (!backupAvailable()) return {};
        return backupPicker.list();
    }
    Q_INVOKABLE bool chooseBackupVolume(const QString &key,bool restore) {
        return backupAvailable() && submitFolder(backupPicker.selected(key),restore);
    }
    Q_INVOKABLE bool chooseBackupFolder(const QUrl &url) {
        return submitFolder(url,false);
    }
    Q_INVOKABLE bool chooseRestoreFolder(const QUrl &url) {
        return submitFolder(url,true);
    }
    QObject *visitControls() { return display.controls(); }
    Q_SIGNAL void visitPaneChanged();
    void attachVisitPanel(QWindow *window) {
#ifdef HOME_MAC_VISIT
        visitPane.attach(window);
#else
        Q_UNUSED(window)
#endif
    }
    bool visitPaneOpen() const {
#ifdef HOME_MAC_VISIT
        return visitPane.active();
#else
        return false;
#endif
    }
    bool openProjectVisit(const QString &invite) {
        const QUuid id(invite);
        return allowExternal && personalBrowserAvailable() && id.version()==QUuid::Random && id.variant()==QUuid::DCE &&
            id.toString(QUuid::WithoutBraces)==invite && openPersonalVisit(invite);
    }
    Q_INVOKABLE bool openVisit() {
        return openPersonalVisit();
    }
    Q_INVOKABLE bool openAccount() const {
        return backupAvailable() && openOwnerPage("account");
    }
    Q_INVOKABLE bool openDevices() const {
        return openOwnerPage("devices");
    }
    Q_INVOKABLE bool openBrowser() const {
        return browserAvailable() && QDesktopServices::openUrl(browserUrl);
    }
    Q_INVOKABLE bool start() {
        return (launched || launch()) && send({{"op","read"}});
    }
    bool reconnect() {
        // A protocol error can leave a live owner. Never start a second
        // process or replay an unconfirmed file operation.
        if (child.state()!=QProcess::NotRunning) return !pending && !importing;
        pending=importing=launched=false;
        buffer.clear();
        migrationRevision.clear();
        lastRevision.clear();
        return launch();
    }
    bool launch() {
        if (child.state()!=QProcess::NotRunning || directory.isEmpty()) return false;
        if (lock.isLocked()) {
            // Replacing the directory can also replace the lock file.
            qint64 pid = 0;
            if (!lock.getLockInfo(&pid,nullptr,nullptr) || pid!=QCoreApplication::applicationPid()) return false;
        } else if (!QDir().mkpath(directory) || !lock.tryLock(0)) return false;
        const auto bin=QCoreApplication::applicationDirPath();
#ifdef HOME_SERVICE
#if defined(Q_OS_MACOS)
        const auto base=bin+"/../Resources/files";
        const auto node=base+"/node";
#elif defined(Q_OS_WIN)
        const auto base=bin+"/../files";
        const auto node=base+"/node.exe";
#else
#ifdef HOME_DEVICE
        const auto base=bin+"/files";
#else
        const auto base=bin+"/../lib/crux-home/files";
#endif
        const QString node=QFile::exists("/usr/bin/node-22") ? "/usr/bin/node-22" : "/usr/bin/node";
#endif
        const auto host=base+"/home.cjs";
#else
        auto base=QCoreApplication::applicationDirPath()+"/../Resources/files";
        QString node=base+"/node", runtime=base, host=base+"/apps/home-desktop/garden-view/file-owner.cjs";
#ifdef HOME_FILES_API
        if (!QFile::exists(host)) {
            node=FILES_NODE;
            runtime=HOME_FILES_API;
            host=FILES_HOST;
        }
#endif
#endif
        if (!QFile::exists(node) || !QFile::exists(host)) return false;
        auto env=QProcessEnvironment::systemEnvironment();
        env.remove("NODE_OPTIONS"); env.remove("NODE_PATH");
        env.remove("NODE_DEBUG"); env.remove("NODE_TLS_REJECT_UNAUTHORIZED");
        // An inherited environment must never select a Home.
        env.remove("CRUX_HOME_EXPECTED_PROFILE");
        env.remove("CRUX_PEOPLE_ROOT");
        env.remove("CRUX_PEOPLE_TICKET");
        if (authorizeProfile) authorizeProfile(env);
        if (QCoreApplication::arguments().contains("--check-home-navigation")) {
            env.remove("CRUX_FAMILY_MEETING_FILE");
            env.remove("CRUX_HOME_LIVEKIT_SERVER");
            env.remove("CRUX_HOME_CALL_SERVICE_FILE");
            env.remove("CRUX_HOME_SECOND_CALL_SERVICE_FILE");
        }
        if (!expectedProfile.isEmpty()) env.insert("CRUX_HOME_EXPECTED_PROFILE",expectedProfile);
        child.setProcessEnvironment(env);
        // Home has one local owner. Launch policy limits
        // the profile preference. Command text never selects its own access.
        const auto args=QCoreApplication::arguments();
        const QString access=!allowAI || args.contains("--ai-off") ? "off" :
                             args.contains("--gyro-files-read-only") ? "search" : "drafts";
#ifdef HOME_SERVICE
        // The empty packaging probe never reaches the large-library path.
        if (args.contains("--check-home-service") &&
            (!QFileInfo(base+"/atlas-worker.cjs").isFile() || !QFileInfo(base+"/home-vault-worker.cjs").isFile())) {
            qWarning("Missing Atlas or backup worker in the Home service package");
            return false;
        }
        const bool check=args.contains("--files-check") || args.contains("--home-files-check");
        requireProfile=!check;
        QStringList launchArgs{"--jitless",host,directory,access,check ? QString("check") : QString("home")};
#ifdef HOME_DEVICE
        // argv[5] distinguishes device sign-in even without a registration.
        // Only the public app key goes on the command line.
        if (!check) {
            QString dropbox=QStringLiteral("device:");
#ifdef HOME_DROPBOX_APP_KEY
            dropbox+=QStringLiteral(HOME_DROPBOX_APP_KEY);
#endif
            launchArgs.append(dropbox);
        }
#elif defined(HOME_DROPBOX_APP_KEY)
        if (!check) launchArgs.append(QStringLiteral(HOME_DROPBOX_APP_KEY));
#endif
#ifdef HOME_GOOGLE_DRIVE
        if (!check) {
#ifndef HOME_DROPBOX_APP_KEY
            launchArgs.append(QString()); // reserve the optional Dropbox argument
#endif
            launchArgs.append(QStringLiteral("drive"));
        }
#endif
#ifdef HOME_ONEDRIVE_CLIENT_ID
        if (!check) {
            while (launchArgs.size()<7) launchArgs.append(QString());
            launchArgs.append(QStringLiteral(HOME_ONEDRIVE_CLIENT_ID));
        }
#endif
        if (cloudAvailable()) {
            while (launchArgs.size()<8) launchArgs.append(QString());
            launchArgs.append(deviceCloud() ? QStringLiteral("device-openai") : QStringLiteral("personal-openai"));
        }
#ifdef HOME_PROJECT_CHECK
        // Add Node options last to preserve FileSession's positional protocol.
        launchArgs.prepend(QStringLiteral("--require=" HOME_PROJECT_CHECK));
#elif defined(HOME_MIGRATE_CHECK)
        launchArgs.prepend(QStringLiteral("--require=" HOME_MIGRATE_CHECK));
#elif defined(HOME_SETUP_CHECK)
        launchArgs.insert(1,QStringLiteral(HOME_SETUP_CHECK));
#endif
        child.start(node,launchArgs);
#else
        child.start(node,{host,runtime,directory,access});
#endif
        launched=true;
        return true;
    }
    // Navigation has its own numbered replies. It never takes the pending
    // Files command's slot or consumes a migration progress message.
    bool navigate(const QJsonObject &packet) {
        if (child.state()==QProcess::NotRunning) return false;
        const auto bytes=QJsonDocument(QJsonObject{{"navigation",packet}})
                             .toJson(QJsonDocument::Compact)+'\n';
        return child.write(bytes)==bytes.size();
    }
    Q_INVOKABLE QVariantMap chooseConversationFile(const QUrl &source) {
        if (!personalBrowserAvailable() || child.state()!=QProcess::Running) return {};
        return conversationMedia.choose(source);
    }
    Q_INVOKABLE void releaseConversationMedia(bool selection) { conversationMedia.clear(selection); }
    Q_INVOKABLE QVariantMap receiveConversationFile(const QString &mime,int bytes,int offset,const QString &data) {
        if (expectedProfile.isEmpty() || !requireProfile || child.state()!=QProcess::Running) return {};
        return conversationMedia.receive(mime,bytes,offset,data);
    }
    Q_INVOKABLE bool household(const QString &id,const QString &area,const QVariantMap &value) {
        if (expectedProfile.isEmpty() || !requireProfile || !id.startsWith("household-")) return false;
        auto input=QJsonObject::fromVariantMap(value);
        if (area=="people" && input["op"]=="upload") {
            input=conversationMedia.packet(input["upload"].toString(),input["offset"].toInt(-1));
            if (input.isEmpty()) return false;
        }
        return navigate({{"v",1},{"op","household"},{"id",id},{"area",area},{"value",input}});
    }
    bool cloudAvailable() const {
#ifdef HOME_SERVICE
        const auto args=QCoreApplication::arguments();
        return allowAI && !args.contains("--ai-off") && !args.contains("--ai-local-only") &&
               !args.contains("--files-check") && !args.contains("--home-files-check");
#else
        return false;
#endif
    }
    bool deviceLocal() const {
#if defined(HOME_SERVICE) && defined(HOME_DEVICE)
        const auto args=QCoreApplication::arguments();
        return allowAI && !args.contains("--ai-off") && !args.contains("--files-check") &&
               !args.contains("--home-files-check");
#else
        return false;
#endif
    }
    bool deviceCloud() const {
#if defined(HOME_SERVICE) && defined(HOME_DEVICE)
        return cloudAvailable();
#else
        return false;
#endif
    }
    bool cloudModel() const { return modelConnected && onlineModel; }
    bool localModel() const { return modelConnected && !onlineModel; }
    Q_INVOKABLE int organizeImport(QVariantMap fields) {
        fields.insert("op","organizeImport");
        return tagRequest(fields);
    }
    Q_INVOKABLE int suggestTags(QString id,QString revision) {
        return tagRequest({{"op","suggestTags"},{"cruxId",id},{"revision",revision}});
    }
    int tagRequest(QVariantMap fields) {
        if (!localModel()) return 0;
        if (tagSerial==std::numeric_limits<int>::min()) tagSerial=0;
        --tagSerial;
        fields.insert("id",tagSerial);
        return chat(fields) ? tagSerial : 0;
    }
    // QML can select a page in the current slot, never supply a file name.
    // Only one page is decoded at a time. Ignore replies after Back or reopen.
    Q_INVOKABLE bool documentPage(const QString &token,int page,int width) {
        auto *reader=activeDocument(token);
        if (!reader || reader->rendering || page<1 || page>100000 || width<600 || width>2400) return false;
        reader->rendering=true;
        auto *result=new QFutureWatcher<QVariantMap>(this);
        QPromise<QVariantMap> job;
        connect(result,&QFutureWatcher<QVariantMap>::finished,this,[this,result,token,page]{
            result->deleteLater();
            if (auto *active=activeDocument(token)) {
                active->rendering=false;
                emit documentReady(token,page,result->result());
            }
        });
        job.start();
        result->setFuture(job.future());
        pageWorkers.start([slot=std::weak_ptr(reader->slot),suffix=reader->suffix,page,width,job=std::move(job)]() mutable {
            job.addResult(DocumentPage::load(slot,suffix,page,width));
            job.finish();
        });
        return true;
    }
    Q_INVOKABLE void releaseChatMedia() { chatReadId=0; chatReader.clear(); }
    Q_INVOKABLE QString replyPdf(const QString &name,const QString &text) {
        return GyroPdf::render(name,text);
    }
    Q_INVOKABLE bool chat(QVariantMap packet) {
        if (child.state()==QProcess::NotRunning) return false;
        const QString op=packet.value("op").toString();
        if (packet.value("provider")=="garden" && (!cloudAvailable() || deviceCloud())) return false;
        if ((op=="localSetup" || op=="prepareLocal" || op=="removeDamaged") && !deviceLocal()) return false;
        if (deviceCloud() && (op=="accounts" || packet.value("provider")=="chatgpt" ||
                              packet.contains("registrationId") || packet.value("createFiles").toBool())) return false;
        if (op=="connect" || op=="off" || op=="models") {
            connectionRequest=packet.value("id").toInt();
            if (op=="off" || op=="models") setModelConnected(false);
        }
        if (op=="models" && packet.value("provider")=="chatgpt" && cloudAvailable() &&
            packet.value("confirm").toBool()) authorizing=packet.value("id").toInt();
        if (op=="off" || (op=="cancel" && packet.value("target").toInt()==authorizing)) authorizing=0;
        packet.remove("mediaSlot");
        if (packet.value("op")=="openFile") {
            chatReadId=packet.value("id").toInt();
            chatReader.prepare(packet);
        }
        const auto bytes=QJsonDocument(QJsonObject{{"chat", QJsonObject::fromVariantMap(packet)}})
                             .toJson(QJsonDocument::Compact)+'\n';
        const bool sent=child.write(bytes)==bytes.size();
        if (!sent && op=="openFile") releaseChatMedia();
        return sent;
    }
    Q_INVOKABLE int countShelf(QString query, QString revision) {
        if (child.state()==QProcess::NotRunning) return 0;
        if (shelfSerial==std::numeric_limits<int>::max()) shelfSerial=0;
        const QJsonObject request{{"op","read"},{"windowed",true},{"shelfCount",++shelfSerial},
                                  {"query",query},{"revision",revision}};
        const auto bytes=QJsonDocument(request).toJson(QJsonDocument::Compact)+'\n';
        return child.write(bytes)==bytes.size() ? shelfSerial : 0;
    }
    Q_INVOKABLE void rememberPlayback(const QString &token,int ms,bool immediate) {
        if (token.isEmpty() || token!=playbackToken || ms<0) return;
        playbackMs=ms;
        if (immediate) flushPlayback();
        else if (!playbackTimer.isActive()) playbackTimer.start(15000);
    }
    Q_INVOKABLE void releaseMedia() {
        flushPlayback(true);
        filesReader.clear();
    }
    Q_INVOKABLE bool send(QVariantMap request) {
        if (pending || child.state()==QProcess::NotRunning) return false;
        const auto op=request.value("op").toString();
        if (op=="mediaProgress") return false; // one-way, only from flushPlayback()
        if (op=="submitDropbox") {
#if defined(HOME_SERVICE) && defined(HOME_DEVICE) && defined(HOME_DROPBOX_APP_KEY)
            // Authorization codes travel only over the private Files pipe.
            if (!requireProfile || expectedProfile.isEmpty() || request.value("browser").toBool()) return false;
#else
            return false;
#endif
        }
        if (importing && op!="read" && op!="preview" && op!="edit") return false;
        request.remove("mediaSlot");
        if (op=="preview" && request.value("contentOnly").toBool()) {
            releaseMedia();
            filesReader.prepare(request);
            if (filesReader.slot) request.insert("resume",true);
        }
        if (request.contains("recoverySlot")) {
            bool valid=false;
            const auto slot=request.take("recoverySlot").toInt(&valid);
            if (op!="create" || !valid || slot<0 || slot>=draftCount()) return false;
            const auto &draft=drafts.at(slot);
            request.insert("draftSource",QVariantMap{{"id",draft.source},{"editing",draft.editing}});
        }
        const bool background=op=="inspect" || op=="migrate";
        if (background) request.insert("background",true);
        request.insert("windowed",true);
        auto data=QJsonDocument::fromVariant(request).toJson(QJsonDocument::Compact)+'\n';
        if (child.write(data)!=data.size()) return false;
#ifdef HOME_GARDEN_TRIAL
        if (op=="read" && request.contains("shelf")) emit shelfSent();
        if (op=="rename") ++renames;
        if (op=="create" || op=="edit") ++noteWrites;
#endif
        if (background) {
            importing=true;
            if (op=="migrate") migrationRevision=request.value("revision").toString();
        } else {
            pending=true;
            if(op=="checkCopies") migrationRevision=request.value("revision").toString();
        }
        // Invalidate the reader as soon as the owner is asked to revoke
        // access. Its earlier open reply may already be waiting in the pipe.
        if (op=="gyroAccess") {
            const auto level=request.value("value").toString();
            if (level=="off") {
                emit gyroFilesRevoked();
                releaseChatMedia();
            } else if (level=="search") {
                // Search still permits an open reader. A draft shown under
                // the earlier grant must no longer offer confirmation.
                emit gyroDraftsRevoked();
            }
        }
        return true;
    }
    // One-way control. The original transfer or verification request still owns the only reply.
    Q_INVOKABLE bool pauseMigration() {
        if ((!importing && !pending) || migrationRevision.isEmpty() || child.state()!=QProcess::Running) return false;
        const auto data=QJsonDocument(QJsonObject{{"op","pause"},{"revision",migrationRevision}})
                            .toJson(QJsonDocument::Compact)+'\n';
        return child.write(data)==data.size();
    }
signals:
    void gyroFilesRevoked();
    void gyroDraftsRevoked();
    void documentReady(QString token,int page,QVariantMap result);
    void usbChanged();
#ifdef HOME_GARDEN_TRIAL
    void shelfSent();
    void shelfReceived();
#endif
    void modelChanged();
    void chatReply(QVariantMap packet);
    void calendarChanged();
    void householdReply(QString id,QVariantMap result);
    void navigationReply(QJsonObject packet);
    void shelfCounted(QVariantMap reply);
    void revisionChanged();
    void browserChanged();
    void draftsChanged();
    void atlasBuildingChanged();
    void changed();
    void failed();
    void progress(int done, int total);
    void rechecking(int percent);
    void result(QVariantMap reply);
};
