#pragma once
#include <QDir>
#include <QDesktopServices>
#include <QUrl>
#include <QFile>
#include <QLockFile>
#include <QProcess>
#include <QStandardPaths>
#include <QJsonObject>

// A single private child owns this isolated desktop profile. Qt never writes SQL.
class FileSession final : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool browserAvailable READ browserAvailable NOTIFY browserChanged)
    Q_PROPERTY(bool atlasBuilding READ atlasBuilding NOTIFY atlasBuildingChanged)
    bool indexing = false;
    void setBuilding(bool active) {
        if (active == indexing) return;
        indexing = active;
        emit atlasBuildingChanged();
    }
    QProcess child;
    QUrl browserUrl;
    QString expectedProfile;
    bool requireProfile = false;
    bool launched = false;
    QByteArray buffer;
    QString directory;
    QLockFile lock;
    bool pending = false, importing = false;
    QString migrationRevision, lastRevision;
public:
    explicit FileSession(QString dir) : directory(dir), lock(dir+"/owner.lock") {
        lock.setStaleLockTime(0);
        connect(&child,&QProcess::readyReadStandardOutput,this,[this]{
            buffer += child.readAllStandardOutput();
            while (buffer.contains('\n')) {
                const auto end = buffer.indexOf('\n');
                const auto reply = QJsonDocument::fromJson(buffer.left(end));
                buffer.remove(0,end+1);
                if (reply.object().contains("atlasBuilding")) {
                    setBuilding(reply.object()["atlasBuilding"].toBool());
                    continue;
                }
                if (reply.object().contains("navigation")) {
                    const auto packet = reply.object()["navigation"].toObject();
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
#ifdef HOME_DROPBOX_APP_KEY
                    const QUrl url(reply.object()["authorizeDropbox"].toString(),QUrl::StrictMode);
                    if (url.isValid() && url.scheme()=="https" && url.authority()=="www.dropbox.com" &&
                        url.path()=="/oauth2/authorize" && !url.hasFragment())
                        QDesktopServices::openUrl(url);
#endif
                    continue;
                }
                if (reply.object().contains("changed")) { emit changed(); continue; }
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
                    emit result(reply.object().toVariantMap());
                }
            }
        });
        connect(this,&FileSession::failed,this,[this]{ setBuilding(false); });
        connect(&child,&QProcess::errorOccurred,this,[this]{ emit failed(); });
        connect(&child,&QProcess::finished,this,[this]{ browserUrl.clear(); emit browserChanged(); emit failed(); });
        connect(&child,&QProcess::readyReadStandardError,this,[this]{child.readAllStandardError();});
    }
    ~FileSession() {
        child.disconnect(this);
        child.closeWriteChannel();
        if (child.state()!=QProcess::NotRunning && !child.waitForFinished(4000)) {
            child.kill();
            child.waitForFinished();
        }
    }
#ifdef HOME_GARDEN_TRIAL
private:
    int renames = 0;
public:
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
    bool atlasBuilding() const { return indexing; }
    QUrl localUrl() const { return browserUrl; }
    bool browserAvailable() const {
#ifdef HOME_DEVICE
        return false;
#else
        return !browserUrl.isEmpty();
#endif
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
        // An inherited environment must never select a Home.
        env.remove("CRUX_HOME_EXPECTED_PROFILE");
        if (!expectedProfile.isEmpty()) env.insert("CRUX_HOME_EXPECTED_PROFILE",expectedProfile);
        child.setProcessEnvironment(env);
        // Home has one local owner. Launch policy limits
        // the profile preference. Command text never selects its own access.
        const auto args=QCoreApplication::arguments();
        const QString access=args.contains("--ai-off") ? "off" :
                             args.contains("--gyro-files-read-only") ? "search" : "drafts";
#ifdef HOME_SERVICE
        const bool check=args.contains("--files-check") || args.contains("--home-files-check");
        requireProfile=!check;
        QStringList launchArgs{"--jitless",host,directory,access,check ? QString("check") : QString("home")};
#ifdef HOME_DROPBOX_APP_KEY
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
    Q_INVOKABLE bool send(QVariantMap request) {
        if (pending || child.state()==QProcess::NotRunning) return false;
        const auto op=request.value("op").toString();
        if (importing && op!="read" && op!="preview" && op!="edit") return false;
        const bool background=op=="inspect" || op=="migrate";
        if (background) request.insert("background",true);
        request.insert("windowed",true);
        auto data=QJsonDocument::fromVariant(request).toJson(QJsonDocument::Compact)+'\n';
        if (child.write(data)!=data.size()) return false;
#ifdef HOME_GARDEN_TRIAL
        if (op=="rename") ++renames;
#endif
        if (background) {
            importing=true;
            if (op=="migrate") migrationRevision=request.value("revision").toString();
        } else {
            pending=true;
            if(op=="checkCopies") migrationRevision=request.value("revision").toString();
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
    void navigationReply(QJsonObject packet);
    void revisionChanged();
    void browserChanged();
    void atlasBuildingChanged();
    void changed();
    void failed();
    void progress(int done, int total);
    void result(QVariantMap reply);
};
