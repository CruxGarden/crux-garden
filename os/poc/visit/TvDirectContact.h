#pragma once

#include "TvDirect.h"
#include <QCryptographicHash>
#include <QFileInfo>
#include <QLockFile>
#include <QSaveFile>
#include <QJsonArray>
#include <QRegularExpression>
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSslCertificate>
#include <QSslKey>
#include <QTemporaryFile>
#include <fcntl.h>
#include <optional>
#include <sys/stat.h>
#include <unistd.h>

// Private, profile-bound return routes. No paths or destinations
// are supplied by the page. Only the public pin crosses the verified channel.
class TvDirectContact {
    QString root;
    QByteArray profile;

    static QByteArray read(const QString &path) {
        const int fd = ::open(QFile::encodeName(path), O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
        if (fd < 0) return {};
        struct stat st{};
        QFile file;
        if (!file.open(fd, QIODevice::ReadOnly, QFileDevice::AutoCloseHandle)) {
            ::close(fd);
            return {};
        }
        if (::fstat(fd, &st) || !S_ISREG(st.st_mode) || st.st_nlink != 1 ||
            st.st_uid != ::getuid() || (st.st_mode & 0077) || st.st_size > 4096) return {};
        return file.read(4097);
    }
    static constexpr int capacity = 16;
    QString path(int slot) const {
        return root + "/.crux-tv-direct" + (slot ? "-" + QString::number(slot) : QString());
    }
    int freeSlot() const {
        if (!current()) return -1;
        for (int i = 0; i < capacity; ++i) {
            struct stat st{};
            if (::lstat(QFile::encodeName(path(i)), &st) && errno == ENOENT) return i;
        }
        return -1;
    }
    bool current() const {
        return !profile.isEmpty() && read(root + "/.crux-home-profile") == profile;
    }
    bool syncDir() const {
        const int dir = ::open(QFile::encodeName(root), O_RDONLY | O_CLOEXEC | O_DIRECTORY | O_NOFOLLOW);
        if (dir < 0) return false;
        const bool synced = ::fsync(dir) == 0;
        ::close(dir);
        return synced;
    }
public:
    struct Route {
        QHostAddress peer;
        quint16 port = 0;
        QByteArray pin, secret;
        // Only a focus hint. Never authorizes a connection or selects a route.
        std::optional<bool> hosted = std::nullopt;
        int slot = -1;
        bool ringing = false;
        QString label;
        QString id() const {
            if (!port) return {};
            return QString::fromLatin1(QCryptographicHash::hash("tv-list:" + pin,
                QCryptographicHash::Sha256).toHex().left(24));
        }
        QString title() const {
            return label.isEmpty() ? "TV " + QString::number(slot + 1) : label;
        }
        QJsonObject summary() const {
            QJsonObject data{{"id", id()}, {"label", title()}, {"ringing", ringing}};
            if (hosted.has_value()) data.insert("suggestion", *hosted ? "wait" : "call");
            return data;
        }
    };
    void enable(const QString &home) {
        const QFileInfo dir(home);
        if (home.isEmpty() || !dir.isAbsolute() || dir.isSymLink() ||
            !dir.isDir() || dir.ownerId() != ::getuid() ||
            dir.permissions() & (QFile::WriteGroup | QFile::WriteOther)) return;
        const auto id = read(home + "/.crux-home-profile");
        if (id.size() != 64 || QByteArray::fromHex(id).toHex() != id) return;
        root = dir.canonicalFilePath();
        if (root.isEmpty()) return;
        profile = id;
    }
    bool vacant() const {
        return freeSlot() >= 0;
    }
    static QByteArray pin(const QSslCertificate &cert) {
        const auto key = cert.publicKey().toDer();
        if (key.isEmpty()) return {};
        return QCryptographicHash::hash(key, QCryptographicHash::Sha256).toHex();
    }
    static bool allowed(const QHostAddress &ip) {
#if defined(TV_EXCHANGE_LOOPBACK_TEST) && !defined(TV_DIRECT_ROUTED_TEST)
        return ip == QHostAddress::LocalHost;
#else
        return TvDirect::routable(ip);
#endif
    }
    static bool validName(const QString &name) {
        static const QRegularExpression safe(QStringLiteral("^[A-Za-z0-9][A-Za-z0-9 '-]{0,23}$"));
        return name.trimmed() == name && safe.match(name).hasMatch();
    }
private:
    Route at(int slot) const {
        auto obj = QJsonDocument::fromJson(read(path(slot))).object();
        const auto ringing = obj.take("ringing");
        const auto name = obj.take("label");
        if ((!ringing.isUndefined() && !ringing.isBool()) ||
            (!name.isUndefined() && !validName(name.toString()))) return {};
        const auto hosted = obj.value("hosted");
        if ((!hosted.isUndefined() && !hosted.isBool()) || obj.size() != (hosted.isBool() ? 6 : 5) ||
            obj.value("profile").toString() != QString::fromLatin1(profile)) return {};
        const QHostAddress peer(obj.value("peer").toString());
        const auto port = obj.value("port").toInt();
        const auto pin = obj.value("pin").toString().toLatin1();
        const auto der = QByteArray::fromBase64(obj.value("secret").toString().toLatin1(),
                                                QByteArray::AbortOnBase64DecodingErrors);
        if (!allowed(peer) || port < 49152 || port > 65535 ||
            pin.size() != 64 || QByteArray::fromHex(pin).toHex() != pin ||
            der.isEmpty() || der.size() > 512 || QSslKey(der, QSsl::Ec, QSsl::Der).isNull()) return {};
        Route route{peer, quint16(port), pin, der};
        route.slot = slot;
        route.ringing = ringing.toBool();
        route.label = name.toString();
        if (hosted.isBool()) route.hosted = hosted.toBool();
        return route;
    }
    QByteArray encode(const Route &route) const {
        QJsonObject obj{
            {"profile", QString::fromLatin1(profile)}, {"peer", route.peer.toString()},
            {"port", int(route.port)}, {"pin", QString::fromLatin1(route.pin)},
            {"secret", QString::fromLatin1(route.secret.toBase64())}
        };
        if (route.hosted.has_value()) obj.insert("hosted", *route.hosted);
        if (route.ringing) obj.insert("ringing", true);
        if (!route.label.isEmpty()) obj.insert("label", route.label);
        return QJsonDocument(obj).toJson(QJsonDocument::Compact);
    }
public:
    QList<Route> all() const {
        QList<Route> routes;
        if (current()) for (int i = 0; i < capacity; ++i) {
            auto route = at(i);
            if (route.port) routes.append(route);
        }
        return routes;
    }
    Route load(const QString &id = {}) const {
        const auto routes = all();
        if (id.isEmpty() && routes.size() == 1) return routes.first();
        for (const auto &r : routes) if (r.id() == id) return r;
        return {};
    }
    bool save(const Route &route) const {
        if (!current() || !allowed(route.peer) || route.port < 49152 ||
            route.pin.size() != 64 || QByteArray::fromHex(route.pin).toHex() != route.pin ||
            route.secret.size() > 512 || QSslKey(route.secret, QSsl::Ec, QSsl::Der).isNull() ||
            route.ringing || !route.label.isEmpty()) return false;
        QLockFile lock(path(0) + ".lock");
        if (!lock.tryLock()) return false;
        const int slot = freeSlot();
        if (slot < 0) return false;
        for (const auto &r : all()) if (r.pin == route.pin || r.port == route.port) return false;
        const auto bytes = encode(route);
        QTemporaryFile temp(path(slot) + ".XXXXXX");
        if (!temp.open() || temp.write(bytes) != bytes.size() || !temp.flush() ||
            ::fsync(temp.handle()) || !current() ||
            ::link(QFile::encodeName(temp.fileName()), QFile::encodeName(path(slot)))) return false;
        return temp.remove() && syncDir() && at(slot).pin == route.pin;
    }
    bool update(const QString &id, std::optional<bool> ringing, const QString &label = {}) const {
        if (!current() || id.isEmpty() || (!ringing.has_value() && !validName(label))) return false;
        QLockFile lock(path(0) + ".lock");
        if (!lock.tryLock()) return false;
        auto r = load(id);
        if (!r.port) return false;
        if (ringing.has_value()) r.ringing = *ringing;
        else {
            // Reserve automatic names even for vacant slots. A later
            // enrollment must never inherit another contact's display name.
            for (int i=0; i<capacity; ++i)
                if (i!=r.slot && !label.compare("TV " + QString::number(i+1), Qt::CaseInsensitive)) return false;
            for (const auto &other : all())
                if (other.slot != r.slot && !other.title().compare(label, Qt::CaseInsensitive)) return false;
            r.label = label;
        }
        const auto bytes = encode(r);
        QSaveFile file(path(r.slot));
        return file.open(QIODevice::WriteOnly) &&
            file.setPermissions(QFile::ReadOwner | QFile::WriteOwner) &&
            file.write(bytes) == bytes.size() && file.flush() && !::fsync(file.handle()) &&
            current() && file.commit() && syncDir();
    }
    bool forget(const QString &id = {}) const {
        if (!current()) return false;
        QLockFile lock(path(0) + ".lock");
        if (!lock.tryLock()) return false;
        auto r = load(id);
        return r.port && current() && QFile::remove(path(r.slot)) && syncDir();
    }
};
