#pragma once

#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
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
        if (!validToken(plan.token) || plan.times.isEmpty() || plan.times.size()>32) return {};
        qint64 last=0;
        for (auto value:std::as_const(plan.times)) {
            const auto stamp=value.toInteger();
            if (stamp<=last || stamp>253402300799LL) return {};
            last=stamp;
        }
        return plan;
    }

    bool save(const QString &path) const {
        if (times.isEmpty()) return QFile::remove(path);
        const auto bytes=QJsonDocument(QJsonObject{{"token",token},{"sound",sound},{"times",times}})
            .toJson(QJsonDocument::Compact);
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

    // Coalesce close deadlines on a late wake. Sleep and missed reminders
    // belong to Home. Persist the claim before crossing the notification bus.
    bool claim(const QString &path,qint64 now) {
        bool due=false;
        if (times.isEmpty() || times.first().toInteger()>now) return false;
        while (!times.isEmpty() && times.first().toInteger()<=now) {
            due=times.first().toInteger()>=now-15;
            times.removeFirst();
        }
        return save(path) && due;
    }
};
}
