#include "release.h"
#include <QCryptographicHash>
#include <QDateTime>
#include <QDir>
#include <QEventLoop>
#include <QJsonDocument>
#include <QJsonObject>
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QStorageInfo>
#include <QTemporaryFile>
#include <QThread>
#include <QTimer>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <zstd.h>
#include <memory>

namespace Installer {
static const QString origin = "https://iso.crux.garden/";
static constexpr qint64 GiB = 1LL << 30;
static constexpr qint64 cap = 8 * GiB;
static constexpr qint64 diskSize = 20 * GiB;
static void require(bool condition, const char *message) {
    if (!condition)
        throw QString::fromUtf8(message);
}
bool authentic(const QByteArray &bytes, const QByteArray &signature, const QByteArray &key) {
    using Bio = std::unique_ptr<BIO, decltype(&BIO_free)>;
    using Key = std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)>;
    using Digest = std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)>;
    Bio input(BIO_new_mem_buf(key.data(), key.size()), BIO_free);
    Key pub(input ? PEM_read_bio_PUBKEY(input.get(), nullptr, nullptr, nullptr) : nullptr, EVP_PKEY_free);
    Digest ctx(EVP_MD_CTX_new(), EVP_MD_CTX_free);
    return pub && ctx && EVP_PKEY_is_a(pub.get(), "RSA") && EVP_PKEY_bits(pub.get()) == 3072 &&
           EVP_DigestVerifyInit(ctx.get(), nullptr, EVP_sha256(), nullptr, pub.get()) == 1 &&
           EVP_DigestVerify(ctx.get(), reinterpret_cast<const unsigned char *>(signature.data()),
                            signature.size(), reinterpret_cast<const unsigned char *>(bytes.data()),
                            bytes.size()) == 1;
}
qint64 verifyFeed(const QByteArray &envelope, const QByteArray &key, qint64 floor) {
    auto doc = QJsonDocument::fromJson(envelope).object();
    auto field = [&](QString name) {
        return QByteArray::fromBase64(doc[name].toString().toLatin1(),
                                      QByteArray::AbortOnBase64DecodingErrors);
    };
    auto data = field("data");
    require(authentic(data, field("signature"), key), "Unable to authenticate the update channel.");
    auto release = QJsonDocument::fromJson(data).object();
    auto seq = release["sequence"].toInteger(-1);
    auto issued = release["issued"].toInteger(-1);
    require(seq >= qMax<qint64>(7, floor) && issued > 0 &&
                issued <= QDateTime::currentSecsSinceEpoch() + 3600 &&
                release["channel"] == "crux-os-preview-v1" && release["tag"] == Catalog{seq, {}}.tag(),
            "Invalid or older release. Check your clock and try again.");
    return seq;
}
QString Catalog::tag() const { return QString("os-v0.2.0-alpha.%1").arg(sequence); }
QString Catalog::name(bool arm, bool disk) const {
    return "Crux-Garden-OS-" + tag().mid(4) + (arm ? "-arm64" : "-x86_64") + (disk ? ".raw.zst" : ".iso");
}
QByteArray Catalog::digest(const QString &file) const {
    QByteArray result;
    for (auto line : checksums.split('\n')) {
        if (line.mid(64) != "  " + file.toUtf8())
            continue;
        auto hash = QByteArray::fromHex(line.left(64));
        require(result.isEmpty() && hash.size() == 32 && hash.toHex() == line.left(64),
                "Invalid checksum entry.");
        result = hash;
    }
    require(!result.isEmpty(), "The signed release is missing this image.");
    return result;
}
bool validRange(const QByteArray &header, qint64 offset, qint64 total) {
    return offset > 0 && offset < total &&
           header == "bytes " + QByteArray::number(offset) + "-" + QByteArray::number(total - 1) + "/" +
                         QByteArray::number(total);
}

// Runs on a dedicated worker. Only a small, signed catalog may choose a filename.
// Resume reuses the still-open private file, never a path supplied by another process.
static void receive(QNetworkAccessManager &manager, QString path, Task &task, QByteArray *small,
                    QTemporaryFile *file = nullptr) {
    qint64 total = 0;
    for (;;) {
        while (task.paused && !task.cancel)
            QThread::msleep(80);
        require(!task.cancel, "Cancelled");
        const qint64 offset = file ? file->pos() : 0;
        QNetworkRequest req(QUrl(origin + path));
        req.setTransferTimeout(30000);
        req.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
        req.setRawHeader("Accept-Encoding", "identity");
        if (offset)
            req.setRawHeader("Range", "bytes=" + QByteArray::number(offset) + "-");
        std::unique_ptr<QNetworkReply> reply(manager.get(req));
        reply->setReadBufferSize(512 * 1024);
        QEventLoop loop;
        QTimer poll;
        bool interrupted = false, checked = false;
        QString error;
        auto consume = [&] {
            if (!error.isEmpty() || !reply->bytesAvailable())
                return;
            if (!checked) {
                int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
                qint64 length = reply->header(QNetworkRequest::ContentLengthHeader).toLongLong();
                if (!offset)
                    total = length;
                if (status != (offset ? 206 : 200) || length <= 0 || length != total - offset ||
                    total > (file ? cap : 1048576) ||
                    (offset && !validRange(reply->rawHeader("Content-Range"), offset, total))) {
                    error = "Unexpected download response. Please retry.";
                } else if (file &&
                           QStorageInfo(file->fileName()).bytesAvailable() < length + 64 * 1024 * 1024) {
                    error = "There is not enough free space in this folder.";
                }
                checked = true;
            }
            while (error.isEmpty() && reply->bytesAvailable()) {
                auto bytes = reply->read(512 * 1024);
                if (bytes.isEmpty() || (file ? file->pos() : small->size()) + bytes.size() > total)
                    error = "Invalid response length.";
                else if (file) {
                    if (file->write(bytes) != bytes.size())
                        error = "Could not save the image.";
                    else
                        task.report("download", file->pos(), total);
                } else
                    small->append(bytes);
            }
            if (!error.isEmpty() && reply->isRunning())
                reply->abort();
        };
        QObject::connect(reply.get(), &QNetworkReply::readyRead, &loop, consume);
        QObject::connect(reply.get(), &QNetworkReply::finished, &loop, &QEventLoop::quit);
        QObject::connect(&poll, &QTimer::timeout, &loop, [&] {
            if (task.cancel || (file && task.paused)) {
                interrupted = true;
                reply->abort();
            }
        });
        poll.start(80);
        if (!reply->isFinished())
            loop.exec();
        consume();
        if (!error.isEmpty())
            throw error;
        require(!task.cancel, "Cancelled");
        if (interrupted && file && (!total || file->pos() < total))
            continue;
        require((interrupted || reply->error() == QNetworkReply::NoError) && checked &&
                    (file ? file->pos() : small->size()) == total,
                "Download interrupted. Check your connection and retry.");
        return;
    }
}
Catalog load(const QByteArray &key, qint64 floor, Task &task) {
    QNetworkAccessManager net;
    QByteArray channel, signature;
    receive(net, "os-vpreview/channel.json", task, &channel);
    Catalog c{verifyFeed(channel, key, floor), {}};
    receive(net, c.tag() + "/SHA256SUMS", task, &c.checksums);
    receive(net, c.tag() + "/SHA256SUMS.sig", task, &signature);
    require(authentic(c.checksums, signature, key), "The release signature is invalid.");
    for (bool arm : {true, false})
        for (bool disk : {true, false})
            c.digest(c.name(arm, disk));
    return c;
}
void unpack(QIODevice &input, QIODevice &output, qint64 size, Task &task) {
    std::unique_ptr<ZSTD_DCtx, decltype(&ZSTD_freeDCtx)> ctx(ZSTD_createDCtx(), ZSTD_freeDCtx);
    require(bool(ctx), "Could not start Zstandard.");
    QByteArray out(ZSTD_DStreamOutSize(), Qt::Uninitialized);
    qint64 written = 0;
    size_t remaining = 1;
    while (!input.atEnd()) {
        auto bytes = input.read(ZSTD_DStreamInSize());
        require(!bytes.isEmpty(), "Could not read the disk image.");
        ZSTD_inBuffer in{bytes.data(), size_t(bytes.size()), 0};
        while (in.pos < in.size) {
            require(!task.cancel, "Cancelled");
            ZSTD_outBuffer dest{out.data(), size_t(out.size()), 0};
            remaining = ZSTD_decompressStream(ctx.get(), &dest, &in);
            require(!ZSTD_isError(remaining) && qint64(dest.pos) <= size - written,
                    "The compressed image is invalid.");
            require(output.write(out.data(), dest.pos) == qint64(dest.pos),
                    "Could not expand the disk image.");
            written += dest.pos;
            task.report("unpack", written, size);
        }
    }
    require(!remaining && written == size, "Incomplete disk image.");
}
static QByteArray checksum(QFile &source, Task &task) {
    QCryptographicHash hash(QCryptographicHash::Sha256);
    const qint64 size = source.size();
    require(size > 0 && size <= cap, "Invalid image size.");
    while (source.pos() < size) {
        require(!task.cancel, "Cancelled");
        auto block = source.read(1024 * 1024);
        require(!block.isEmpty(), "Could not read back the image.");
        hash.addData(block);
        task.report("verify", source.pos(), size);
    }
    require(source.pos() == size && source.size() == size, "The image changed during verification.");
    return hash.result();
}
QString download(const Catalog &catalog, bool arm, bool disk, const QString &folder, Task &task) {
    const auto file = catalog.name(arm, disk);
    const auto expected = catalog.digest(file);
    const auto target = QDir(folder).absoluteFilePath(disk ? file.chopped(4) : file);
    const QFileInfo item(target);
    require(QFileInfo(folder).isDir() && !item.isSymLink(), "Choose a different folder.");
    if (item.exists()) {
        require(!disk && item.isFile(), "Choose a folder without an existing disk image.");
        QFile existing(target);
        require(existing.open(QIODevice::ReadOnly) && checksum(existing, task) == expected,
                "An existing ISO has a different checksum. It was left untouched. Choose another folder.");
        return target;
    }
    if (disk)
        require(QStorageInfo(folder).bytesAvailable() >= 24'000'000'000LL,
                "Allow 24 GB of free space for a disk image.");
    auto pattern = QDir(folder).absoluteFilePath(".crux-XXXXXX.part");
    QTemporaryFile source(pattern), expanded(pattern);
    require(source.open(), "Choose a writable folder.");
    QNetworkAccessManager net;
    receive(net, catalog.tag() + "/" + file, task, nullptr, &source);
    require(source.flush() && source.seek(0), "Could not read back the download.");
    require(checksum(source, task) == expected, "Checksum mismatch. The download was discarded.");
    if (disk) {
        require(QStorageInfo(folder).bytesAvailable() > diskSize + 64 * 1024 * 1024,
                "Allow at least 24 GB of free space for a disk image.");
        require(source.seek(0) && expanded.open(), "Could not create the raw disk file.");
        unpack(source, expanded, diskSize, task);
    }
    auto &ready = disk ? expanded : source;
    require(!task.cancel && ready.flush() && ready.rename(target),
            "Could not save the image. Check the destination.");
    ready.setAutoRemove(false);
    return target;
}
} // namespace Installer
