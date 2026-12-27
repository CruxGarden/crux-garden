// No host drive enumeration. The mount reader and all paths are synthetic.
#include "../garden-view/BackupVolumes.h"
#include <cstdlib>

static void expect(bool ok) {
    if (!ok) std::abort();
}

int main() {
    const QByteArray table=
        "11 1 8:1 / / rw - ext4 /dev/sda1 rw\n"
        "12 1 8:2 / /media/Travel\\040Drive rw - exfat /dev/sdb2 rw\n"
        "13 1 0:3 / /media/Remote rw - nfs server:/storage rw\n"
        "14 1 0:4 / /media/Share rw - cifs //server/share rw\n"
        "15 1 8:2 /sub /media/Alias rw - ext4 /dev/sdb2 rw\n"
        "16 1 8:4 / /mnt/Bad\\012name rw - ext4 /dev/sdd4 rw\n"
        "17 1 7:1 / /media/Loop rw - ext4 /dev/loop1 rw\n";
    auto records=BackupVolumes::linuxMounts(table);
    expect(records.size()==7 && records[1].root=="/media/Travel Drive");
    expect(!records[2].local && !records[3].local && !records[4].offer && !records[6].local);
#ifdef Q_OS_WIN
    records={{"T:/","test-drive",true,true},{"Z:/","network",false,true}};
#endif
    const auto drive=records.at(
#ifdef Q_OS_WIN
        0
#else
        1
#endif
    );
    BackupVolumes picker([&]{return records;});
    expect(picker.permits(drive.root));
#ifdef Q_OS_WIN
    expect(!picker.permits("Z:/remote"));
#else
    expect(!picker.permits("/media/Remote/personal"));
#endif
    const auto choices=picker.list();
    expect(choices.size()==1);
    const auto key=choices.constFirst().toMap().value("key").toString();
    expect(!key.isEmpty() && picker.selected(key)==QUrl::fromLocalFile(drive.root));
    expect(picker.selected(drive.root).isEmpty());
    records.append(drive);
    expect(picker.selected(key).isEmpty() && picker.list().isEmpty());
    records={drive};
    const auto fresh=picker.list().at(0).toMap().value("key").toString();
    expect(fresh!=key && picker.selected(key).isEmpty());
    records[0].identity="replacement";
    expect(picker.selected(fresh).isEmpty());
    records.clear();
    expect(picker.selected(fresh).isEmpty() && picker.list().isEmpty());
    expect(BackupVolumes::localPath(QUrl::fromLocalFile(drive.root))==drive.root);
    for (const auto &url:{"https://example.invalid/","file://server/share","file:relative",
                          "file:///a/../b","file:///a?q","file:///a#b","file:///a%00b"})
        expect(BackupVolumes::localPath(QUrl(url)).isEmpty());
    return 0;
}
