#pragma once

#include <QDir>
#include <QElapsedTimer>
#include <QFile>
#include <QFileInfo>
#include <QTemporaryDir>
#include <QThread>
#include <memory>

// Both processes choose a fresh directory themselves. The runner can transfer
// the closed fixture only before the second FileSession has been constructed.
static std::unique_ptr<QTemporaryDir> coldChatProfile(bool reopen) {
    const auto scratch=QDir::current();
    const auto shared=QFile::ReadGroup | QFile::WriteGroup | QFile::ExeGroup |
                      QFile::ReadOther | QFile::WriteOther | QFile::ExeOther;
    if (!scratch.dirName().startsWith("crux-topic-") ||
        (QFileInfo(scratch.absolutePath()).permissions() & shared)) return {};
    auto profile=std::make_unique<QTemporaryDir>(scratch.absoluteFilePath(
        reopen ? "topic-reopen-XXXXXX" : "topic-seed-XXXXXX"));
    if (!profile->isValid()) return {};
    if (!reopen) return profile;
    QFile ready(profile->filePath("transfer-ready"));
    if (!ready.open(QIODevice::WriteOnly | QIODevice::NewOnly)) return {};
    ready.close();
    QElapsedTimer timer;
    timer.start();
    while (timer.elapsed()<10000) {
        const QFileInfo done(profile->filePath("transfer-done"));
        if (done.exists()) {
            const QFileInfo proof(profile->filePath("topic-proof.json"));
            if (!done.isFile() || done.isSymLink() || done.size()!=0 ||
                !proof.isFile() || proof.isSymLink() || proof.size()<=0 ||
                !QFile::remove(done.filePath())) return {};
            return profile;
        }
        QThread::msleep(20);
    }
    return {};
}
