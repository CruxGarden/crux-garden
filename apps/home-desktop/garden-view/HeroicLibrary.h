#pragma once

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QSet>
#include <QStandardPaths>
#include <QVariantList>
#include <algorithm>

// Only read Heroic's two game lists on request. Never inspect its account,
// tokens or executable paths. A game ID cannot supply launch arguments.
namespace HeroicLibrary {
inline bool validId(const QString &id) {
    static const QRegularExpression numeric(QStringLiteral("\\A[1-9][0-9]{0,18}\\z"));
    return numeric.match(id).hasMatch();
}
inline QString request(const QString &id) {
    return validId(id) ? QStringLiteral("heroic://launch/gog/")+id : QString();
}
inline QJsonArray entries(const QString &path,const QString &key) {
    const QFileInfo info(path);
    constexpr int limit=16*1024*1024;
    if (!info.isFile() || info.size()>limit || info.canonicalFilePath()!=path) return {};
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly)) return {};
    auto bytes=file.read(limit+1);
    if (bytes.size()>limit || !file.atEnd()) return {};
    return QJsonDocument::fromJson(bytes).object().value(key).toArray();
}
inline QVariantList read(const QString &config) {
    if (!QDir::isAbsolutePath(config) || config.startsWith("//")) return {};
    const QDir heroic(QDir(config).filePath("heroic"));
    const auto local=entries(heroic.filePath("gog_store/installed.json"),"installed");
    QSet<QString> installed,seen;
    for (const auto &entry:local) {
        const auto row=entry.toObject();
        const auto id=row.value("appName").toString();
        if (validId(id) && !row.value("is_dlc").toBool()) installed.insert(id);
    }
    const auto games=entries(heroic.filePath("store_cache/gog_library.json"),"games");
    QVariantList result;
    for (const auto &entry:games) {
        const auto row=entry.toObject();
        const auto id=row.value("app_name").toString();
        if (!validId(id) || seen.contains(id) || row.value("is_dlc").toBool() ||
            row.value("runner").toString()!="gog") continue;
        QString title=row.value("title").toString();
        static const QRegularExpression controls(QStringLiteral("[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]"));
        title=title.remove(controls).simplified().left(120);
        if (title.isEmpty()) continue;
        seen.insert(id);
        result.append(QVariantMap{{"id",id},{"title",title},{"installed",installed.contains(id)}});
        if (result.size()>=5000) break;
    }
    std::sort(result.begin(),result.end(),[](const QVariant &a,const QVariant &b){
        const auto x=a.toMap(),y=b.toMap();
        if (x["installed"]!=y["installed"]) return x["installed"].toBool();
        return QString::localeAwareCompare(x["title"].toString(),y["title"].toString())<0;
    });
    return result;
}
inline QVariantList games(const QString &launcher) {
    if (launcher.isEmpty()) return {};
#ifdef Q_OS_MACOS
    return read(QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation));
#elif defined(Q_OS_WIN)
    return read(QDir::fromNativeSeparators(qEnvironmentVariable("APPDATA")));
#elif defined(Q_OS_LINUX)
    return read(launcher=="/usr/bin/flatpak"
        ? QDir::homePath()+"/.var/app/com.heroicgameslauncher.hgl/config"
        : QStandardPaths::writableLocation(QStandardPaths::GenericConfigLocation));
#else
    return {};
#endif
}
} // namespace HeroicLibrary
