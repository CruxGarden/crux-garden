#pragma once
#include <QObject>
#include <QJsonArray>

// One-session permission. No timers, permissions or application data are
// persisted by Home outside the owner. Only macOS gets anonymous deadlines.
class MacAlerts final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString state READ state NOTIFY changed)
    QString status = "off";
public:
    QString state() const { return status; }
    void reclaim();
    void schedule(const QJsonArray &seconds,bool sound);
    Q_INVOKABLE void toggle();
signals:
    void changed();
};
