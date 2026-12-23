#pragma once
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <optional>

// Only the final complete record of a clean, opted-in owner shutdown can
// replace pending alerts. An explicit [] clears them. Never salvage a subset
// from a malformed plan or pass anything but anonymous UTC seconds onward.
inline std::optional<QJsonArray> readQuitPlan(const QByteArray &output) {
    if (!output.endsWith('\n')) return std::nullopt;
    const auto start=output.lastIndexOf('\n',-2)+1;
    if (output.size()-start>512) return std::nullopt;
    auto line=output.mid(start,output.size()-start-1);
    if (line.endsWith('\r')) line.chop(1);
    const auto record=QJsonDocument::fromJson(line).object();
    const auto value=record.value("quitAlerts");
    if (record.size()!=1 || !value.isArray()) return std::nullopt;
    // The private pipe uses compact JSON. Reject duplicate keys that a
    // permissive JSON reader could collapse into an empty replacement.
    if (QJsonDocument(record).toJson(QJsonDocument::Compact)!=line) return std::nullopt;
    const auto seconds=value.toArray();
    if (seconds.size()>32) return std::nullopt;
    qint64 last=0;
    for (const auto stamp:seconds) {
        const auto at=stamp.toInteger();
        if (at<=last || at>253402300799LL) return std::nullopt;
        last=at;
    }
    return seconds;
}
