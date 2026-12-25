#include "QuitAlerts.h"
#include "LinuxCalendar.h"
#include <QDateTime>
#include <QDBusConnectionInterface>
#include <QDBusMessage>
#include <QFileInfo>
#include <QLockFile>
#include <QProcess>
#include <QTimeZone>

using namespace LinuxCalendar;

void QuitAlerts::toggle() {
    if (status=="enabled") status="off";
    else {
        const auto bus=QDBusConnection::sessionBus();
        const bool available=!marker().isEmpty() && QFileInfo(helper).isExecutable() &&
            QFileInfo("/usr/bin/systemd-run").isExecutable() && bus.interface() &&
            bus.interface()->isServiceRegistered(manager).value() &&
            bus.interface()->isServiceRegistered(notifications).value();
        status=available ? "enabled" : "denied";
    }
    emit changed();
}

static bool cancelPending(int waitMs) {
    const auto path=marker();
    if (path.isEmpty()) return true;
    // A retiring session can hold the lock before publishing its marker.
    // Only an absence observed under the lock completes the handoff.
    QLockFile lock(path+".lock");
    if (!lock.tryLock(waitMs)) return false;
    if (!QFile::exists(path)) return true;
    const auto old=Plan::read(path);
    if (!QFile::remove(path)) return !QFile::exists(path);
    if (old.token.isEmpty()) return true;
    auto stop=QDBusMessage::createMethodCall(manager,"/org/freedesktop/systemd1",
        "org.freedesktop.systemd1.Manager","StopUnit");
    stop.setAutoStartService(false);
    stop << unit(old.token)+".timer" << QString("replace");
    QDBusConnection::sessionBus().send(stop);
    // The helper rejects the generation even if the manager cannot stop it.
    return true;
}

bool QuitAlerts::reclaim() { return cancelPending(0); }

QuitAlerts::~QuitAlerts() {
    // The verified session may quit before the first retry or after the
    // last one. With no event loop left, wait out a prior registration.
    if (ownerReady && !reclaimed && retries>0) cancelPending(registrationLockWaitMs);
}

static bool startCalendarTimer(const QString &token,const QList<qint64> &wakeups) {
    QStringList args={"--user","--quiet","--no-block","--collect","--unit="+unit(token),
        "--timer-property=AccuracySec=1s","--timer-property=RemainAfterElapse=no"};
    for (const auto stamp:wakeups) {
        args << "--on-calendar="+QDateTime::fromSecsSinceEpoch(stamp,QTimeZone::UTC)
            .toString("yyyy-MM-dd HH:mm:ss 'UTC'");
    }
    args << helper << token;
    QProcess runner;
    runner.start("/usr/bin/systemd-run",args);
    if (!runner.waitForFinished(registrationTimeoutMs) ||
        runner.exitStatus()!=QProcess::NormalExit || runner.exitCode()!=0) {
        if (runner.state()!=QProcess::NotRunning) runner.kill();
        return false;
    }
    return true;
}

void QuitAlerts::submit(const QuitSchedule &schedule,bool sound) {
    if (!ownerReady) return;
    // The event loop has stopped. Finish any outstanding cancellation now,
    // including an explicit replacement with an empty plan.
    retry.stop();
    retries=0; // The destructor must leave a replacement plan alone.
    const bool alreadyReclaimed=reclaimed;
    if (!reclaimed) reclaimed=cancelPending(registrationLockWaitMs);
    const auto path=marker();
    if (path.isEmpty() || schedule.wakeups.isEmpty()) return;
    const auto recover=[](const QString &token) {
        if (!QProcess::startDetached(helper,{token}))
            qWarning("Could not check an elapsed Calendar alert");
    };
    if (!registerTimer(path,schedule.deadlines,sound,alreadyReclaimed,
                       QDateTime::currentSecsSinceEpoch,startCalendarTimer,recover))
        qWarning("Could not schedule Calendar alerts");
}
