#pragma once
#include "../garden-view/ExportVolumes.h"
#include <QTemporaryDir>

// Exercise only temporary folders and a synthetic Linux mount table, even
// when running a device build on a host with actual storage attached.
static bool checkExportVolumes() {
    QTemporaryDir fixture;
    if (!fixture.isValid()) return false;
    const auto base=QFileInfo(fixture.path()).canonicalFilePath();
    const auto mount=base+"/Garden drive";
    const auto folder=mount+"/Photos #1";
    const auto other=base+"/Other";
    if (!QDir().mkpath(folder) || !QDir().mkpath(other)) return false;
    const auto url=[](const QString &p){return QUrl::fromLocalFile(p).toString(QUrl::FullyEncoded);};
    const auto record=[](const QByteArray &id,const QString &path,const QByteArray &device) {
        return id+" 31 8:1 / "+path.toUtf8().replace(" ","\\040")+" ro - ext4 "+device+" ro\n";
    };
    const auto drive=record("98",mount,"/dev/sdb1");
    QByteArray table=drive+record("99",other,"remote:/share")+record("100",base+"/Absent","/dev/sdc1")+
        record("101",base,"/dev/root")+record("102",other,"/dev/loop0");
    ExportVolumes volumes([&]{return table;},{base+"/"},base);
    const auto list=volumes.list();
    if (list.size()!=1 || volumes.root("")!=url(base)) return false;
    const auto key=list.at(0).toMap().value("key").toString();
    const auto start=url(mount), picked=url(folder);
    if (key.isEmpty() || volumes.root(key)!=start ||
        volumes.checked(key,start,QUrl::fromLocalFile(mount).toString(),picked)!=picked ||
        volumes.checked(key,picked,picked,start)!=start ||
        volumes.checked(key,picked,picked,picked)!=picked ||
        !volumes.checked(key,start,url(base),picked).isEmpty() ||
        !volumes.checked(key,start,start,url(base)).isEmpty() ||
        !volumes.checked(key,start,start,url(other)).isEmpty() ||
        !volumes.checked(key,start,start,"file://host/etc").isEmpty() ||
        !volumes.checked(key,start,start,picked+"?query").isEmpty()) return false;
#ifdef Q_OS_UNIX
    if (!QFile::link(other,mount+"/shortcut") ||
        !volumes.checked(key,start,start,url(mount+"/shortcut")).isEmpty()) return false;
#endif
    table=drive+record("110",folder,"remote:/nested");
    if (!volumes.root(key).isEmpty() || !volumes.checked(key,start,start,picked).isEmpty()) return false;
    table=drive+record("111",mount,"/dev/sdc1");
    if (!volumes.root(key).isEmpty()) return false;
    table=record("112",mount,"/dev/sdb1");
    if (!volumes.root(key).isEmpty() || !volumes.checked(key,start,start,picked).isEmpty()) return false;
    table=drive;
    const auto fresh=volumes.list();
    if (fresh.size()!=1 || !volumes.root(key).isEmpty()) return false;
    const auto newKey=fresh.at(0).toMap().value("key").toString();
    if (!QDir().rename(mount,base+"/Removed") || !volumes.root(newKey).isEmpty()) return false;
    table.clear();
    return volumes.list().isEmpty() && volumes.checked("",url(base),url(base),url(other))==url(other);
}
