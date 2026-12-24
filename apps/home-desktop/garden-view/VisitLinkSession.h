#pragma once

#include "VisitPlayback.h"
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
    Q_PROPERTY(bool receiving READ receiving NOTIFY changed)
public:
    VisitLinkSession() {
        connect(&output,&VisitPlayback::unavailable,this,[this] {
            QTimer::singleShot(0,this,[this,attempt=id] {
                if (id==attempt && watching) cancel();
            });
        });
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
        if (next=="media") {
            if (!linked() || !watching || !display || packet.size()!=4) return cancel();
            // The timestamp is added by the TV service on this machine.
            // Never replay buffered sound or pictures after a suspended UI.
            const qint64 stamp=packet.value("received").toInteger();
            const auto now=QDateTime::currentMSecsSinceEpoch();
            if (stamp>now || stamp<now-300) return cancel();
            for (const auto &kind: {"audio","video","clear"}) {
                if (!packet.contains(kind)) continue;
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
    VisitPlayback output;
    bool watching=false,started=false;
    QString id, digits, phase="idle";
};
