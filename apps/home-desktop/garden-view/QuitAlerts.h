#pragma once
#include "QuitPlan.h"
#include <QDateTime>
#include <QObject>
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
    void submit(const QuitSchedule &plan,bool sound);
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
        // A suspended helper may hold the previous plan past the initial
        // backoff. Silent launches have no Calendar callback, so keep
        // checking once a second until takeover or loss of the owner.
        else if (!retry.isActive()) {
            retries=qMin(retries+1,10);
            retry.start(100*retries);
        }
    }
    struct Shutdown {
        qint64 requestedAtMs;
        bool sound;
        QByteArray request() const { return quitAlertRequest(requestedAtMs); }
    };
    // Qt stops serving the Calendar clock at aboutToQuit. Other components
    // can take time to stop before FileSession drains the private pipe.
    std::optional<Shutdown> beginShutdown(bool linked,bool sound) const {
        if (!linked || !ownerReady || status!="enabled") return std::nullopt;
        return Shutdown{QDateTime::currentMSecsSinceEpoch(),sound};
    }
    void schedule(const QJsonArray &seconds,bool sound,qint64 requested=0) {
        if (status!="enabled" || seconds.size()>32) return;
        const auto now=QDateTime::currentSecsSinceEpoch();
        // Only recover a deadline crossed during shutdown if the previous
        // session's slots had already been retired before this handoff.
        const auto after=reclaimed && requested>0 ? requested : now;
        submit(prepareQuitSchedule(seconds,after,now),sound);
    }
    Q_INVOKABLE void toggle();
signals:
    void changed();
};
