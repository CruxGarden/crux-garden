#pragma once

#include "TvDirect.h"
#include <QCryptographicHash>
#include <QFileInfo>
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

// One optional, private, profile-bound return route. No paths or destinations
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
    QString path() const { return root + "/.crux-tv-direct"; }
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
        struct stat st{};
        return current() && ::lstat(QFile::encodeName(path()), &st) < 0 && errno == ENOENT;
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
    Route load() const {
        if (!current()) return {};
        const auto obj = QJsonDocument::fromJson(read(path())).object();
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
        if (hosted.isBool()) route.hosted = hosted.toBool();
        return route;
    }
    bool save(const Route &route) const {
        if (!vacant() || !allowed(route.peer) || route.port < 49152 ||
            route.pin.size() != 64 || route.secret.isEmpty()) return false;
        QJsonObject obj{
            {"profile", QString::fromLatin1(profile)}, {"peer", route.peer.toString()},
            {"port", int(route.port)}, {"pin", QString::fromLatin1(route.pin)},
            {"secret", QString::fromLatin1(route.secret.toBase64())}
        };
        if (route.hosted.has_value()) obj.insert("hosted", *route.hosted);
        const auto bytes = QJsonDocument(obj).toJson(QJsonDocument::Compact);
        // Install the complete 0600 record without replacing a previous pair.
        QTemporaryFile temp(path() + ".XXXXXX");
        if (!temp.open() || temp.write(bytes) != bytes.size() || !temp.flush() ||
            ::fsync(temp.handle()) || !vacant() ||
            ::link(QFile::encodeName(temp.fileName()), QFile::encodeName(path()))) return false;
        return temp.remove() && syncDir() && load().pin == route.pin;
    }
    bool forget() const {
        return !load().pin.isEmpty() && QFile::remove(path()) && syncDir();
    }
};
