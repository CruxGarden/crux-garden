#pragma once
#include "TvExchange.h"
#include <QObject>

// Only the fixed, isolated WebEngine page can request TURN credentials.
// In particular a second process talking to the loopback HTTP server
// cannot read them. The test build has no path to a real grant.
class RelayTicket final : public QObject {
    Q_OBJECT
    bool used = false;
    [[maybe_unused]] const TvExchange &exchange;
public:
    explicit RelayTicket(const TvExchange &exchange) : exchange(exchange) {}
    // The temporary page may request a camera by itself after both
    // authenticated group exchanges. Each request still needs native approval.
    Q_INVOKABLE bool groupExchanged() const { return exchange.groupExchanged(); }
    Q_INVOKABLE QString take(const QString &address) {
        if (used || address.isEmpty()) return {};
        used = true;
#ifdef TV_EXCHANGE_LOOPBACK_TEST
        // Exercise the WebEngine dialog boundary without reading any device data.
        QJsonObject pass{{"address", "turns:relay.example:5349"}, {"fixture", true}};
        if (exchange.isContact() || qEnvironmentVariableIsSet("CG_TV_TEST_CONTACT_FD"))
            pass = exchange.relayGrant(address);
        else if (qEnvironmentVariableIsSet("CG_TV_TEST_GROUP_PORT")) {
            static const QRegularExpression local(R"(^turn:127\.0\.0\.1:[1-9][0-9]{0,4}\?transport=tcp$)");
            if (!local.match(address).hasMatch()) return {};
            pass = QJsonDocument::fromJson(qgetenv("CG_TV_TEST_GROUP_PASS")).object();
        }
#else
        const auto pass = exchange.relayGrant(address);
#endif
        if (pass.value("address").toString()!=address) return {};
        return QString::fromUtf8(QJsonDocument(pass).toJson(QJsonDocument::Compact));
    }
};
