#include "../garden-view/LinuxCalendar.h"
#include <QCoreApplication>
#include <QTemporaryDir>
#include <QFileInfo>

using namespace LinuxCalendar;

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    QTemporaryDir dir;
    if (!dir.isValid()) return 1;
    qputenv("XDG_RUNTIME_DIR",QFile::encodeName(dir.path()));
    const auto path=marker();
    if (path.isEmpty() || !path.startsWith(dir.path()+"/")) return 2;
    Plan plan{QUuid::createUuid().toString(QUuid::Id128),true,{100,200,201,300}};
    if (!validToken(plan.token) || validToken("other.timer") || !plan.save(path)) return 3;
    const auto perms=QFileInfo(path).permissions();
    if (perms & (QFile::ReadGroup|QFile::ReadOther|QFile::WriteGroup|QFile::WriteOther)) return 4;
    auto next=Plan::read(path);
    if (next.token!=plan.token || !next.sound || next.times!=plan.times) return 5;
    if (next.claim(path,99) || next.claim(path,116) || next.times.size()!=3) return 6;
    if (!next.claim(path,202) || Plan::read(path).claim(path,202)) return 7;
    if (!Plan::read(path).claim(path,300) || QFile::exists(path)) return 8;
    plan.times={100,100};
    if (!plan.save(path) || !Plan::read(path).token.isEmpty()) return 9;
    plan.times={100.5};
    if (!plan.save(path) || !Plan::read(path).token.isEmpty()) return 10;
    plan.times={};
    for (int i=0;i<33;i++) plan.times.append(100+i);
    if (!plan.save(path) || !Plan::read(path).token.isEmpty()) return 11;
    qputenv("XDG_RUNTIME_DIR","relative");
    if (!marker().isEmpty()) return 12;
    qInfo("Fedora Calendar deadline claims passed");
    return 0;
}
