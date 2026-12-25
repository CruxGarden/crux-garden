#pragma once
#include <QFile>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

// Read only dedicated TV grants from a root-managed private directory.
// No owner profile, environment overrides, links or writable grants.
inline QByteArray tvProvision(const char *name) {
    if (QByteArrayView(name) != "tv-call.json" && QByteArrayView(name) != "tv-relay.json")
        return {};
    const int dir = ::open("/etc/crux-garden", O_DIRECTORY | O_NOFOLLOW | O_RDONLY | O_CLOEXEC);
    if (dir < 0) return {};
    struct stat info{};
    const bool secure = ::fstat(dir, &info) == 0 && info.st_uid == 0 && !(info.st_mode & 0022);
    const int fd = secure ? ::openat(dir, name, O_NOFOLLOW | O_RDONLY | O_CLOEXEC | O_NONBLOCK) : -1;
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
}
