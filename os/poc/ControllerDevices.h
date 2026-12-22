#pragma once

#include <QJsonArray>
#include <QJsonObject>
#include <QRegularExpression>
#include <QSet>
#include <QVariantMap>

// Device identifiers exist only inside the console Settings session. The
// BlueZ adapter re-reads the inventory before acting on this selection.
namespace ControllerDevices {
inline QVariantMap result(const QString &state) {
    return {{"state", state}, {"devices", QVariantList{}}};
}

inline QVariantMap reply(const QJsonObject &object) {
    const auto state = object.value("state").toString();
    const auto devices = object.value("devices").toArray();
    const auto invalid = result("unavailable");
    if (object.size()!=2 || !object.value("devices").isArray() || devices.size()>32) return invalid;
    if (state!="ready") {
        static const QSet<QString> errors{"off","unavailable","blocked","missing","failed","unsupported"};
        return devices.isEmpty() && errors.contains(state) ? result(state) : invalid;
    }
    static const QRegularExpression path(
        R"(\A/org/bluez/hci[0-9]{1,5}/dev_[0-9A-F]{2}(?:_[0-9A-F]{2}){5}\z)");
    static const QRegularExpression unsafe(R"([<>&\p{Cc}\p{Cf}\p{Zl}\p{Zp}])");
    QSet<QString> seen;
    for (const auto &item : devices) {
        const auto row = item.toObject();
        const auto id = row.value("id").toString();
        const auto label = row.value("name").toString();
        if (row.size()!=4 || !path.match(id).hasMatch() || seen.contains(id) ||
            label.trimmed().isEmpty() || !label.isValidUtf16() || label.toUcs4().size()>60 ||
            unsafe.match(label).hasMatch() || !row.value("paired").isBool() ||
            !row.value("connected").isBool()) return invalid;
        seen.insert(id);
    }
    return object.toVariantMap();
}

inline bool allowed(const QVariantMap &snapshot, const QVariantMap &request) {
    if (request.value("action").typeId()!=QMetaType::QString) return false;
    const auto action = request.value("action").toString();
    const auto state = snapshot.value("state").toString();
    if (action=="list") return request.size()==1;
    if (action=="powerOn") return request.size()==1 && state=="off";
    if (state!="ready") return false;
    if (action=="scan") return request.size()==1;
    if (request.size()!=2 || request.value("id").typeId()!=QMetaType::QString) return false;
    const auto devices = snapshot.value("devices").toList();
    for (const auto &device : devices) {
        const auto row = device.toMap();
        if (row.value("id")!=request.value("id")) continue;
        if (!row.value("paired").toBool()) return action=="pair";
        if (row.value("connected").toBool()) return action=="disconnect";
        return action=="connect" || action=="forget";
    }
    return false;
}
}
