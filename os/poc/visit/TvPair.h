#pragma once

#include <QByteArray>
#include <QJsonArray>
#include <QJsonObject>
#include <QCryptographicHash>
#include <QRegularExpression>
#include <memory>
#include <optional>
#include <vector>
#include <openssl/evp.h>

// A private pair or one edge of an owner-provisioned three-TV visit.
// Neither the local Ed25519 seed nor the public keys travel with an invitation.
class TvPair {
    using Key = std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)>;
    using Context = std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)>;
    Key local{nullptr, EVP_PKEY_free};
    std::vector<Key> peers;
    QByteArray localId, roster;
    int seat = -1;

    static const unsigned char *bytes(const QByteArray &data) {
        return reinterpret_cast<const unsigned char *>(data.constData());
    }

public:
    bool configured() const { return local && !peers.empty(); }
    int groupSeat() const { return seat; }
    QByteArray rosterDigest() const {
        return QCryptographicHash::hash(roster, QCryptographicHash::Sha256).toHex();
    }
    QString groupTag(bool includeHost = false) const {
        if (seat < (includeHost ? 0 : 1)) return {};
        return "group:" + QString::number(seat + 1) + ":" + QString::fromLatin1(rosterDigest());
    }
    QByteArray groupContext(int other) const {
        return rosterDigest() + "/" +
               QByteArray::number(qMin(seat, other)) + "-" + QByteArray::number(qMax(seat, other)) + "/";
    }
    bool sameKeys(const TvPair &other) const {
        return localId == other.localId && roster == other.roster;
    }
    bool load(const QJsonObject &config) {
        const bool group = config.contains("groupKeys");
        const auto keys = group ? config.value("groupKeys").toArray() : QJsonArray{config.value("peerKey")};
        if (keys.size() != (group ? 3 : 1)) return false;
        const auto seedHex = config.value("signingKey").toString();
        static const QRegularExpression hex(R"(\A[0-9a-f]{64}\z)");
        if (!hex.match(seedHex).hasMatch() || seedHex == QString(64, '0') ||
            config.value("token") == seedHex) return false;
        auto seed = QByteArray::fromHex(seedHex.toLatin1());
        local.reset(EVP_PKEY_new_raw_private_key(EVP_PKEY_ED25519, nullptr, bytes(seed), seed.size()));
        OPENSSL_cleanse(seed.data(), seed.size());
        unsigned char raw[32];
        size_t n = sizeof(raw);
        if (!local || EVP_PKEY_get_raw_public_key(local.get(), raw, &n) != 1 || n != sizeof(raw)) return false;
        localId = QByteArray(reinterpret_cast<const char *>(raw), sizeof(raw));
        for (int i = 0; i < keys.size(); ++i) {
            const auto keyHex = keys.at(i).toString();
            if (!hex.match(keyHex).hasMatch() || keyHex == QString(64, '0') ||
                keyHex == seedHex || config.value("token") == keyHex) return false;
            for (int j = 0; j < i; ++j)
                if (keys.at(j) == keys.at(i)) return false;
            const auto id = QByteArray::fromHex(keyHex.toLatin1());
            Key key(EVP_PKEY_new_raw_public_key(EVP_PKEY_ED25519, nullptr, bytes(id), id.size()), EVP_PKEY_free);
            if (!key) return false;
            std::unique_ptr<EVP_PKEY_CTX, decltype(&EVP_PKEY_CTX_free)> check(
                EVP_PKEY_CTX_new(key.get(), nullptr), EVP_PKEY_CTX_free);
            if (!check || EVP_PKEY_public_check(check.get()) != 1) return false;
            if (localId == id) seat = i;
            roster += id;
            peers.push_back(std::move(key));
        }
        // The local identity must occur exactly once in a group and never
        // as the other TV in an ordinary pair.
        return group == (seat >= 0);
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

    std::optional<QByteArray> open(const QByteArray &context, int side, const QByteArray &wire,
                                   int other) const {
        if (seat < 0) other = 0;
        if (other < 0 || other == seat || size_t(other) >= peers.size()) return std::nullopt;
        if (wire.size() < 89 || wire.at(88) != '.') return std::nullopt;
        const auto encoded = wire.left(88);
        const auto signature = QByteArray::fromBase64(encoded, QByteArray::AbortOnBase64DecodingErrors);
        if (signature.size() != 64 || signature.toBase64() != encoded) return std::nullopt;
        Context ctx(EVP_MD_CTX_new(), EVP_MD_CTX_free);
        if (!ctx || EVP_DigestVerifyInit(ctx.get(), nullptr, nullptr, nullptr, peers[other].get()) != 1)
            return std::nullopt;
        const auto payload = wire.sliced(89);
        const auto message = context + QByteArray::number(side) + "/" + payload;
        if (EVP_DigestVerify(ctx.get(), bytes(signature), signature.size(), bytes(message), message.size()) != 1)
            return std::nullopt;
        return payload;
    }
};
