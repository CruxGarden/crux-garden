#pragma once

#include <QJsonObject>
#include <QObject>
#include <QRegularExpression>
#include <QUuid>
#include <functional>

// Expose just setup status and the comparison digits. The attempt ID
// and child pipe stay private, including across cancel and immediate retry.
class VisitLinkSession final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString state READ state NOTIFY changed)
    Q_PROPERTY(QString code READ code NOTIFY changed)
public:
    std::function<bool(QJsonObject)> post;
    QString state() const { return phase; }
    QString code() const { return digits; }
    bool linked() const { return phase=="ready"; }
    void reset(QString next="idle") {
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
    QString id, digits, phase="idle";
};
