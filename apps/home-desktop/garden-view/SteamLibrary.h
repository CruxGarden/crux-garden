#pragma once

#include <QDirIterator>
#include <QFile>
#include <QMap>
#include <QRegularExpression>
#include <QStandardPaths>
#include <QVariantList>
#include <algorithm>

// Steam owns the installations. Read only its default library on demand.
// Never follow paths to secondary libraries, inspect login data, run a game
// binary directly or pass launch options from an app manifest.
namespace SteamLibrary {
inline QString request(const QString &id) {
    bool ok=false;
    const auto number=id.toUInt(&ok);
    return ok && number && QString::number(number)==id ? QStringLiteral("steam://run/")+id : QString();
}

namespace Detail {
// The subset of Valve KeyValues written to appmanifest_*.acf. Read one
// document, keeping only direct scalar properties of AppState. In particular,
// nested depot/config entries must never override the title or the app ID.
class Manifest {
    QByteArray bytes;
    qsizetype pos=0;
    char next() {
        while (pos<bytes.size() && QByteArrayLiteral(" \r\n\t").contains(bytes[pos])) ++pos;
        return pos<bytes.size() ? bytes[pos] : '\0';
    }
    bool quoted(QByteArray &out) {
        if (next()!='"') return false;
        ++pos;
        while (pos<bytes.size()) {
            char ch=bytes[pos++];
            if (ch=='"') return true;
            if (ch=='\\' && pos<bytes.size() && (bytes[pos]=='\\' || bytes[pos]=='"'))
                ch=bytes[pos++];
            if (!ch) return false;
            out+=ch;
        }
        return false;
    }
    bool object(int level) {
        if (level>16 || next()!='{') return false;
        ++pos;
        while (next()!='}') {
            QByteArray key,value;
            if (!quoted(key)) return false;
            if (next()=='{') {
                if (!object(level+1)) return false;
                continue;
            }
            if (!quoted(value)) return false;
            if (level) continue;
            key=key.toLower();
            if (key!="appid" && key!="name" && key!="stateflags" && key!="installdir") continue;
            if (fields.contains(key) || !value.isValidUtf8()) return false;
            fields.insert(key,QString::fromUtf8(value));
        }
        ++pos;
        return true;
    }
public:
    QMap<QByteArray,QString> fields;
    bool parse(QByteArray raw) {
        bytes=std::move(raw);
        QByteArray root;
        if (!quoted(root) || root!="AppState" || !object(0)) return false;
        next();
        return pos==bytes.size();
    }
};
} // namespace Detail

inline QVariantList read(const QString &folder) {
    const QFileInfo base(folder);
    if (!base.isAbsolute() || folder.startsWith("//") || !base.isDir() ||
        base.canonicalFilePath()!=folder) return {};
    QVariantList games;
    QDirIterator entries(folder,{"appmanifest_*.acf"},QDir::Files|QDir::NoSymLinks);
    constexpr int limit=256*1024;
    qint64 budget=64*1024*1024;
    for (int count=0;count<5000 && budget>0 && entries.hasNext();++count) {
        const auto info=entries.nextFileInfo();
        const auto name=info.fileName();
        const auto id=info.completeBaseName().mid(QStringLiteral("appmanifest_").size());
        if (request(id).isEmpty() || name!="appmanifest_"+id+".acf" ||
            info.size()>limit || info.canonicalFilePath()!=info.filePath()) continue;
        QFile file(info.filePath());
        if (!file.open(QIODevice::ReadOnly)) continue;
        const auto data=file.read(limit+1);
        budget-=data.size();
        Detail::Manifest manifest;
        if (data.size()>limit || !file.atEnd() || file.error()!=QFileDevice::NoError ||
            !manifest.parse(data)) continue;
        const auto &fields=manifest.fields;
        if (fields.value("appid")!=id || fields.value("stateflags")!="4") continue;
        const auto dir=fields.value("installdir");
        static const QRegularExpression invalid(QStringLiteral("[/\\\\:\\p{Cc}]"));
        if (dir.isEmpty() || dir.endsWith('.') || dir.endsWith(' ') || dir.size()>255 ||
            dir.contains(invalid)) continue;
        const QFileInfo install(folder+"/common/"+dir);
        if (!install.isDir() || install.canonicalFilePath()!=install.filePath()) continue;
        static const QRegularExpression controls(QStringLiteral("[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]"));
        auto title=fields.value("name").remove(controls).simplified().left(120);
        if (title.isEmpty()) continue;
        games.append(QVariantMap{{"id",id},{"title",title},{"installed",true}});
    }
    std::sort(games.begin(),games.end(),[](const QVariant &a,const QVariant &b) {
        const auto x=a.toMap(),y=b.toMap();
        const auto order=QString::localeAwareCompare(x["title"].toString(),y["title"].toString());
        return order ? order<0 : x["id"].toString()<y["id"].toString();
    });
    return games;
}
inline QVariantList games(const QString &launcher) {
    if (launcher.isEmpty()) return {};
#ifdef Q_OS_MACOS
    return read(QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation)+"/Steam/steamapps");
#elif defined(Q_OS_WIN)
    return read(QFileInfo(launcher).absolutePath()+"/steamapps");
#elif defined(Q_OS_LINUX)
    const auto primary=QDir::homePath()+"/.local/share/Steam/steamapps";
    return read(QFileInfo(primary).isDir() ? primary : QDir::homePath()+"/.steam/debian-installation/steamapps");
#else
    return {};
#endif
}
} // namespace SteamLibrary
