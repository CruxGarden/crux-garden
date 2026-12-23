#pragma once
#include <QObject>
#include <QJsonArray>

// One-session permission. No timers, permissions or application data are
// persisted by Home outside the owner. Only macOS gets anonymous deadlines.
class MacAlerts final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString state READ state NOTIFY changed)
    QString status = "off";
    bool reclaimed=false;
    void reclaim();
public:
    QString state() const { return status; }
    template<class Session>
    void connectOwner(Session &session) {
        // FileSession publishes its loopback URL only after verifying the
        // locked profile. An unsuccessful launch can still recover on Retry.
        connect(&session,&Session::browserChanged,this,[this,&session] {
            if (reclaimed || !session.browserAvailable()) return;
            reclaimed=true;
            reclaim();
        });
    }
    void schedule(const QJsonArray &seconds,bool sound);
    Q_INVOKABLE void toggle();
signals:
    void changed();
};
