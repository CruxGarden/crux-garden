#pragma once

#include "HeroicLibrary.h"
#include "SteamLibrary.h"
#include <QDir>
#include <QFileInfo>
#include <QStringList>
#include <QVariantList>

// The TV session may use only these system Flatpaks. No native desktop
// fallbacks, custom executables, account URLs or user-selected arguments.
namespace TvClients {
inline QString appId(const QString &client) {
    if (client=="heroic") return QStringLiteral("com.heroicgameslauncher.hgl");
    if (client=="steam") return QStringLiteral("com.valvesoftware.Steam");
    if (client=="retroarch") return QStringLiteral("org.libretro.RetroArch");
    if (client=="jellyfin") return QStringLiteral("org.jellyfin.JellyfinDesktop");
    return {};
}

inline bool available(const QString &client,const QString &root={}) {
    const auto id=appId(client);
    if (id.isEmpty()) return false;
    // The optional fixture root never contributes to the launch command.
    if (!root.isEmpty() && (!QDir::isAbsolutePath(root) || root.startsWith("//") ||
        QDir::cleanPath(root)!=root || root.contains(QChar::Null))) return false;
    const QFileInfo launcher(root+"/usr/bin/flatpak");
    if (!launcher.isFile() || !launcher.isExecutable() ||
        launcher.canonicalFilePath()!=launcher.filePath()) return false;
    const QString app=root+"/var/lib/flatpak/app/"+id+"/";
    const QFileInfo metadata(app+"current/active/metadata");
    // Flatpak's current and active are symlinks. Resolve them, but never
    // accept a redirect into a sibling deployment or a per-user installation.
    if (!metadata.isFile() || !metadata.isReadable() || metadata.isSymLink() ||
        !metadata.canonicalFilePath().startsWith(app)) return false;
#ifdef Q_OS_LINUX
    if (root.isEmpty()) {
        const auto trusted=[](const QFileInfo &file) {
            return file.ownerId()==0 && !(file.permissions() & (QFile::WriteGroup|QFile::WriteOther));
        };
        return trusted(launcher) && trusted(metadata);
    }
#else
    if (root.isEmpty()) return false;
#endif
    return true;
}

// Caller checks availability and current installed-game membership, then
// passes this vector directly to /usr/bin/flatpak, never through a shell.
inline QStringList arguments(const QString &client,const QString &game={}) {
    const auto id=appId(client);
    if (id.isEmpty()) return {};
    // Reset inherited grants, including per-path exceptions and overrides.
    // Flatpak still supplies the client's private writable storage.
    QStringList args{"run","--system","--nofilesystem=host:reset","--nofilesystem=home",id};
    if (client=="steam") args.append("-gamepadui");
    if (client=="retroarch") args.append("--fullscreen");
    if (client=="jellyfin") args.append({"--fullscreen","--tv"});
    if (!game.isEmpty()) {
        const auto request=client=="heroic" ? HeroicLibrary::request(game) :
                           client=="steam" ? SteamLibrary::request(game) : QString();
        if (request.isEmpty()) return {};
        args.append(request);
    }
    return args;
}

inline QVariantList games(const QString &client,const QString &home=QDir::homePath()) {
    if ((client!="heroic" && client!="steam") || !QDir::isAbsolutePath(home) ||
        home.startsWith("//") || home.contains(QChar::Null) || QDir::cleanPath(home)!=home) return {};
    // On Fedora Atomic /home may itself resolve to /var/home. Anchor there,
    // then reject redirected app directories, caches and game manifests.
    const auto base=QFileInfo(home).canonicalFilePath();
    if (base.isEmpty() || QDir(base).isRoot()) return {};
    const auto app=base+"/.var/app/"+appId(client);
    if (QFileInfo(app).canonicalFilePath()!=app) return {};
    if (client=="heroic") return HeroicLibrary::read(app+"/config");
    // Steam normally persists its private home; some installations put
    // Steam directly in XDG_DATA_HOME. Never follow libraryfolders.vdf.
    const auto folder=app+"/.local/share/Steam/steamapps";
    return SteamLibrary::read(QFileInfo(folder).isDir() ? folder : app+"/data/Steam/steamapps");
}
} // namespace TvClients
