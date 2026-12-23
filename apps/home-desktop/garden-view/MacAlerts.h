#pragma once
#include <QObject>
#include <QJsonArray>

// One-session permission. No timers, permissions or application data are
// persisted by Home outside the owner. Only macOS gets anonymous deadlines.
class MacAlerts final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString state READ state NOTIFY changed)
    QString status = "off";
    bool ownerReady=false, reclaimed=false;
    void reclaim();
public:
    QString state() const { return status; }
    template<class Session>
    void connectOwner(Session &session,bool silent=false) {
        // FileSession publishes its loopback URL only after verifying the
        // locked profile. An unsuccessful launch can still recover on Retry.
        connect(&session,&Session::browserChanged,this,[this,&session,silent] {
            ownerReady=session.browserAvailable();
            // Silent launches expose no alerts object to Calendar. Retire
            // the prior session's sounds as soon as the profile is verified.
            if (silent) calendarReady();
        });
    }
    Q_INVOKABLE void calendarReady() {
        if (!ownerReady || reclaimed) return;
        reclaimed=true;
        reclaim();
    }
    void schedule(const QJsonArray &seconds,bool sound);
    Q_INVOKABLE void toggle();
signals:
    void changed();
};
