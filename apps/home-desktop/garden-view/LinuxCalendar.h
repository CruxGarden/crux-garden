#pragma once

#include "QuitPlan.h"
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QList>
#include <QLockFile>
#include <QTemporaryFile>
#include <QUuid>
#include <cstdio>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#include <utility>

// Only anonymous deadlines live outside the locked Calendar. The user timer
// receives a random generation so late wakes cannot consume a replacement.
namespace LinuxCalendar {
constexpr int maxSlots=32;
constexpr qint64 maxAge=15;
constexpr int registrationTimeoutMs=1500;
// A wake or a final cancellation can race the outgoing systemd-run.
constexpr int registrationLockWaitMs=registrationTimeoutMs+300;
constexpr auto helper="/usr/lib/crux-home/crux-calendar-alert";
constexpr auto notifications="org.freedesktop.Notifications";
constexpr auto manager="org.freedesktop.systemd1";

inline QString marker() {
    const QByteArray dir=qgetenv("XDG_RUNTIME_DIR");
    struct stat info{};
    if (!dir.startsWith('/') || lstat(dir.constData(),&info)!=0 ||
        !S_ISDIR(info.st_mode) || info.st_uid!=geteuid() || (info.st_mode&077)) return {};
    return QFile::decodeName(dir)+"/crux-home-calendar.json";
}

inline bool validToken(const QString &token) {
    if (token.size()!=32) return false;
    for (const auto c:token)
        if (!(c>='0' && c<='9') && !(c>='a' && c<='f')) return false;
    return true;
}

inline QString unit(const QString &token) { return "crux-home-calendar-"+token; }

struct Plan {
    QString token;
    bool sound=false;
    QJsonArray times;

    static Plan read(const QString &path) {
        // Reopening Home reads this on the UI thread. A FIFO must not
        // block the handoff, and a link must not select another file.
        const int fd=::open(QFile::encodeName(path).constData(),
                            O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC|O_NOCTTY);
        if (fd<0) return {};
        QFile file(path);
        struct stat info{};
        if (::fstat(fd,&info)!=0 || !S_ISREG(info.st_mode) || info.st_uid!=geteuid() ||
            (info.st_mode&077) || info.st_nlink!=1 || info.st_size>2048 ||
            !file.open(fd,QIODevice::ReadOnly,QFileDevice::AutoCloseHandle)) {
            ::close(fd);
            return {};
        }
        const auto json=QJsonDocument::fromJson(file.read(2049)).object();
        Plan plan{json["token"].toString(),json["sound"].toBool(),json["times"].toArray()};
        if (!validToken(plan.token)) return {};
        if (json.size()==1) return plan; // Final claim awaiting verification.
        if (plan.times.isEmpty() || plan.times.size()>maxSlots) return {};
        qint64 last=0;
        for (auto value:std::as_const(plan.times)) {
            const auto stamp=value.toInteger();
            if (stamp<=last || stamp>253402300799LL) return {};
            last=stamp;
        }
        return plan;
    }

    bool save(const QString &path) const {
        // Leave only the token during the last claim. Reopening can still
        // cancel it, but a competing helper or a restart cannot replay it.
        QJsonObject record{{"token",token}};
        if (!times.isEmpty()) {
            record.insert("sound",sound);
            record.insert("times",times);
        }
        const auto bytes=QJsonDocument(record).toJson(QJsonDocument::Compact);
        // QSaveFile resolves destination links, even dangling ones. Publish
        // a private file atomically over the directory entry itself instead.
        QTemporaryFile file(path+".XXXXXX");
        if (!file.open() || !file.setPermissions(QFile::ReadOwner|QFile::WriteOwner) ||
            file.write(bytes)!=bytes.size() || !file.flush()) return false;
        if (::rename(QFile::encodeName(file.fileName()).constData(),
                     QFile::encodeName(path).constData())!=0) return false;
        file.setAutoRemove(false);
        return true;
    }

    // Store the claim before delivery. Keep the exact elapsed deadlines
    // only in this helper, so a clock change can be checked per slot.
    QList<qint64> claim(const QString &path,qint64 now) {
        QList<qint64> claimed;
        while (!times.isEmpty() && times.first().toInteger()<=now) {
            claimed.append(times.first().toInteger());
            times.removeFirst();
        }
        if (!claimed.isEmpty() && !save(path)) return {};
        return claimed;
    }
};

template<class Clock,class Start,class Wake>
bool registerTimer(const QString &path,const QJsonArray &deadlines,bool sound,
                   bool alreadyReclaimed,Clock now,Start start,Wake wake) {
    QLockFile lock(path+".lock");
    if (!lock.tryLock(300)) return false;
    // On a quick restart, the previous generation could still deliver
    // while Home was waiting for the lock. Only take over future slots.
    const auto acquired=now();
    const auto pending=prepareQuitSchedule(deadlines,alreadyReclaimed ? 0 : acquired,acquired);
    if (pending.deadlines.isEmpty()) return !QFile::exists(path) || QFile::remove(path);
    Plan plan{QUuid::createUuid().toString(QUuid::Id128),sound,pending.deadlines};
    if (!plan.save(path)) return false;
    // Publishing the marker can span sleep. Register future wakeups against
    // the new clock, keeping the original seconds for the helper's age check.
    const auto published=now();
    const auto wakeups=prepareQuitSchedule(plan.times,0,published).wakeups;
    if (wakeups.isEmpty()) return QFile::remove(path);
    if (!start(plan.token,wakeups)) {
        QFile::remove(path);
        return false;
    }
    // A detached helper cannot see the clock observed during registration.
    // Retire expired slots under the lock so a correction before either
    // wake starts cannot revive them. A save may itself span another sleep.
    auto latest=qMax(published,now());
    for (;;) {
        const auto first=plan.times.first().toInteger();
        if (first<latest-maxAge) {
            if (plan.claim(path,latest-maxAge-1).isEmpty()) {
                QFile::remove(path);
                return false;
            }
            if (plan.times.isEmpty()) return QFile::remove(path);
            latest=qMax(latest,now());
            continue;
        }
        // An absolute wake can pass before the manager arms it. Recover
        // using the same claim as any competing system wake.
        lock.unlock();
        const auto released=now();
        if (first>=released-maxAge) {
            if (wakeups.first()<=released && first<=released) wake(plan.token);
            return true;
        }
        // Sleep across unlock can expire more slots. Retire them before
        // handing off to a helper that may see a corrected clock. A reopen
        // or another wake may already have replaced or advanced this plan.
        if (!lock.tryLock(300)) return false;
        const auto remaining=Plan::read(path);
        if (remaining.token!=plan.token || remaining.times.isEmpty()) return true;
        plan=remaining;
        latest=qMax(released,now());
    }
}

template<class Clock,class Notify>
void deliverDue(const QString &path,const QString &token,Clock now,Notify notify) {
    // A clock correction between wakeups must not revive reminders that
    // expired while a prior claim or notification was in flight.
    qint64 latestObserved=0;
    QList<qint64> unsent;
    const auto observe=[&] {
        const qint64 sampled=now();
        latestObserved=qMax(latestObserved,sampled);
        // A clock correction may move just the latest claim into the
        // future. Keep earlier slots only while continuously due and fresh.
        unsent.removeIf([&](qint64 at) {
            return at>sampled || at<latestObserved-maxAge;
        });
        return sampled;
    };
    // systemd leaves a running helper alone when the next slot elapses.
    // Drain slots crossed during a claim or submission. Never wait for a
    // future slot or retry one the bus failed to acknowledge.
    QJsonArray expected;
    for (int i=0; i<maxSlots; ++i) {
        QLockFile lock(path+".lock");
        // A near deadline can wake this helper before systemd-run returns.
        // Wait out registration, then read the current generation and clock.
        if (!lock.tryLock(registrationLockWaitMs)) return;
        auto plan=Plan::read(path);
        if (token!=plan.token || plan.times.isEmpty()) return;
        // A competing wake already advanced the same generation. It owns
        // the previous group, even if another slot has since come due.
        if (!unsent.isEmpty() && expected!=plan.times) unsent.clear();
        const auto started=observe();
        // Persist expired slots even if they now appear upcoming. Leave
        // still-fresh future slots for their normal timer.
        const auto through=qMax(started,latestObserved-maxAge-1);
        if (plan.times.first().toInteger()<=through) {
            const auto claimed=plan.claim(path,through);
            if (claimed.isEmpty()) return;
            unsent.append(claimed);
            expected=plan.times;
        } else {
            // A second slot crossed during the previous claim, then moved
            // back into the future. Only this helper may finish its first
            // unsent claim, and only if no other wake advanced the plan.
            if (unsent.isEmpty()) return;
        }
        // Sleep during a file update can expire this slot or cross another.
        // Keep checking the same generation even after a silent claim.
        lock.unlock();
        const auto crossedNext=[&] {
            const auto current=observe();
            return !plan.times.isEmpty() && plan.times.first().toInteger()<=current;
        };
        // Nothing has been sent yet. If the save crossed another deadline,
        // recheck the generation and claim it before sending one alert for
        // the whole group. Slots reached during notify still get a follow-up.
        if (crossedNext()) continue;
        // Home can retire the generation while the helper is paused.
        // Verify ownership under the lock, then release it before the
        // potentially slow notification call.
        if (!lock.tryLock(registrationLockWaitMs)) return;
        const auto ownsClaim=[&] {
            const auto remaining=Plan::read(path);
            return remaining.token==token && remaining.times==plan.times;
        };
        if (!ownsClaim()) return;
        if (crossedNext()) continue;
        lock.unlock();
        // Releasing the lock can span suspend. Group newly due
        // neighbours and recheck freshness after the last file operation.
        if (crossedNext()) continue;
        if (!unsent.isEmpty()) {
            // Home can cancel or replace the schedule as soon as the
            // lock is released. Atomic publication lets us check it again
            // without blocking the new owner during a slow notification.
            if (!ownsClaim()) return;
            if (crossedNext()) continue;
            if (!unsent.isEmpty()) notify(plan.sound);
        }
        if (plan.times.isEmpty()) {
            // Keep the token cancellable through the last dispatch. Home
            // may have installed a new schedule during the notification.
            if (lock.tryLock(registrationLockWaitMs) && ownsClaim()) QFile::remove(path);
            return;
        }
        unsent.clear();
        if (plan.times.first().toInteger()>observe()) return;
    }
}
}
