#include "../garden-view/LinuxCalendar.h"
#include "../garden-view/QuitAlerts.h"
#include <QCoreApplication>
#include <QEventLoop>
#include <QLockFile>
#include <QProcess>
#include <QTimer>
#include <QTemporaryDir>
#include <QFileInfo>
#include <chrono>
#include <thread>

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

static void settle(int milliseconds=300) {
    QEventLoop loop;
    QTimer::singleShot(milliseconds,&loop,&QEventLoop::quit);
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
    if (!next.claim(path,99).isEmpty() || next.claim(path,116)!=QList<qint64>{100} ||
        next.times.size()!=3) return 6;
    if (next.claim(path,202)!=QList<qint64>{200,201} ||
        !Plan::read(path).claim(path,202).isEmpty()) return 7;
    if (Plan::read(path).claim(path,300)!=QList<qint64>{300}) return 8;
    // Simulate a crash after consuming the final deadline. The token
    // survives for cancellation but authorizes no second delivery.
    const auto crashed=Plan::read(path);
    int replay=0;
    deliverDue(path,plan.token,[]{ return qint64(300); },[&](bool){ ++replay; });
    if (replay || crashed.token!=plan.token || crashed.sound || !crashed.times.isEmpty()) return 73;
    {
        TestOwner owner;
        QuitAlerts reopened;
        reopened.connectOwner(owner,true);
        owner.setReady(true);
        if (QFile::exists(path)) return 76;
    }
    const auto unexpectedWake=[](const QString &){ qFatal("Unexpected Calendar recovery wake"); };
    // Home can reopen and quit before a prior registration returns.
    // Once verified, even a silent launch must retire that generation
    // without relying on the event loop to retry cancellation.
    for (bool silent:{false,true}) {
        QLockFile registration(path+".lock");
        if (!registration.tryLock() || !plan.save(path)) return 81;
        TestOwner owner;
        std::thread finish;
        {
            QuitAlerts brief;
            brief.connectOwner(owner,silent);
            owner.setReady(true);
            if (!silent) brief.calendarReady();
            finish=std::thread([&] {
                std::this_thread::sleep_for(std::chrono::milliseconds(450));
                registration.unlock();
            });
        }
        finish.join();
        int sent=0;
        deliverDue(path,plan.token,[]{ return qint64(100); },[&](bool){ ++sent; });
        if (sent || QFile::exists(path)) {
            qWarning("Old Calendar plan survived a quick verified reopening");
            return 82;
        }
    }
    // The outgoing owner releases its profile before the adapter saves
    // the quit plan. Reopen while registration holds the lock but before
    // the first marker exists. A verified session must retire that plan.
    for (bool silent:{false,true}) {
        TestOwner owner;
        QuitAlerts reopened;
        reopened.connectOwner(owner,silent);
        QString generation;
        const auto opening=[&] {
            if (!owner.ready) {
                owner.setReady(true);
                if (!silent) reopened.calendarReady();
            }
            return qint64(100);
        };
        const auto start=[&](const QString &token,const QList<qint64> &wakes) {
            generation=token;
            return wakes==QList<qint64>{110};
        };
        if (!registerTimer(path,{110},true,true,opening,start,unexpectedWake) ||
            !validToken(generation) || Plan::read(path).token!=generation) return 67;
        settle();
        int fired=0;
        deliverDue(path,generation,[]{ return qint64(110); },[&](bool) { ++fired; });
        if (fired || QFile::exists(path)) {
            qWarning("Outgoing Calendar plan survived a verified reopening");
            return 68;
        }
    }
    // Waiting for the marker lock can cross two planned wakes. If the old
    // generation was still live, it owns everything up through takeover.
    const auto prepared=prepareQuitSchedule({101,102,108,115},99,100);
    for (bool retired:{true,false}) {
        const Plan prior{plan.token,true,prepared.deadlines};
        if (!retired && !prior.save(path)) return 59;
        qint64 wall=110;
        int starts=0,deliveries=0;
        bool rang=false;
        QString generation;
        const auto wallClock=[&]{ return wall; };
        const auto capture=[&](const QString &token,const QList<qint64> &wakes) {
            ++starts;
            generation=token;
            const auto saved=Plan::read(path);
            const auto expected=retired ? QList<qint64>{112,115} : QList<qint64>{115};
            QLockFile competingWake(path+".lock");
            return !competingWake.tryLock() && validToken(token) && token!=prior.token &&
                saved.token==token && !saved.sound && wakes==expected &&
                saved.times==(retired ? prepared.deadlines : QJsonArray{115});
        };
        if (!registerTimer(path,prepared.deadlines,false,retired,wallClock,capture,unexpectedWake) || starts!=1) return 53;
        const auto notify=[&](bool sound){ ++deliveries; rang|=sound; };
        for (const auto wake:{112,115}) {
            wall=wake;
            const auto before=deliveries;
            deliverDue(path,prior.token,wallClock,notify);
            if (deliveries!=before) return 61;
            deliverDue(path,generation,wallClock,notify);
            deliverDue(path,generation,wallClock,notify);
            if (deliveries!=int(retired)+int(wake==115) || rang) return 54;
        }
        if (QFile::exists(path)) return 60;
    }
    // Sleep while publishing the marker. At +15 seconds the original
    // deadline is still eligible. Later than that, leave no orphan timer.
    for (const qint64 resume:{114,115}) {
        int starts=0;
        const auto suspended=[&]{ return QFile::exists(path) ? resume : qint64(100); };
        const auto capture=[&](const QString &token,const QList<qint64> &wakes) {
            ++starts;
            const auto saved=Plan::read(path);
            return saved.token==token && saved.sound && saved.times==QJsonArray{101} &&
                   wakes==QList<qint64>{116};
        };
        if (!registerTimer(path,{101},true,true,suspended,capture,unexpectedWake)) return 55;
        if (starts!=(resume==114 ? 1 : 0) || QFile::exists(path)!=(starts==1)) return 56;
        if (starts && !QFile::remove(path)) return 57;
    }
    // A registration starting just before second 101 has only a little
    // over one second to arm 102. If the manager learns of it at 102,
    // there may be no wake until the next absolute time at 300.
    for (const qint64 registered:{101,102,116,117}) {
        qint64 wall=100;
        QString generation;
        int sent=0;
        bool audible=false;
        const auto clock=[&]{ return wall; };
        const auto arm=[&](const QString &token,const QList<qint64> &wakes) {
            generation=token;
            wall=registered;
            return wakes==QList<qint64>{102,300};
        };
        const auto wake=[&](const QString &token) {
            deliverDue(path,token,clock,[&](bool sound){ ++sent; audible|=sound; });
        };
        if (!registerTimer(path,{101,300},false,true,clock,arm,wake)) return 77;
        const bool fresh=registered<=116;
        if (sent!=int(registered>=102 && fresh)) {
            qWarning("Calendar missed a wake during registration at %lld",registered);
            return 78;
        }
        // A manager that did launch the first wake must not duplicate
        // the recovery. The following alert still belongs to the same plan.
        wall=qMax(wall,qint64(102));
        wake(generation);
        if (sent!=int(fresh) || Plan::read(path).times!=QJsonArray{300}) return 79;
        wall=300;
        wake(generation);
        if (sent!=int(fresh)+1 || audible || QFile::exists(path)) return 80;
    }
    // Registration can sleep until the first deadline has expired. The
    // clock rolls back before either the helper or a competing manager
    // wake reads the marker. Only the still-fresh neighbour may ring.
    for (const bool sound:{false,true}) {
        qint64 wall=100;
        QString generation;
        int sent=0;
        bool audible=false;
        const auto clock=[&]{ return wall; };
        const auto arm=[&](const QString &token,const QList<qint64> &wakes) {
            generation=token;
            wall=117; // 101 expired, 102 is exactly 15 seconds old.
            return wakes==QList<qint64>{102,300};
        };
        const auto wake=[&](const QString &token) {
            wall=101;
            deliverDue(path,token,clock,[&](bool enabled){ ++sent; audible|=enabled; });
        };
        if (!registerTimer(path,{101,102,300},sound,true,clock,arm,wake)) return 93;
        wake(generation);
        if (sent || Plan::read(path).times!=QJsonArray{102,300}) {
            qWarning("A clock correction after registration revived an expired Calendar alert");
            return 94;
        }
        for (const qint64 at:{102,300}) {
            wall=at;
            for (int i=0;i<2;++i)
                deliverDue(path,generation,clock,[&](bool enabled){ ++sent; audible|=enabled; });
            if (sent!=(at==102 ? 1 : 2) || audible!=sound) return 95;
        }
        if (QFile::exists(path)) return 96;
    }
    // A sleep can also span the lock release. The owner sees the old
    // slot expire but the clock corrects before the helper starts. A
    // competing reopen must retain ownership of any replacement marker.
    enum class Handoff { Alone, Reopened, Claimed };
    for (const auto race:{Handoff::Alone,Handoff::Reopened,Handoff::Claimed}) {
        const Plan replacement{QUuid::createUuid().toString(QUuid::Id128),false,{101,400}};
        QString generation;
        bool slept=false;
        int sent=0;
        const auto send=[&](bool){ ++sent; };
        const auto clock=[&] {
            if (generation.isEmpty() || QFile::exists(path+".lock")) return qint64(100);
            if (slept) return qint64(101);
            slept=true;
            if (race==Handoff::Reopened && !replacement.save(path))
                qFatal("Fixture could not replace Calendar plan");
            if (race==Handoff::Claimed)
                deliverDue(path,generation,[]{ return qint64(117); },send);
            return qint64(117);
        };
        const auto arm=[&](const QString &token,const QList<qint64> &wakes) {
            generation=token;
            return wakes==QList<qint64>{102,300};
        };
        const auto recover=[&](const QString &token) {
            deliverDue(path,token,[]{ return qint64(101); },send);
        };
        if (!registerTimer(path,{101,102,300},true,true,clock,arm,recover) || !slept) return 103;
        recover(generation);
        const auto remaining=Plan::read(path);
        if (sent!=int(race==Handoff::Claimed)) {
            qWarning("Expired Calendar slot replayed after releasing registration lock");
            return 104;
        }
        if (race==Handoff::Reopened) {
            if (remaining.token!=replacement.token || remaining.sound ||
                remaining.times!=replacement.times || !QFile::remove(path)) return 105;
        } else {
            // Never restore the fresh neighbour if the manager already claimed it.
            const auto expected=race==Handoff::Claimed ? QJsonArray{300} : QJsonArray{102,300};
            if (remaining.token!=generation || remaining.times!=expected) return 106;
            for (const qint64 at:{102,300}) {
                for (int i=0;i<2;++i)
                    deliverDue(path,generation,[&]{ return at; },send);
                if (sent!=(at==102 ? 1 : 2)) return 107;
            }
            if (QFile::exists(path)) return 108;
        }
    }
    // A clock correction during registration must not forget a deadline
    // already expired when the marker was published.
    {
        QString generation;
        const auto clock=[&] {
            if (!generation.isEmpty()) return qint64(101);
            return QFile::exists(path) ? qint64(117) : qint64(100);
        };
        const auto arm=[&](const QString &token,const QList<qint64> &wakes) {
            generation=token;
            return wakes==QList<qint64>{119,300};
        };
        if (!registerTimer(path,{101,110,300},false,true,clock,arm,unexpectedWake)) return 97;
        const auto kept=Plan::read(path);
        if (kept.token!=generation || kept.times!=QJsonArray{110,300} || !QFile::remove(path)) return 98;
    }
    // Removing the expired first slot can itself span the last one's
    // freshness limit. Leave no marker and start no recovery helper.
    {
        bool registered=false;
        const auto clock=[&] {
            if (!registered) return qint64(100);
            return Plan::read(path).times.size()==2 ? qint64(117) : qint64(118);
        };
        const auto arm=[&](const QString &,const QList<qint64> &) { return registered=true; };
        if (!registerTimer(path,{101,102},true,true,clock,arm,unexpectedWake) ||
            !registered || QFile::exists(path)) return 99;
    }
    // A verified reopening before the late helper starts retires that
    // generation. Failed registration must never launch a helper at all.
    for (const bool success:{true,false}) {
        qint64 wall=100;
        int launches=0,sent=0;
        const auto clock=[&]{ return wall; };
        const auto arm=[&](const QString &,const QList<qint64> &){ wall=102; return success; };
        const auto recover=[&](const QString &token) {
            ++launches;
            TestOwner owner;
            QuitAlerts reopened;
            reopened.connectOwner(owner);
            owner.setReady(true);
            reopened.calendarReady();
            deliverDue(path,token,clock,[&](bool){ ++sent; });
        };
        if (registerTimer(path,{101},true,true,clock,arm,recover)!=success ||
            launches!=int(success) || sent || QFile::exists(path)) return 58;
    }
    qint64 now=100;
    int sent=0;
    bool audible=false;
    const auto clock=[&]{ return now; };
    // A suspend can interrupt the last lock release. The helper still
    // owns this claim, but must recheck the clock before submitting it.
    for (const qint64 resumed:{116,99,115}) {
        Plan last{plan.token,true,{100}};
        if (!last.save(path)) return 110;
        int submitted=0;
        int unlocked=0;
        const auto finalClock=[&] {
            if (!QFile::exists(path+".lock")) ++unlocked;
            return unlocked>=2 ? resumed : qint64(100);
        };
        const auto submit=[&](bool) { ++submitted; };
        deliverDue(path,last.token,finalClock,submit);
        deliverDue(path,last.token,clock,submit);
        if (submitted!=int(resumed==115) || QFile::exists(path)) {
            qWarning("Calendar submitted %d final alerts after resuming at %lld",submitted,resumed);
            return 111;
        }
    }
    // systemd does not launch another instance while this one is
    // submitting a notification. Two crossed slots need one follow-up.
    Plan adjacent{plan.token,false,{100,101,102,300}};
    if (!adjacent.save(path)) return 34;
    const auto slowSend=[&](bool sound) {
        ++sent;
        audible=audible || sound;
        now=102;
    };
    deliverDue(path,plan.token,clock,slowSend);
    if (sent!=2 || audible || Plan::read(path).times!=QJsonArray{300}) return 35;
    deliverDue(path,plan.token,clock,slowSend);
    if (sent!=2) return 36;
    // Reopening Home can replace the generation while the bus is busy.
    // The old helper must leave the new plan and its mute setting alone.
    Plan replacement{QUuid::createUuid().toString(QUuid::Id128),true,{101,300}};
    for (const bool last:{false,true}) {
        Plan old{plan.token,false,last ? QJsonArray{100} : adjacent.times};
        if (!old.save(path)) return 37;
        now=100;
        sent=0;
        bool replaced=false;
        deliverDue(path,old.token,clock,[&](bool sound) {
            slowSend(sound);
            QLockFile takeover(path+".lock");
            if (!takeover.tryLock()) return;
            const auto claimed=Plan::read(path);
            replaced=claimed.token==old.token && claimed.times.isEmpty()==last &&
                replacement.save(path);
        });
        const auto kept=Plan::read(path);
        if (!replaced || sent!=1 || audible || kept.token!=replacement.token ||
            kept.times!=replacement.times || !kept.sound || !QFile::remove(path)) return 38;
    }
    // A suspend during submission can leave the crossed slots stale.
    // Consume them silently without disturbing the next future deadline.
    if (!adjacent.save(path)) return 39;
    sent=0;
    now=100;
    deliverDue(path,plan.token,clock,[&](bool) { ++sent; now=118; });
    if (sent!=1 || Plan::read(path).times!=QJsonArray{300} || !QFile::remove(path)) return 40;
    // Sleep during a claim, verification, unlock, final read or submission.
    // At second 117 the slot at 101 has expired and 102 is exactly 15s old.
    // Correct the clock before the next claim. A new helper cannot replay
    // the stale slot, and the following reminder still fires exactly once.
    for (const int pauseAt : {2,3,4,5,6}) {
        for (const qint64 corrected : {100,101}) {
            if (!adjacent.save(path)) return 83;
            sent=0;
            now=100;
            int samples=0;
            const auto resumeClock=[&] {
                if (++samples!=pauseAt) return now;
                now=corrected;
                return qint64(117);
            };
            const auto submit=[&](bool) { ++sent; };
            deliverDue(path,plan.token,resumeClock,submit);
            const int initial=pauseAt==6 ? 1 : 0;
            if (sent!=initial || Plan::read(path).times!=QJsonArray{102,300}) return 84;
            now=101;
            deliverDue(path,plan.token,clock,submit);
            if (sent!=initial) return 85;
            now=102;
            deliverDue(path,plan.token,clock,submit);
            deliverDue(path,plan.token,clock,submit);
            if (sent!=initial+1 || Plan::read(path).times!=QJsonArray{300} || !QFile::remove(path))
                return 86;
        }
    }
    // The machine may sleep after the helper observes a due second,
    // while it is replacing the schedule file. Recheck before notifying.
    // A backward clock adjustment cannot revive an expired claim either.
    Plan interrupted{plan.token,false,{100,300}};
    struct Jump { qint64 start,finish; int expected; };
    for (const Jump jump:{Jump{100,116,0},{100,115,1},{116,115,0},{100,99,0}}) {
        if (!interrupted.save(path)) return 44;
        sent=0;
        now=jump.start;
        const auto pause=[&] { const auto sampled=now; now=jump.finish; return sampled; };
        deliverDue(path,plan.token,pause,[&](bool) { ++sent; });
        if (sent!=jump.expected || Plan::read(path).times!=QJsonArray{300}) return 45;
    }
    // Claim, verification or release can cross two more slots before
    // anything is sent. Consume all three before notifying, even on mute.
    for (const int crossedAt:{2,3,4,5}) {
        for (const bool sound:{false,true}) {
            Plan delayed{plan.token,sound,{100,101,102,300}};
            if (!delayed.save(path)) return 62;
            now=100;
            sent=0;
            bool valid=true;
            int samples=0;
            const auto slowClaim=[&] {
                if (++samples==crossedAt) now=102;
                return now;
            };
            const auto send=[&](bool enabled) {
                ++sent;
                const auto remaining=Plan::read(path).times;
                valid &= enabled==sound && (now==102 ? remaining==QJsonArray{300} : remaining.isEmpty());
            };
            deliverDue(path,plan.token,slowClaim,send);
            deliverDue(path,plan.token,clock,send);
            if (sent!=1 || !valid || Plan::read(path).times!=QJsonArray{300}) {
                qWarning("Expected one alert after pause %d, got %d",crossedAt,sent);
                return 63;
            }
            now=300;
            deliverDue(path,plan.token,clock,send);
            if (sent!=2 || !valid || QFile::exists(path)) return 64;
        }
    }
    // After sleep several slots may have been claimed before a clock
    // correction. At 115 the slot at 95 has expired, but 100 is exactly
    // 15 seconds old. Moving 115 into the future must not silence 100.
    struct GroupCheck { QList<qint64> samples; int expected; };
    for (const GroupCheck &group : {
        GroupCheck{{115,100},1},         // Correction during the save.
        GroupCheck{{115,115,100},1},     // Correction at final verification.
        GroupCheck{{100,115,115,100},1}, // Second claim before submission.
        GroupCheck{{116,100},0},         // 100 also expired before correction.
        GroupCheck{{115,99},0},          // Only the expired 95 is due.
        GroupCheck{{115,99,115},0},      // No revival during verification.
        GroupCheck{{100,99,115,115,100},0}, // Nor across a second claim.
    }) {
        for (const bool last : {false,true}) {
            Plan batch{plan.token,!last,{95,100,115}};
            if (!last) batch.times.append(300);
            if (!batch.save(path)) return 100;
            qsizetype index=0;
            const auto corrected=[&] {
                return group.samples.at(qMin(index++,group.samples.size()-1));
            };
            sent=0;
            bool valid=true;
            const auto submit=[&](bool sound) { ++sent; valid &= sound==batch.sound; };
            deliverDue(path,batch.token,corrected,submit);
            now=115;
            deliverDue(path,batch.token,clock,submit);
            if (!valid || sent!=group.expected || (last ? QFile::exists(path) :
                    Plan::read(path).times!=QJsonArray{300})) {
                qWarning("Expected %d grouped alerts after clock correction, got %d",group.expected,sent);
                return 101;
            }
            now=300;
            deliverDue(path,batch.token,clock,submit);
            deliverDue(path,batch.token,clock,submit);
            if (!valid || sent!=group.expected+int(!last) || QFile::exists(path)) return 102;
        }
    }
    // A second deadline appears due while the first is being saved or
    // verified. A clock correction puts only the second back in the
    // future. Keep the original alert only while it is still fresh.
    for (const int pauseAt:{2,3}) {
        for (const qint64 second:{101,115,116}) {
            const bool sound=second==115;
            const int fresh=second<=115;
            Plan pair{plan.token,sound,{100,second}};
            if (!pair.save(path)) return 87;
            now=100;
            sent=0;
            int samples=0;
            bool valid=true;
            const auto correction=[&] { return ++samples==pauseAt ? second : now; };
            const auto submit=[&](bool enabled) {
                ++sent;
                valid &= enabled==sound;
            };
            deliverDue(path,pair.token,correction,submit);
            deliverDue(path,pair.token,clock,submit);
            if (!valid || sent!=fresh || Plan::read(path).times!=QJsonArray{second}) {
                qWarning("Expected %d alerts after a clock correction, got %d",fresh,sent);
                return 88;
            }
            now=second;
            deliverDue(path,pair.token,clock,submit);
            deliverDue(path,pair.token,clock,submit);
            if (!valid || sent!=fresh+1 || QFile::exists(path)) return 89;
        }
    }
    // A competing wake already announced the pair. The first helper
    // cannot finish its deferred alert against the advanced marker,
    // even if it claims 102 just before a correction back to 100.
    // Also cover a competing wake at release, with an immediate rollback.
    struct Race { int sample; qint64 resumed; };
    for (const Race wake:{Race{2,101},{2,102},{4,100}}) {
        const bool another=wake.resumed==102;
        Plan pair{plan.token,true,another ? QJsonArray{100,101,102,300} : QJsonArray{100,101,300}};
        if (!pair.save(path)) return 90;
        int samples=0;
        sent=0;
        const auto submit=[&](bool) { ++sent; };
        const auto race=[&] {
            if (++samples==wake.sample) {
                deliverDue(path,pair.token,[]{ return qint64(101); },submit);
                return wake.resumed;
            }
            return another && samples==wake.sample+1 ? qint64(102) : qint64(100);
        };
        deliverDue(path,pair.token,race,submit);
        if (sent!=1 || Plan::read(path).times!=QJsonArray{300} || !QFile::remove(path)) return 91;
    }
    // A reopened Home can take over between claims. Do not submit the
    // old alert or consume any deadline in the replacement plan.
    if (!adjacent.save(path)) return 65;
    now=100;
    sent=0;
    bool replaced=false;
    const auto reopen=[&] {
        const auto sampled=now;
        now=102;
        if (sampled==102 && !replaced) {
            QLockFile takeover(path+".lock");
            replaced=takeover.tryLock() && replacement.save(path);
        }
        return sampled;
    };
    deliverDue(path,plan.token,reopen,[&](bool) { ++sent; });
    const auto reopenedPlan=Plan::read(path);
    if (sent || !replaced || reopenedPlan.token!=replacement.token ||
        reopenedPlan.times!=replacement.times || !QFile::remove(path)) return 66;
    // Reopening can also win after the claim when no other deadline
    // crossed. Removing a pending schedule or publishing a replacement
    // must silence the old helper before it starts a notification.
    struct Reopen { int sample; bool replace; };
    for (const bool last:{false,true}) {
        for (const Reopen takeover:{Reopen{2,false},{2,true},{4,false},{4,true}}) {
            Plan old{plan.token,true,last ? QJsonArray{100} : QJsonArray{100,300}};
            Plan muted{replacement.token,false,{200}};
            if (!old.save(path)) return 69;
            sent=0;
            int samples=0;
            bool retired=false;
            const auto takeoverClock=[&] {
                if (++samples==takeover.sample) {
                    TestOwner owner;
                    QuitAlerts reopened;
                    reopened.connectOwner(owner);
                    owner.setReady(true);
                    reopened.calendarReady();
                    retired=!QFile::exists(path) && (!takeover.replace || muted.save(path));
                }
                return qint64(100);
            };
            deliverDue(path,old.token,takeoverClock,[&](bool){ ++sent; });
            if (!retired || sent) {
                qWarning("Retired Calendar helper sent %d notifications after sample %d",sent,takeover.sample);
                return 70;
            }
            if (takeover.replace) {
                audible=false;
                deliverDue(path,muted.token,[]{ return qint64(200); },[&](bool sound){ ++sent; audible|=sound; });
                if (sent!=1 || audible) return 71;
            }
            if (QFile::exists(path)) return 72;
        }
    }
    // A competing wake between the final claim and submission must
    // neither notify nor retire the first helper's token.
    for (const qint64 ready:{115,116}) {
        Plan single{plan.token,true,{100}};
        if (!single.save(path)) return 74;
        sent=0;
        int samples=0;
        const auto competingWake=[&] {
            if (++samples==2)
                deliverDue(path,single.token,[]{ return qint64(100); },[&](bool){ ++replay; });
            return samples<3 ? qint64(100) : ready;
        };
        deliverDue(path,single.token,competingWake,[&](bool sound){ ++sent; audible=sound; });
        if (replay || sent!=(ready==115 ? 1 : 0) || (sent && !audible) || QFile::exists(path)) return 75;
    }
    // Consuming an already expired slot can span a fresh deadline too.
    // systemd cannot launch a second helper while this one is running.
    sent=0;
    audible=false;
    interrupted.times={100,117,300};
    if (!interrupted.save(path)) return 46;
    now=116;
    const auto resume=[&] { const auto sampled=now; now=117; return sampled; };
    deliverDue(path,plan.token,resume,[&](bool sound) { ++sent; audible|=sound; });
    if (sent!=1 || audible || Plan::read(path).times!=QJsonArray{300}) return 47;
    deliverDue(path,plan.token,clock,[&](bool) { ++sent; });
    if (sent!=1 || !QFile::remove(path)) return 48;
    // The user timer may fire before systemd-run returns. Simulate a
    // successful registration still holding the lock 450 ms after wake.
    // A replacement while the helper waits must keep its own deadlines.
    for (const bool replace:{false,true}) {
        QLockFile registration(path+".lock");
        if (!registration.tryLock() || !adjacent.save(path)) return 50;
        sent=0;
        now=100;
        std::thread waking([&] {
            deliverDue(path,adjacent.token,clock,[&](bool) { ++sent; });
        });
        std::this_thread::sleep_for(std::chrono::milliseconds(450));
        const bool saved=!replace || replacement.save(path);
        registration.unlock();
        waking.join();
        if (!saved || sent!=(replace ? 0 : 1)) return 51;
        deliverDue(path,adjacent.token,clock,[&](bool) { ++sent; });
        const auto remaining=Plan::read(path);
        if (sent!=(replace ? 0 : 1) ||
            remaining.token!=(replace ? replacement.token : adjacent.token) ||
            remaining.times!=(replace ? replacement.times : QJsonArray{101,102,300}) ||
            !QFile::remove(path)) return 52;
    }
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
    if (!plan.save(path) || plan.claim(path,103)!=QList<qint64>{101,102,103} ||
        !Plan::read(path).claim(path,103).isEmpty() || Plan::read(path).times!=QJsonArray{200})
        return 22;
    // A delayed wake after sleep must not get a fresh 15-second lifetime.
    const auto imminent=prepareQuitSchedule({101},100,100);
    if (imminent.wakeups!=QList<qint64>{102}) return 23;
    plan.times=imminent.deadlines;
    if (!plan.save(path)) return 24;
    now=117;
    sent=0;
    deliverDue(path,plan.token,clock,[&](bool) { ++sent; });
    if (sent || QFile::exists(path)) return 49;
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
    // A paused publisher can outlast the whole initial retry ramp. A
    // silent launch has no Calendar callback to retire its audible plan.
    // Check while Home is still running, before destructor cleanup.
    {
        QuitAlerts prolonged;
        prolonged.connectOwner(owner,true);
        if (!plan.save(path) || !helper.tryLock()) return 41;
        owner.setReady(true);
        settle(6500); // 100 + 200 + ... + 1000 ms of lock retries.
        if (!QFile::exists(path)) return 42;
        helper.unlock();
        settle(1500);
        if (QFile::exists(path)) {
            qWarning("Previous Calendar alerts still armed during a silent launch");
            return 109;
        }
    }
    if (QFile::exists(path)) return 43;
    qputenv("XDG_RUNTIME_DIR","relative");
    if (!marker().isEmpty()) return 12;
    qInfo("Fedora Calendar deadline claims passed");
    return 0;
}

#include "LinuxAlertsCheck.moc"
