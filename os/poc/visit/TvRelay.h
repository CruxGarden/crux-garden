#pragma once
#include <QDateTime>
#include "TvProvision.h"
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>

// Accept a dedicated, separately revocable family-pass.cjs grant for this
// TV. Never use a saved person's relay or the meeting service credential.
inline QJsonObject tvRelayPass(const QByteArray &bytes, qint64 now) {
    const auto pass = QJsonDocument::fromJson(bytes).object();
    const auto url = pass.value("address").toString();
    static const QRegularExpression tls(
        R"(\Aturns:((?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}):([1-9][0-9]{0,4})\z)");
    const auto match = tls.match(url);
    static const QRegularExpression user(R"(\A[0-9a-f]{32}\z)");
    static const QRegularExpression key(R"(\A[0-9a-f]{64}\z)");
    const auto until = pass.value("expires").toInteger();
    if (pass.size() != 5 || pass.value("format") != "crux-family-relay-1" ||
        !match.hasMatch() || match.captured(1).size()>253 || !match.captured(2).toUShort() ||
        !user.match(pass.value("user").toString()).hasMatch() ||
        !key.match(pass.value("credential").toString()).hasMatch() ||
        until<=now || until>now+90*86400) return {};
    return pass;
}

inline QJsonObject tvRelayPass() {
    return tvRelayPass(tvProvision("tv-relay.json"), QDateTime::currentSecsSinceEpoch());
}

inline QString tvRelayAddress() {
    return tvRelayPass().value("address").toString();
}
