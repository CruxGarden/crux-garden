#pragma once

#include "TvMeeting.h"
#include "TvDirectContact.h"
#include <QDateTime>
#include <QDeadlineTimer>
#include <QJsonDocument>
#include <QJsonObject>
#include <QNetworkInterface>
#include <QNetworkProxy>
#include <QPointer>
#include <QRandomGenerator>
#include <QRegularExpression>
#include <QSslConfiguration>
#include <QSslKey>
#include <QSslSocket>
#include <QTcpServer>
#include <QTimer>
#include <algorithm>
#include <memory>
#include <utility>
#include <openssl/evp.h>
#include <openssl/x509.h>

// One short-lived introduction between TVs. Unpaired descriptions still
// require out-of-band comparison. Only the authenticated family path can
// attest to the other TV. This socket never carries media or Home commands.
class TvExchange final : private QTcpServer {
#if defined(TV_EXCHANGE_LOOPBACK_TEST) && defined(VISIT_DEVICE)
#error Never enable the loopback test in an installed helper
#endif
    static constexpr int maxCode = 65536;
    static constexpr int maxBody = maxCode + 256;
    static constexpr auto protocol = "crux-tv-visit-1";
    enum State { Idle, Listening, Offering, Joining, Answering, Confirming, Ready,
                 FamilyConnecting, FamilyAnswering, GroupRinging };
    const bool trio;
    bool peerOnly = false;
    // The pending connection is already authenticated, but receives no
    // description or media until the person at the TV opens the visit.
    bool incoming = false;
    bool claimed = false;
    bool stillAllowed(const TvDirectContact::Route &route) const {
        const auto current = contacts.load(route.id());
        return current.ringing && current.peer == route.peer && current.port == route.port &&
               current.pin == route.pin && current.secret == route.secret && current.title() == route.title();
    }
    std::function<void()> abandoned;
    class RingPort final : public QTcpServer {
    public:
        std::function<void(qintptr)> accept;
        void incomingConnection(qintptr fd) override { accept(fd); }
    };
    QList<RingPort *> ports;
    TvMeeting meeting;
    // A contact helper has one fixed role and one possible second ICE
    // attempt. Never let web input select a different contact or route.
    enum class Contact { Off, Opening, Direct, Sent, Fallback, Relay, Closed };
    Contact contact = Contact::Off;
    bool caller = false;
    QJsonObject approvedRoute;
    QJsonObject authorizedAnswer;
    bool internet = false;
    TvDirectContact contacts;
    TvDirectContact::Route returning, candidate;
    QByteArray ownPin;
    void rememberRoute() {
        if (!internet || returning.port || !contacts.vacant() || !wire) return;
        const auto other = TvDirectContact::pin(wire->peerCertificate());
        const auto own = TvDirectContact::pin(config.localCertificate());
        const auto port = state == Offering ? wire->localPort() : wire->peerPort();
        if (other.isEmpty() || own.isEmpty() || own == other || port < 49152) return;
        candidate = {wire->peerAddress(), port, other, config.privateKey().toDer(), state == Offering};
        ownPin = own;
    }
    bool discovery = false;
    bool relayOnly = false;
    State state = Idle;
    bool missedGroupRing = false;
    QByteArray code;
    QSslConfiguration config;
    QSslSocket *wire = nullptr;
    QPointer<QTcpSocket> waiting;
    QTimer timer;
    QDeadlineTimer expiry;
    qint64 until = 0;

    static bool isPrivate(quint32 ip) {
        return (ip >> 24) == 10 || (ip >> 20) == 0xac1 || (ip >> 16) == 0xc0a8;
    }
    // Select exactly one live, private Ethernet or Wi-Fi interface. Refuse
    // other routes, host aliases, broadcast and network addresses.
    static QHostAddress localAddress(const QHostAddress &remote = {}) {
#ifdef TV_EXCHANGE_LOOPBACK_TEST
        return remote.isNull() || remote == QHostAddress::LocalHost
            ? QHostAddress(QHostAddress::LocalHost) : QHostAddress();
#else
        if (!remote.isNull() && (!isPrivate(remote.toIPv4Address()) ||
                                 QNetworkInterface::allAddresses().contains(remote)))
            return {};
        for (const auto &nic : QNetworkInterface::allInterfaces()) {
            if ((nic.type() != QNetworkInterface::Ethernet && nic.type() != QNetworkInterface::Wifi) ||
                !nic.flags().testFlag(QNetworkInterface::IsUp) ||
                !nic.flags().testFlag(QNetworkInterface::IsRunning))
                continue;
            for (const auto &entry : nic.addressEntries()) {
                const auto local = entry.ip();
                const auto bits = entry.prefixLength();
                if (local.protocol() != QAbstractSocket::IPv4Protocol || bits < 8 || bits > 30 ||
                    !isPrivate(local.toIPv4Address()))
                    continue;
                if (!remote.isNull() &&
                    (!remote.isInSubnet(local, bits) || remote == entry.broadcast() ||
                     remote.toIPv4Address() == (local.toIPv4Address() & entry.netmask().toIPv4Address())))
                    return {};
                return local;
            }
        }
        return {};
#endif
    }

    // A fresh certificate for every exchange. Only an explicitly saved
    // contact reuses a per-pair key, never a household-wide identity.
    static bool identity(QSslConfiguration &tls, const QByteArray &secret = {}) {
        auto *cursor = reinterpret_cast<const unsigned char *>(secret.constData());
        std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)> key(
            secret.isEmpty() ? EVP_PKEY_Q_keygen(nullptr, nullptr, "EC", "prime256v1")
                             : d2i_AutoPrivateKey(nullptr, &cursor, secret.size()), EVP_PKEY_free);
        std::unique_ptr<X509, decltype(&X509_free)> certificate(X509_new(), X509_free);
        auto *cert = certificate.get();
        if (!key || !cert || !X509_set_version(cert, 2) ||
            !ASN1_INTEGER_set(X509_get_serialNumber(cert), 1) ||
            !X509_gmtime_adj(X509_getm_notBefore(cert), -60) ||
            !X509_gmtime_adj(X509_getm_notAfter(cert), 360) ||
            !X509_set_pubkey(cert, key.get()) ||
            !X509_NAME_add_entry_by_txt(X509_get_subject_name(cert), "CN", MBSTRING_ASC,
                                        reinterpret_cast<const unsigned char *>("Crux TV"), -1, -1, 0) ||
            !X509_set_issuer_name(cert, X509_get_subject_name(cert)) ||
            !X509_sign(cert, key.get(), EVP_sha256()))
            return false;
        const int certSize = i2d_X509(cert, nullptr);
        const int keySize = i2d_PrivateKey(key.get(), nullptr);
        if (certSize <= 0 || keySize <= 0) return false;
        QByteArray crt(certSize, Qt::Uninitialized);
        QByteArray der(keySize, Qt::Uninitialized);
        auto *c = reinterpret_cast<unsigned char *>(crt.data());
        auto *k = reinterpret_cast<unsigned char *>(der.data());
        if (i2d_X509(cert, &c) != crt.size() ||
            i2d_PrivateKey(key.get(), &k) != der.size())
            return false;
        tls.setLocalCertificate(QSslCertificate(crt, QSsl::Der));
        tls.setPrivateKey(QSslKey(der, QSsl::Ec, QSsl::Der));
        return !tls.localCertificate().isNull() && !tls.privateKey().isNull();
    }

    static void respond(QTcpSocket *s, int status, const QJsonObject &data = {}) {
        if (!s || s->state() != QAbstractSocket::ConnectedState) return;
        const auto body = QJsonDocument(data).toJson(QJsonDocument::Compact);
        s->write("HTTP/1.1 " + QByteArray::number(status) +
                 (status == 200 ? " OK" : " Rejected") +
                 "\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n"
                 "X-Content-Type-Options: nosniff\r\nConnection: close\r\nContent-Length: " +
                 QByteArray::number(body.size()) + "\r\n\r\n" + body);
        s->disconnectFromHost();
    }
    void finish(int status, const QJsonObject &data = {}) {
        auto *s = waiting.data();
        waiting.clear();
        respond(s, status, data);
    }
    void reset() {
        if (state == GroupRinging && trio) missedGroupRing = true;
        state = Idle;
        if (incoming) {
            incoming = false;
            if (abandoned) abandoned();
        }
        if (contact != Contact::Off) contact = Contact::Closed;
        meeting.cancel();
        authorizedAnswer = {};
        internet = false;
        returning = {};
        discovery = false;
        relayOnly = false;
        timer.stop();
        close();
        code.clear();
        config = {};
        if (wire) {
            auto *s = wire;
            wire = nullptr;
            s->disconnect(this);
            s->deleteLater();
        }
        finish(409);
    }
    bool expired() const {
        return expiry.hasExpired() || QDateTime::currentMSecsSinceEpoch() >= until;
    }
    void arm(int limit = 300000) {
        const auto wall = until - QDateTime::currentMSecsSinceEpoch();
        timer.start(int(qMax<qint64>(0, qMin<qint64>(limit, qMin(expiry.remainingTime(), wall)))));
    }
    // Only advertise a direct UDP path to this peer's signaling interface.
    // Chromium can mask an address with a .local UUID. Only a separate family
    // meeting permits other interfaces, with address lookup by explicit opt-in.
    bool filterCandidates(QString &sdp, const QHostAddress &address) const {
        static const QRegularExpression candidate(
            R"(^a=candidate:[A-Za-z0-9+/]{1,32} [12] (?:udp|UDP) [0-9]{1,10} ([a-zA-Z0-9.:-]+) ([0-9]{1,5}) typ (host|srflx|relay)(?: raddr [0-9a-fA-F:.]+ rport [0-9]{1,5})?(?: (?:generation|network-cost|network-id|ufrag) [A-Za-z0-9+/._-]+)*$)");
        static const QRegularExpression mdns(
            R"(^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}\.local$)");
        if (!sdp.startsWith("v=0\r\n") || sdp.contains(QChar::Null)) return false;
        QStringList kept;
        bool found = false;
        for (const auto &line : sdp.split("\r\n")) {
            if (line.contains('\n') || line.contains('\r')) return false;
            if (line.startsWith("a=remote-candidates:", Qt::CaseInsensitive)) continue;
            // Chromium may also repeat a default interface outside the ICE
            // candidate list. Direct calls use ICE exclusively. Leave no
            // alternative interface in the legacy connection or RTCP fields.
            if (peerOnly && line.startsWith("c=IN IP")) {
                kept.append("c=IN IP4 0.0.0.0");
                continue;
            }
            if (peerOnly && line.startsWith("a=rtcp:")) {
                kept.append("a=rtcp:9 IN IP4 0.0.0.0");
                continue;
            }
            if (line.startsWith("a=candidate:", Qt::CaseInsensitive)) {
                const auto match = candidate.match(line);
                if (!match.hasMatch() || !match.captured(2).toUShort()) continue;
                const auto ip = match.captured(1);
                const auto kind = match.captured(3);
                const bool mapped = kind != "host";
                if (kind == "host" && line.contains(" raddr ")) continue;
                if (!address.isNull() && mapped) continue;
                if (address.isNull() && (relayOnly != (kind == "relay") ||
                                         (kind == "srflx" && !discovery))) continue;
                if (address.isNull()) {
                    // Remote family invitations may include public IPv6.
                    const QHostAddress candidateAddress(ip);
                    // The family TURN allocator advertises 127.0.0.1 inside its
                    // private relay. Only relay-only WebRTC can use this address.
                    const bool insideRelay = relayOnly && kind == "relay" && ip == "127.0.0.1";
                    if (!insideRelay && (!candidateAddress.isGlobal() || candidateAddress.isMulticast()) &&
                        (mapped || !mdns.match(ip).hasMatch())) {
                        continue;
                    }
                }
#if !defined(TV_EXCHANGE_LOOPBACK_TEST) || defined(TV_DIRECT_ROUTED_TEST)
                else if (internet) {
                    // A masked .local name cannot resolve across homes. Advertise
                    // only the address of this specific signaling socket. Never
                    // forward another interface or resolve peer-supplied names.
                    if (mdns.match(ip).hasMatch()) {
                        auto unmasked = line;
                        unmasked.replace(match.capturedStart(1), match.capturedLength(1), address.toString());
                        kept.append(unmasked);
                        found = true;
                        continue;
                    }
                    if (QHostAddress(ip) != address) continue;
                }
#endif
                else if (ip != address.toString() && !mdns.match(ip).hasMatch()) {
#ifdef TV_EXCHANGE_LOOPBACK_TEST
                    // Two browser fixtures on one machine can also gather
                    // its ordinary private addresses during the local test.
                    if (!isPrivate(QHostAddress(ip).toIPv4Address())) continue;
#else
                    continue;
#endif
                }
                found = true;
            }
            kept.append(line);
        }
        sdp = kept.join("\r\n");
        return found;
    }
    bool validCode(QByteArray &value, const QString &type, const QHostAddress &address, bool answeredRing = false) {
        const QByteArray prefix("crux-visit-1.");
        if (value.size() > maxCode || !value.startsWith(prefix)) return false;
        const auto payload = value.sliced(prefix.size());
        const auto raw = QByteArray::fromBase64(payload, QByteArray::AbortOnBase64DecodingErrors);
        if (raw.isEmpty() || raw.toBase64() != payload) return false;
        auto data = QJsonDocument::fromJson(raw).object();
        const auto deadline = data.value("until").toInteger();
        const auto now = QDateTime::currentMSecsSinceEpoch();
        if (data.value("type") != type || !data.value("sdp").isString() ||
            data.contains("meeting") || data.contains("contact") ||
            deadline <= now || deadline > now + 360000)
            return false;
        auto sdp = data.value("sdp").toString();
        if (!filterCandidates(sdp, address)) return false;
        if (sdp != data.value("sdp").toString()) {
            data.insert("sdp", sdp);
            value = prefix + QJsonDocument(data).toJson(QJsonDocument::Compact).toBase64();
            if (value.size() > maxCode) return false;
        }
        until = qMin(answeredRing ? now + 60000 : until, deadline);
        return true;
    }
    void readPeer() {
        auto *s = wire;
        if (!s || !s->isEncrypted() || !s->property("visitAccepted").toBool()) return;
        if (expired() || s->bytesAvailable() > maxCode + 1 ||
            s->sslConfiguration().nextNegotiatedProtocol() != protocol)
            return reset();
        if (!s->canReadLine()) return;
        auto line = s->readLine().chopped(1);
        if (s->bytesAvailable()) return reset();
        if (state == Joining && validCode(line, "offer", s->peerAddress())) {
            state = Answering;
            arm();
            finish(200, {{"code", QString::fromLatin1(line)}});
        } else if (state == Offering && validCode(line, "answer", s->peerAddress())) {
            code = line;
            rememberRoute();
            state = Ready;
            arm();
            wire = nullptr;
            s->disconnect(this);
            connect(s, &QTcpSocket::disconnected, s, &QObject::deleteLater);
            QTimer::singleShot(3000, s, &QObject::deleteLater);
            s->write("ok\n");
            s->disconnectFromHost();
        } else if (state == Confirming && line == "ok") {
            rememberRoute();
            finish(200);
            reset();
        } else reset();
    }
    QSslSocket *openWire() {
        auto *s = wire = new QSslSocket(this);
        s->setProxy(QNetworkProxy::NoProxy);
        s->setReadBufferSize(maxCode + 2);
        s->setSslConfiguration(config);
        arm(7000);
        connect(s, &QSslSocket::encrypted, this, [this, s] {
            if (s != wire) return;
            if (expired() || s->sslConfiguration().nextNegotiatedProtocol() != protocol)
                return reset();
            // QueryPeer requests a client certificate too. Require the exact
            // key verified during enrollment before sending or parsing SDP.
            if (returning.port && (s->peerAddress() != returning.peer ||
                TvDirectContact::pin(s->peerCertificate()) != returning.pin)) return reset();
            s->setProperty("visitAccepted", true);
            if (state == Joining && returning.port) arm(60000);
            if (state == Offering) {
                arm();
                s->write(code + '\n');
                code.clear();
            }
            readPeer();
        });
        connect(s, &QSslSocket::readyRead, this, [this, s] { if (s == wire) readPeer(); });
        connect(s, &QSslSocket::disconnected, this, [this, s] { if (s == wire) reset(); });
        connect(s, &QSslSocket::errorOccurred, this, [this, s] { if (s == wire) reset(); });
        return s;
    }
    void incomingConnection(qintptr fd) override {
        close();
        state = Offering;
        auto *s = openWire();
        if (!s->setSocketDescriptor(fd) || expired() ||
            (returning.port && s->peerAddress() != returning.peer) ||
            (internet ? TvDirect::local(s->peerAddress()) : localAddress(s->peerAddress())) != s->localAddress())
            return reset();
        s->startServerEncryption();
    }
    void awaitReply(QTcpSocket *s) {
        waiting = s;
        connect(s, &QTcpSocket::disconnected, this, [this, s] { if (waiting == s) reset(); });
    }
    void finishFamily(QJsonObject result = {}) {
        if (meeting.verifiedPair()) result.insert("verifiedPair", true);
        if (contact == Contact::Sent && !relayOnly && meeting.canForward())
            result.insert("allowRelay", true);
        finish(200, result);
    }
    void completeFamily() {
        if (contact == Contact::Sent && !relayOnly && meeting.canForward()) {
            contact = Contact::Fallback;
            state = Idle;
            return arm(30000);
        }
        if (!meeting.inGroup()) return reset();
        timer.stop();
        state = Idle;
        meeting.completeGroupPeer();
    }
    void familyRequest(QTcpSocket *s, const QJsonObject &data, bool host, bool group) {
        const int fields = (host ? 3 : 2) + int(group) + int(data.contains("discovery") || data.contains("relay"));
        if (data.size() != fields || !(group ? meeting.selectGroupPeer(data, host) : meeting.matches(data)))
            return respond(s, 403);
        discovery = data.contains("discovery");
        relayOnly = data.contains("relay");
        auto offer = data.value("code").toString().toLatin1();
        if (host && !validCode(offer, "offer", {})) {
            if (group) reset();
            return respond(s, 400);
        }
        state = FamilyConnecting;
        awaitReply(s);
        arm(85000);
        meeting.start(host, offer, [this, host](std::optional<QByteArray> result) {
            if (expired() || !result || ((meeting.inGroup() || contact != Contact::Off) && !meeting.verifiedPair()) ||
                !validCode(*result, host ? "answer" : "offer", {}))
                return reset();
            finishFamily({{"code", QString::fromLatin1(*result)}});
            if (host) return completeFamily();
            state = FamilyAnswering;
            arm(40000);
        });
    }
    void contactRequest(QTcpSocket *s, const QJsonObject &data, const QString &action) {
        if (state != Idle) return respond(s, 409);
        if (action == "options" && data.size() == 1 && contact == Contact::Opening) {
            const auto options = meeting.options();
            if (!options.value("paired").toBool()) return respond(s, 403);
            contact = Contact::Direct;
            approvedRoute = {{"family", options.value("family")}, {"discovery", options.value("discovery")}};
            return respond(s, 200, {{"contact", caller ? "host" : "guest"}, {"paired", true},
                                    {"discovery", options.value("discovery")}});
        }
        if (action == "contact-relay" && data.size() == 1 && contact == Contact::Fallback &&
            !expired() && meeting.canForward()) {
            meeting.cancel();
            const auto options = meeting.options();
            const auto address = options.value("relay").toString();
            if (address.isEmpty()) return respond(s, 403);
            contact = Contact::Relay;
            approvedRoute = {{"family", options.value("family")}, {"relay", address}};
            return respond(s, 200, {{"relay", address}});
        }
        if (action != "contact-start" || (contact != Contact::Direct && contact != Contact::Relay) ||
            data.size() != (caller ? 2 : 1) || (caller && !data.value("code").isString()))
            return respond(s, 403);
        contact = Contact::Sent;
        expiry = QDeadlineTimer(90000);
        until = QDateTime::currentMSecsSinceEpoch() + 90000;
        auto fields = approvedRoute;
        fields.insert("action", action);
        if (caller) fields.insert("code", data.value("code"));
        familyRequest(s, fields, caller, false);
    }
    void request(QTcpSocket *s, const QJsonObject &data) {
        const auto action = data.value("action").toString();
        const auto id = data.value("id").toString();
        if (data.contains("id") && id.isEmpty()) return respond(s, 400);
        if (incoming && action != "stop") {
            if (expired() || !wire || !wire->isEncrypted() || !stillAllowed(returning)) {
                reset();
                return respond(s, 409);
            }
            if (action == "options" && data.size() == 1)
                return respond(s, 200, {{"incoming", returning.summary()}});
            if (action != "direct-wait" || id != returning.id() || data.size() != 3)
                return respond(s, 403);
            auto offer = data.value("code").toString().toLatin1();
            if (!validCode(offer, "offer", wire->localAddress(), true)) return respond(s, 400);
            // The ring timeout bounds the decision only. Even a late
            // answer gets time for ICE, within the validated offer lifetime.
            incoming = false;
            expiry = QDeadlineTimer(60000);
            state = Offering;
            wire->setProperty("visitAccepted", true);
            arm();
            wire->write(offer + '\n');
            return respond(s, 200);
        }
        if (peerOnly) {
            if (action == "options" && data.size() == 1) return respond(s, 200);
            // A newly installed family grant takes effect in a new window.
            // This process can only exchange over its direct or LAN socket.
            if (action != "stop" && action != "local" && action != "host" && action != "join" &&
                action != "poll" && action != "reply" && !action.startsWith("direct-"))
                return respond(s, 403);
        }
        if (state != Idle && expired()) reset();
        if (action == "stop" && data.size() == 1) {
            candidate = {};
            ownPin.clear();
            reset();
            return respond(s, 200);
        }
        if (contact != Contact::Off && !(action == "family-reply" && !caller && contact == Contact::Sent))
            return contactRequest(s, data, action);
        if (meeting.temporaryGroup() && action == "group-ring") return respond(s, 403);
        if (trio && action != "options" && action != "group-ring" && action != "group-host" &&
            action != "group-join" && action != "group-reply") return respond(s, 403);
        if (action == "poll" && data.size() == 1) {
            if (state == Listening || state == Offering) return respond(s, 200);
            if (state != Ready) return respond(s, 409);
            respond(s, 200, {{"code", QString::fromLatin1(code)}});
            return reset();
        }
        if (action == "reply" && data.size() == 2) {
            auto reply = data.value("code").toString().toLatin1();
            if (state != Answering || !validCode(reply, "answer", wire->localAddress())) return respond(s, 409);
            state = Confirming;
            awaitReply(s);
            arm(7000);
            wire->write(reply + '\n');
            return;
        }
        if (action == "family-reply" || action == "group-reply") {
            const bool group = action == "group-reply";
            if (group != meeting.inGroup() || data.size() != (group ? 3 : 2) ||
                (group && data.value("other").toInt(-1) != meeting.activePeer()))
                return respond(s, 403);
            auto answer = data.value("code").toString().toLatin1();
            if (state != FamilyAnswering || !validCode(answer, "answer", {}))
                return respond(s, 409);
            state = FamilyConnecting;
            awaitReply(s);
            arm(15000);
            meeting.answer(answer, [this](std::optional<QByteArray> result) {
                if (!result || !result->isEmpty() || expired() ||
                    ((meeting.inGroup() || contact != Contact::Off) && !meeting.verifiedPair())) return reset();
                finishFamily();
                completeFamily();
            });
            return;
        }
        if (state != Idle) return respond(s, 409);
        if (action == "direct-status" && data.size() == 1) {
            const auto list = contacts.all();
            QJsonObject status{{"saved", !list.isEmpty()}};
            QJsonArray entries;
            for (const auto &route : list) entries.append(route.summary());
            if (!list.isEmpty()) status.insert("contacts", entries);
            if (list.size() == 1 && list.first().hosted.has_value())
                status.insert("suggestion", *list.first().hosted ? "wait" : "call");
            return respond(s, 200, status);
        }
        if (action == "direct-forget" && data.size() == 1 + int(!id.isEmpty()))
            return respond(s, contacts.forget(id) ? 200 : 409);
        if (action == "direct-ringing" && data.size() == 3 && data.value("enabled").isBool())
            return respond(s, contacts.update(id, data.value("enabled").toBool()) ? 200 : 409);
        if (action == "direct-rename" && data.size() == 3)
            return respond(s, contacts.update(id, std::nullopt, data.value("label").toString()) ? 200 : 409);
        if (action == "direct-card" && data.size() == 1)
            return respond(s, 200, {{"card", QString::fromLatin1(ownPin)}});
        if (action == "direct-save" && data.size() == 2) {
            const auto pin = data.value("card").toString();
            if (!candidate.port || pin != QString::fromLatin1(candidate.pin) ||
                !contacts.save(candidate)) return respond(s, 409);
            candidate = {};
            ownPin.clear();
            return respond(s, 200);
        }
        if (action == "options" && data.size() == 1) {
            if (meeting.inGroup() && authorizedAnswer.isEmpty()) return respond(s, 409);
            const auto answer = std::exchange(authorizedAnswer, QJsonObject());
            auto options = meeting.options(!answer.isEmpty());
            if (!options.isEmpty() && !answer.isEmpty() && (meeting.inGroup() || meeting.matches(answer))) {
                if (answer.contains("discovery")) options.insert("answerDiscovery", answer.value("discovery"));
                else if (answer.contains("relay")) options.insert("answerRelay", answer.value("relay"));
                else options.insert("answerDirect", true);
            }
            if (trio && options.isEmpty()) return respond(s, 403);
            if (meeting.temporaryGroup()) options.insert("temporary", true);
            if (trio && answer.isEmpty()) options.insert("groupOnly", true);
            return respond(s, 200, options);
        }
        if (action == "ring" || action == "group-ring") {
            const bool group = action == "group-ring";
            if (data.size() != 2 + int(data.contains("discovery") || data.contains("relay")) ||
                !(group ? meeting.prepareGroupRing(data) : meeting.matches(data)))
                return respond(s, 403);
            state = group ? GroupRinging : FamilyConnecting;
            expiry = QDeadlineTimer(45000, Qt::PreciseTimer);
            until = QDateTime::currentMSecsSinceEpoch() + 45000;
            awaitReply(s);
            arm(45000);
            auto done = [this, group](bool matched) {
                if (expired() || (group && !matched)) return reset();
                timer.stop();
                state = Idle;
                if (group) finish(200, {{"verifiedGroup", true}});
                else finish(matched ? 200 : 409);
            };
            if (group) meeting.ringGroup(done);
            else meeting.ring(done);
            return;
        }
        if (action == "local" && data.size() == 1) {
            const auto here = localAddress();
            if (here.isNull()) return respond(s, 503);
            return respond(s, 200, {{"address", here.toString()}});
        }
        expiry = QDeadlineTimer(300000);
        until = QDateTime::currentMSecsSinceEpoch() + 300000;
        if (action == "family-host" || action == "family-join")
            return familyRequest(s, data, action == "family-host", false);
        if (action == "group-host" || action == "group-join")
            return familyRequest(s, data, action == "group-host", true);
        config = QSslConfiguration::defaultConfiguration();
        config.setProtocol(QSsl::TlsV1_3);
        config.setPeerVerifyMode(QSslSocket::VerifyNone);
        config.setAllowedNextProtocols({protocol});
        internet = action == "direct-host" || action == "direct-join";
        candidate = {};
        ownPin.clear();
        const bool saved = action == "direct-wait" || action == "direct-call";
        if (saved) {
            returning = contacts.load(id);
            if (!returning.port) return respond(s, 409);
            internet = true;
        } else returning = {};
        if (internet) config.setPeerVerifyMode(QSslSocket::QueryPeer);
        if ((action == "host" || action == "direct-host" || action == "direct-wait") && data.size() == 2 + int(saved && !id.isEmpty())) {
            auto offer = data.value("code").toString().toLatin1();
            const auto here = internet ? TvDirect::local(returning.peer) : localAddress();
            // The TV can explain why it could not issue an invitation
            // without returning the interface, address or socket error.
            if (here.isNull()) return respond(s, action == "direct-host" ? 422 : 503);
            if (!validCode(offer, "offer", here)) return respond(s, 400);
            if (!identity(config, returning.secret)) return respond(s, 503);
            const auto reserved = internet && !saved ? contacts.all() : QList<TvDirectContact::Route>{};
            for (int i = 0; i < (saved ? 1 : 12); ++i) {
                const auto port = saved ? int(returning.port) : QRandomGenerator::system()->bounded(49152, 65536);
                if (std::any_of(reserved.cbegin(), reserved.cend(),
                                [port](const auto &r) { return r.port == port; })) continue;
                if (!listen(here, quint16(port))) continue;
                state = Listening;
                code = offer;
                arm();
                if (saved) return respond(s, 200);
                if (internet) {
#if defined(TV_EXCHANGE_LOOPBACK_TEST) && !defined(TV_DIRECT_ROUTED_TEST)
                    const QHostAddress advertised("2600::abcd");
#else
                    const auto advertised = here;
#endif
                    return respond(s, 200, {{"invitation", TvDirect::encode(advertised, quint16(port))}});
                }
                return respond(s, 200, {{"address", here.toString()}, {"port", port}});
            }
            return respond(s, action == "direct-host" ? 409 : 503);
        }
        if ((action == "join" && data.size() == 3) || (action == "direct-join" && data.size() == 2) ||
            (action == "direct-call" && data.size() == 1 + int(!id.isEmpty()))) {
            QHostAddress peer;
            quint16 port = 0;
            if (saved) {
                peer = returning.peer;
                port = returning.port;
            } else if (internet) {
                peer = TvDirect::decode(data.value("invitation").toString(), port);
                if (peer.isNull()) return respond(s, 400);
#if defined(TV_EXCHANGE_LOOPBACK_TEST) && !defined(TV_DIRECT_ROUTED_TEST)
                if (peer != QHostAddress("2600::abcd")) return respond(s, 400);
                peer = QHostAddress::LocalHost;
#endif
            } else {
                const auto target = data.value("address").toString();
                const auto value = data.value("port").toInt();
                if (!peer.setAddress(target) || peer.protocol() != QAbstractSocket::IPv4Protocol ||
                    peer.toString() != target || value < 49152 || value > 65535)
                    return respond(s, 400);
                port = quint16(value);
            }
            const auto here = internet ? TvDirect::local(peer) : localAddress(peer);
            if (here.isNull()) return respond(s, 400);
            if (internet && !identity(config, returning.secret)) return respond(s, 503);
            state = Joining;
            awaitReply(s);
            auto *socket = openWire();
            if (!socket->bind(here)) return reset();
            socket->connectToHostEncrypted(peer.toString(), port);
            return;
        }
        respond(s, 400);
    }
public:
    explicit TvExchange(bool trio = false, const QString &expectedTag = {})
        : trio(trio), meeting(trio, expectedTag) {
        setProxy(QNetworkProxy::NoProxy);
        timer.setSingleShot(true);
        timer.setTimerType(Qt::PreciseTimer);
        connect(&timer, &QTimer::timeout, this, [this] { reset(); });
    }
    void restrictToPeers() { peerOnly = true; }

    // Listen only on the saved port and interface. No discovery, hosting
    // service, SDP, browser page or capture while Home is in standby.
    int listenForSaved(std::function<void()> ring, std::function<void()> cancel) {
        if (!peerOnly || trio || state != Idle || wire || !ports.isEmpty()) return 0;
        abandoned = std::move(cancel);
        bool enabled = false;
        for (const auto &route : contacts.all()) {
            if (!route.ringing) continue;
            enabled = true;
            const auto here = TvDirect::local(route.peer);
            if (here.isNull()) continue;
            auto *port = new RingPort;
            port->setParent(this);
            port->setProxy(QNetworkProxy::NoProxy);
            if (!port->listen(here, route.port)) { delete port; continue; }
            ports.append(port);
            port->accept = [this, route, ring, port](qintptr fd) {
                auto *s = new QSslSocket(port);
                if (!s->setSocketDescriptor(fd) || claimed || port->property("checking").toBool() ||
                    s->peerAddress() != route.peer || s->localAddress() != TvDirect::local(route.peer)) {
                    delete s;
                    return;
                }
                port->setProperty("checking", true);
                connect(s, &QObject::destroyed, port, [port] { port->setProperty("checking", false); });
                auto tls = QSslConfiguration::defaultConfiguration();
                tls.setProtocol(QSsl::TlsV1_3);
                tls.setPeerVerifyMode(QSslSocket::QueryPeer);
                tls.setAllowedNextProtocols({protocol});
                if (!identity(tls, route.secret)) { delete s; return; }
                s->setSslConfiguration(tls);
                s->setReadBufferSize(maxCode + 2);
                QTimer::singleShot(7000, s, [s] { if (!s->isEncrypted()) s->abort(); });
                connect(s, &QSslSocket::disconnected, s, &QObject::deleteLater);
                connect(s, &QSslSocket::encrypted, this, [this, route, s, ring] {
                    if (claimed || wire || state != Idle || !stillAllowed(route) ||
                        s->sslConfiguration().nextNegotiatedProtocol() != protocol ||
                        TvDirectContact::pin(s->peerCertificate()) != route.pin) {
                        s->abort();
                        return;
                    }
                    // A second TCP handshake may already have been accepted.
                    // This helper can present exactly one contact in its lifetime.
                    claimed = true;
                    for (auto *listener : ports) listener->close();
                    wire = s;
                    internet = incoming = true;
                    returning = route;
                    state = Listening;
                    expiry = QDeadlineTimer(50000);
                    until = QDateTime::currentMSecsSinceEpoch() + 50000;
                    arm();
                    connect(s, &QTcpSocket::disconnected, this, [this,s]{ if (wire == s) reset(); });
                    connect(s, &QTcpSocket::readyRead, this, [this,s] {
                        if (wire != s) return;
                        if (incoming) return reset();
                        readPeer();
                    });
                    ring();
                });
                s->startServerEncryption();
            };
        }
        return ports.isEmpty() && enabled ? -1 : int(ports.size());
    }
    void onAbandoned(std::function<void()> cancel) { abandoned = std::move(cancel); }
    void enableDirectContact(const QString &home) { contacts.enable(home); }
    ~TvExchange() override { abandoned = {}; reset(); }
    // Only TV 1 can begin a group ring. A successful ring leaves the
    // GroupRinging state before reset, so a live call cannot request review.
    bool canReviewAgain() const { return missedGroupRing && state == Idle; }
    bool readyToShow() const { return meeting.readyToShow(); }
    bool useTemporaryGroup(const QJsonObject &config) { return meeting.useTemporaryGroup(config); }
    bool useContact(const QJsonObject &config, bool host) {
        if (trio || contact != Contact::Off || !meeting.useContact(config)) return false;
        contact = Contact::Opening;
        caller = host;
        return true;
    }
    bool isContact() const { return contact != Contact::Off; }
    bool groupExchanged() const { return meeting.groupExchanged(); }
    QJsonObject relayGrant(const QString &address) const {
        if (peerOnly || (isContact() && contact != Contact::Relay)) return {};
        return meeting.relayGrant(address);
    }
    // Only the native helper can authorize an answer on the selected route.
    // The browser receives a single hint, never the underlying grant.
    bool authorizeAnswer(const QString &host, const QString &relay = {}, const QString &discovery = {},
                         const QString &groupTag = {}) {
        authorizedAnswer = {};
        if (state != Idle || host.isEmpty() || meeting.options().isEmpty()) return false;
        QJsonObject route{{"family", host}};
        if (!relay.isEmpty()) route.insert("relay", relay);
        if (!discovery.isEmpty()) route.insert("discovery", discovery);
        if (groupTag.isEmpty() ? !meeting.matches(route) : !meeting.approveGroup(route, groupTag)) return false;
        authorizedAnswer = route;
        return true;
    }
    // Called by the local static server after headers arrive. Partial POSTs
    // stay buffered until the complete body is present. No cross-origin API.
    bool handle(QTcpSocket *s, const QByteArray &host) {
        if (s->property("tvProcessed").toBool()) return true;
        const auto bytes = s->peek(8192 + maxBody + 1);
        if (!bytes.startsWith("POST ")) return false;
        const auto end = bytes.indexOf("\r\n\r\n");
        if (end < 0 && bytes.size() <= 8192) return true;
        auto deny = [s] { respond(s, 400); return true; };
        if (end < 0 || end > 8192 || !s->peerAddress().isLoopback()) return deny();
        const auto lines = bytes.left(end + 2).split('\n');
        if (lines.first() != "POST /exchange HTTP/1.1\r") return deny();
        QMap<QByteArray, QByteArray> headers;
        for (const auto &line : lines.sliced(1, lines.size() - 2)) {
            const auto split = line.indexOf(':');
            if (split < 1 || !line.endsWith('\r') || line.count('\r') != 1) return deny();
            const auto key = line.left(split).toLower();
            if (key.trimmed() != key || headers.contains(key)) return deny();
            headers[key] = line.sliced(split + 1).trimmed();
        }
        const auto length = headers.value("content-length");
        const auto size = length.toInt();
        if (headers.value("origin") != "http://" + host || headers.value("host") != host ||
            headers.value("content-type").toLower() != "application/json" ||
            headers.contains("transfer-encoding") || headers.contains("content-encoding") ||
            size < 1 || size > maxBody || QByteArray::number(size) != length || bytes.size() > end + 4 + size)
            return deny();
        if (bytes.size() < end + 4 + size) return true;
        s->setProperty("tvProcessed", true);
        s->readAll();
        request(s, QJsonDocument::fromJson(bytes.sliced(end + 4)).object());
        return true;
    }
};
