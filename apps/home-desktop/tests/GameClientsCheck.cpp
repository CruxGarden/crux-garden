#include "../garden-view/GameClients.h"
#include <QCoreApplication>
#include <QDir>
#include <QFile>
#include <QTemporaryDir>

// Never launch a supported desktop client. Check discovery in a disposable tree.
int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    for (const auto id:{"","Steam","retroarch ","../steam","steam://run/1",
                        "steam -silent","/usr/bin/retroarch","retroarch;echo",
                        "heroic://launch","com.heroicgameslauncher.hgl","heroic --user"}) {
        if (GameClients::website(id).isValid() || GameClients::available(id) || GameClients::launch(id)) return 1;
    }
#ifdef HOME_DEVICE
    for (const auto id:{"steam","retroarch","heroic"})
        if (GameClients::website(id).isValid() || GameClients::available(id) || GameClients::launch(id)) return 2;
#elif defined(Q_OS_MACOS) || defined(Q_OS_LINUX) || defined(Q_OS_WIN)
    if (GameClients::website("heroic").host()!="heroicgameslauncher.com" ||
        GameClients::website("steam").host()!="store.steampowered.com" ||
        GameClients::website("retroarch").host()!="www.retroarch.com") return 20;
    QTemporaryDir fixture;
    if (!fixture.isValid()) return 3;
    const auto root=QDir(fixture.path()).canonicalPath();
    if (root.isEmpty()) return 4;
    // Heroic owns both lists. The title, ID and install flag are the only
    // data Home receives, even if the index contains other paths or options.
    const auto folder=root+"/heroic/";
    if (!QDir().mkpath(folder+"gog_store") || !QDir().mkpath(folder+"store_cache")) return 21;
    QFile games(folder+"store_cache/gog_library.json"), local(folder+"gog_store/installed.json");
    if (!games.open(QIODevice::WriteOnly) || !local.open(QIODevice::WriteOnly)) return 22;
    games.write(R"({"games":[
        {"runner":"gog","app_name":"441","title":"Fern","args":"ignored"},
        {"runner":"gog","app_name":"17","title":"Zen","executable":"ignored"},
        {"runner":"gog","app_name":"17","title":"duplicate"},
        {"runner":"gog","app_name":"42?arg=1","title":"bad"},
        {"runner":"legendary","app_name":"12","title":"wrong"}
    ]})");
    games.close();
    local.write(R"({"installed":[{"appName":"17","install_path":"/ignore"}]})");
    local.close();
    const auto list=HeroicLibrary::read(root);
    if (list.size()!=2 || list[0].toMap()!=QVariantMap{{"id","17"},{"installed",true},{"title","Zen"}} ||
        list[1].toMap()!=QVariantMap{{"id","441"},{"installed",false},{"title","Fern"}}) return 23;
    if (HeroicLibrary::request("17")!="heroic://launch/gog/17" ||
        !HeroicLibrary::request("44?arg=42").isEmpty() || !HeroicLibrary::request("../17").isEmpty()) return 24;
    if (!games.remove() || !HeroicLibrary::read(root).isEmpty()) return 25;
    for (const auto &id:{QStringLiteral("steam"),QStringLiteral("retroarch"),QStringLiteral("heroic")}) {
        const bool steam=id=="steam", heroic=id=="heroic";
        const auto discover=[&]{ return GameClients::Detail::find(id,root); };
        if (!discover().isEmpty()) return 5;
#ifdef Q_OS_MACOS
        const auto target=root+(steam ? "/Applications/Steam.app" : heroic ?
            "/Applications/Heroic.app" : "/Applications/RetroArch.app");
        const QByteArray name=steam ? "steam_osx" : heroic ? "Heroic" : "RetroArch";
        const auto path=target+"/Contents/MacOS/"+QString::fromLatin1(name);
#elif defined(Q_OS_WIN)
        const auto target=root+(steam ? "/Program Files (x86)/Steam/steam.exe" : heroic ?
            "/AppData/Local/Programs/heroic/Heroic.exe" : "/Program Files/RetroArch/retroarch.exe");
        const auto path=target;
#else
        const auto target=root+(steam ? "/usr/games/steam" : heroic ? "/opt/Heroic/heroic" : "/usr/bin/retroarch");
        const auto path=target;
#endif
        if (!QDir().mkpath(QFileInfo(path).absolutePath())) return 6;
        QFile executable(path);
        if (!executable.open(QIODevice::WriteOnly)) return 7;
        executable.close();
#ifdef Q_OS_MACOS
        if (!discover().isEmpty()) return 8;
        QFile plist(target+"/Contents/Info.plist");
        const auto data="<plist version=\"1.0\"><dict><key>CFBundleExecutable</key><string>"+
                        name+"</string></dict></plist>";
        if (!plist.open(QIODevice::WriteOnly) || plist.write(data)!=data.size()) return 9;
        plist.close();
#endif
#ifdef Q_OS_UNIX
        if (!discover().isEmpty() ||
            !executable.setPermissions(QFile::ReadOwner|QFile::ExeOwner)) return 10;
#endif
        if (discover()!=target || !GameClients::Detail::find(id+" --help",root).isEmpty()) return 11;
        if (!executable.rename(path+".moved") || !discover().isEmpty()) return 12;
#ifdef Q_OS_UNIX
        if (!executable.link(path) || !discover().isEmpty()) return 13;
#endif
    }
#ifdef Q_OS_UNIX
    // Simulate the system Flatpak deployment on either Unix build.
    const auto flatpak=[&]{ return GameClients::Detail::heroicFlatpak(root); };
    QFile launcher(root+"/usr/bin/flatpak");
    if (!QDir().mkpath(root+"/usr/bin") || !launcher.open(QIODevice::WriteOnly)) return 14;
    launcher.close();
    if (!launcher.setPermissions(QFile::ReadOwner|QFile::ExeOwner) || !flatpak().isEmpty()) return 15;
    const auto appDir=root+"/var/lib/flatpak/app/com.heroicgameslauncher.hgl";
    const auto release=appDir+"/x86_64/stable";
    QFile metadata(release+"/build/metadata");
    if (!QDir().mkpath(release+"/build") || !metadata.open(QIODevice::WriteOnly)) return 16;
    metadata.close();
    if (!QFile::link(release,appDir+"/current") || !QFile::link(release+"/build",release+"/active") ||
        flatpak()!=launcher.fileName()) return 17;
#ifdef Q_OS_LINUX
    if (GameClients::Detail::find("heroic",root)!=launcher.fileName()) return 18;
#endif
    if (!metadata.rename(root+"/metadata") || !metadata.link(release+"/build/metadata") ||
        !flatpak().isEmpty()) return 19;
#endif
#endif
    return 0;
}
