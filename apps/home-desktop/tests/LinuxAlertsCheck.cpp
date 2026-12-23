#include "../garden-view/LinuxCalendar.h"
#include "../garden-view/QuitAlerts.h"
#include <QCoreApplication>
#include <QEventLoop>
#include <QLockFile>
#include <QProcess>
#include <QTimer>
#include <QTemporaryDir>
#include <QFileInfo>

using namespace LinuxCalendar;

class TestOwner : public QObject {
    Q_OBJECT
public:
    bool ready=false;
    bool browserAvailable() const { return ready; }
    void setReady(bool value) { ready=value; emit browserChanged(); }
signals:
    void browserChanged();
};

static void settle() {
    QEventLoop loop;
    QTimer::singleShot(300,&loop,&QEventLoop::quit);
    loop.exec();
}

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    QTemporaryDir dir;
    if (!dir.isValid()) return 1;
    qputenv("XDG_RUNTIME_DIR",QFile::encodeName(dir.path()));
    // Isolate StopUnit from the desktop. Never submit a timer or send a notification.
    qputenv("DBUS_SESSION_BUS_ADDRESS","unix:path="+QFile::encodeName(dir.filePath("absent-bus")));
    const auto path=marker();
    if (path.isEmpty() || !path.startsWith(dir.path()+"/")) return 2;
    // Run the FIFO probe in its own temporary directory with a hard
    // deadline, so a blocking open cannot stall the rest of the check.
    if (app.arguments().contains("--fifo")) {
        if (::mkfifo(QFile::encodeName(path).constData(),0600)!=0) return 26;
        return Plan::read(path).token.isEmpty() ? 0 : 27;
    }
    QProcess probe;
    probe.start(app.applicationFilePath(),{"--fifo"});
    if (!probe.waitForFinished(3000)) {
        probe.kill();
        probe.waitForFinished(1000);
        return 28;
    }
    if (probe.exitStatus()!=QProcess::NormalExit || probe.exitCode()!=0) return 29;
    Plan plan{QUuid::createUuid().toString(QUuid::Id128),true,{100,200,201,300}};
    if (!validToken(plan.token) || validToken("other.timer") || !plan.save(path)) return 3;
    const auto perms=QFileInfo(path).permissions();
    if (perms & (QFile::ReadGroup|QFile::ReadOther|QFile::WriteGroup|QFile::WriteOther)) return 4;
    auto next=Plan::read(path);
    if (next.token!=plan.token || !next.sound || next.times!=plan.times) return 5;
    if (next.claim(path,99) || next.claim(path,116) || next.times.size()!=3) return 6;
    if (!next.claim(path,202) || Plan::read(path).claim(path,202)) return 7;
    if (!Plan::read(path).claim(path,300) || QFile::exists(path)) return 8;
    // A dangling link must never redirect a save. A link to a valid
    // schedule or a publicly readable copy must never authorize delivery.
    const auto target=dir.filePath("other");
    if (!QFile::link(target,path) || !plan.save(path) || QFile::exists(target) ||
        QFileInfo(path).isSymLink() || Plan::read(path).token!=plan.token) return 30;
    if (!QFile::rename(path,target) || !QFile::link(target,path) ||
        !Plan::read(path).token.isEmpty() || !QFile::remove(path)) return 31;
    if (::link(QFile::encodeName(target).constData(),QFile::encodeName(path).constData())!=0 ||
        !Plan::read(path).token.isEmpty() || !QFile::remove(path)) return 33;
    if (!QFile::rename(target,path) || !QFile::setPermissions(path,QFile::ReadOwner|QFile::ReadOther) ||
        !Plan::read(path).token.isEmpty() || !QFile::remove(path)) return 32;
    // The owner closes across second 101. The next two deadlines would
    // collide with its deferred wake. Keep one trigger and one later wake.
    const auto close=prepareQuitSchedule({100,101,102,103,200},100,101);
    if (close.wakeups!=QList<qint64>{103,200} ||
        close.deadlines!=QJsonArray{101,102,103,200}) return 21;
    plan.times=close.deadlines;
    if (!plan.save(path) || !plan.claim(path,103) || Plan::read(path).claim(path,103) ||
        Plan::read(path).times!=QJsonArray{200}) return 22;
    // A delayed wake after sleep must not get a fresh 15-second lifetime.
    const auto imminent=prepareQuitSchedule({101},100,100);
    if (imminent.wakeups!=QList<qint64>{102}) return 23;
    plan.times=imminent.deadlines;
    if (!plan.save(path) || plan.claim(path,117) || QFile::exists(path)) return 24;
    if (!prepareQuitSchedule({101},100,115).wakeups.isEmpty()) return 25;
    plan.times={100,100};
    if (!plan.save(path) || !Plan::read(path).token.isEmpty()) return 9;
    plan.times={100.5};
    if (!plan.save(path) || !Plan::read(path).token.isEmpty()) return 10;
    plan.times={};
    for (int i=0;i<33;i++) plan.times.append(100+i);
    if (!plan.save(path) || !Plan::read(path).token.isEmpty()) return 11;
    plan.times={100,200};
    QLockFile helper(path+".lock");
    for (bool silent:{true,false}) {
        TestOwner owner;
        QuitAlerts reopened;
        reopened.connectOwner(owner,silent);
        if (!plan.save(path) || !helper.tryLock()) return 13;
        owner.setReady(true);
        if (!silent) reopened.calendarReady();
        if (!QFile::exists(path)) return 14;
        // A previous helper was holding the lock during the first verified read.
        // Silent launches have no QML object to call calendarReady again.
        helper.unlock();
        settle();
        if (QFile::exists(path)) return 15;
    }
    // A queued retry must not retire slots after the owner fails. A fresh
    // handshake alone is insufficient until Calendar has read its deadlines.
    TestOwner owner;
    QuitAlerts reopened;
    reopened.connectOwner(owner);
    if (!plan.save(path) || !helper.tryLock()) return 16;
    owner.setReady(true);
    reopened.calendarReady();
    owner.setReady(false);
    helper.unlock();
    owner.setReady(true);
    settle();
    if (!QFile::exists(path)) return 17;
    reopened.calendarReady();
    if (QFile::exists(path)) return 18;
    // Closing again before the retry timer fires must not leave the prior
    // quit's alerts active when the user has not opted in this time.
    {
        QuitAlerts brief;
        brief.connectOwner(owner,true);
        if (!plan.save(path) || !helper.tryLock()) return 19;
        owner.setReady(true);
        helper.unlock();
    }
    if (QFile::exists(path)) return 20;
    qputenv("XDG_RUNTIME_DIR","relative");
    if (!marker().isEmpty()) return 12;
    qInfo("Fedora Calendar deadline claims passed");
    return 0;
}

#include "LinuxAlertsCheck.moc"
