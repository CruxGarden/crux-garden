#pragma once

#include <QDir>
#include <QFile>
#include <QHash>
#include <QUrl>
#include <QUuid>
#include <QVariantList>
#include <functional>
#include <utility>
#include <vector>
#if defined(Q_OS_MACOS)
#include <sys/mount.h>
#elif defined(Q_OS_WIN)
#include <qt_windows.h>
#endif

// Desktop shortcuts to local volumes already mounted by the user. Listing
// reads the OS mount table only. Never walk drives or query network capacity.
class BackupVolumes {
public:
    struct Mount {
        QString root;
        QByteArray identity;
        bool local;
        bool offer;
    };
    using Reader = std::function<QList<Mount>()>;

    static QList<Mount> linuxMounts(const QByteArray &table) {
        QList<Mount> result;
        for (const auto &line:table.split('\n')) {
            const auto parts=line.split(' ');
            const auto dash=parts.indexOf("-");
            if (dash<6 || parts.size()<dash+4) continue;
            auto raw=parts[4];
            raw.replace("\\040"," ").replace("\\011","\t").replace("\\012","\n").replace("\\134","\\");
            const auto root=QString::fromUtf8(raw);
            if (root.toUtf8()!=raw) continue;
            const auto &device=parts[dash+2];
            const auto &type=parts[dash+1];
            const bool local=device.startsWith("/dev/") && !device.startsWith("/dev/loop") &&
                !type.startsWith("nfs") && !type.startsWith("fuse.") &&
                type!="cifs" && type!="smb3" && type!="autofs";
            const bool removable=parts[3]=="/" && (root.startsWith("/media/") ||
                root.startsWith("/run/media/") || root.startsWith("/mnt/"));
            result.append(Mount{root,line,local,removable});
        }
        return result;
    }
private:
    static QList<Mount> mounted() {
#if defined(Q_OS_MACOS)
        const int count=getfsstat(nullptr,0,MNT_NOWAIT);
        if (count<=0 || count>4096) return {};
        std::vector<struct statfs> entries(count+1);
        const int actual=getfsstat(entries.data(),int(entries.size()*sizeof(struct statfs)),MNT_NOWAIT);
        if (actual>count+1) return {};
        QList<Mount> rows;
        for (int i=0;i<actual;++i) {
            const auto &entry=entries[i];
            const auto root=QFile::decodeName(entry.f_mntonname);
            const QByteArray device(entry.f_mntfromname);
            const bool offer=root.startsWith("/Volumes/") && root.count('/')==2 && device.startsWith("/dev/disk");
            const QByteArray fsid(reinterpret_cast<const char*>(&entry.f_fsid),sizeof(entry.f_fsid));
            rows.append(Mount{root,fsid+device,bool(entry.f_flags&MNT_LOCAL),offer});
        }
        return rows;
#elif defined(Q_OS_WIN)
        QList<Mount> rows;
        const auto drives=GetLogicalDrives();
        for (unsigned i=0;i<26;++i) {
            if (!(drives&(1u<<i))) continue;
            const wchar_t name[]={wchar_t(L'A'+i),L':',0};
            wchar_t target[1024];
            // A mapped share or a SUBST path is not a local disk mount.
            if (!QueryDosDeviceW(name,target,1024) ||
                !QString::fromWCharArray(target).startsWith("\\Device\\HarddiskVolume")) continue;
            const auto root=QString::fromWCharArray(name)+"/";
            const auto native=QDir::toNativeSeparators(root).toStdWString();
            const auto type=GetDriveTypeW(native.c_str());
            if (type!=DRIVE_REMOVABLE && type!=DRIVE_FIXED) continue;
            wchar_t volume[128];
            if (!GetVolumeNameForVolumeMountPointW(native.c_str(),volume,128)) continue;
            rows.append(Mount{root,QString::fromWCharArray(volume).toUtf8(),true,type==DRIVE_REMOVABLE});
        }
        return rows;
#elif defined(Q_OS_LINUX)
        QFile file("/proc/self/mountinfo");
        if (!file.open(QIODevice::ReadOnly)) return {};
        constexpr int limit=1024*1024;
        const auto data=file.read(limit+1);
        if (data.size()>limit || !data.endsWith('\n') || file.error()!=QFileDevice::NoError) return {};
        return linuxMounts(data);
#else
        return {};
#endif
    }
    Reader read;
    QHash<QString,Mount> choices;
    static bool printable(const QString &name) {
        for (const auto c:name)
            if (!c.isPrint() || c.category()==QChar::Other_Format) return false;
        return !name.isEmpty() && QDir::isAbsolutePath(name) && QDir::cleanPath(name)==name;
    }
public:
    explicit BackupVolumes(Reader reader=mounted):read(std::move(reader)) {}
    QVariantList list() {
        choices.clear();
        QVariantList result;
        const auto records=read();
        QHash<QString,int> counts;
        for (const auto &row:records) ++counts[row.root];
        for (const auto &row:records) {
            if (!row.offer || !row.local || counts.value(row.root)!=1 || !printable(row.root)) continue;
            const auto key=QUuid::createUuid().toString(QUuid::WithoutBraces);
            choices.insert(key,row);
            result.append(QVariantMap{{"name",QDir::toNativeSeparators(row.root)},{"key",key}});
            if (result.size()==16) break;
        }
        return result;
    }
    QUrl selected(const QString &key) const {
        const auto found=choices.constFind(key);
        if (found==choices.cend()) return {};
        bool seen=false;
        for (const auto &row:read()) {
            if (row.root!=found->root) continue;
            if (seen || !row.local || !row.offer || row.identity!=found->identity) return {};
            seen=true;
        }
        return seen?QUrl::fromLocalFile(found->root):QUrl();
    }
    static QString localPath(const QUrl &url) {
        if (!url.isValid() || !url.isLocalFile() || !url.authority().isEmpty() ||
            url.hasQuery() || url.hasFragment()) return {};
        const auto path=QDir::fromNativeSeparators(url.toLocalFile());
        if (path.startsWith("//") || path.contains(QChar::Null) || !QDir::isAbsolutePath(path) ||
            path.split('/').contains("..")) return {};
        return QDir::cleanPath(path);
    }
    // Reject network mappings even if the custom native dialog offers one.
    // The owner validates the selected directory and pins its identity.
    bool permits(const QString &path) const {
        if (path.isEmpty()) return false;
#if defined(Q_OS_WIN) || defined(Q_OS_MACOS)
        constexpr auto match=Qt::CaseInsensitive;
        bool allowed=false;
#else
        constexpr auto match=Qt::CaseSensitive;
        bool allowed=true;
#endif
        qsizetype depth=0;
        for (const auto &mount:read()) {
#ifdef Q_OS_LINUX
            // The root of a sandbox can be an overlay rather than a disk.
            if (mount.root=="/" && !mount.local) continue;
#endif
            const auto prefix=mount.root.endsWith('/')?mount.root:mount.root+'/';
            if (mount.root.size()<depth ||
                (path.compare(mount.root,match)!=0 && !path.startsWith(prefix,match))) continue;
            allowed=mount.root.size()>depth && mount.local;
            depth=mount.root.size();
        }
        return allowed;
    }
};
