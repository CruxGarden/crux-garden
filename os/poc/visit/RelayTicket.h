#pragma once
#include "TvRelay.h"
#include <QObject>

// Only the fixed, isolated WebEngine page can request TURN credentials.
// In particular a second process talking to the loopback HTTP server
// cannot read them. The test build has no path to a real grant.
class RelayTicket final : public QObject {
    Q_OBJECT
    bool used = false;
public:
    Q_INVOKABLE QString take(const QString &address) {
        if (used || address.isEmpty()) return {};
        used = true;
#ifdef TV_EXCHANGE_LOOPBACK_TEST
        // Exercise the WebEngine dialog boundary without reading any device data.
        const QJsonObject pass{{"address", "turns:relay.example:5349"}, {"fixture", true}};
#else
        const auto pass = tvRelayPass();
#endif
        if (pass.value("address").toString()!=address) return {};
        return QString::fromUtf8(QJsonDocument(pass).toJson(QJsonDocument::Compact));
    }
};
