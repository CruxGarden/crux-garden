#pragma once
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QList>
#include <optional>

inline QByteArray quitAlertRequest(qint64 requestedAtMs) {
    const QJsonObject request{{"op","quitAlerts"},{"requestedAt",requestedAtMs}};
    return QJsonDocument(request).toJson(QJsonDocument::Compact)+'\n';
}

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

struct QuitSchedule {
    QJsonArray deadlines;
    QList<qint64> wakeups;
};

// The exported deadlines were still pending when Home closed the owner.
// Leave at least one full second to register an OS wakeup. Merge collisions
// but keep the original seconds for Fedora's stale check after sleep.
inline QuitSchedule prepareQuitSchedule(const QJsonArray &seconds,qint64 requested,qint64 now) {
    QuitSchedule plan;
    const auto earliest=now+2;
    // A clock rollback can put the shutdown cutoff in the future.
    // Match the owner's fallback and keep deadlines after the new time.
    qint64 last=qMin(requested,now);
    for (const auto value:seconds) {
        const auto at=value.toInteger();
        if (at<=last || at<earliest-15 || at>253402300799LL) continue;
        last=at;
        plan.deadlines.append(at);
        const auto wake=qMax(at,earliest);
        if (plan.wakeups.isEmpty() || plan.wakeups.last()!=wake) plan.wakeups.append(wake);
    }
    return plan;
}
