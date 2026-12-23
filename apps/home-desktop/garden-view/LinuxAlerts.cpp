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

void QuitAlerts::reclaim() {
    const auto path=marker();
    if (path.isEmpty() || !QFile::exists(path)) return;
    QLockFile lock(path+".lock");
    if (!lock.tryLock(300)) return;
    const auto old=Plan::read(path);
    if (!QFile::remove(path) || old.token.isEmpty()) return;
    auto stop=QDBusMessage::createMethodCall(manager,"/org/freedesktop/systemd1",
        "org.freedesktop.systemd1.Manager","StopUnit");
    stop.setAutoStartService(false);
    stop << unit(old.token)+".timer" << QString("replace");
    QDBusConnection::sessionBus().send(stop);
}

void QuitAlerts::schedule(const QJsonArray &seconds,bool sound) {
    if (!ownerReady || status!="enabled" || seconds.size()>32) return;
    calendarReady();
    const auto path=marker();
    if (path.isEmpty() || seconds.isEmpty()) return;
    Plan plan{QUuid::createUuid().toString(QUuid::Id128),sound,{}};
    QStringList args={"--user","--quiet","--no-block","--collect","--unit="+unit(plan.token),
        "--timer-property=AccuracySec=1s","--timer-property=RemainAfterElapse=no"};
    auto last=QDateTime::currentSecsSinceEpoch()+1;
    for (const auto value:seconds) {
        const auto stamp=value.toInteger();
        if (stamp<=last || stamp>253402300799LL) continue;
        last=stamp;
        plan.times.append(stamp);
        args << "--on-calendar="+QDateTime::fromSecsSinceEpoch(stamp,QTimeZone::UTC)
            .toString("yyyy-MM-dd HH:mm:ss 'UTC'");
    }
    if (plan.times.isEmpty()) return;
    args << helper << plan.token;
    QLockFile lock(path+".lock");
    if (!lock.tryLock(300) || !plan.save(path)) {
        qWarning("Could not reserve Calendar alerts");
        return;
    }
    QProcess runner;
    runner.start("/usr/bin/systemd-run",args);
    if (!runner.waitForFinished(1500) || runner.exitStatus()!=QProcess::NormalExit || runner.exitCode()!=0) {
        if (runner.state()!=QProcess::NotRunning) runner.kill();
        QFile::remove(path);
        qWarning("Could not schedule Calendar alerts");
    }
}
