#pragma once

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QHash>
#include <QMap>
#include <QStringList>
#include <QUrl>
#include <QUuid>
#include <QVariantList>
#include <functional>
#include <utility>

// A shortcut for a drive the OS has already mounted. This never mounts a
// disk, asks for privileges, or exposes a path to the browser or model.
class ExportVolumes {
    using Reader = std::function<QByteArray()>;
    static QByteArray mountTable() {
#if defined(Q_OS_LINUX) && defined(HOME_DEVICE)
        QFile file(QStringLiteral("/proc/self/mountinfo"));
        if (file.open(QIODevice::ReadOnly)) {
            constexpr int limit=1024*1024;
            const auto data=file.read(limit+1);
            if (data.size()<=limit && data.endsWith('\n') && file.error()==QFileDevice::NoError) return data;
        }
#endif
        return {};
    }
    struct Volume {
        QString path;
        QByteArray record;
    };
    Reader read;
    QStringList bases;
    QString home;
    QHash<QString,Volume> offered;

    static bool readable(const QString &path) {
        if (!path.startsWith('/') || QDir::cleanPath(path)!=path || path.contains(QChar::Null)) return false;
        const QFileInfo info(path);
        return info.isDir() && info.isReadable() && info.isExecutable() && info.canonicalFilePath()==path;
    }
    static QString encoded(const QString &path) {
        return QUrl::fromLocalFile(path).toString(QUrl::FullyEncoded);
    }
    static QString local(const QString &text) {
        const QUrl url(text);
        if (!url.isLocalFile() || !url.authority().isEmpty() || url.hasQuery() || url.hasFragment()) return {};
        auto path=url.toLocalFile();
        if (path.size()>1 && path.endsWith('/')) path.chop(1);
        return path;
    }
    // A stacked mount can hide the original while its record is still
    // present. A nested mount can lead out onto another device or network.
    // Index all paths, including mounts we would never offer themselves.
    using Mounts=QMap<QByteArray,QByteArray>;
    Mounts mounts() const {
        Mounts result;
        for (const auto &line:read().split('\n')) {
            const auto path=line.split(' ').value(4);
            if (path.isEmpty()) continue;
            if (result.contains(path)) result[path].clear();
            else result.insert(path,line);
        }
        return result;
    }
    static bool available(const Mounts &table,const QByteArray &record) {
        const auto path=record.split(' ').value(4);
        if (table.value(path)!=record) return false;
        const auto prefix=path+'/';
        const auto next=table.lowerBound(prefix);
        return next==table.cend() || !next.key().startsWith(prefix);
    }
    // Linux mountinfo escapes spaces and backslashes. Decode exactly once.
    // Skip paths with control characters and names that cannot round-trip.
    static QString point(QByteArray path) {
        if (path.contains("\\011") || path.contains("\\012")) return {};
        path.replace("\\040"," ").replace("\\134","\\");
        const auto value=QString::fromUtf8(path);
        if (value.toUtf8()!=path) return {};
        for (const auto ch:value)
            if (!ch.isPrint() || ch.category()==QChar::Other_Format) return {};
        return value;
    }
public:
    // Tests inject synthetic records and a temporary directory directly.
    explicit ExportVolumes(Reader reader=mountTable,
                           QStringList roots={"/run/media/","/media/","/mnt/"},
                           QString initial=QDir::homePath())
        : read(std::move(reader)), bases(std::move(roots)), home(std::move(initial)) {}
    QVariantList list() {
        offered.clear();
        QVariantList result;
        const auto records=mounts();
        for (const auto &record:records) {
            const auto fields=record.split(' ');
            const int dash=fields.indexOf("-");
            if (dash<6 || fields.size()<dash+4 || fields[3]!="/" ||
                !fields[dash+2].startsWith("/dev/") || fields[dash+2].startsWith("/dev/loop")) continue;
            const auto path=point(fields[4]);
            bool allowed=false;
            for (const auto &base:bases)
                if (path.startsWith(base) && path.size()>base.size()) allowed=true;
            if (!allowed || !available(records,record) || !readable(path)) continue;
            const auto key=QUuid::createUuid().toString(QUuid::WithoutBraces);
            offered.insert(key,Volume{path,record});
            result.append(QVariantMap{{"key",key},{"name",path}});
            if (result.size()==16) break;
        }
        return result;
    }
    QString root(const QString &key) const {
        if (key.isEmpty()) {
            const auto canonical=QFileInfo(home).canonicalFilePath();
            return readable(canonical) ? encoded(canonical) : QString();
        }
        const auto found=offered.constFind(key);
        if (found==offered.cend() || !available(mounts(),found->record) || !readable(found->path)) return {};
        return encoded(found->path);
    }
    QString checked(const QString &key,const QString &requested,const QString &current,const QString &selected) const {
        const auto base=local(root(key)), dir=local(requested), target=local(selected);
        if (base.isEmpty() || dir!=local(current) || !readable(dir) || !readable(target)) return {};
        if (!key.isEmpty()) {
            const auto inside=[&](const QString &p) {return p==base || p.startsWith(base+'/');};
            if (!inside(dir) || !inside(target)) return {};
        }
        if (target!=dir && QFileInfo(target).absolutePath()!=dir && QFileInfo(dir).absolutePath()!=target) return {};
        return encoded(target);
    }
};
