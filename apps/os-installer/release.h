#pragma once
#include <QByteArray>
#include <QString>
#include <QIODevice>
#include <atomic>
#include <functional>

namespace Installer {
struct Catalog {
    qint64 sequence;
    QByteArray checksums;
    QString tag() const;
    QString name(bool arm, bool disk) const;
    QByteArray digest(const QString &file) const;
};
struct Task {
    std::atomic_bool cancel{false};
    std::atomic_bool paused{false};
    std::function<void(QString, qint64, qint64)> report;
};

bool authentic(const QByteArray &bytes, const QByteArray &signature, const QByteArray &key);
qint64 verifyFeed(const QByteArray &envelope, const QByteArray &key, qint64 floor);
Catalog load(const QByteArray &key, qint64 floor, Task &task);
QString download(const Catalog &catalog, bool arm, bool disk, const QString &folder, Task &task);
void unpack(QIODevice &input, QIODevice &output, qint64 size, Task &task);
bool validRange(const QByteArray &header, qint64 offset, qint64 total);
} // namespace Installer
