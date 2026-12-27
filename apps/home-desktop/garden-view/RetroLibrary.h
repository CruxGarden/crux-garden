#pragma once

#include <QDirIterator>
#include <QFile>
#include <QRegularExpression>
#include <QStandardPaths>
#include <QStorageInfo>
#include <QVariantList>
#include <algorithm>

// The private Home pipe identifies a mounted grant. The UI can select only
// a listed cartridge and the name of one installed, compatible core.
namespace RetroLibrary {
inline bool mounted(const QString &root) {
#ifdef Q_OS_MACOS
    if (!root.endsWith("-RetroArch/Media") || !QDir::isAbsolutePath(root) ||
        root.startsWith("//") || root.contains('#') || QFileInfo(root).canonicalFilePath()!=root) return false;
    const QStorageInfo volume(root);
    return volume.isValid() && volume.isReady() && volume.isReadOnly() &&
           volume.fileSystemType()=="webdav" && volume.rootPath()==root;
#else
    Q_UNUSED(root)
    return false;
#endif
}

inline QString coreDirectory() {
    return QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation)+"/RetroArch/cores";
}
inline QString core(const QString &dir,bool nes,const QString &choice) {
    if (nes ? choice!="Nestopia" && choice!="FCEUmm" : choice!="Gambatte" && choice!="SameBoy")
        return {};
    const QFileInfo binary(dir+"/"+choice.toLower()+"_libretro.dylib");
    return binary.isFile() && binary.isReadable() && binary.canonicalFilePath()==binary.filePath()
        ? binary.filePath() : QString();
}
inline QStringList cores(const QString &dir,bool nes) {
    QStringList found;
    for (const auto name:{"Nestopia","FCEUmm","Gambatte","SameBoy"})
        if (!core(dir,nes,name).isEmpty()) found.append(name);
    return found;
}
inline QVariantMap describe(const QString &name,const QStringList &nes,const QStringList &gb) {
    // Match only single-file names produced by the read-only Games view.
    // RetroArch treats '#' as an archive path separator.
    static const QRegularExpression format(QStringLiteral(
        "\\A([^./\\\\:#\\p{Cc}\\p{Cf}][^/\\\\:#\\p{Cc}\\p{Cf}]{0,179}) \\[([0-9a-f]{16})\\]\\.(nes|gb|gbc)\\z"));
    const auto match=format.match(name);
    if (!match.hasMatch()) return {};
    const auto ext=match.captured(3);
    return {{"id",name},{"title",match.captured(1)},{"system",ext=="nes" ? "NES" :
            ext=="gbc" ? "Game Boy Color" : "Game Boy"},{"cores",ext=="nes" ? nes : gb}};
}
inline QVariantList read(const QString &root,const QString &dir) {
    const auto games=root+"/Games";
    if (!QDir::isAbsolutePath(games) || QFileInfo(games).canonicalFilePath()!=games) return {};
    const auto nes=cores(dir,true),gb=cores(dir,false);
    QDirIterator files(games,QDir::Files|QDir::NoSymLinks);
    QVariantList list;
    while (list.size()<5000 && files.hasNext()) {
        const auto row=describe(files.nextFileInfo().fileName(),nes,gb);
        if (!row.isEmpty()) list.append(row);
    }
    std::sort(list.begin(),list.end(),[](const QVariant &a,const QVariant &b) {
        return QString::localeAwareCompare(a.toMap()["id"].toString(),b.toMap()["id"].toString())<0;
    });
    return list;
}
inline QStringList arguments(const QString &root,const QString &dir,const QVariantMap &game,const QString &choice) {
    const auto name=game.value("id").toString();
    if (game.isEmpty() || game!=describe(name,cores(dir,true),cores(dir,false))) return {};
    const auto library=core(dir,name.endsWith(".nes"),choice);
    const QFileInfo file(root+"/Games/"+name);
    if (library.isEmpty() || !file.isAbsolute() || !file.isFile() ||
        file.canonicalFilePath()!=file.filePath() || file.size()<16 || file.size()>8*1024*1024) return {};
    // The owner revalidates the game header and live membership on GET.
    QFile cartridge(file.filePath());
    if (!cartridge.open(QIODevice::ReadOnly) || cartridge.read(16).size()!=16) return {};
    return {"-L",library,file.filePath()};
}
} // namespace RetroLibrary
