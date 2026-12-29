#pragma once
#include <QDir>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QImageReader>
#include <QUrl>
#include <QVariant>

// A local template selects a compiled layout. Never load code, paths or URLs
// from a manifest, peer or project. Read image headers, not full pixel buffers.
inline QVariantList localMoods(const QString &folder) {
    QVariantList result;
    if (folder.isEmpty() || !QDir::isAbsolutePath(folder)) return result;
    const QDir root(folder);
    const QStringList layouts{"signal","map","radio","journal","chart","type","pocket","pop","cathedral"};
    const QStringList work{"office","ledger","edition","blueprint","research","boardroom"};
    const QRegularExpression hex("^#[0-9a-fA-F]{6}$");
    const QRegularExpression stem("^[a-z0-9-]{1,48}$");
    for (const auto &entry:root.entryInfoList({"*.json"}, QDir::Files | QDir::NoSymLinks, QDir::Name)) {
        if (result.size()>=96) break;
        const auto key=entry.completeBaseName();
        if (!stem.match(key).hasMatch() || entry.size()>4096) continue;
        QFile file(entry.filePath());
        if (!file.open(QIODevice::ReadOnly)) continue;
        const auto obj=QJsonDocument::fromJson(file.read(4096)).object();
        const auto layout=obj.value("layout").toString();
        const bool professional=work.contains(layout);
        if (obj.value("version").toInt()!=1 || !(professional || layouts.contains(layout))) continue;
        QVariantMap mood{{"id",key}};
        for (const auto *field:{"name","label","number","layout","base","accent"}) {
            const auto text=obj.value(field).toString().simplified();
            if (text.isEmpty() || text.size()>30 || text.contains('<')) break;
            mood.insert(field,text);
        }
        if (mood.size()!=7 || !hex.match(mood["base"].toString()).hasMatch() ||
            !hex.match(mood["accent"].toString()).hasMatch()) continue;
        mood.insert("professional",professional);
        if (!professional) {
            const QFileInfo image(root.filePath(key+".png"));
            if (!image.isFile() || image.isSymLink() || image.size()>32*1024*1024) continue;
            QImageReader reader(image.filePath(),"png");
            reader.setAutoDetectImageFormat(false);
            const auto size=reader.size();
            if (size.isEmpty() || size.width()>8192 || size.height()>8192 ||
                qint64(size.width())*size.height()>24000000) continue;
            mood.insert("image",QUrl::fromLocalFile(image.filePath()));
        }
        const QFileInfo thumb(root.filePath(key+".thumb.png"));
        QImageReader preview(thumb.filePath(),"png");
        preview.setAutoDetectImageFormat(false);
        if (thumb.isFile() && !thumb.isSymLink() && thumb.size()<=1024*1024) {
            const auto dimensions=preview.size();
            if (!dimensions.isEmpty() && dimensions.width()<=640 && dimensions.height()<=640)
                mood.insert("thumb",QUrl::fromLocalFile(thumb.filePath()));
        }
        result.append(mood);
    }
    return result;
}
