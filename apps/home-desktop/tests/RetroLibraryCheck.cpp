#include "../garden-view/RetroLibrary.h"
#include <QCoreApplication>
#include <QTemporaryDir>

// No real cores, games or launchers. Never runs any imported content.
int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    QTemporaryDir temp;
    if (!temp.isValid()) return 1;
    const auto base=QDir(temp.path()).canonicalPath();
    if (base.isEmpty()) return 2;
    const auto root=base+"/Home-v1-RetroArch/Media",dir=base+"/cores";
    const auto games=root+"/Games/";
    if (!QDir().mkpath(games) || !QDir().mkpath(dir) || RetroLibrary::mounted(root)) return 3;
    const auto write=[](const QString &name) {
        QFile file(name);
        return file.open(QIODevice::WriteOnly) && file.write(QByteArray(32,'a'))==32;
    };
    const auto file=games+"A [1234567890abcdef].nes";
    const auto core=dir+"/nestopia_libretro.dylib";
    if (!write(file) || !write(games+"B [0123456789abcdef].gb") ||
        !write(games+"C [234567890abcdef1].gbc") || !write(core) ||
        !write(dir+"/sameboy_libretro.dylib") || !write(games+"bad.nes") ||
        !write(games+"D [0123456789abcdef].zip") || !write(games+"X#Y [0123456789abcdef].gb")) return 4;
    const auto list=RetroLibrary::read(root,dir);
    if (list.size()!=3) return 5;
    const auto a=list[0].toMap(),b=list[1].toMap();
    const auto args=[&](const QVariantMap &game,const QString &choice) {
        return RetroLibrary::arguments(root,dir,game,choice);
    };
    if (args(a,"Nestopia")!=QStringList{"-L",core,file} || args(b,"SameBoy").isEmpty() ||
        !args(b,"Nestopia").isEmpty() || !args(a,"FCEUmm").isEmpty() ||
        !args(a,"../nestopia").isEmpty() || !args(a,"SameBoy").isEmpty()) return 6;
    auto forged=a;
    forged["id"]="../A [1234567890abcdef].nes";
    if (!args(forged,"Nestopia").isEmpty() || !QFile::remove(file) ||
        !args(a,"Nestopia").isEmpty()) return 7;
#ifdef Q_OS_UNIX
    if (!QFile::link(core,file) || !args(a,"Nestopia").isEmpty() ||
        RetroLibrary::read(root,dir).size()!=2 || !QFile::remove(file) || !write(file)) return 8;
    if (!QFile::remove(core) || !QFile::link(file,core) || !args(a,"Nestopia").isEmpty()) return 9;
#endif
    return 0;
}
