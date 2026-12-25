#pragma once

#include <QByteArray>
#include <QJsonObject>
#include <QRegularExpression>
#include <memory>
#include <optional>
#include <openssl/evp.h>

// One owner-provisioned pair. Neither key travels with an invitation.
// Use the raw Ed25519 seed and the other TV's public key only in EVP.
class TvPair {
    using Key = std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)>;
    using Context = std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)>;
    Key local{nullptr, EVP_PKEY_free}, peer{nullptr, EVP_PKEY_free};
    QByteArray localId, peerId;

    static const unsigned char *bytes(const QByteArray &data) {
        return reinterpret_cast<const unsigned char *>(data.constData());
    }

public:
    bool configured() const { return local && peer; }
    bool sameKeys(const TvPair &other) const {
        return localId == other.localId && peerId == other.peerId;
    }
    bool load(const QJsonObject &config) {
        const auto seedHex = config.value("signingKey").toString();
        const auto peerHex = config.value("peerKey").toString();
        static const QRegularExpression hex(R"(\A[0-9a-f]{64}\z)");
        if (!hex.match(seedHex).hasMatch() || !hex.match(peerHex).hasMatch() ||
            seedHex == peerHex || seedHex == QString(64, '0') || peerHex == QString(64, '0') ||
            config.value("token") == seedHex || config.value("token") == peerHex)
            return false;
        auto seed = QByteArray::fromHex(seedHex.toLatin1());
        local.reset(EVP_PKEY_new_raw_private_key(EVP_PKEY_ED25519, nullptr, bytes(seed), seed.size()));
        OPENSSL_cleanse(seed.data(), seed.size());
        peerId = QByteArray::fromHex(peerHex.toLatin1());
        peer.reset(EVP_PKEY_new_raw_public_key(EVP_PKEY_ED25519, nullptr, bytes(peerId), peerId.size()));
        if (!configured()) return false;
        unsigned char raw[32];
        size_t n = sizeof(raw);
        if (EVP_PKEY_get_raw_public_key(local.get(), raw, &n) != 1 || n != sizeof(raw)) return false;
        localId = QByteArray(reinterpret_cast<const char *>(raw), sizeof(raw));
        std::unique_ptr<EVP_PKEY_CTX, decltype(&EVP_PKEY_CTX_free)> check(
            EVP_PKEY_CTX_new(peer.get(), nullptr), EVP_PKEY_CTX_free);
        return localId != peerId && check && EVP_PKEY_public_check(check.get()) == 1;
    }

    // The context includes the room digest, host, route and phase. The
    // room includes the two fresh nonces after the initial ready exchange.
    std::optional<QByteArray> seal(const QByteArray &context, int side, const QByteArray &payload) const {
        Context ctx(EVP_MD_CTX_new(), EVP_MD_CTX_free);
        if (!ctx || EVP_DigestSignInit(ctx.get(), nullptr, nullptr, nullptr, local.get()) != 1)
            return std::nullopt;
        const auto message = context + QByteArray::number(side) + "/" + payload;
        unsigned char signature[64];
        size_t size = sizeof(signature);
        if (EVP_DigestSign(ctx.get(), signature, &size, bytes(message), message.size()) != 1 ||
            size != sizeof(signature)) return std::nullopt;
        return QByteArray(reinterpret_cast<const char *>(signature), sizeof(signature)).toBase64() +
               "." + payload;
    }

    std::optional<QByteArray> open(const QByteArray &context, int side, const QByteArray &wire) const {
        if (wire.size() < 89 || wire.at(88) != '.') return std::nullopt;
        const auto encoded = wire.left(88);
        const auto signature = QByteArray::fromBase64(encoded, QByteArray::AbortOnBase64DecodingErrors);
        if (signature.size() != 64 || signature.toBase64() != encoded) return std::nullopt;
        Context ctx(EVP_MD_CTX_new(), EVP_MD_CTX_free);
        if (!ctx || EVP_DigestVerifyInit(ctx.get(), nullptr, nullptr, nullptr, peer.get()) != 1)
            return std::nullopt;
        const auto payload = wire.sliced(89);
        const auto message = context + QByteArray::number(side) + "/" + payload;
        if (EVP_DigestVerify(ctx.get(), bytes(signature), signature.size(), bytes(message), message.size()) != 1)
            return std::nullopt;
        return payload;
    }
};
