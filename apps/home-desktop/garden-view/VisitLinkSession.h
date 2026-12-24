#pragma once

#include "VisitPlayback.h"
#include "VisitMicrophone.h"
#include <QDateTime>
#include <QJsonObject>
#include <QObject>
#include <QRegularExpression>
#include <QUuid>
#include <functional>

// Expose status, comparison digits and a display surface. The attempt ID
// and child pipe stay private, including across cancel and immediate retry.
class VisitLinkSession final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString state READ state NOTIFY changed)
    Q_PROPERTY(QString code READ code NOTIFY changed)
    Q_PROPERTY(QObject* player READ player CONSTANT)
    Q_PROPERTY(bool requested READ requested NOTIFY changed)
    Q_PROPERTY(QString micState READ micState NOTIFY changed)
    Q_PROPERTY(QString micDigits READ micDigits NOTIFY changed)
    Q_PROPERTY(bool receiving READ receiving NOTIFY changed)
public:
    explicit VisitLinkSession(std::unique_ptr<VisitMicrophone> source=std::make_unique<VisitMicrophone>())
        : mic(std::move(source)) {
        micExpiry.setSingleShot(true);
        heartbeat.setSingleShot(true);
        connect(&micExpiry,&QTimer::timeout,this,&VisitLinkSession::cancel);
        connect(&heartbeat,&QTimer::timeout,this,&VisitLinkSession::cancel);
        connect(mic.get(),&VisitMicrophone::unavailable,this,[this] {
            QTimer::singleShot(0,this,[this,attempt=id] {
                if (id==attempt && micPhase=="live") failMic();
            });
        });
        connect(mic.get(),&VisitMicrophone::sample,this,[this](const QString &data) {
            if (!linked() || micPhase!="live" || !heartbeat.isActive() ||
                !recent() || !post || !post({{"id",id},{"action","voice"},{"data",data}}))
                cancel();
        });
        connect(&output,&VisitPlayback::unavailable,this,[this] {
            QTimer::singleShot(0,this,[this,attempt=id] {
                if (id==attempt && watching) cancel();
            });
        });
    }
    QString micState() const { return micPhase; }
    QString micDigits() const { return comparison; }
    Q_INVOKABLE void requestMic() {
        if (!linked() || !watching || !started || !micPhase.isEmpty() || !post) return;
        if (!recent() || !post({{"id",id},{"action","requestMic"}})) return cancel();
        micPhase="waiting";
        micExpiry.start(45000);
        requestedAt=QDateTime::currentMSecsSinceEpoch();
        emit changed();
    }
    // Only an explicit local action after comparing both screens can
    // start capture. Neither a network reply nor a poll can open a device.
    Q_INVOKABLE void confirmMic() {
        if (!linked() || micPhase!="compare" || comparison.isEmpty()) return;
        if (!validChoice() || !recent()) return cancel();
        if (!mic->start()) return failMic();
        if (!validChoice() || !recent()) return cancel();
        micExpiry.stop();
        comparison.clear();
        micPhase="live";
        heartbeat.start(1000);
        emit changed();
    }
    Q_INVOKABLE void silence() {
        mic->stop();
        micExpiry.stop();
        heartbeat.stop();
        if (micPhase.isEmpty()) return;
        comparison.clear();
        micPhase="stopped";
        emit changed();
    }
    QObject* player() { return &output; }
    bool requested() const { return watching; }
    bool receiving() const { return started; }
    Q_INVOKABLE void watch() {
        if (!linked() || watching || !post) return;
        if (!post({{"id",id},{"action","watch"}})) return cancel();
        watching=true;
        emit changed();
    }
    std::function<bool(QJsonObject)> post;
    QString state() const { return phase; }
    QString code() const { return digits; }
    bool linked() const { return phase=="ready"; }
    void reset(QString next="idle") {
        mic->stop();
        micExpiry.stop();
        heartbeat.stop();
        micPhase.clear();
        comparison.clear();
        lastFrame=0;
        watching=started=false;
        output.reset();
        id.clear();
        digits.clear();
        phase=next;
        emit changed();
    }
    Q_INVOKABLE void start(const QString &address) {
        if (!id.isEmpty() || !post || address.size()>21) return;
        id=QUuid::createUuid().toString(QUuid::Id128);
        phase="connecting";
        if (!post({{"id",id},{"address",address},{"action","start"}})) return reset("failed");
        emit changed();
    }
    Q_INVOKABLE void cancel() {
        if (!id.isEmpty() && post) post({{"id",id},{"action","cancel"}});
        reset();
    }
    void receive(const QJsonObject &packet,bool display) {
        if (id.isEmpty() || packet.value("id").toString()!=id) return;
        const auto next=packet.value("state").toString();
        if (next=="compareMic") {
            const auto value=packet.value("code").toString();
            static const QRegularExpression digitsOnly("^[0-9]{8}$");
            if (!linked() || !watching || !display || micPhase!="waiting" || !validChoice() ||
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
                if (micPhase=="live" && packet.contains("audio")) heartbeat.start(1000);
                if (!started) { started=true; emit changed(); }
                output.receive({{kind,packet.value(kind)}});
                return;
            }
            return cancel();
        }
        if (next=="idle" || next=="failed") return reset(next);
        if (phase=="connecting" && next=="compare") {
            const auto value=packet.value("code").toString();
            static const QRegularExpression format("^[0-9]{8}$");
            if (value.size()!=8 || !format.match(value).hasMatch()) return cancel();
            digits=value;
        } else if (phase=="compare" && next=="ready" && display) {
            digits.clear();
        } else return cancel();
        phase=next;
        emit changed();
    }
signals:
    void changed();
private:
    void failMic() {
        // Drop this grant and keep the reason visible in the closed
        // panel. A retry always begins with a new address and digits.
        if (!id.isEmpty() && post) post({{"id",id},{"action","cancel"}});
        reset("micUnavailable");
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
    VisitPlayback output;
    bool watching=false,started=false;
    QString id, digits, phase="idle";
};
