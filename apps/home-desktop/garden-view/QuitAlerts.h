#pragma once
#include <QObject>
#include <QJsonArray>
#include <QTimer>

// One-session permission. Only anonymous deadlines leave the owner.
class QuitAlerts final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString state READ state NOTIFY changed)
    QString status = "off";
    bool ownerReady=false, reclaimed=false;
    QTimer retry;
    int retries=0;
    bool reclaim();
public:
    QuitAlerts() {
        retry.setSingleShot(true);
        connect(&retry,&QTimer::timeout,this,&QuitAlerts::calendarReady);
    }
    ~QuitAlerts() override;
    QString state() const { return status; }
    template<class Session>
    void connectOwner(Session &session,bool silent=false) {
        // FileSession publishes its loopback URL only after verifying the
        // locked profile. An unsuccessful launch can still recover on Retry.
        connect(&session,&Session::browserChanged,this,[this,&session,silent] {
            ownerReady=session.browserAvailable();
            if (!ownerReady) {
                retry.stop();
                retries=0;
            }
            // Silent launches expose no alerts object to Calendar. Retire
            // the prior session's sounds as soon as the profile is verified.
            if (silent) calendarReady();
        });
    }
    Q_INVOKABLE void calendarReady() {
        if (!ownerReady || reclaimed) return;
        reclaimed=reclaim();
        if (reclaimed) retry.stop();
        // A Fedora helper may still be consuming the previous generation.
        // Back off from 100 ms to one second, including on a silent launch.
        else if (!retry.isActive() && retries<10) {
            ++retries;
            retry.start(100*retries);
        }
    }
    void schedule(const QJsonArray &seconds,bool sound);
    Q_INVOKABLE void toggle();
signals:
    void changed();
};
