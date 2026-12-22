#pragma once

#include <QFileInfo>
#include "HeroicLibrary.h"
#include "SteamLibrary.h"
#include <QProcess>
#include <QUrl>
#ifdef Q_OS_MACOS
#include <QSettings>
#elif defined(Q_OS_WIN)
#include <QStandardPaths>
#endif

namespace GameClients {
#ifndef HOME_DEVICE
namespace Detail {
inline bool executable(const QString &path) {
    const QFileInfo file(path);
    return file.isFile() && file.isExecutable() && file.canonicalFilePath()==path;
}

#ifdef Q_OS_UNIX
inline constexpr auto heroicId="com.heroicgameslauncher.hgl";
inline QString heroicFlatpak(const QString &root) {
    // Flatpak's current and active links must resolve inside this system app.
    const auto launcher=root+"/usr/bin/flatpak";
    const auto app=root+"/var/lib/flatpak/app/"+heroicId+"/";
    const QFileInfo metadata(app+"current/active/metadata");
    if (executable(launcher) && metadata.isFile() && metadata.isReadable() &&
        metadata.canonicalFilePath().startsWith(app)) return launcher;
    return {};
}
#endif

// Only discovery takes a fixture root. Never resolve a command from PATH,
// a URL handler, an environment variable or a value stored in the Garden.
inline QString find(const QString &id,const QString &root={}) {
    if (id!="steam" && id!="retroarch" && id!="heroic") return {};
#if defined(Q_OS_MACOS)
    const QString app=id=="steam" ? "Steam" : id=="heroic" ? "Heroic" : "RetroArch";
    const auto bundle=root+"/Applications/"+app+".app";
    const auto contents=bundle+"/Contents/";
    const QFileInfo plist(contents+"Info.plist");
    if (!plist.isFile() || plist.canonicalFilePath()!=plist.filePath()) return {};
    const QString name=id=="steam" ? "steam_osx" : app;
    QSettings info(plist.filePath(),QSettings::NativeFormat);
    info.setFallbacksEnabled(false);
    if (info.value("CFBundleExecutable").toString()==name &&
        executable(contents+"MacOS/"+name)) return bundle;
#elif defined(Q_OS_LINUX)
    for (const auto base:{"/usr/bin/","/usr/games/"}) {
        const auto path=root+base+id;
        if (executable(path)) return path;
    }
    if (id=="heroic") {
        const auto path=root+"/opt/Heroic/heroic";
        if (executable(path)) return path;
        return heroicFlatpak(root);
    }
#elif defined(Q_OS_WIN)
    const QString program=id=="steam" ? "Steam/steam.exe" : id=="heroic" ?
        "Heroic/Heroic.exe" : "RetroArch/retroarch.exe";
    const QString drive=root.isEmpty() ? "C:" : root;
    for (const auto base:{"/Program Files (x86)/","/Program Files/"}) {
        const auto path=drive+base+program;
        if (executable(path)) return path;
    }
    if (id=="heroic") {
        const auto local=root.isEmpty() ?
            QStandardPaths::writableLocation(QStandardPaths::GenericDataLocation) : root+"/AppData/Local";
        const auto path=local+"/Programs/heroic/Heroic.exe";
        if (!local.isEmpty() && !local.startsWith("//") && executable(path)) return path;
    }
#else
    Q_UNUSED(root)
#endif
    return {};
}
} // namespace Detail
#endif

inline QUrl website(const QString &id) {
#ifndef HOME_DEVICE
    if (id=="heroic") return QUrl(QStringLiteral("https://heroicgameslauncher.com/"));
    if (id=="steam") return QUrl(QStringLiteral("https://store.steampowered.com/about/"));
    if (id=="retroarch") return QUrl(QStringLiteral("https://www.retroarch.com/platforms.html"));
#else
    Q_UNUSED(id)
#endif
    return {};
}

inline bool available(const QString &id) {
#ifdef HOME_DEVICE
    Q_UNUSED(id)
    return false;
#else
    return !Detail::find(id).isEmpty();
#endif
}

#if defined(Q_OS_MACOS) && !defined(HOME_DEVICE)
// Run only the installed bundle through Launch Services. No shell, URL
// handler or application path from the library. Start a new instance so
// macOS delivers the core and cartridge even if the menu is already open.
inline bool launchRetro(const QStringList &args) {
    const auto target=Detail::find("retroarch");
    if (target.isEmpty() || args.size()!=3 || args[0]!="-L" ||
        !args[1].startsWith("/") || !args[2].startsWith("/")) return false;
    QProcess client;
    auto env=QProcessEnvironment::systemEnvironment();
    for (const auto &key:env.keys())
        if (key.startsWith("CRUX_",Qt::CaseInsensitive)) env.remove(key);
    client.setProcessEnvironment(env);
    client.setProgram("/usr/bin/open");
    client.setArguments(QStringList{"-n","-a",target,"--args"}+args);
    return client.startDetached();
}
#endif

// Success means the OS accepted the handoff. Home never owns the client.
inline bool launch(const QString &id,const QString &game={}) {
#ifdef HOME_DEVICE
    Q_UNUSED(id)
    return false;
#else
    const auto target=Detail::find(id);
    if (target.isEmpty()) return false;
    const auto url=id=="steam" ? SteamLibrary::request(game) :
        id=="heroic" ? HeroicLibrary::request(game) : QString();
    if (!game.isEmpty() && url.isEmpty()) return false;
    QProcess client;
    auto env=QProcessEnvironment::systemEnvironment();
    for (const auto &key:env.keys())
        if (key.startsWith("CRUX_",Qt::CaseInsensitive)) env.remove(key);
#ifdef Q_OS_LINUX
    if (target=="/usr/bin/flatpak") {
        env.remove("FLATPAK_SYSTEM_DIR");
        env.remove("FLATPAK_CONFIG_DIR");
        client.setArguments({"run","--system",Detail::heroicId});
    }
#endif
    client.setProcessEnvironment(env);
    client.setWorkingDirectory(QFileInfo(target).absolutePath());
#ifdef Q_OS_MACOS
    client.setProgram("/usr/bin/open");
    client.setArguments(url.isEmpty() ? QStringList{target} : QStringList{"-a",target,url});
#else
    client.setProgram(target);
    if (!url.isEmpty()) client.setArguments(client.arguments()+QStringList{url});
#endif
    return client.startDetached();
#endif
}
} // namespace GameClients
