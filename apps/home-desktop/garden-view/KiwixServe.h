#pragma once

#include <QCoreApplication>
#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QFutureWatcher>
#include <QProcess>
#include <QPromise>
#include <QRegularExpression>
#include <QStorageInfo>
#include <QThreadPool>
#include <QUrl>
#include <QUuid>
#include <memory>

// A selected archive is data, never a command. Do not use PATH, a manifest,
// the current directory, a user-supplied executable or a shell association.
namespace Wikipedia {
inline QString installedServer() {
    QStringList candidates;
#if defined(HOME_DEVICE)
    candidates={"/usr/bin/kiwix-serve"};
#elif defined(Q_OS_MACOS)
    candidates={"/opt/homebrew/bin/kiwix-serve","/usr/local/bin/kiwix-serve",
                "/Applications/Kiwix.app/Contents/MacOS/kiwix-serve"};
#elif defined(Q_OS_LINUX)
    candidates={"/usr/bin/kiwix-serve","/usr/local/bin/kiwix-serve"};
#elif defined(Q_OS_WIN)
    candidates={"C:/Program Files/Kiwix/kiwix-serve.exe","C:/Program Files/kiwix-tools/kiwix-serve.exe"};
#endif
    for (const auto &path:candidates) {
        const QFileInfo info(path);
        if (!info.isFile() || !info.isExecutable()) continue;
#ifdef Q_OS_UNIX
        if (info.permission(QFileDevice::WriteOther)) continue;
#endif
        const auto real=info.canonicalFilePath();
        if (real==path) return real;
#ifdef Q_OS_MACOS
        auto prefix=info.dir();
        if (prefix.dirName()=="bin" && prefix.cdUp() &&
            real.startsWith(prefix.path()+"/Cellar/kiwix-tools/") && real.endsWith("/bin/kiwix-serve"))
            return real;
#endif
    }
    return {};
}

inline QString archiveId(const QUrl &url) {
    if (!url.isLocalFile() || !url.authority().isEmpty() || url.hasQuery() || url.hasFragment()) return {};
    const auto path=url.toLocalFile();
    if (path.startsWith("//") || path.contains('\\') || path.contains(QChar::Null) ||
        !path.endsWith(".zim",Qt::CaseInsensitive)) return {};
    const QFileInfo info(path);
    if (!info.isAbsolute() || info.isSymLink() || !info.isFile() || info.size()<80) return {};
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly)) return {};
    const auto header=file.read(24);
    if (header.size()!=24 || !header.startsWith("ZIM\x04")) return {};
    const auto id=QUuid::fromRfc4122(header.mid(8,16));
    return id.isNull() ? QString{} : id.toString(QUuid::WithoutBraces);
}

// Only an administrator supplies TV editions. Never scan imports, USB
// drives or a path provided by the renderer. The server reads in place.
struct TvShelf {
    QString path="/var/lib/crux-wikipedia";
    uint owner=0;

    bool trusted(const QFileInfo &info) const {
        return info.ownerId()==owner && !info.isSymLink() && info.isReadable() &&
               !(info.permissions() & (QFileDevice::WriteGroup|QFileDevice::WriteOther)) &&
               info.canonicalFilePath()==info.filePath();
    }
    bool available() const {
        const QFileInfo folder(path);
        return folder.isDir() && trusted(folder);
    }
    bool accepts(const QFileInfo &file) const {
        const auto name=file.fileName();
        static const QRegularExpression unsafe(R"([\p{Cc}\p{Cf}\\])");
        return file.path()==path && name.endsWith(".zim",Qt::CaseInsensitive) &&
               !name.startsWith('.') && !unsafe.match(name).hasMatch() &&
               file.isFile() && trusted(file);
    }
    QStringList list() const {
        if (!available()) return {};
        QStringList names;
        QDirIterator files(path,{"*.zim"},QDir::Files|QDir::NoSymLinks);
        while (files.hasNext() && names.size()<128) {
            files.next();
            if (accepts(files.fileInfo())) names.append(files.fileName());
        }
        names.sort(Qt::CaseInsensitive);
        return names;
    }
};

inline bool libraryMounted(const QString &mount) {
#ifdef Q_OS_MACOS
    if (!mount.endsWith("-Kiwix/Media") || !QDir::isAbsolutePath(mount) || mount.startsWith("//") ||
        QFileInfo(mount).canonicalFilePath()!=mount) return false;
    const QStorageInfo volume(mount);
    return volume.isValid() && volume.isReady() && volume.isReadOnly() &&
           volume.fileSystemType()=="webdav" && volume.rootPath()==mount;
#else
    Q_UNUSED(mount)
    return false;
#endif
}

inline QString displayName(QString name) {
    static const QRegularExpression suffix(R"( \[([0-9a-f]{16})\]\.zim$)",QRegularExpression::CaseInsensitiveOption);
    return name.replace(suffix,".zim");
}

inline QStringList mountedArchives(const QString &mount) {
    QStringList names;
    if (mount.isEmpty() || !QDir::isAbsolutePath(mount)) return {};
    const QFileInfo dir(QDir(mount).filePath("Archives"));
    if (dir.isSymLink() || !dir.isDir()) return {};
    QDirIterator files(dir.filePath(),{"*.zim"},QDir::Files|QDir::NoSymLinks);
    while (files.hasNext() && names.size()<128) {
        files.next();
        names.append(files.fileName());
    }
    names.sort(Qt::CaseInsensitive);
    return names;
}

inline void prepareServer(QProcess &child,const QString &program,int port,const QString &path) {
    child.setProgram(program);
    child.setArguments({"-i","127.0.0.1","-p",QString::number(port),"-b","-a",
                        QString::number(QCoreApplication::applicationPid()),path});
    child.setWorkingDirectory(QFileInfo(program).absolutePath());
    child.setStandardInputFile(QProcess::nullDevice());
    child.setStandardOutputFile(QProcess::nullDevice());
    child.setStandardErrorFile(QProcess::nullDevice());
    QProcessEnvironment env;
    const auto source=QProcessEnvironment::systemEnvironment();
    for (const auto &key:{"HOME","USERPROFILE","SystemRoot","LANG","TMPDIR","TEMP","TMP"})
        if (source.contains(key)) env.insert(key,source.value(key));
    child.setProcessEnvironment(env);
}

// Reading a header on a mounted library may involve a slow filesystem.
template<class Job,class Done>
void inspect(QObject *owner,Job job,Done done) {
    using Result=decltype(job());
    auto promise=std::make_shared<QPromise<Result>>();
    promise->start();
    auto *watcher=new QFutureWatcher<Result>(owner);
    QObject::connect(watcher,&QFutureWatcher<Result>::finished,owner,[watcher,done] {
        watcher->deleteLater();
        if (!watcher->isCanceled()) done(watcher->result());
    });
    watcher->setFuture(promise->future());
    QThreadPool::globalInstance()->start([promise,job] {
        promise->addResult(job());
        promise->finish();
    });
}
} // namespace Wikipedia
