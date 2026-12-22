#include "../garden-view/TvClients.h"
#include "../garden-view/TvSession.h"
#include <QCoreApplication>
#include <QFile>
#include <QTemporaryDir>

// Exercise a disposable Flatpak tree only. Never launch or probe a real app.
static bool writeFile(const QString &path,const QByteArray &contents) {
    QFile file(path);
    return QDir().mkpath(QFileInfo(path).absolutePath()) &&
           file.open(QIODevice::WriteOnly) && file.write(contents)==contents.size();
}

int main(int argc,char **argv) {
    QCoreApplication application(argc,argv);
    if (application.arguments().contains("--child-ok")) return 0;
    if (application.arguments().contains("--child-error")) return 1;
    QProcessEnvironment input;
    for (const auto *key:{"CRUX_OS_SESSION","FLATPAK_SYSTEM_DIR","QT_QPA_PLATFORM","LD_PRELOAD","WAYLAND_DISPLAY"})
        input.insert(key,"fixture");
    const auto env=TvSession::environment(input);
    if (env.keys().size()!=2 || env.value("WAYLAND_DISPLAY")!="fixture" || env.value("PATH")!="/usr/bin:/bin") return 41;
    for (const auto mode:{"--child-ok","--child-error","--missing"}) {
        QProcess child;
        int completions=0;
        bool success=false;
        TvSession::watch(&child,&application,[&](bool ok){++completions;success=ok;});
        child.start(QString(mode)=="--missing" ? QCoreApplication::applicationFilePath()+"/absent" :
            QCoreApplication::applicationFilePath(),QStringList{mode});
        child.waitForFinished(10000);
        if (completions!=1 || success!=(QString(mode)=="--child-ok")) return 42;
    }
    QTemporaryDir temp;
    if (!temp.isValid()) return 1;
    const auto root=QDir(temp.path()).canonicalPath();
    if (root.isEmpty()) return 2;
    const auto home=root+"/user";
    const auto apps=home+"/.var/app/";
    const auto hero=apps+"com.heroicgameslauncher.hgl";
    const auto steam=apps+"com.valvesoftware.Steam";
    using namespace TvClients;
    for (const auto invalid:{"","Steam","heroic ","gog","../../steam","/usr/bin/steam",
                             "steam://run/1","jellyfin --help","--user","org.libretro.RetroArch"}) {
        if (!appId(invalid).isEmpty() || !arguments(invalid).isEmpty() || available(invalid,root) ||
            !games(invalid,home).isEmpty()) return 3;
    }
    const QStringList base{"run","--system","--nofilesystem=host:reset","--nofilesystem=home"};
    const auto steamArgs=base+QStringList{"com.valvesoftware.Steam","-gamepadui"};
    const auto heroicArgs=base+QStringList{"com.heroicgameslauncher.hgl"};
    if (arguments("steam")!=steamArgs || arguments("heroic")!=heroicArgs ||
        arguments("steam","42")!=steamArgs+QStringList{"steam://run/42"} ||
        arguments("heroic","42")!=heroicArgs+QStringList{"heroic://launch/gog/42"} ||
        arguments("retroarch")!=base+QStringList{"org.libretro.RetroArch","--fullscreen"} ||
        arguments("jellyfin")!=base+QStringList{"org.jellyfin.JellyfinDesktop","--fullscreen","--tv"})
        return 4;
    for (const auto invalid:{"00","01","0","-1","1\n","1;ls","43?arg","1 2"," 1","abc",
                             "--filesystem=host","steam://run/1","/rom","12345678901234567890"})
        if (!arguments("steam",invalid).isEmpty() || !arguments("heroic",invalid).isEmpty()) return 5;
    if (!arguments("retroarch","42").isEmpty() || !arguments("jellyfin","42").isEmpty() ||
        !arguments("steam","4294967296").isEmpty()) return 6;
    // Neither a user install nor a native executable is a TV deployment.
    if (!writeFile(home+"/.local/share/flatpak/app/"+appId("steam")+"/current/active/metadata","user") ||
        !writeFile(root+"/usr/bin/steam","native")) return 7;
    QFile launcher(root+"/usr/bin/flatpak");
    if (!writeFile(launcher.fileName(),"fixture") || available("steam",root)) return 8;
#ifdef Q_OS_UNIX
    if (!launcher.setPermissions(QFile::ReadOwner|QFile::ExeOwner)) return 9;
    for (const auto client:{"steam","heroic","retroarch","jellyfin"}) {
        if (available(client,root)) return 10;
        const auto app=root+"/var/lib/flatpak/app/"+appId(client);
        const auto release=app+"/x86_64/stable";
        const auto metadata=release+"/commit/metadata";
        if (!writeFile(metadata,"[Application]") || !QFile::link(release,app+"/current") ||
            !QFile::link(release+"/commit",release+"/active") || !available(client,root)) return 11;
        const auto redirected=app+"-other/release";
        if (!writeFile(redirected+"/metadata","sibling") || !QFile::remove(release+"/active") ||
            !QFile::link(redirected,release+"/active") || available(client,root)) return 12;
        if (!QFile::remove(release+"/active") || !QFile::link(release+"/commit",release+"/active"))
            return 13;
    }
    if (!launcher.setPermissions(QFile::ReadOwner) || available("steam",root)) return 14;
    if (!launcher.setPermissions(QFile::ReadOwner|QFile::ExeOwner) ||
        !launcher.rename(root+"/other") || !launcher.link(root+"/usr/bin/flatpak") ||
        available("steam",root)) return 15;
#endif
    // A valid desktop cache outside the selected Flatpak must never leak in.
    const QByteArray list=R"({"games":[{"runner":"gog","app_name":"81","title":"Moss"},
        {"runner":"gog","app_name":"0?","title":"Bad"}]})";
    const QByteArray local=R"({"installed":[{"appName":"81","install_path":"/not-used"}]})";
    const QByteArray manifest=R"("AppState" { "appid" "34" "StateFlags" "4"
        "installdir" "Fern" "name" "Fern" "LaunchOptions" "ignored" })";
    const auto index=QStringLiteral("/heroic/store_cache/gog_library.json");
    const auto acf=QStringLiteral("/appmanifest_34.acf");
    const auto library=QStringLiteral("/Steam/steamapps");
    const auto old=home+"/.local/share"+library;
    const auto platform=steam+"/.local/share"+library;
    if (!writeFile(home+"/.config"+index,list) || !writeFile(old+acf,manifest) ||
        !QDir().mkpath(old+"/common/Fern") || !games("heroic",home).isEmpty() ||
        !games("steam",home).isEmpty()) return 16;
    if (!writeFile(hero+"/config"+index,list) ||
        !writeFile(hero+"/config/heroic/gog_store/installed.json",local) ||
        !writeFile(platform+acf,manifest) || !QDir().mkpath(platform+"/common/Fern")) return 17;
    const QVariantList expected{QVariantMap{{"id","34"},{"title","Fern"},{"installed",true}}};
    if (games("steam",home)!=expected ||
        games("heroic",home)!=QVariantList{QVariantMap{{"id","81"},{"title","Moss"},{"installed",true}}} ||
        !games("retroarch",home).isEmpty() || !games("jellyfin",home).isEmpty() ||
        !games("heroic",home+"/../user").isEmpty()) return 18;
#ifdef Q_OS_UNIX
    if (!QFile::remove(hero+"/config"+index) || !QFile::link(home+"/.config"+index,hero+"/config"+index) ||
        !games("heroic",home).isEmpty()) return 19;
    if (!QDir().rename(platform,platform+".saved") || !QFile::link(old,platform) ||
        !games("steam",home).isEmpty()) return 20;
    if (!QFile::remove(platform) || !QDir().mkpath(steam+"/data/Steam") ||
        !QDir().rename(platform+".saved",steam+"/data"+library) ||
        games("steam",home)!=expected) return 21;
    if (!QDir().rename(steam,steam+".saved") || !QFile::link(steam+".saved",steam) ||
        !games("steam",home).isEmpty()) return 22;
#endif
    return 0;
}
