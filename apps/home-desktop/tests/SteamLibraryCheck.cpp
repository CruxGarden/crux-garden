#include "../garden-view/SteamLibrary.h"
#include <QCoreApplication>
#include <QTemporaryDir>

// Only synthetic manifests. No Steam installation, account or handoff.
int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    for (const auto id:{"","0","01","-1","+1"," 1","1\n","1//options","3?foo","4294967296"})
        if (!SteamLibrary::request(id).isEmpty()) return 1;
    if (SteamLibrary::request("17")!="steam://run/17") return 2;

    QTemporaryDir temp;
    if (!temp.isValid()) return 3;
    const auto base=QDir(temp.path()).canonicalPath();
    if (base.isEmpty()) return 4;
    const auto root=base+"/steamapps";
    if (!QDir().mkpath(root+"/common/Fern")) return 5;
    const auto manifest=[&](const QString &id){ return root+"/appmanifest_"+id+".acf"; };
    const auto write=[&](const QString &id,const QByteArray &bytes) {
        QFile file(manifest(id));
        return file.open(QIODevice::WriteOnly) && file.write(bytes)==bytes.size();
    };
    const QByteArray original=R"("AppState"
    {
        "appid" "17"
        "name" "Fern"
        "StateFlags" "4"
        "installdir" "Fern"
        "LauncherPath" "ignored"
        "LastOwner" "ignored"
        "InstalledDepots" { "1" { "name" "ignored" "appid" "2" } }
    })";
    const auto read=[&]{ return SteamLibrary::read(root); };
    if (!write("17",original) || !write("12",QByteArray(original).replace("17","12").replace("\"name\" \"Fern\"","\"name\" \"Ami\""))) return 6;
    const auto offered=read();
    if (offered.size()!=2 || offered[0].toMap().value("id")!="12" ||
        offered[1].toMap()!=QVariantMap{{"id","17"},{"title","Fern"},{"installed",true}}) return 7;
    if (!QFile::remove(manifest("12")) || !QFile::remove(manifest("17"))) return 8;
    if (!read().isEmpty()) return 9;
    for (const auto &bad:{QByteArray(original).replace("17","18"),
                          QByteArray(original).replace("\"4\"","\"6\""),
                          QByteArray(original).replace("Fern","../common/Fern"),
                          QByteArray(original).replace("Fern","Missing"),
                          QByteArray(original).replace("appid","ignored"),
                          QByteArray(original).replace("LauncherPath","appid"),
                          QByteArray(original).chopped(1),
                          original+original,original+QByteArray(256*1024,' ')})
        if (!write("17",bad) || !read().isEmpty()) return 10;
#ifdef Q_OS_UNIX
    if (!write("17",original) || !QFile::rename(manifest("17"),base+"/outside") ||
        !QFile::link(base+"/outside",manifest("17")) || !read().isEmpty()) return 11;
    if (!QFile::remove(manifest("17")) || !write("17",original) ||
        !QDir().rename(root+"/common/Fern",base+"/other") ||
        !QFile::link(base+"/other",root+"/common/Fern") || !read().isEmpty()) return 12;
#endif
    return 0;
}
