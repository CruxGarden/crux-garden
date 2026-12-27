#pragma once
#include <QDateTime>
#include "TvProvision.h"
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>

// Accept a dedicated, separately revocable family-pass.cjs grant for this
// TV. Never use a saved person's relay or the meeting service credential.
enum class TvRelayState { None, Ready, Expired, Invalid };

inline QJsonObject tvRelayPass(const QByteArray &bytes, qint64 now, TvRelayState *state = nullptr) {
    if (state) *state = TvRelayState::Invalid;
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
        until <= 0 || until > now + 90 * 86400) return {};
    if (until <= now) {
        if (state) *state = TvRelayState::Expired;
        return {};
    }
    if (state) *state = TvRelayState::Ready;
    return pass;
}

inline QJsonObject tvRelayPass(bool trio = false, TvRelayState *state = nullptr) {
    bool absent = false;
    const auto bytes = tvProvision(trio ? "tv-group-relay.json" : "tv-relay.json", &absent);
    if (absent) {
        if (state) *state = TvRelayState::None;
        return {};
    }
    if (trio) {
        const auto primary = QJsonDocument::fromJson(tvProvision("tv-relay.json", &absent)).object();
        if (!absent) {
            const auto group = QJsonDocument::fromJson(bytes).object();
            if (primary.isEmpty() || primary.value("user") == group.value("user") ||
                primary.value("credential") == group.value("credential")) {
                if (state) *state = TvRelayState::Invalid;
                return {};
            }
        }
    }
    return tvRelayPass(bytes, QDateTime::currentSecsSinceEpoch(), state);
}

inline QString tvRelayAddress(bool trio = false) {
    return tvRelayPass(trio).value("address").toString();
}
