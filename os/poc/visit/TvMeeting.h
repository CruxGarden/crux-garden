#pragma once

#include "TvPair.h"
#include "TvRelay.h"
#include "TvProvision.h"
#include <QCoreApplication>
#include <QCryptographicHash>
#include <QDeadlineTimer>
#include <QDateTime>
#include <QTimer>
#include <QJsonDocument>
#include <QJsonObject>
#include <QNetworkAccessManager>
#include <QNetworkProxy>
#include <QNetworkReply>
#include <QRandomGenerator>
#include <QRegularExpression>
#include <functional>
#include <optional>
#include <cerrno>
#include <poll.h>
#include <unistd.h>

// Only the canonical display name and optional discovery address may leave
// native code. A dedicated token is required even when discovery is off.
inline QJsonObject tvMeetingOptions(const QJsonObject &config, TvPair *keys = nullptr) {
    const auto origin = config.value("origin").toString();
    const QUrl url(origin, QUrl::StrictMode);
    const auto name = url.host(QUrl::EncodeUnicode);
    static const QRegularExpression hostname(
        R"(\A[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\z)");
    static const QRegularExpression token(R"(\A[a-zA-Z0-9_-]{43,128}\z)");
    const bool group = config.contains("groupKeys");
    if (group && config.contains("peerKey")) return {};
    const bool paired = group || config.contains("signingKey") || config.contains("peerKey");
    if (config.size() != 2 + int(config.contains("discovery")) + (paired ? 2 : 0) ||
        !token.match(config.value("token").toString()).hasMatch() ||
        !url.isValid() || name.size() > 253 || url.port() == 0 || url.port() == 443 ||
        !hostname.match(name).hasMatch())
        return {};
    const auto family = name + (url.port() < 0 ? QString() : ":" + QString::number(url.port()));
    if (origin != "https://" + family) return {};
    QJsonObject result{{"family", family}};
    if (config.contains("discovery")) {
        const auto discovery = config.value("discovery").toString();
        const auto port = discovery.section(':', -1).toUShort();
        if (!port || discovery != "stun:" + name + ":" + QString::number(port)) return {};
        result.insert("discovery", discovery);
    }
    TvPair pair;
    if (paired) {
        if (!pair.load(config)) return {};
        if (group) result.insert("groupSeat", pair.groupSeat());
        else result.insert("paired", true);
    }
    if (keys) *keys = std::move(pair);
    return result;
}

// The launcher has already confirmed a specific contact on this screen.
// Read one small line and EOF from its private pipe before any Qt children
// start. Never parse a partial frame, wait indefinitely, log it or store it.
inline QByteArray tvReadContact(int fd) {
    QDeadlineTimer limit(3000, Qt::PreciseTimer);
    QByteArray bytes;
    while (!limit.hasExpired()) {
        pollfd pipe{fd, POLLIN, 0};
        const int available = ::poll(&pipe, 1, int(limit.remainingTime()));
        if (available < 0 && errno == EINTR) continue;
        if (available <= 0 || !(pipe.revents & (POLLIN | POLLHUP))) return {};
        char chunk[1024];
        const auto count = ::read(fd, chunk, sizeof(chunk));
        if (count < 0 && errno == EINTR) continue;
        if (count < 0 || count + bytes.size() > 4096) return {};
        if (!count) return bytes;
        bytes.append(chunk, count);
        if (bytes.contains('\n') && bytes.indexOf('\n') != bytes.size() - 1) return {};
    }
    return {};
}

inline QJsonObject tvContactProfile(const QByteArray &line, bool temporary = false) {
    if (line.size() > 4096 || !line.endsWith('\n') || line.count('\n') != 1 ||
        line.contains('\r') || line.contains('\\') || line.contains('\0')) return {};
    auto config = QJsonDocument::fromJson(line).object();
    const bool relay = config.contains("pass");
    const auto pass = config.take("pass").toObject();
    // Only these ASCII fields and string values are permitted. Count the
    // member names before Qt can collapse a duplicate in either object.
    static const QRegularExpression member(R"("\s*:)");
    if (temporary && !config.contains("groupKeys")) return {};
    if (QString::fromLatin1(line).count(member) != (relay ? 11 : 5) ||
        config.size() != 5 || config.value("origin") != "https://connect.crux.garden" ||
        config.value("discovery") != "stun:connect.crux.garden:3478" ||
        config.value("token").toString().size() != 43 ||
        (temporary ? !tvMeetingOptions(config).contains("groupSeat")
                   : !tvMeetingOptions(config).value("paired").toBool())) return {};
    if (relay) {
        if (pass.value("address") != "turns:connect.crux.garden:5349" ||
            tvRelayPass(QJsonDocument(pass).toJson(), QDateTime::currentSecsSinceEpoch()).isEmpty())
            return {};
        config.insert("pass", pass);
    }
    return config;
}

inline QString tvGroupTag(const QJsonObject &config, bool includeHost = false) {
    TvPair keys;
    if (tvMeetingOptions(config, &keys).isEmpty()) return {};
    return keys.groupTag(includeHost);
}

// A separate group is optional, never a substitute for the private profile.
// An absent primary is allowed, an unreadable or conflicting one is not.
inline QJsonObject tvCallProfile(bool trio, bool *missing = nullptr) {
    const auto bytes = tvProvision(trio ? "tv-group.json" : "tv-call.json", missing);
    const auto config = QJsonDocument::fromJson(bytes).object();
    if (!trio) return config;
    if (!config.contains("groupKeys")) return {};
    bool absent = false;
    const auto primary = QJsonDocument::fromJson(tvProvision("tv-call.json", &absent)).object();
    if (!absent && (primary.contains("groupKeys") || tvMeetingOptions(primary).isEmpty() ||
                    primary.value("token") == config.value("token") ||
                    primary.value("signingKey") == config.value("signingKey"))) return {};
    return config;
}

// On-demand local inspection only. Reuse the actual grant checks, without
// creating a meeting, probing any servers or returning addresses or key data.
inline QByteArray tvSetupStatus() {
    QByteArray result;
    for (const bool trio : {false, true}) {
        bool missing = false;
        const auto options = tvMeetingOptions(tvCallProfile(trio, &missing));
        TvRelayState relay;
        tvRelayPass(trio, &relay);
        if (options.isEmpty()) {
            result += missing ? "empty" : "invalid";
            if (relay != TvRelayState::None) relay = TvRelayState::Invalid;
        } else if (options.contains("groupSeat")) {
            result += "group" + QByteArray::number(options.value("groupSeat").toInt() + 1);
        } else {
            result += options.value("paired").toBool() ? "pair" : "manual";
        }
        result += options.contains("discovery") ? " lookup " : " direct ";
        switch (relay) {
        case TvRelayState::None: result += "none\n"; break;
        case TvRelayState::Ready: result += "ready\n"; break;
        case TvRelayState::Expired: result += "expired\n"; break;
        case TvRelayState::Invalid: result += "invalid\n"; break;
        }
    }
    return result;
}

// The family service handles only pairwise signaling, even for a group.
// The browser can select only the provisioned endpoint. It never gets the
// bearer token, supplies a URL, or asks the service to carry audio or video.
class TvMeeting final : public QObject {
    struct Profile {
        QString origin, family, discovery, relay;
        QByteArray token, relayRevision;
        TvPair pair;
    };
    const bool trio;
    const QString expectedTag;
    QJsonObject contact;
    bool peerAllowsRelay = false;
    Profile profile;
    QNetworkAccessManager http;
    QNetworkReply *pending = nullptr;
    QByteArray attempt;
    enum Route { Direct, Lookup, Relay, Invalid } route = Direct;
    using Result = std::optional<QByteArray>;
    using Callback = std::function<void(Result)>;
    std::function<void(bool)> ringDone;
    QTimer ringCheck;
    QDeadlineTimer ringDeadline;
    qint64 ringUntil = 0;
    bool retryListen = false;
    bool proofVerified = false;
    bool groupLocked = false;
    int groupPeer = -1;
    int groupRound = 0;
    bool groupRoutePinned = false;
    // Seat 0 uses two independent signed challenges. The two short-lived
    // children have distinct nonces, HTTP requests and cancellation timers.
    TvMeeting *organizer = nullptr;
    TvMeeting *guests[2]{};
    std::function<void(bool)> invitationDone;
    int prepared = 0, receipts = 0, delivered = 0;

#ifdef TV_EXCHANGE_LOOPBACK_TEST
    static Profile loopback() {
        Profile p;
        // No owner file in the standalone loopback test.
        const auto args = QCoreApplication::arguments();
        const QStringList modes{"--serve", "--listen", "--answer", "--listen-relay", "--answer-relay",
                                "--listen-lookup", "--answer-lookup", "--listen-group", "--answer-group",
                                "--listen-group-lookup", "--answer-group-lookup",
                                "--listen-group-relay", "--answer-group-relay"};
        const auto port = args.size() == 3 && modes.contains(args.at(1))
            ? args.at(2).toUShort()
            : args.size() == 2 && args.at(1).startsWith('/') ? qgetenv("CG_TV_TEST_GROUP_PORT").toUShort() : 0;
        if (!port) return {};
        p.family = "127.0.0.1:" + QString::number(port);
        p.origin = "http://" + p.family;
        p.token = qgetenv("CG_TV_TEST_MEETING_TOKEN");
        p.discovery = QString::fromLatin1(qgetenv("CG_TV_TEST_DISCOVERY"));
        QJsonObject config{{"origin", "https://127.0.0.1"}, {"token", QString::fromLatin1(p.token)}};
        if (!p.discovery.isEmpty()) config.insert("discovery", p.discovery);
        if (qEnvironmentVariableIsSet("CG_TV_TEST_SIGNING_KEY"))
            config.insert("signingKey", QString::fromLatin1(qgetenv("CG_TV_TEST_SIGNING_KEY")));
        if (qEnvironmentVariableIsSet("CG_TV_TEST_PEER_KEY"))
            config.insert("peerKey", QString::fromLatin1(qgetenv("CG_TV_TEST_PEER_KEY")));
        if (qEnvironmentVariableIsSet("CG_TV_TEST_GROUP_KEYS"))
            config.insert("groupKeys", QJsonArray::fromStringList(
                QString::fromLatin1(qgetenv("CG_TV_TEST_GROUP_KEYS")).split(',')));
        if (tvMeetingOptions(config, &p.pair).isEmpty()) return {};
        p.relay = QString::fromLatin1(qgetenv("CG_TV_TEST_RELAY_ADDRESS"));
        p.relayRevision = qgetenv("CG_TV_TEST_RELAY_REVISION");
        return p;
    }
#endif
    static QByteArray revision(const QJsonObject &pass) {
        return QCryptographicHash::hash(QJsonDocument(pass).toJson(QJsonDocument::Compact),
                                        QCryptographicHash::Sha256);
    }
    QJsonObject grant() const {
        if (contact.isEmpty()) return tvRelayPass(trio);
        auto pass = contact.value("pass").toObject();
        if (pass.value("expires").toInteger() <= QDateTime::currentSecsSinceEpoch()) return {};
#ifdef TV_EXCHANGE_LOOPBACK_TEST
        static const QRegularExpression local(R"(\Aturn:127\.0\.0\.1:[1-9][0-9]{0,4}\?transport=tcp\z)");
        const auto address = QString::fromLatin1(qgetenv("CG_TV_TEST_RELAY_ADDRESS"));
        if (!local.match(address).hasMatch()) return {};
        pass.insert("address", address);
#endif
        return pass;
    }
    Profile load() const {
#ifdef TV_EXCHANGE_LOOPBACK_TEST
        if (contact.isEmpty() && tvTestGrants.isEmpty()) {
            auto fixture = loopback();
            if (trio && (expectedTag.isEmpty() || expectedTag != fixture.pair.groupTag(true))) return {};
            return fixture;
        }
#endif
        Profile p;
        auto config = contact.isEmpty() ? tvCallProfile(trio) : contact;
        if (!contact.isEmpty()) config.remove("pass");
        const auto options = tvMeetingOptions(config, &p.pair);
        if (options.isEmpty() || (trio && !expectedTag.isEmpty() && expectedTag != p.pair.groupTag(true)))
            return {};
        p.origin = config.value("origin").toString();
        p.token = config.value("token").toString().toLatin1();
        p.family = options.value("family").toString();
        p.discovery = options.value("discovery").toString();
        const auto pass = grant();
        p.relay = pass.value("address").toString();
#ifdef TV_EXCHANGE_LOOPBACK_TEST
        if (!contact.isEmpty()) {
            // Test contacts must never contact the real broker or address helper.
            const auto port = qgetenv("CG_TV_TEST_GROUP_PORT").toUShort();
            if (!port) return {};
            p.origin = "http://127.0.0.1:" + QString::number(port);
            // A fixed benchmark address exists only in the isolated NAT lab.
            p.discovery = qgetenv("CG_TV_TEST_ISOLATED") == "1" && qgetenv("CG_TV_TEST_NAT") == "1"
                ? QStringLiteral("stun:198.18.2.1:3478")
                : "stun:127.0.0.1:" + QString::number(port);
        }
#endif
        if (temporaryGroup() && contact.contains("pass")) {
            if (p.relay.isEmpty()) return {};
            p.discovery.clear();
        }
        // This digest stays local. Each TV has a separate grant, and replacing
        // it at the same address must also cancel a pending relay invitation.
        p.relayRevision = revision(pass);
        return p;
    }
    Route selectedRoute(const QJsonObject &data) const {
        if (data.value("family").toString() != profile.family) return Invalid;
        if (temporaryGroup() && contact.contains("pass") != data.contains("relay")) return Invalid;
        if (data.contains("relay")) {
            if (data.contains("discovery") || profile.relay.isEmpty() ||
                data.value("relay").toString() != profile.relay) return Invalid;
            return Relay;
        }
        if (data.contains("discovery")) {
            if (profile.discovery.isEmpty() || data.value("discovery").toString() != profile.discovery)
                return Invalid;
            return Lookup;
        }
        return Direct;
    }
    bool pinInvitation(const QJsonObject &data) {
        if (!groupLocked || groupRoutePinned || groupRound || groupPeer >= 0) return false;
        route = selectedRoute(data);
        groupRoutePinned = current();
        return groupRoutePinned;
    }
    bool current() const { return currentProfile(load()); }
    bool currentProfile(const Profile &next) const {
        return route != Invalid && !profile.token.isEmpty() && profile.token == next.token &&
               profile.origin == next.origin && profile.discovery == next.discovery &&
               profile.pair.sameKeys(next.pair) &&
               (route != Relay || (!profile.relay.isEmpty() && profile.relay == next.relay &&
                               profile.relayRevision == next.relayRevision));
    }
    // Existing /v1/meet exchanges one bounded value each way. Neither the
    // service nor an old HTTP reply can choose the next address or phase.
    void post(int side, const QByteArray &phase, const QByteArray &data, Callback done,
              bool listening = false) {
        proofVerified = false;
        if (pending || !current()) return done(std::nullopt);
        // Lookup is a separate opt-in for both the ring and the call.
        // Provisioning an address alone never moves a direct visit to it.
        QByteArray mode = ringDone ? "notify/" : "direct/";
        if (route == Relay)
            mode = ringDone ? "notify-relay/" + profile.relay.toUtf8() + "/" : "relay/";
        if (route == Lookup)
            mode = (ringDone ? "notify-lookup/" : "lookup/") + profile.discovery.toUtf8() + "/";
        QByteArray prefix = "crux-tv-pair-1/";
        const bool paired = profile.pair.configured();
        if (paired) {
            if (route == Relay && !ringDone) mode += profile.relay.toUtf8() + "/";
            prefix = contact.isEmpty() ? "crux-tv-auth-1/" : "crux-tv-contact-1/";
            prefix += profile.family.toUtf8() + "/";
            if (groupLocked) {
                if (groupPeer < 0 || (ringDone && !groupRoutePinned)) return done(std::nullopt);
                prefix = "crux-tv-group-1/" + profile.family.toUtf8() + "/" +
                         profile.pair.groupContext(groupPeer);
            }
            if ((phase == "ready") != attempt.isEmpty()) return done(std::nullopt);
        }
        const auto path = prefix + mode + phase + "/";
        const auto room = QCryptographicHash::hash(path + profile.token + "/" + attempt,
                                                  QCryptographicHash::Sha256).toHex();
        const auto context = path + room + "/";
        const auto wire = paired ? profile.pair.seal(context, side, data) : Result(data);
        if (!wire || wire->size() > 65536) return done(std::nullopt);
        const auto body = QJsonDocument(QJsonObject{{"room", QString::fromLatin1(room)}, {"side", side},
                                                    {"data", QString::fromLatin1(*wire)}}).toJson(QJsonDocument::Compact);
        QNetworkRequest request(QUrl(profile.origin + "/v1/meet"));
        request.setAttribute(QNetworkRequest::RedirectPolicyAttribute, QNetworkRequest::ManualRedirectPolicy);
        request.setAttribute(QNetworkRequest::CookieLoadControlAttribute, QNetworkRequest::Manual);
        request.setAttribute(QNetworkRequest::CookieSaveControlAttribute, QNetworkRequest::Manual);
        request.setAttribute(QNetworkRequest::AuthenticationReuseAttribute, QNetworkRequest::Manual);
        request.setRawHeader("Content-Type", "application/json");
        request.setRawHeader("Accept-Encoding", "identity");
        request.setRawHeader("Authorization", "Bearer " + profile.token);
        request.setTransferTimeout(50000);
        auto *reply = pending = http.post(request, body);
        reply->setReadBufferSize(66001);
        connect(reply, &QNetworkReply::readyRead, reply, [reply] {
            if (reply->bytesAvailable() > 66000) reply->abort();
        });
        connect(reply, &QNetworkReply::finished, this, [this, reply, done, listening, context, side, paired] {
            if (reply != pending) return;
            pending = nullptr;
            reply->deleteLater();
            const auto status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
            // Only the server's empty 408 releases a listening slot for another poll.
            if (listening && status == 408 && !reply->bytesAvailable() && ringValid()) {
                retryListen = true;
                return;
            }
            if (reply->error() != QNetworkReply::NoError || status != 200 ||
                reply->bytesAvailable() > 66000 || !current())
                return done(std::nullopt);
            const auto data = QJsonDocument::fromJson(reply->readAll()).object().value("data");
            if (!data.isString() || data.toString().size() > 65536) return done(std::nullopt);
            const auto bytes = data.toString().toLatin1();
            if (!paired) return done(bytes);
            if (QString::fromLatin1(bytes) != data.toString()) return done(std::nullopt);
            const auto payload = profile.pair.open(context, 1 - side, bytes, groupPeer);
            proofVerified = payload.has_value() && attempt.size() == 64;
            done(payload);
        });
    }
    static QByteArray freshNonce() {
        quint32 words[4];
        QRandomGenerator::system()->fillRange(words);
        return QByteArray(reinterpret_cast<const char *>(words), sizeof(words)).toHex();
    }
    bool ringValid() const {
        return ringDone && !ringDeadline.hasExpired() && QDateTime::currentMSecsSinceEpoch() < ringUntil &&
               current();
    }
    void endRing(bool success) {
        if (!ringDone) return;
        auto done = std::move(ringDone);
        ringDone = {};
        ringCheck.stop();
        retryListen = false;
        attempt.clear();
        proofVerified = false;
        abortPending();
        done(success);
    }
    void clearGuests() {
        for (auto *&guest : guests) {
            if (!guest) continue;
            guest->cancel();
            guest->deleteLater();
            guest = nullptr;
        }
    }
    void finishInvitation(bool success) {
        if (!invitationDone) return;
        auto done = std::move(invitationDone);
        invitationDone = {};
        clearGuests();
        if (!success) cancel();
        done(success);
    }
    // Both listeners must prove freshness before either is sent an invite.
    // Neither shows a prompt until both have returned signed receipts.
    void bothReady(bool received) {
        if (!current()) return finishInvitation(false);
        if (++(received ? receipts : prepared) != 2) return;
        for (auto *guest : guests) {
            if (!guest) return; // A synchronous failure cancelled both.
            if (received) guest->displayInvitation();
            else guest->sendInvitation();
        }
    }
    void displayInvitation() {
        const bool host = organizer != nullptr;
        post(host ? 0 : 1, "display", host ? "ring" : "waiting", [this, host](Result reply) {
            endRing(ringValid() && reply && *reply == (host ? "waiting" : "ring"));
        });
    }
    void sendInvitation() {
        const bool host = organizer != nullptr;
        const int side = host ? 0 : 1;
        post(side, "invite", host ? "invite" : "waiting", [this, host, side](Result reply) {
            if (!ringValid() || !reply || *reply != (host ? "waiting" : "invite")) return endRing(false);
            post(side, "receipt", host ? "ack" : "received", [this, host](Result receipt) {
                if (!ringValid() || !receipt || *receipt != (host ? "received" : "ack")) return endRing(false);
                if (host) organizer->bothReady(true);
                else displayInvitation();
            });
        });
    }
    // Neither side supplies a name, address or call description. Confirm a
    // current match in a second, single-use room derived from both nonces.
    void knock(bool listen) {
        if (!ringValid()) return endRing(false);
        const auto nonce = freshNonce();
        const int side = listen ? 1 : 0;
        const QByteArray sent = listen ? "listen." : "knock.";
        const QByteArray expected = listen ? "knock." : "listen.";
        post(side, "ready", sent + nonce, [this, nonce, side, expected](Result value) {
            if (!ringValid() || !value || !value->startsWith(expected)) return endRing(false);
            const auto other = value->sliced(expected.size());
            if (other.size() != 32 || other == nonce || QByteArray::fromHex(other).toHex() != other)
                return endRing(false);
            attempt = side == 0 ? nonce + other : other + nonce;
            post(side, "confirm", "confirm." + other, [this, nonce](Result reply) {
                if (!ringValid() || !reply || *reply != "confirm." + nonce) return endRing(false);
                if (!groupLocked) return endRing(true);
                if (organizer) organizer->bothReady(false);
                else sendInvitation();
            });
        }, listen);
    }
    void beginRing(bool listen, std::function<void(bool)> done) {
        if (pending || ringDone || !attempt.isEmpty() || !current()) return done(false);
        if (groupLocked) {
            if (!groupRoutePinned || groupRound || (groupPeer >= 0 && !organizer)) return done(false);
            if (listen) {
                if (profile.pair.groupSeat() < 1) return done(false);
                groupPeer = 0;
            } else if (!organizer) return done(false);
        }
        int limit = listen ? 900000 : 45000;
#ifdef TV_EXCHANGE_LOOPBACK_TEST
        const auto testLimit = qEnvironmentVariableIntValue("CG_TV_TEST_RING_MS");
        if (testLimit > 0) limit = qMin(limit, testLimit);
#endif
        ringDone = std::move(done);
        ringDeadline = QDeadlineTimer(limit, Qt::PreciseTimer);
        ringUntil = QDateTime::currentMSecsSinceEpoch() + limit;
        ringCheck.start(qMin(1000, limit));
        knock(listen);
    }
    void abortPending() {
        if (!pending) return;
        auto *old = pending;
        pending = nullptr;
        old->abort();
        old->deleteLater();
    }
public:
    explicit TvMeeting(bool trio = false, const QString &expectedTag = {})
        : trio(trio), expectedTag(expectedTag) {
        http.setProxy(QNetworkProxy::NoProxy);
        ringCheck.setTimerType(Qt::PreciseTimer);
        connect(&ringCheck, &QTimer::timeout, this, [this] {
            if (!ringValid()) return endRing(false);
            if (!retryListen) return;
            retryListen = false;
            knock(true);
        });
    }
    ~TvMeeting() override { cancel(); }
    void listenForRing(std::function<void(bool)> done) { beginRing(true, std::move(done)); }
    void ring(std::function<void(bool)> done) { beginRing(false, std::move(done)); }
    bool useTemporaryGroup(const QJsonObject &config) {
        auto group = config;
        group.remove("pass");
        if (!trio || !expectedTag.isEmpty() || !profile.token.isEmpty() || !contact.isEmpty() ||
            tvGroupTag(group, true).isEmpty()) return false;
        contact = config;
        return load().pair.groupSeat() >= 0;
    }
    bool temporaryGroup() const { return trio && !contact.isEmpty(); }
    bool useContact(const QJsonObject &config) {
        if (trio || !profile.token.isEmpty() || !contact.isEmpty() || config.isEmpty()) return false;
        contact = config;
        return load().pair.configured();
    }
    bool canForward() const {
        return !contact.isEmpty() && peerAllowsRelay && proofVerified && route == Lookup &&
               !profile.relay.isEmpty() && !grant().isEmpty() && current();
    }
    bool verifiedPair() const { return proofVerified; }
    bool readyToShow() const {
        return !trio || ((!expectedTag.isEmpty() || temporaryGroup()) && !load().token.isEmpty());
    }
    // Even when both slots use the same endpoint, only release the exact
    // grant advertised by this visit. A revoked or replaced pass fails closed.
    QJsonObject relayGrant(const QString &address) const {
        if (address.isEmpty() || profile.relay != address || !current()) return {};
        const auto pass = grant();
        if (revision(pass) != profile.relayRevision) return {};
        return pass;
    }
    QJsonObject options(bool retainProfile = false) {
        if ((groupLocked && !retainProfile) || ringDone || pending) return {};
        if (retainProfile && !current()) return {};
        if (!retainProfile) {
            profile = load();
            route = Direct;
        }
        if (profile.token.isEmpty()) return {};
        QJsonObject result{{"family", profile.family}};
        if (profile.pair.groupSeat() >= 0) {
            groupLocked = true;
            result.insert("groupSeat", profile.pair.groupSeat());
        } else if (profile.pair.configured()) {
            result.insert("paired", true);
        }
        if (!profile.discovery.isEmpty()) result.insert("discovery", profile.discovery);
        if (!profile.relay.isEmpty()) result.insert("relay", profile.relay);
        return result;
    }
    bool inGroup() const { return groupLocked; }
    bool groupExchanged() const { return groupLocked && groupRound == 2; }
    int activePeer() const { return groupPeer; }
    QString groupTag() const { return profile.pair.groupTag(trio); }
    bool approveGroup(const QJsonObject &data, const QString &tag) {
        if (profile.pair.groupSeat() < 1 || tag.isEmpty() || tag != groupTag() ||
            data.size() != 1 + int(data.contains("discovery") || data.contains("relay"))) return false;
        return pinInvitation(data);
    }
    bool prepareGroupRing(const QJsonObject &data) {
        return profile.pair.groupSeat() == 0 && pinInvitation(data);
    }
    void ringGroup(std::function<void(bool)> done) {
        if (!groupRoutePinned || profile.pair.groupSeat() != 0 || invitationDone || groupRound ||
            groupPeer >= 0 || prepared || !current()) return done(false);
        invitationDone = std::move(done);
        for (int i = 0; i < 2; ++i) {
            auto *guest = guests[i] = new TvMeeting(trio, expectedTag);
            guest->setParent(this);
            guest->organizer = this;
            guest->groupPeer = i + 1;
            guest->groupLocked = guest->groupRoutePinned = true;
            guest->route = route;
            guest->profile = load();
            if (!currentProfile(guest->profile)) return finishInvitation(false);
        }
        for (auto *guest : guests) {
            if (!guest) return;
            guest->beginRing(false, [this](bool ok) {
                if (!ok || !current()) return finishInvitation(false);
                if (++delivered == 2) finishInvitation(true);
            });
        }
    }

    // Each TV visits the two other seats in ascending order. Together
    // these are 0-1, 0-2 and 1-2. A stopped or failed attempt never unlocks
    // another roster or downgrades the remaining exchange to a family call.
    bool selectGroupPeer(const QJsonObject &data, bool host) {
        const int other = data.value("other").toInt(-1);
        const int seat = profile.pair.groupSeat();
        if (!groupLocked || seat < 0 || groupPeer >= 0 || groupRound >= 2 ||
            other != groupRound + int(groupRound >= seat) || host != (seat < other)) return false;
        // Both links must use the same explicit route and exact endpoint.
        // Verify the grant again before each exchange, including the first.
        const auto selected = selectedRoute(data);
        if (selected == Invalid || invitationDone || ((groupRound || groupRoutePinned) && selected != route))
            return false;
        route = selected;
        if (!current()) {
            cancel();
            return false;
        }
        groupPeer = other;
        return true;
    }
    void completeGroupPeer() {
        attempt.clear();
        proofVerified = false;
        peerAllowsRelay = false;
        groupPeer = -1;
        if (++groupRound == 2) cancel();
    }
    bool matches(const QJsonObject &data) {
        if (groupLocked || ringDone || pending) return false;
        route = selectedRoute(data);
        return current();
    }
    void cancel() {
        invitationDone = {};
        clearGuests();
        ringCheck.stop();
        ringDone = {};
        retryListen = false;
        abortPending();
        attempt.clear();
        proofVerified = false;
        peerAllowsRelay = false;
        groupPeer = -1;
        route = Direct;
        profile = {};
    }
    void start(bool host, const QByteArray &offer, Callback done) {
        if (ringDone) return done(std::nullopt);
        // A readiness exchange binds both subsequent rooms to fresh random
        // values from both TVs, even when someone reconnects immediately.
        const int side = host ? 0 : 1;
        const auto nonce = freshNonce();
        post(side, "ready", nonce, [this, side, nonce, offer, done](Result other) {
            if (!other || other->size() != 32 || *other == nonce ||
                QByteArray::fromHex(*other).toHex() != *other) return done(std::nullopt);
            attempt = side == 0 ? nonce + *other : *other + nonce;
            // A replayed ready packet cannot solicit an SDP. The peer must
            // first sign a confirmation bound to this TV's fresh nonce.
            auto sendOffer = [this, side, offer, done](Result receipt) {
                if (!receipt) return done(std::nullopt);
                if (!contact.isEmpty() && route == Lookup) {
                    if (*receipt != "direct" && *receipt != "allow-relay") return done(std::nullopt);
                    peerAllowsRelay = *receipt == "allow-relay";
                } else if (!receipt->isEmpty()) return done(std::nullopt);
                post(side, "offer", offer, [this, side, done](Result value) {
                    if (side == 1) return done(value);
                    if (!value || !value->isEmpty()) return done(std::nullopt);
                    post(0, "answer", {}, done);
                });
            };
            // Bind each side's relay consent to both fresh nonces. A pass
            // on just one TV cannot move the other TV onto a relay.
            QByteArray consent;
            if (!contact.isEmpty() && route == Lookup)
                consent = profile.relay.isEmpty() ? "direct" : "allow-relay";
            if (profile.pair.configured()) post(side, "confirm", consent, sendOffer);
            else sendOffer(QByteArray());
        });
    }
    void answer(const QByteArray &code, Callback done) {
        if (ringDone) return done(std::nullopt);
        post(1, "answer", code, done);
    }
};
