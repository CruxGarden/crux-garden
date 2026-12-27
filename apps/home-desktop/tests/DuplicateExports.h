#pragma once

#include "../garden-view/FileSession.h"
#include "../navigation/DocumentCheck.h"
#include <QDir>
#include <QEventLoop>
#include <QFile>
#include <QTemporaryDir>
#include <QTimer>

// The installed action check starts a second service after this one has
// closed. Neither the source directory nor a live provider is available then.
static bool prepareDuplicateExports(const QTemporaryDir &profile) {
    QTemporaryDir sources;
    if (!profile.isValid() || !sources.isValid() || qEnvironmentVariableIsSet("CRUX_OS_SESSION")) return false;
    FileSession importer(profile.path());
    QEventLoop loop;
    QTimer::singleShot(30000, &loop, [&] { loop.exit(1); });
    QObject::connect(&importer, &FileSession::failed, &loop, [&] { loop.exit(1); });
    QVariantMap reply;
    QObject::connect(&importer, &FileSession::result, &loop, [&](QVariantMap result) {
        reply = result;
        loop.exit(reply.contains("error") ? 1 : 0);
    });
    if (!importer.start() || loop.exec() != 0) return false;
    const QString library = reply.value("rows").toList().value(0).toMap().value("id").toString();
    if (library.isEmpty()) return false;
    for (const QString &branch : {QStringLiteral("Harbor"), QStringLiteral("Hill")}) {
        const auto root = sources.filePath(branch);
        for (const QString &path : {QStringLiteral("Work/Brief.txt"), QStringLiteral("Shared/Work/Minutes.txt")}) {
            QFile file(root + "/" + path);
            const auto bytes = (branch + " original").toUtf8();
            if (!QDir().mkpath(QFileInfo(file).absolutePath()) || !file.open(QIODevice::WriteOnly) ||
                file.write(bytes) != bytes.size() || !file.flush()) return false;
        }
#if defined(Q_OS_MACOS) || defined(Q_OS_LINUX)
        if (branch=="Hill" && !DocumentCheck::write(root+"/Work/Understory.pdf")) return false;
#endif
        const QVariantMap review{{"folder", branch == "Hill" ? "onedrive-export" : "dropbox-export"},
                                 {"urls", QStringList{QUrl::fromLocalFile(root).toString()}}};
        for (const auto op : {"inspect", "migrate"}) {
            if (!importer.send({{"op", op}, {"id", library}, {"revision", reply.value("revision")},
                                {"value", review}}) || loop.exec() != 0) return false;
        }
    }
    return sources.remove();
}
