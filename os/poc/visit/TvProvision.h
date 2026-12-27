#pragma once
#include <QFile>
#ifdef TV_EXCHANGE_LOOPBACK_TEST
#include <QHash>
// No filesystem or environment-controlled paths in the synthetic grant fixture.
inline QHash<QByteArray, QByteArray> tvTestGrants;
#else
#include <cerrno>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

// Read only dedicated TV grants from a root-managed private directory.
// No owner profile, environment overrides, links or writable grants.
inline QByteArray tvProvision(const char *name, bool *absent = nullptr) {
    if (absent) *absent = false;
    if (QByteArrayView(name) != "tv-call.json" && QByteArrayView(name) != "tv-relay.json" &&
        QByteArrayView(name) != "tv-group.json" && QByteArrayView(name) != "tv-group-relay.json")
        return {};
#ifdef TV_EXCHANGE_LOOPBACK_TEST
    if (absent) *absent = !tvTestGrants.contains(name);
    return tvTestGrants.value(name);
#else
    const int dir = ::open("/etc/crux-garden", O_DIRECTORY | O_NOFOLLOW | O_RDONLY | O_CLOEXEC);
    if (dir < 0) {
        if (absent && errno == ENOENT) *absent = true;
        return {};
    }
    struct stat info{};
    const bool secure = ::fstat(dir, &info) == 0 && info.st_uid == 0 && !(info.st_mode & 0022);
    const int fd = secure ? ::openat(dir, name, O_NOFOLLOW | O_RDONLY | O_CLOEXEC | O_NONBLOCK) : -1;
    if (absent && secure && fd < 0 && errno == ENOENT) *absent = true;
    ::close(dir);
    if (fd < 0) return {};
    QFile file;
    if (!file.open(fd, QIODevice::ReadOnly, QFileDevice::AutoCloseHandle)) {
        ::close(fd);
        return {};
    }
    if (::fstat(fd, &info) || !S_ISREG(info.st_mode) || info.st_uid != 0 ||
        info.st_gid != ::getegid() || (info.st_mode & 07777) != 0640 ||
        info.st_nlink != 1 || info.st_size < 1 || info.st_size > 4096)
        return {};
    const auto bytes = file.read(4097);
    if (bytes.size() != info.st_size) return {};
    return bytes;
#endif
}
