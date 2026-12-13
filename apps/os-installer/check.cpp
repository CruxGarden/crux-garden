#include "release.h"
#include "writer.h"
#include <QBuffer>
#include <QCoreApplication>
#include <QDebug>
#include <QDir>
#include <QFile>
#include <QTemporaryDir>
#include <QCryptographicHash>
#include <thread>
#include <zstd.h>
using namespace Installer;

static QByteArray read(QString file) {
    QFile f(file);
    if (!f.open(QIODevice::ReadOnly))
        throw QString("Missing ") + file;
    return f.readAll();
}
static void check(bool ok) {
    if (!ok)
        throw QString("Unexpected result");
}
template <typename F> void rejects(F test) {
    try {
        test();
    } catch (const QString &) {
        return;
    }
    throw QString("Accepted bad input");
}

int main(int argc, char **argv) {
    QCoreApplication app(argc, argv);
    try {
        const auto args = app.arguments();
        if (argc < 3)
            return 2;
        const auto key = read(args[1]);
        Task task;
        task.report = [](QString, qint64, qint64) {};
        if (args[2] == "--live") {
            const auto c = load(key, 7, task);
            qInfo() << "Authenticated" << c.tag();
            if (argc == 3)
                return 0;
            check(argc == 6 && (args[4] == "iso" || args[4] == "disk") &&
                  (args[3] == "x86_64" || args[3] == "arm64"));
            bool paused = false;
            task.report = [&](QString stage, qint64 pos, qint64 total) {
                if (stage == "download" && !paused && pos > 16 * 1024 * 1024) {
                    paused = true;
                    task.paused = true;
                    qInfo() << "Pausing at" << pos << "of" << total;
                }
            };
            // Resume from another thread, independent of the worker event loop.
            std::thread resume([&] {
                while (!task.cancel && !task.paused)
                    std::this_thread::sleep_for(std::chrono::milliseconds(25));
                std::this_thread::sleep_for(std::chrono::milliseconds(400));
                task.paused = false;
            });
            try {
                const bool disk = args[4] == "disk";
                auto file = download(c, args[3] == "arm64", disk, args[5], task);
                qInfo() << "Verified" << file;
                QFile output(file);
                check(output.open(QIODevice::ReadOnly));
                check(output.seek(disk ? 512 : 32769));
                check(disk ? output.read(8) == "EFI PART" : output.read(5) == "CD001");
            } catch (...) {
                task.cancel = true;
                resume.join();
                throw;
            }
            task.cancel = true;
            resume.join();
            check(paused);
            return 0;
        }
        // A writer gets the source as one argument and must ask for a destination.
        for (const auto &suffix : {".iso", ".raw"}) {
            const auto file = QDir::temp().absoluteFilePath(QString("Crux Garden image") + suffix);
            check(writerArguments(disksProgram, file) == QStringList{"--restore-disk-image", file});
            check(writerArguments("balenaEtcher", file) == QStringList{file});
        }
        const QDir fixtures(args[2]);
        auto envelope = read(fixtures.filePath("channel.json"));
        auto sums = read(fixtures.filePath("SHA256SUMS"));
        auto sig = QByteArray::fromBase64(read(fixtures.filePath("signature.b64")));
        check(verifyFeed(envelope, key, 7) == 7 && authentic(sums, sig, key));
        rejects([&] { verifyFeed(envelope, key, 8); });
        rejects([&] { verifyFeed(envelope.mid(1), key, 7); });
        rejects([&] { verifyFeed(envelope, "bad key", 7); });
        check(!authentic(sums + "x", sig, key) && !authentic(sums, sig.mid(1), key));
        Catalog c{7, sums};
        for (bool arm : {true, false})
            for (bool disk : {true, false}) {
                auto file = c.name(arm, disk);
                check(c.digest(file).size() == 32);
                rejects([&] { Catalog{7, sums + sums}.digest(file); });
                rejects([&] { Catalog{8, sums}.digest(Catalog{8, {}}.name(arm, disk)); });
            }
        QTemporaryDir scratch;
        check(scratch.isValid());
        const QString image = c.name(false, false);
        QFile existing(scratch.filePath(image));
        check(existing.open(QIODevice::WriteOnly) && existing.write("fixture") == 7);
        existing.close();
        rejects([&] { download(c, false, false, scratch.path(), task); });
        check(read(existing.fileName()) == "fixture");
        const auto hash = QCryptographicHash::hash("fixture", QCryptographicHash::Sha256).toHex();
        Catalog local{7, hash + "  " + image.toUtf8() + "\n"};
        check(download(local, false, false, scratch.path(), task) == existing.fileName());
        check(QFile::rename(existing.fileName(), scratch.filePath("copy")));
        QFile disk(scratch.filePath(c.name(false, true).chopped(4)));
        check(disk.open(QIODevice::WriteOnly) && disk.write("existing disk") == 13);
        disk.close();
        rejects([&] { download(c, false, true, scratch.path(), task); });
        check(read(disk.fileName()) == "existing disk");
        check(validRange("bytes 16-23/24", 16, 24));
        check(!validRange("bytes 0-23/24", 16, 24) && !validRange("bytes 16-22/24", 16, 24));
        QByteArray raw(275321, 'g');
        QByteArray compressed(ZSTD_compressBound(raw.size()), Qt::Uninitialized);
        compressed.resize(ZSTD_compress(compressed.data(), compressed.size(), raw.data(), raw.size(), 2));
        auto expand = [&](QByteArray data, qint64 size) {
            QBuffer in(&data), out;
            check(in.open(QIODevice::ReadOnly) && out.open(QIODevice::WriteOnly));
            unpack(in, out, size, task);
            return out.data();
        };
        check(expand(compressed, raw.size()) == raw);
        rejects([&] { expand(compressed.chopped(1), raw.size()); });
        rejects([&] { expand(compressed, raw.size() - 1); });
        task.cancel = true;
        rejects([&] { expand(compressed, raw.size()); });
        qInfo() << "Signature, sequence, architecture, resume and expansion tests passed";
    } catch (const QString &message) {
        qCritical() << message;
        return 1;
    }
}
