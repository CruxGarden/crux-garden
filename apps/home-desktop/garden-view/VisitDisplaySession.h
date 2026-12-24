#pragma once

#include <QDateTime>
#include <QElapsedTimer>
#include <QJsonObject>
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
            if (packet.size()!=3 || (next!="prepared" && next!="waiting")) return;
            if (available()) {
                if (id!=key) emit command({{"key",id},{"action","leave"}});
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
        if (!(pending=="poll" && (next==phase || (phase=="waiting" && next=="request"))) &&
            !(pending=="ring" && next=="asking") &&
            !(pending=="ask" && next=="review")) return;

        const bool notify=busy() || phase!=next;
        phase=next;
        pending.clear();
        if (!queued.isEmpty()) {
            const auto action=queued;
            queued.clear();
            send(action);
            return;
        }
        schedulePoll();
        if (notify) emit changed();
    }

    Q_INVOKABLE void act(const QString &action) {
        if (busy() || !((phase=="prepared" && action=="ring") ||
                       (phase=="request" && (action=="ask" || action=="decline")))) return;
        if (expired()) return leave();
        // A background poll must never eat the first press or let a second
        // press race it. Only send after the poll confirms the same stage.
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
        timer.stop();
        phase="closed";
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
