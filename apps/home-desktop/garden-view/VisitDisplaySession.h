#pragma once

#include <QCryptographicHash>
#include <QDateTime>
#include <QElapsedTimer>
#include <QJsonObject>
#include <QList>
#include <QObject>
#include <QRegularExpression>
#include <QTimer>

class VisitDisplaySession;

// Only this object is a QML context property. Even signal arguments are
// observable from QML, so keep command() on the native session.
class VisitDisplayControls final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString stage READ stage NOTIFY changed)
    Q_PROPERTY(bool busy READ busy NOTIFY changed)
    Q_PROPERTY(bool available READ available NOTIFY changed)
public:
    explicit VisitDisplayControls(VisitDisplaySession *owner): session(owner) {}
    QString stage() const;
    bool busy() const;
    bool available() const;
    Q_INVOKABLE void act(const QString &action);
    Q_INVOKABLE void leave();
signals:
    void changed();
private:
    VisitDisplaySession *const session;
};

class VisitDisplaySession final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString stage READ stage NOTIFY changed)
    Q_PROPERTY(bool busy READ busy NOTIFY changed)
    Q_PROPERTY(bool available READ available NOTIFY changed)
public:
    explicit VisitDisplaySession(QObject *parent=nullptr): QObject(parent), display(this) {
        connect(this,&VisitDisplaySession::changed,&display,&VisitDisplayControls::changed);
        timer.setSingleShot(true);
        timer.setTimerType(Qt::PreciseTimer);
        connect(&timer,&QTimer::timeout,this,[this] {
            if (!available()) return;
            if (!pending.isEmpty() || expired()) leave();
            else send("poll");
        });
    }

    QObject *controls() { return &display; }
    QString stage() const { return phase; }
    bool available() const { return !key.isEmpty(); }
    bool busy() const { return !queued.isEmpty() || (!pending.isEmpty() && pending!="poll"); }

    void receive(const QJsonObject &packet) {
        const auto id=packet.value("key").toString();
        const auto next=packet.value("stage").toString();
        static const QRegularExpression format("^[a-f0-9]{32}$");
        if (id.size()!=32 || !format.match(id).hasMatch()) return;
        if (packet.value("offer").toBool()) {
            if (packet.size()!=3 || (next!="prepared" && next!="groupReady" && next!="waiting" &&
                                     next!="chooseCall" && !incoming(next) &&
                                     !callStage(next) && !groupStage(next))) return;
            if (id==key || retired.contains(fingerprint(id))) return;
            if (available()) {
                retire(id);
                emit command({{"key",id},{"action","leave"}});
                return;
            }
            key=id;
            phase=next;
            schedulePoll();
            emit changed();
            return;
        }
        if (packet.size()!=2 || id!=key) return;
        if (next=="closed") return reset();
        if (pending.isEmpty()) return;
        if (expired()) return leave();
        if (!validReply(next)) return;

        const bool stageChanged=phase!=next;
        const bool notify=busy() || stageChanged;
        // Keep the reviewed media limit across repeated waiting polls.
        if (stageChanged) waitingForVideo=(next=="waitingControls" || next=="waitingGroup") && phase=="reviewVideo";
        phase=next;
        pending.clear();
        if (!queued.isEmpty()) {
            const auto action=queued;
            queued.clear();
            if (canAct(action)) {
                send(action);
                if (stageChanged && busy()) emit changed();
                return;
            }
        }
        schedulePoll();
        if (notify) emit changed();
    }

    Q_INVOKABLE void act(const QString &action) {
        if (busy() || !canAct(action)) return;
        if (expired()) return leave();
        // A background poll must never eat the first press or let a second
        // press race it. Recheck the action against the returned stage.
        if (pending=="poll") queued=action;
        else send(action);
        if (busy()) emit changed();
    }

    Q_INVOKABLE void leave() { finish(true); }
    void reset() { finish(false); }

signals:
    void changed();
    void command(const QJsonObject &packet);

private:
    static constexpr int pollMs=750, replyMs=5000;
    VisitDisplayControls display;
    QTimer timer;
    QElapsedTimer elapsed;
    qint64 until=0;
    QString key,phase="closed",pending,queued;
    bool waitingForVideo=false;
    QList<QByteArray> retired;

    // Ignore delayed duplicate offers without keeping old grant credentials.
    static QByteArray fingerprint(const QString &id) {
        return QCryptographicHash::hash(id.toLatin1(),QCryptographicHash::Sha256);
    }
    void retire(const QString &id) {
        if (retired.size()>=32) retired.removeFirst();
        retired.append(fingerprint(id));
    }

    static bool audioStage(const QString &value) { return value=="live" || value=="muted"; }
    static bool videoStage(const QString &value) { return value=="liveVideo" || value=="mutedVideo"; }
    static bool callStage(const QString &value) { return audioStage(value) || videoStage(value); }
    static bool groupAudio(const QString &value) { return value=="groupLive" || value=="groupMuted"; }
    static bool groupVideo(const QString &value) { return value=="groupLiveVideo" || value=="groupMutedVideo"; }
    static bool groupStage(const QString &value) { return groupAudio(value) || groupVideo(value); }
    static bool incoming(const QString &value) {
        return value=="incomingAudio" || value=="incomingVideo" || value=="incomingBoth";
    }

    bool canAct(const QString &action) const {
        if (groupStage(phase))
            return (action=="mute" && (phase=="groupLive" || phase=="groupLiveVideo")) ||
                   (action=="audio" && groupVideo(phase));
        if (incoming(phase))
            return action=="declineCall" ||
                   (action=="requestAudio" && phase!="incomingVideo") ||
                   (action=="requestVideo" && phase!="incomingAudio");
        return ((phase=="prepared" || phase=="groupReady") && action=="ring") ||
               (phase=="request" && (action=="ask" || action=="decline")) ||
               (phase=="chooseCall" && (action=="requestAudio" || action=="requestVideo")) ||
               ((phase=="live" || phase=="liveVideo") && action=="mute") ||
               (videoStage(phase) && action=="audio") ||
               (callStage(phase) && action=="end");
    }

    bool validReply(const QString &next) const {
        if (pending=="poll") {
            if (next==phase) return true;
            // The owner can unmute privately. Turning off this participant's
            // camera is permanent, including while a mute is in flight.
            if (groupVideo(phase)) return groupStage(next);
            if (phase=="groupMutingVideo") return next=="groupMuting" || groupStage(next);
            if (groupAudio(phase) || phase=="groupMuting" || phase=="groupSwitching") return groupAudio(next);
            // Accepting a visit and allowing a call request are separate decisions.
            if (phase=="asking" || phase=="review") return next=="waitingCall";
            if (phase=="groupAsked") return next=="waitingGroupCall";
            if (phase=="waitingCall" || phase=="waitingGroupCall") return next=="chooseCall";
            // Request approval alone never permits a live call action.
            if (phase=="reviewAudio" || phase=="reviewVideo") return next=="waitingControls" || next=="waitingGroup";
            if (phase=="waitingGroup") return groupAudio(next) || (waitingForVideo && groupVideo(next));
            if (phase=="waitingControls") return audioStage(next) || (waitingForVideo && videoStage(next));
            // The owner may toggle mute while switching to audio. Once the
            // switch is acknowledged, this grant can never return to video.
            if (videoStage(phase)) return callStage(next);
            // A private unmute may follow an acknowledged mute before the
            // next poll. Show the actual mic state without replaying a press.
            if (audioStage(phase) || phase=="switching" || phase=="muting") return audioStage(next);
            if (phase=="mutingVideo") return next=="muting" || callStage(next);
            return phase=="waiting" && next=="request";
        }
        if (groupStage(phase)) {
            if (pending=="mute")
                return next=="groupMuting" || next=="groupMuted" ||
                       (phase=="groupLiveVideo" && (next=="groupMutingVideo" || next=="groupMutedVideo"));
            return pending=="audio" && (next=="groupSwitching" || groupAudio(next));
        }
        if (pending=="mute")
            return next=="muting" || next=="muted" ||
                   (phase=="liveVideo" && (next=="mutingVideo" || next=="mutedVideo"));
        return (pending=="ring" && next==(phase=="groupReady" ? "groupAsked" : "asking")) ||
               (pending=="ask" && next=="review") ||
               (pending=="requestAudio" && next=="reviewAudio") ||
               (pending=="requestVideo" && next=="reviewVideo") ||
               (pending=="declineCall" && next=="decliningCall") ||
               (pending=="audio" && (next=="switching" || audioStage(next))) ||
               (pending=="end" && next=="ending");
    }

    // Reject a late reply even if it arrives before the timeout event on wake.
    bool expired() const {
        const int limit=pending.isEmpty() ? pollMs+replyMs : replyMs;
        return elapsed.elapsed()>=limit || QDateTime::currentMSecsSinceEpoch()>=until;
    }

    void schedulePoll() {
        elapsed.start();
        until=QDateTime::currentMSecsSinceEpoch()+pollMs+replyMs;
        timer.start(pollMs);
    }

    void send(const QString &action) {
        pending=action;
        elapsed.start();
        until=QDateTime::currentMSecsSinceEpoch()+replyMs;
        timer.start(replyMs);
        emit command({{"key",key},{"action",action}});
    }

    void finish(bool release) {
        if (!available()) return;
        const auto id=key;
        retire(id);
        timer.stop();
        phase="closed";
        waitingForVideo=false;
        key.clear();
        queued.clear();
        pending.clear();
        // Cancellation is terminal, including while a poll is unanswered.
        if (release) emit command({{"key",id},{"action","leave"}});
        emit changed();
    }
};

inline QString VisitDisplayControls::stage() const { return session->stage(); }
inline bool VisitDisplayControls::busy() const { return session->busy(); }
inline bool VisitDisplayControls::available() const { return session->available(); }
inline void VisitDisplayControls::act(const QString &action) { session->act(action); }
inline void VisitDisplayControls::leave() { session->leave(); }
