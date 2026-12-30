#pragma once

#include "VisitPlayback.h"
#include "VisitMicrophone.h"
#include "VisitCamera.h"
#include "VisitEcho.h"
#include "TvCall.h"
#include "TvSession.h"
#include <QDateTime>
#include <QJsonObject>
#include <QJsonDocument>
#include <QJsonArray>
#include <QNetworkInterface>
#include <QObject>
#include <QRegularExpression>
#include <QUuid>
#include <functional>

// Expose status, comparison digits and a display surface. The attempt ID
// and child pipe stay private, including across cancel and immediate retry.
class VisitLinkSession final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QVariantMap gardens READ gardens NOTIFY gardensChanged)
    Q_PROPERTY(QString callSetup READ callSetup NOTIFY ringChanged)
    Q_PROPERTY(QString familyHost READ familyHost NOTIFY ringChanged)
    Q_PROPERTY(QString familyRelay READ familyRelay NOTIFY ringChanged)
    Q_PROPERTY(QString familyLookup READ familyLookup NOTIFY ringChanged)
    Q_PROPERTY(bool hasTrio READ hasTrio NOTIFY ringChanged)
    Q_PROPERTY(bool trioSelected READ trioSelected NOTIFY ringChanged)
    Q_PROPERTY(int groupSeat READ groupSeat NOTIFY ringChanged)
    Q_PROPERTY(bool listening READ listening NOTIFY ringChanged)
    Q_PROPERTY(bool invited READ invited NOTIFY ringChanged)
    Q_PROPERTY(int ringSeconds READ ringSeconds NOTIFY ringChanged)
    Q_PROPERTY(bool tvCalling READ tvCalling NOTIFY changed)
    Q_PROPERTY(bool directPending READ directPending NOTIFY changed)
    Q_PROPERTY(QString state READ state NOTIFY changed)
    Q_PROPERTY(QString code READ code NOTIFY changed)
    Q_PROPERTY(bool remembered READ remembered NOTIFY changed)
    Q_PROPERTY(QObject* player READ player CONSTANT)
    Q_PROPERTY(bool requested READ requested NOTIFY changed)
    Q_PROPERTY(QString micState READ micState NOTIFY changed)
    Q_PROPERTY(QString micDigits READ micDigits NOTIFY changed)
    Q_PROPERTY(QString cameraState READ cameraState NOTIFY changed)
    Q_PROPERTY(QString cameraDigits READ cameraDigits NOTIFY changed)
    Q_PROPERTY(QObject* preview READ preview CONSTANT)
    Q_PROPERTY(bool receiving READ receiving NOTIFY changed)
public:
    explicit VisitLinkSession(std::unique_ptr<VisitMicrophone> source=std::make_unique<VisitMicrophone>(),
                              std::unique_ptr<VisitCamera> lens=std::make_unique<VisitCamera>(),
                              std::unique_ptr<VisitPlayback::Audio> audio=nullptr,
                              int shortcutMs=30*60*1000, TvCall::ContactProgram contacts={},
                              TvCall::Launch helper=TvCall::launchHelper)
        : contactProgram(std::move(contacts)), launchHelper(std::move(helper)), mic(std::move(source)), output(std::move(audio)), camera(std::move(lens)) {
        shortcut.setSingleShot(true);
        shortcut.setTimerType(Qt::PreciseTimer);
        shortcut.setInterval(qBound(1,shortcutMs,30*60*1000));
        connect(&shortcut,&QTimer::timeout,this,&VisitLinkSession::changed);
        cameraExpiry.setSingleShot(true);
        cameraHeartbeat.setSingleShot(true);
        connect(&cameraExpiry,&QTimer::timeout,this,&VisitLinkSession::cancel);
        connect(&cameraHeartbeat,&QTimer::timeout,this,&VisitLinkSession::cancel);
        micExpiry.setSingleShot(true);
        heartbeat.setSingleShot(true);
        connect(&micExpiry,&QTimer::timeout,this,&VisitLinkSession::cancel);
        connect(&heartbeat,&QTimer::timeout,this,&VisitLinkSession::cancel);
        connect(mic.get(),&VisitMicrophone::unavailable,this,[this] {
            stopMic();
            QTimer::singleShot(0,this,[this,attempt=id] {
                if (id==attempt && micPhase=="live") failMic();
            });
        });
        connect(mic.get(),&VisitMicrophone::sample,this,[this](const QString &data) {
            if (!liveMic() || !post) return cancel();
            const auto voice=echo.filter(data);
            if (voice.isEmpty()) return failMic();
            if (!liveMic() || !post({{"id",id},{"action","voice"},{"data",voice}})) cancel();
        });
        connect(&output,&VisitPlayback::unavailable,this,[this] {
            stopMic();
            QTimer::singleShot(0,this,[this,attempt=id] {
                if (id==attempt && watching) cancel();
            });
        });
    }
    // FileSession checks the OS owner session and installed helper on each request.
    std::function<bool()> permitTV;
    bool tvCalling() const { return call.active() || bell.active(); }
    bool directPending() const { return bell.pending(); }
    Q_INVOKABLE void directAvailability(bool enabled,bool canPresent) {
        mayRing=enabled;
        bell.tick(canPresent);
    }
    Q_SIGNAL void directRing();
    Q_INVOKABLE bool canCallFromTV() const {
        return !tvCalling() && id.isEmpty() && permitTV && permitTV();
    }
    std::function<bool(QJsonObject)> postGardens;
    QVariantMap gardens() const { return gardenView; }
    Q_INVOKABLE void gardenAction(const QVariantMap &request) {
        const auto op=request.value("action").toString();
        static const QStringList allowed={"enable","disable","check","availability","relay","rename","silence","forget",
            "call-fallback","answer-fallback","call-direct","answer-direct","create-saved-trio","save-trio","call-group","call-group-relay","answer-group","answer-group-relay",
            "create-trio","create-relay-trio","join-trio","approve-trio","approve-relay-trio","create","join","confirm","cancel","call","answer","decline"};
        if (!allowed.contains(op) || !postGardens || !canCallFromTV()) return;
        const bool groupHost=op=="call-group" || op=="call-group-relay";
        const bool groupAnswer=op=="answer-group" || op=="answer-group-relay";
        const bool host=op=="call" || op=="call-fallback" || op=="call-direct" || groupHost;
        const bool answer=op=="answer" || op=="answer-fallback" || op=="answer-direct" || groupAnswer;
        const bool fallback=op=="call-fallback" || op=="answer-fallback";
        const bool offered=gardenView.value("relayOffered").toBool();
        if (op=="answer-fallback" && !offered) return;
        const bool viaRelay=op=="approve-relay-trio" || op=="call-group-relay" || op=="answer-group-relay";
        const bool trio=op=="approve-relay-trio" || op=="approve-trio";
        auto command=QJsonObject::fromVariantMap(request);
        command.remove("attempt");
        if (host || answer || trio) {
            if (setup.active() || listening() || invited() || !expectedCall.isEmpty()) return;
            const auto target=request.value("id").toString();
            if (target.isEmpty()) return;
            if (trio) {
                if (gardenView.value("state")!=(viaRelay ? "relayVerify" : "trioVerify") || gardenView.value("contactId")!=target ||
                    gardenView.value("safety")!=request.value("safety")) return;
            } else {
                bool found=false;
                for (const auto &item:gardenView.value("contacts").toList()) {
                    const auto contact=item.toMap();
                    if (contact.value("id")==target && contact.value("group").toBool()==(groupHost || groupAnswer))
                        found=true;
                }
                if (!found || !gardenView.value("enabled").toBool()) return;
                if (answer && !incomingAllowed) return;
                if (host) {
                    if (gardenView.value("state")!="idle") return;
                } else if (gardenView.value("state")!="incoming" || gardenView.value("contactId")!=target ||
                           gardenView.value("inviteId").toString().isEmpty() ||
                           gardenView.value("inviteId")!=request.value("inviteId") ||
                           (groupAnswer && gardenView.value("groupRelay").toBool()!=viaRelay)) return;
            }
            // The same TV or group may be rung again immediately after Back.
            // Keep this identifier on the private owner pipe, outside QML.
            expectedAttempt=QUuid::createUuid().toString(QUuid::Id128);
            command.insert("attempt",expectedAttempt);
            expectedCall=target;
            contactHost=host;
            temporaryGroup=trio || groupHost || groupAnswer;
            // Freeze the allowance for this attempt before any launch reply.
            temporaryRelay=temporaryGroup ? viaRelay :
                fallback || ((op=="call" || op=="answer") && gardenView.value("relay").toBool() && (host || offered));
        }
        if (op=="cancel" || op=="disable" || op=="decline") {
            if (!expectedAttempt.isEmpty()) command.insert("attempt",expectedAttempt);
            clearDecision();
        }
        if (!postGardens(command)) clearDecision();
    }
    void receiveGardens(const QJsonObject &packet) {
        if (packet.size()!=1) return;
        if (packet.value("view").isObject()) {
            const auto view=packet.value("view").toObject();
            QVariantMap next;
            for (const auto *key:{"state","enabled","available","relay","groupRelay","online","serviceCheck","code","safety","message","contactId","inviteId"})
                if (view.value(key).isBool() || view.value(key).isString()) next.insert(key,view.value(key).toVariant());
            if (next.value("state")=="invite" || next.value("state")=="trioInvite") {
                const auto kind=view.value("codeKind").toString();
                if (kind=="pair" || kind=="direct" || kind=="relay" || kind=="save")
                    next.insert("codeKind",kind);
                next.insert("codeUntil",view.value("codeUntil").toInteger());
            }
            next.insert("relayOffered",view.value("relayOffered").toBool());
            const int callerSeat=view.value("callerSeat").toInt();
            if (callerSeat>=1 && callerSeat<=3) next.insert("callerSeat",callerSeat);
            QVariantList contacts;
            bool canRing=false;
            for (const auto &row:view.value("contacts").toArray()) {
                const auto item=row.toObject();
                if (!item.value("id").toString().isEmpty() && item.value("id")==view.value("contactId") &&
                    !item.value("silenced").toBool()) canRing=true;
                contacts.append(QVariantMap{{"name",item.value("name").toString()},
                    {"id",item.value("id").toString()},{"avatar",item.value("avatar").toInt()},
                    {"group",item.value("group").toBool()},{"seat",item.value("seat").toInt()},{"silenced",item.value("silenced").toBool()}});
            }
            next.insert("contacts",contacts);
            if (!next.value("enabled").toBool() || !next.value("available").toBool() ||
                next.value("state")=="incoming" || next.value("state")=="calling" ||
                gardenView.value("contacts")!=contacts) {
                audience.clearSavedMissed();
            } else if (missedEligible && gardenView.value("state")=="incoming" && next.value("state")=="idle" &&
                       view.value("missed").toBool()) {
                audience.savedMissed();
            }
            // Simultaneous dials can change calling straight to incoming.
            // Retire the outgoing decision before QML offers Answer. Repeating
            // the same invitation must not unlock a second answer.
            const bool newRing=next.value("state")=="incoming" &&
                (gardenView.value("state")!="incoming" ||
                 gardenView.value("contactId")!=next.value("contactId") ||
                 gardenView.value("inviteId")!=next.value("inviteId"));
            // Recheck the live grant even if the chooser was hidden behind a
            // local call. A revoked ring cannot leave a hint on a later poll.
            incomingAllowed=next.value("state")=="incoming" && canRing &&
                view.value("enabled").toBool() && view.value("available").toBool() &&
                !view.value("inviteId").toString().isEmpty();
            missedEligible=incomingAllowed && (newRing ||
                (missedEligible && gardenView.value("contacts")==contacts));
            // An idle poll or connection check may already be in the pipe
            // when Call is pressed. It cannot finish a dial it hasn't seen.
            const bool refresh=contactHost && gardenView.value("state")=="idle" &&
                next.value("enabled").toBool() && gardenView.value("contacts")==contacts;
            if (newRing || (next.value("state")=="idle" && !refresh) || next.value("state")=="error")
                clearDecision();
            gardenView=next;
            emit gardensChanged();
            return;
        }
        if (!packet.value("launch").isObject() || !activeAttempt.isEmpty()) return;
        const auto launch=packet.value("launch").toObject();
        if (expectedAttempt.isEmpty() || launch.value("attempt")!=expectedAttempt) return;
        const auto attempt=std::exchange(expectedAttempt,QString());
        const auto target=std::exchange(expectedCall,QString());
        const auto profile=launch.value("profile").toObject();
        // A queued profile can arrive after wake, past the owner's deadline.
        if (launch.value("until").toInteger()>QDateTime::currentMSecsSinceEpoch() &&
            canCallFromTV() && !setup.active() && !listening() && !invited() &&
            gardenView.value("state")=="active" && !target.isEmpty() && gardenView.value("contactId")==target &&
            (temporaryGroup ? (launch.value("trio").toBool() && !launch.contains("host") &&
                               profile.contains("groupKeys") && profile.contains("pass")==temporaryRelay) :
                              (!launch.contains("trio") && !profile.contains("groupKeys") &&
                               launch.value("host").isBool() && launch.value("host").toBool()==contactHost)) &&
            gardenView.value("enabled").toBool() && !profile.isEmpty() &&
            (temporaryGroup || !profile.contains("pass") || temporaryRelay)) {
            contactInput=QJsonDocument(profile).toJson(QJsonDocument::Compact)+'\n';
            if (contactInput.size()<=4096) {
                audience.stop();
                activeAttempt=attempt;
                if (launchTV({temporaryGroup ? "--invited-trio" : contactHost ? "--contact-host" : "--contact-guest"})) return;
                activeAttempt.clear();
            }
            contactInput.fill(0);
            contactInput.clear();
        }
        if (postGardens) postGardens({{"action","finished"},{"attempt",attempt},{"ok",false}});
    }
    QString callSetup() const { return setup.value(); }
    Q_INVOKABLE bool checkCallSetup() {
        if (!canCallFromTV() || listening() || invited()) return false;
        audience.stop();
        return setup.check();
    }
    Q_INVOKABLE void closeCallSetup() { setup.stop(); }
    bool hasTrio() const { return audience.hasTrio(); }
    bool trioSelected() const { return audience.trioSelected(); }
    Q_INVOKABLE bool chooseTrio(bool enable) {
        return canCallFromTV() && !setup.active() && audience.chooseTrio(enable);
    }
    QString familyHost() const { return audience.current().family(); }
    QString familyRelay() const { return audience.current().relay(); }
    QString familyLookup() const { return audience.current().lookup(); }
    int groupSeat() const { return audience.current().groupSeat(); }
    bool listening() const { return audience.current().waiting(); }
    bool invited() const { return audience.current().pending(); }
    int ringSeconds() const { return audience.current().seconds(); }
    Q_INVOKABLE void checkFamily() {
        if (canCallFromTV() && !setup.active()) audience.inspect();
    }
    Q_INVOKABLE QString takeMissedInvitation() {
        if (!canCallFromTV() || setup.active() || listening() || invited()) return {};
        return audience.takeMissed();
    }
    Q_INVOKABLE void stopWaiting() { audience.stop(); }
    Q_INVOKABLE bool waitForCall(const QString &shown,const QString &endpoint) {
        return canCallFromTV() && !setup.active() && audience.current().listen(shown,endpoint);
    }
    Q_INVOKABLE bool answerCall(const QString &shown,const QString &endpoint) {
        if (!canCallFromTV() || setup.active()) return false;
        const auto args=audience.current().take(shown,endpoint);
        if (args.isEmpty()) return false;
        audience.stop();
        return launchTV(args);
    }
    Q_INVOKABLE bool callFromTV() {
        if (!canCallFromTV() || setup.active()) return false;
        const auto args=audience.outgoing();
        if (!args) return false;
        audience.stop();
        return launchTV(*args);
    }
private:
    TvCall::SetupCheck setup{[this]{ emit ringChanged(); }};
    TvCall::Audience audience{[this]{ emit ringChanged(); }};
    QVariantMap gardenView;
    bool incomingAllowed=false,missedEligible=false;
    QString expectedCall,expectedAttempt,activeAttempt;
    void clearDecision() {
        expectedCall.clear();
        expectedAttempt.clear();
    }
    const TvCall::ContactProgram contactProgram;
    const TvCall::Launch launchHelper;
    QByteArray contactInput;
    bool contactHost=false,temporaryGroup=false,temporaryRelay=false;
    bool mayRing=false;
    TvCall::Doorbell bell{[this] {
        return mayRing && !call.active() && id.isEmpty() && permitTV && permitTV() &&
               !setup.active() && !listening() && !invited() && expectedCall.isEmpty();
    },[this](bool opening) {
        emit changed();
        if (opening) emit directRing();
    },launchHelper};
    TvCall::Window call{[this]{ return canCallFromTV() && !setup.active(); },[this](bool ok) {
        bell.changed();
        const auto attempt=std::exchange(activeAttempt,QString());
        if (!attempt.isEmpty() && postGardens)
            postGardens({{"action","finished"},{"attempt",attempt},{"ok",ok}});
        emit changed();
        emit tvCallFinished(ok,call.wantsSetupReview() ? 43 : call.startupFailure());
    },[this](QProcess &child,const QStringList &args) {
        if (!activeAttempt.isEmpty()) TvCall::launchContact(contactProgram,child,contactHost,contactInput,temporaryGroup);
        else launchHelper(child,args);
    }};
    bool launchTV(const QStringList &args) {
        if (!contactProgram.available() || !bell.stop() || !call.open(args)) return false;
        emit changed();
        return true;
    }
public:
    // A typing aid only. Do not discover peers, persist a previous address
    // or infer the destination. Fall back to manual entry when ambiguous.
    static QString commonPrefix(const QList<QNetworkAddressEntry> &entries) {
        QString prefix;
        for (const auto &entry:entries) {
            const auto ip=entry.ip();
            if (ip.protocol()!=QAbstractSocket::IPv4Protocol || !ip.isPrivateUse()) continue;
            if (entry.prefixLength()!=24) return {};
            const auto address=ip.toString();
            const auto candidate=address.left(address.lastIndexOf('.')+1);
            if (!prefix.isEmpty() && candidate!=prefix) return {};
            prefix=candidate;
        }
        return prefix;
    }
    Q_INVOKABLE QString addressPrefix() const {
        QList<QNetworkAddressEntry> entries;
        const auto networks=QNetworkInterface::allInterfaces();
        for (const auto &net:networks) {
            if (net.type()!=QNetworkInterface::Ethernet && net.type()!=QNetworkInterface::Wifi) continue;
            if (net.flags().testFlag(QNetworkInterface::IsUp) && net.flags().testFlag(QNetworkInterface::IsRunning))
                entries.append(net.addressEntries());
        }
        return commonPrefix(entries);
    }
    QObject* preview() { return &local; }
    QString cameraState() const { return cameraPhase; }
    QString cameraDigits() const { return cameraCode; }
    // Only native, validated display transitions reach this method. A
    // request can become a call once. Audio cannot upgrade on this link.
    void displayChanged(const QString &stage) {
        if (!linked()) return;
        // Group playback carries the other households. Turning off this
        // household's camera never changes what the TV can receive.
        if (stage=="waitingGroup" && (controls==Pending || controls==WaitingGroup)) {
            controls=WaitingGroup;
            return;
        }
        if (controls==WaitingGroup) {
            if (controlsFor(stage)!=Group) return cancel();
            controls=Group;
            groupVideo=videoGroup(stage);
        }
        if ((controls==Group)!=groupStage(stage)) return cancel();
        if (controls==Group) {
            computerMuted=mutedGroup(stage);
            // Switching off the computer camera preserves a live TV mic.
            // If the computer mic returns, stop capture immediately.
            if (micPhase=="live" && !computerMuted && stage!="groupSwitching") return cancel();
            // A mic transition can keep an existing picture. Once the
            // household switches to audio, no late poll can reopen video.
            groupMutingVideo=stage=="groupMutingVideo";
            if (!groupMutingVideo && !videoGroup(stage)) {
                groupVideo=false;
                stopCamera();
            }
            return;
        }
        if (controls==Pending && stage=="waitingControls") controls=Waiting;
        else if (controls==Waiting) controls=controlsFor(stage);
        else if (controls==Video && stage!="mutingVideo" && controlsFor(stage)!=Video) {
            controls=Audio;
            stopCamera();
        }
    }
    Q_INVOKABLE void requestCamera() {
        if (!linked() || !watching || !started || !videoCall() || groupMutingVideo || !cameraPhase.isEmpty() ||
            (!micPhase.isEmpty() && micPhase!="live") || !post) return;
        if (!recent() || !post({{"id",id},{"action","requestCamera"}})) return cancel();
        cameraPhase="waiting";
        cameraExpiry.start(45000);
        cameraRequestedAt=QDateTime::currentMSecsSinceEpoch();
        emit changed();
    }
    // A verified request authorizes a private preview only. The camera
    // cannot send until another local choice after seeing the framing.
    Q_INVOKABLE void previewCamera() {
        if (!linked() || !videoCall() || groupMutingVideo || cameraPhase!="compare" || cameraCode.isEmpty()) return;
        if (!cameraChoice() || !recent() || !local.sink()) return cancel();
        cameraCode.clear();
        cameraPhase="preview";
        auto frame=[this,attempt=id](const QByteArray &bytes) {
            if (id!=attempt || !camera->active()) return;
            if (!linked() || !videoCall() || !recent() || !cameraHeartbeat.isActive()) return cancel();
            const auto data=QString::fromLatin1(bytes.toBase64());
            if (cameraPhase=="preview") {
                if (!cameraChoice()) return cancel();
                local.receive({{"video",data}});
            } else if (cameraPhase!="live" || !post || !post({{"id",id},{"action","camera"},{"data",data}})) {
                cancel();
            }
        };
        auto failed=[this,attempt=id] {
            if (id==attempt) failCamera();
        };
        if (!camera->start(frame,failed)) return failCamera();
        if (!cameraChoice() || !recent()) return cancel();
        cameraHeartbeat.start(1000);
        emit changed();
    }
    Q_INVOKABLE void shareCamera() {
        if (!linked() || !videoCall() || groupMutingVideo || cameraPhase!="preview" || !local.active()) return;
        if (!cameraChoice() || !recent() || !cameraHeartbeat.isActive() || !camera->active()) return cancel();
        camera->discardPreview();
        cameraExpiry.stop();
        cameraPhase="live";
        local.reset();
        emit changed();
    }
    Q_INVOKABLE void stopCamera() {
        if (cameraPhase.isEmpty() || cameraPhase=="stopped") return;
        clearCamera();
        cameraPhase="stopped";
        emit changed();
    }
    QString micState() const { return micPhase; }
    QString micDigits() const { return comparison; }
    Q_INVOKABLE void requestMic() {
        if (!linked() || !watching || !started || !playableCall() || !micPhase.isEmpty() ||
            (!cameraPhase.isEmpty() && cameraPhase!="live" && !(controls==Group && cameraPhase=="stopped")) || !post) return;
        if (!recent() || !post({{"id",id},{"action","requestMic"}})) return cancel();
        micPhase="waiting";
        micExpiry.start(45000);
        requestedAt=QDateTime::currentMSecsSinceEpoch();
        emit changed();
    }
    // Only an explicit local action after comparing both screens can
    // start capture. Neither a network reply nor a poll can open a device.
    Q_INVOKABLE void confirmMic() {
        if (!linked() || !playableCall() || micPhase!="compare" || comparison.isEmpty()) return;
        // The owner's comparison can arrive before the muted poll.
        // Require a fresh local press once both have arrived.
        if (controls==Group && !computerMuted) return;
        if (!validChoice() || !recent()) return cancel();
        if (!mic->start()) return failMic();
        if (!validChoice() || !recent()) return cancel();
        micExpiry.stop();
        comparison.clear();
        micPhase="live";
        heartbeat.start(1000);
        echo.reset();
        output.played=[this,attempt=id](const QByteArray &pcm) {
            if (id==attempt && liveMic()) echo.played(pcm);
        };
        output.stopped=[this] { echo.reset(); };
        emit changed();
    }
    Q_INVOKABLE void silence() {
        stopMic();
        if (micPhase.isEmpty()) return;
        comparison.clear();
        micPhase="stopped";
        emit changed();
    }
    QObject* player() { return &output; }
    bool requested() const { return watching; }
    bool receiving() const { return started; }
    Q_INVOKABLE void watch() {
        if (!linked() || !playableCall() || watching || !post) return;
        if (!post({{"id",id},{"action","watch"}})) return cancel();
        watching=true;
        emit changed();
    }
    std::function<bool(QJsonObject)> post;
    QString state() const { return phase; }
    QString code() const { return digits; }
    bool linked() const { return phase=="ready"; }
    bool awaitingApproval() const {
        return phase=="compare" || phase=="remembered" || phase=="returning";
    }
    // Only the child knows the address and one-use credential. Bound the
    // shortcut locally too, including a wake before the timer can run.
    bool remembered() const {
        const auto elapsed=QDateTime::currentMSecsSinceEpoch()-rememberedAt;
        return shortcut.isActive() && elapsed>=0 && elapsed<shortcut.interval();
    }
    void reset() {
        setup.stop();
        audience.stop();
        call.stop();
        gardenView.clear();
        incomingAllowed=missedEligible=false;
        clearDecision();
        emit gardensChanged();
        // Child exit invalidates even an unused shortcut.
        shortcut.stop();
        finish("idle");
    }
    Q_INVOKABLE void start(const QString &address) { begin("start",address); }
    Q_INVOKABLE void pair(const QString &address) { begin("pair",address); }
    Q_INVOKABLE void resume() {
        if (!id.isEmpty()) return;
        const bool valid=remembered();
        shortcut.stop();
        if (!valid || !post) return finish("failed");
        begin("resume",{});
    }
    Q_INVOKABLE void forget() {
        if (!id.isEmpty() || !shortcut.isActive()) return;
        shortcut.stop();
        if (post) post({{"id",QUuid::createUuid().toString(QUuid::Id128)},{"action","forget"}});
        emit changed();
    }
    Q_INVOKABLE void cancel() {
        call.stop();
        if (!id.isEmpty() && post) post({{"id",id},{"action","cancel"}});
        finish("idle");
    }
private:
    QTimer shortcut;
    qint64 rememberedAt=0;
    QString attempt;
    void begin(const QString &action,const QString &address) {
        if (tvCalling() || !id.isEmpty() || !post || address.size()>21) return;
        setup.stop();
        audience.stop();
        id=QUuid::createUuid().toString(QUuid::Id128);
        attempt=action;
        phase="connecting";
        QJsonObject packet{{"id",id},{"action",action}};
        if (action!="resume") packet.insert("address",address);
        if (!post(packet)) return finish("failed");
        emit changed();
    }
    bool liveMic() const {
        return linked() && micPhase=="live" && mic->active() && heartbeat.isActive() && recent();
    }
    void stopMic() {
        output.played={};
        output.stopped={};
        mic->stop();
        micExpiry.stop();
        heartbeat.stop();
        echo.reset();
    }
    void finish(const QString &next) {
        stopMic();
        clearCamera();
        controls=Pending;
        groupVideo=groupMutingVideo=false;
        computerMuted=false;
        micPhase.clear();
        comparison.clear();
        lastFrame=0;
        watching=started=false;
        output.reset();
        id.clear();
        digits.clear();
        attempt.clear();
        phase=next;
        emit changed();
    }
public:
    void receive(const QJsonObject &packet,bool display,const QString &stage={}) {
        if (id.isEmpty() || packet.value("id").toString()!=id) return;
        if (linked() && !stage.isEmpty() && (controls==Group)!=groupStage(stage)) return cancel();
        const auto next=packet.value("state").toString();
        if (next=="compareCamera") {
            const auto value=packet.value("code").toString();
            static const QRegularExpression digitsOnly("^[0-9]{8}$");
            if (!linked() || !watching || !display || !videoCall() || cameraPhase!="waiting" ||
                !cameraChoice() || packet.size()!=3 || value.size()!=8 || !digitsOnly.match(value).hasMatch())
                return cancel();
            cameraCode=value;
            cameraPhase="compare";
            emit changed();
            return;
        }
        if (next=="compareMic") {
            const auto value=packet.value("code").toString();
            static const QRegularExpression digitsOnly("^[0-9]{8}$");
            if (!linked() || !watching || !display || !playableCall() || micPhase!="waiting" || !validChoice() ||
                packet.size()!=3 || value.size()!=8 || !digitsOnly.match(value).hasMatch()) return cancel();
            comparison=value;
            micPhase="compare";
            emit changed();
            return;
        }
        if (next=="media") {
            if (!linked() || !watching || !display || packet.size()!=4) return cancel();
            // The timestamp is added by the TV service on this machine.
            // Never replay buffered sound or pictures after a suspended UI.
            const qint64 stamp=packet.value("received").toInteger();
            const auto now=QDateTime::currentMSecsSinceEpoch();
            if (stamp>now || stamp<now-300) return cancel();
            for (const auto &kind: {"audio","video","clear"}) {
                if (!packet.contains(kind)) continue;
                if (packet.contains("audio") || packet.contains("video")) lastFrame=stamp;
                if (packet.contains("audio")) {
                    if (micPhase=="live") heartbeat.start(1000);
                    if (camera->active()) cameraHeartbeat.start(1000);
                }
                if (!started) { started=true; emit changed(); }
                output.receive({{kind,packet.value(kind)}});
                return;
            }
            return cancel();
        }
        if (next=="idle" || next=="failed") return finish(next);
        if (phase=="connecting" && attempt!="resume" && next=="compare" && packet.size()==3) {
            const auto value=packet.value("code").toString();
            static const QRegularExpression format("^[0-9]{8}$");
            if (value.size()!=8 || !format.match(value).hasMatch()) return cancel();
            digits=value;
        } else if (phase=="compare" && attempt=="pair" && next=="remembered" && packet.size()==2) {
            digits.clear();
            rememberedAt=QDateTime::currentMSecsSinceEpoch();
            shortcut.start();
        } else if (phase=="connecting" && attempt=="resume" && next=="returning" && packet.size()==2) {
            digits.clear();
        } else if (awaitingApproval() && next=="ready" && display && packet.size()==2) {
            controls=controlsFor(stage);
            groupVideo=videoGroup(stage);
            computerMuted=mutedGroup(stage);
            digits.clear();
        } else return cancel();
        phase=next;
        emit changed();
    }
signals:
    void gardensChanged();
    void ringChanged();
    void tvCallFinished(bool ok,int result);
    void changed();
private:
    enum Controls { Pending, Waiting, WaitingGroup, Audio, Video, Group };
    bool playableCall() const { return controls==Audio || controls==Video || controls==Group; }
    bool videoCall() const { return controls==Video || (controls==Group && groupVideo); }
    static bool videoGroup(const QString &stage) { return stage=="groupLiveVideo" || stage=="groupMutedVideo"; }
    static bool mutedGroup(const QString &stage) { return stage=="groupMuted" || stage=="groupMutedVideo"; }
    static bool groupStage(const QString &stage) {
        return controlsFor(stage)==Group || stage=="groupMuting" ||
               stage=="groupMutingVideo" || stage=="groupSwitching";
    }
    static Controls controlsFor(const QString &stage) {
        if (stage=="groupLive" || stage=="groupMuted" || videoGroup(stage))
            return Group;
        if (stage=="liveVideo" || stage=="mutedVideo") return Video;
        if (stage=="live" || stage=="muted") return Audio;
        if (stage=="waitingControls") return Waiting;
        return Pending;
    }
    void clearCamera() {
        camera->stop();
        cameraExpiry.stop();
        cameraHeartbeat.stop();
        cameraCode.clear();
        cameraPhase.clear();
        local.reset();
    }
    void failCamera() {
        if (!id.isEmpty() && post) post({{"id",id},{"action","cancel"}});
        finish("cameraUnavailable");
    }
    bool cameraChoice() const {
        const auto elapsed=QDateTime::currentMSecsSinceEpoch()-cameraRequestedAt;
        return cameraExpiry.isActive() && elapsed>=0 && elapsed<45000;
    }
    void failMic() {
        // Drop this grant and keep the reason visible in the closed
        // panel. A retry always begins with a new address and digits.
        if (!id.isEmpty() && post) post({{"id",id},{"action","cancel"}});
        finish("micUnavailable");
    }
    bool recent() const {
        const auto elapsed=QDateTime::currentMSecsSinceEpoch()-lastFrame;
        return elapsed>=0 && elapsed<1000;
    }
    bool validChoice() const {
        const auto elapsed=QDateTime::currentMSecsSinceEpoch()-requestedAt;
        return micExpiry.isActive() && elapsed>=0 && elapsed<45000;
    }
    QString micPhase,comparison;
    qint64 requestedAt=0,lastFrame=0;
    QTimer micExpiry,heartbeat;
    std::unique_ptr<VisitMicrophone> mic;
    VisitEcho echo;
    VisitPlayback output,local;
    Controls controls=Pending;
    bool computerMuted=false;
    bool groupVideo=false,groupMutingVideo=false;
    QString cameraPhase,cameraCode;
    qint64 cameraRequestedAt=0;
    QTimer cameraExpiry,cameraHeartbeat;
    std::unique_ptr<VisitCamera> camera;
    bool watching=false,started=false;
    QString id, digits, phase="idle";
};
