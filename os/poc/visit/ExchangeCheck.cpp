// Test-only loopback substitute. Never link into the TV helper.
#define TV_EXCHANGE_LOOPBACK_TEST
#include "TvExchange.h"
#include <QCoreApplication>
#include <QEventLoop>
#include <QTemporaryDir>
#include <cstdio>

#define CHECK(cond) do { if (!(cond)) { fprintf(stderr, "exchange check failed at line %d\n", __LINE__); abort(); } } while (false)

struct Fixture {
    TvExchange exchange;
    QTcpServer server;
    QByteArray host;
    explicit Fixture(bool trio = false, const QString &tag = {}) : exchange(trio, tag) {
        server.setProxy(QNetworkProxy::NoProxy);
        if (!server.listen(QHostAddress::LocalHost)) qFatal("loopback");
        host = "127.0.0.1:" + QByteArray::number(server.serverPort());
        QObject::connect(&server, &QTcpServer::newConnection, &server, [this] {
            auto *s = server.nextPendingConnection();
            s->setReadBufferSize(80 * 1024);
            QObject::connect(s, &QTcpSocket::disconnected, s, &QObject::deleteLater);
            QTimer::singleShot(90000, s, &QTcpSocket::abort);
            QObject::connect(s, &QTcpSocket::readyRead, s, [this, s] {
                if (s->peek(8192).contains("\r\n\r\n") && !exchange.handle(s, host)) s->disconnectFromHost();
            });
        });
    }
    QJsonObject post(QJsonObject data, int status = 200, QByteArray change = {}) {
        const auto body = QJsonDocument(data).toJson(QJsonDocument::Compact);
        QByteArray request = "POST /exchange HTTP/1.1\r\nHost: " + host +
            "\r\nOrigin: http://" + host + "\r\nContent-Type: application/json\r\nContent-Length: " +
            QByteArray::number(body.size()) + "\r\n\r\n" + body;
        if (change == "origin") request.replace("Origin: http://", "Origin: http://other-");
        if (change == "host") request.replace("Host: ", "Host: other-");
        if (change == "type") request.replace("application/json", "text/plain");
        if (change == "duplicate") request.replace("Origin: ", "Origin: null\r\nOrigin: ");
        QTcpSocket s;
        s.setProxy(QNetworkProxy::NoProxy);
        QEventLoop wait;
        QObject::connect(&s, &QTcpSocket::disconnected, &wait, &QEventLoop::quit);
        QTimer::singleShot(10000, &wait, &QEventLoop::quit);
        s.connectToHost(QHostAddress::LocalHost, server.serverPort());
        if (request.size() > 8192) {
            // Delay the body suffix to exercise the local HTTP read boundary.
            s.write(request.left(8192));
            QTimer::singleShot(20, &s, [&] { s.write(request.sliced(8192)); });
        } else s.write(request);
        wait.exec();
        const auto reply = s.readAll();
        if (!reply.startsWith("HTTP/1.1 " + QByteArray::number(status) + " ")) {
            fprintf(stderr, "%s expected %d, received %d\n", qPrintable(data.value("action").toString()), status, reply.mid(9,3).toInt());
            CHECK(false);
        }
        CHECK(reply.contains("Cache-Control: no-store"));
        const auto result = QJsonDocument::fromJson(reply.sliced(reply.indexOf("\r\n\r\n") + 4));
        CHECK(result.isObject());
        return result.object();
    }
};

static void checkSavedChoices() {
    QTemporaryDir home;
    CHECK(home.isValid());
    QFile marker(home.filePath(".crux-home-profile"));
    CHECK(marker.open(QIODevice::WriteOnly));
    CHECK(marker.setPermissions(QFile::ReadOwner | QFile::WriteOwner));
    CHECK(marker.write(QByteArray(64, 'a')) == 64);
    marker.close();
    std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)> key(
        EVP_PKEY_Q_keygen(nullptr, nullptr, "EC", "prime256v1"), EVP_PKEY_free);
    CHECK(key);
    const int size = i2d_PrivateKey(key.get(), nullptr);
    CHECK(size > 0);
    QByteArray secret(size, Qt::Uninitialized);
    auto *cursor = reinterpret_cast<unsigned char *>(secret.data());
    CHECK(i2d_PrivateKey(key.get(), &cursor) == size);
    TvDirectContact contacts;
    contacts.enable(home.path());
    Fixture fixture;
    fixture.exchange.enableDirectContact(home.path());
    const auto status = [&] { return fixture.post({{"action", "direct-status"}}); };
    const QJsonObject absent{{"saved", false}};
    CHECK(status() == absent);
    for (auto hosted : {true, false}) {
        CHECK(contacts.save({QHostAddress::LocalHost, 50000, QByteArray(64, 'b'), secret, hosted}));
        const QJsonObject expected{{"saved", true}, {"suggestion", hosted ? "wait" : "call"}};
        auto result = status();
        const auto rows = result.take("contacts").toArray();
        CHECK(result == expected && rows.size() == 1);
        CHECK(rows.first().toObject()["ringing"] == false);
        CHECK(contacts.forget());
    }
    // Profiles saved before suggestions were added remain usable.
    CHECK(contacts.save({QHostAddress::LocalHost, 50000, QByteArray(64, 'b'), secret}));
    const QJsonObject original{{"saved", true}};
    auto legacy = status();
    legacy.remove("contacts");
    CHECK(legacy == original);
    QFile file(home.filePath(".crux-tv-direct"));
    CHECK(file.open(QIODevice::ReadOnly));
    auto data = QJsonDocument::fromJson(file.readAll()).object();
    file.close();
    for (const QString field : {"hosted", "unexpected"}) {
        auto bad = data;
        bad.insert(field, field == "hosted" ? QJsonValue("false") : QJsonValue(true));
        CHECK(file.open(QIODevice::WriteOnly | QIODevice::Truncate));
        CHECK(file.write(QJsonDocument(bad).toJson()) > 0);
        file.close();
        CHECK(status() == absent);
    }
}

static void checkContact() {
    const auto bytes = [](QJsonObject config) {
        return QJsonDocument(config).toJson(QJsonDocument::Compact) + '\n';
    };
    const QJsonObject profile{{"origin", "https://connect.crux.garden"},
                              {"discovery", "stun:connect.crux.garden:3478"},
                              {"token", QString(43, 'a')}, {"signingKey", QString(64, 'c')},
                              {"peerKey", QString(64, '1')}};
    const auto frame = bytes(profile);
    CHECK(tvContactProfile(frame) == profile);
    CHECK(tvContactProfile(frame.chopped(1)).isEmpty());
    CHECK(tvContactProfile(frame + frame).isEmpty());
    CHECK(tvContactProfile(frame + ' ').isEmpty());
    CHECK(tvContactProfile("{\"token\":\"ignored\"," + frame.sliced(1)).isEmpty());
    for (const auto key : profile.keys()) {
        auto bad = profile;
        bad.remove(key);
        CHECK(tvContactProfile(bytes(bad)).isEmpty());
    }
    const QJsonObject changed{{"origin", "https://another.example"},
                              {"discovery", "stun:connect.crux.garden:3479"},
                              {"token", QString(44, 'a')}, {"signingKey", QString(64, '0')},
                              {"peerKey", QString(64, 'c')}, {"groupKeys", QJsonArray{}}};
    for (const auto key : changed.keys()) {
        auto bad = profile;
        bad[key] = changed.value(key);
        CHECK(tvContactProfile(bytes(bad)).isEmpty());
    }
    QJsonObject pass{{"format", "crux-family-relay-1"}, {"address", "turns:connect.crux.garden:5349"},
                     {"user", QString(32, 'a')}, {"credential", QString(64, 'd')},
                     {"expires", QDateTime::currentSecsSinceEpoch() + 3600}};
    auto enabled = profile;
    enabled["pass"] = pass;
    CHECK(tvContactProfile(bytes(enabled)) == enabled);
    pass["address"] = "turns:relay.example:5349";
    enabled["pass"] = pass;
    CHECK(tvContactProfile(bytes(enabled)).isEmpty());
    pass["address"] = "turns:connect.crux.garden:5349";
    pass["expires"] = QDateTime::currentSecsSinceEpoch() - 1;
    enabled["pass"] = pass;
    CHECK(tvContactProfile(bytes(enabled)).isEmpty());
    const auto throughPipe = [](const QByteArray &data) {
        int fds[2];
        CHECK(::pipe(fds) == 0);
        CHECK(::write(fds[1], data.constData(), data.size()) == data.size());
        ::close(fds[1]);
        const auto result = tvContactProfile(tvReadContact(fds[0]));
        ::close(fds[0]);
        return result;
    };
    CHECK(throughPipe(frame) == profile);
    CHECK(throughPipe(frame + frame).isEmpty());
    CHECK(throughPipe(QByteArray(4096, ' ') + frame).isEmpty());
    CHECK(throughPipe({}).isEmpty());

    // No calls are made here. Contact mode allows one options read and
    // prevents the regular helper's manual, LAN, family and group actions.
    qputenv("CG_TV_TEST_GROUP_PORT", "49153");
    for (const bool host : {true, false}) {
        Fixture visit;
        CHECK(visit.exchange.useContact(profile, host));
        const auto result = visit.post({{"action","options"}});
        const QJsonObject expected{{"contact", host ? "host" : "guest"},
                                   {"discovery","stun:127.0.0.1:49153"}, {"paired",true}};
        CHECK(result == expected);
        for (const auto op : {"options", "local", "host", "join", "family-join", "ring",
                              "group-ring", "group-host", "contact-relay"})
            visit.post({{"action",op}}, 403);
        CHECK(visit.exchange.relayGrant("turns:connect.crux.garden:5349").isEmpty());
        visit.post({{"action","contact-start"},{"origin","https://other.example"}}, 403);
        visit.post({{"action","stop"}});
        visit.post({{"action","options"}}, 403);
    }
    qunsetenv("CG_TV_TEST_GROUP_PORT");
    qInfo("PASS: contact profile, bounded pipe, role, address and one-use checks");
}

// Install synthetic grants in memory only. Exercise the production profile
// selection logic without reading any root files or dialing a real family.
static void checkTrioSlot() {
    const auto store = [](const char *name, const QJsonObject &data) {
        tvTestGrants.insert(name, QJsonDocument(data).toJson(QJsonDocument::Compact));
    };
    const QString family = "home.example", address = "turns:relay.example:5349";
    const QJsonObject options{{"action", "options"}};
    const QJsonObject primary{{"origin", "https://" + family}, {"token", QString(64, 'a')},
                              {"signingKey", QString(64, 'c')}, {"peerKey", QString(64, '1')}};
    // Derive this fixture's actual public key. Only its roster position changes.
    const QByteArray seed(32, 'e');
    std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)> key(
        EVP_PKEY_new_raw_private_key(EVP_PKEY_ED25519, nullptr,
            reinterpret_cast<const unsigned char *>(seed.constData()), seed.size()), EVP_PKEY_free);
    unsigned char raw[32];
    size_t count = sizeof(raw);
    CHECK(key && EVP_PKEY_get_raw_public_key(key.get(), raw, &count) == 1 && count == sizeof(raw));
    const auto local = QString::fromLatin1(QByteArray(reinterpret_cast<const char *>(raw), count).toHex());
    const QString second(64, '2'), third(64, '3');
    QJsonObject group{{"origin", "https://" + family}, {"token", QString(64, 'b')},
                      {"signingKey", QString::fromLatin1(seed.toHex())},
                      {"groupKeys", QJsonArray{local, second, third}}};
    auto once = group;
    once.insert("origin", "https://connect.crux.garden");
    once.insert("discovery", "stun:connect.crux.garden:3478");
    once.insert("token", QString(43, 'b'));
    const auto frame = QJsonDocument(once).toJson(QJsonDocument::Compact) + '\n';
    CHECK(tvContactProfile(frame, true) == once);
    CHECK(tvContactProfile(frame).isEmpty());
    once.insert("pass", QJsonObject{});
    CHECK(tvContactProfile(QJsonDocument(once).toJson(QJsonDocument::Compact) + '\n', true).isEmpty());
    const auto host = tvGroupTag(group, true);
    CHECK(host.startsWith("group:1:") && tvGroupTag(group).isEmpty());
    const QJsonObject pass{{"format", "crux-family-relay-1"}, {"address", address},
                           {"user", QString(32, 'a')}, {"credential", QString(64, 'd')},
                           {"expires", QDateTime::currentSecsSinceEpoch() + 3600}};
    // The temporary relay choice binds both links. Exercise the real pipe
    // parser and a loopback address, without connecting to any server.
    const auto relayFrame = [&] { return QJsonDocument(once).toJson(QJsonDocument::Compact) + '\n'; };
    auto relayPass = pass;
    once["pass"] = relayPass;
    CHECK(tvContactProfile(relayFrame(), true).isEmpty());
    relayPass["address"] = "turns:connect.crux.garden:5349";
    once["pass"] = relayPass;
    CHECK(tvContactProfile(relayFrame(), true) == once);
    CHECK(tvContactProfile(relayFrame()).isEmpty());
    qputenv("CG_TV_TEST_GROUP_PORT", "49153");
    qputenv("CG_TV_TEST_RELAY_ADDRESS", "turn:127.0.0.1:49154?transport=tcp");
    {
        TvMeeting meeting(true);
        CHECK(meeting.useTemporaryGroup(once));
        const auto review = meeting.options();
        CHECK(review.contains("relay") && !review.contains("discovery"));
        QJsonObject peer{{"family", review.value("family")}, {"other", 1}};
        CHECK(!meeting.selectGroupPeer(peer, true));
        peer["discovery"] = "stun:127.0.0.1:49153";
        CHECK(!meeting.selectGroupPeer(peer, true));
        peer.remove("discovery");
        peer["relay"] = review.value("relay");
        CHECK(meeting.selectGroupPeer(peer, true));
        meeting.completeGroupPeer();
        peer["other"] = 2;
        peer.remove("relay");
        CHECK(!meeting.selectGroupPeer(peer, true));
        peer["relay"] = review.value("relay");
        qunsetenv("CG_TV_TEST_RELAY_ADDRESS");
        CHECK(!meeting.selectGroupPeer(peer, true));
        CHECK(!meeting.readyToShow());
    }
    qunsetenv("CG_TV_TEST_GROUP_PORT");
    auto groupPass = pass;
    groupPass["user"] = QString(32, 'b');
    groupPass["credential"] = QString(64, 'f');
    // Exact wire strings deliberately exclude every address, key, tag and
    // timestamp. A missing file and a rejected file are distinct states.
    CHECK(tvSetupStatus() == "empty direct none\nempty direct none\n");
    store("tv-group-relay.json", groupPass);
    CHECK(tvSetupStatus() == "empty direct none\nempty direct invalid\n");
    tvTestGrants.clear();
    tvTestGrants["tv-call.json"] = {};
    tvTestGrants["tv-group.json"] = "{bad";
    CHECK(tvSetupStatus() == "invalid direct none\ninvalid direct none\n");
    tvTestGrants.clear();
    auto manual = primary;
    manual.remove("signingKey");
    manual.remove("peerKey");
    store("tv-call.json", manual);
    store("tv-group.json", manual);
    CHECK(tvSetupStatus() == "manual direct none\ninvalid direct none\n");
    tvTestGrants.clear();
    auto lookup = primary;
    lookup["discovery"] = "stun:home.example:3478";
    store("tv-call.json", lookup);
    store("tv-relay.json", pass);
    CHECK(tvSetupStatus() == "pair lookup ready\nempty direct none\n");
    auto expired = pass;
    expired["expires"] = QDateTime::currentSecsSinceEpoch() - 60;
    store("tv-relay.json", expired);
    CHECK(tvSetupStatus() == "pair lookup expired\nempty direct none\n");
    CHECK(tvRelayPass().isEmpty());
    expired["credential"] = "bad";
    store("tv-relay.json", expired);
    CHECK(tvSetupStatus() == "pair lookup invalid\nempty direct none\n");
    tvTestGrants["tv-relay.json"] = {};
    CHECK(tvSetupStatus() == "pair lookup invalid\nempty direct none\n");
    store("tv-call.json", primary);
    store("tv-relay.json", pass);
    CHECK(!TvExchange(true, host).readyToShow());
    store("tv-group.json", primary);
    CHECK(tvSetupStatus() == "pair direct ready\ninvalid direct none\n");
    CHECK(!TvExchange(true, host).readyToShow());
    store("tv-group.json", group);
    CHECK(!TvExchange(true).readyToShow());
    CHECK(TvExchange(true, host).readyToShow());
    CHECK(!TvMeeting(true).options().contains("relay"));
    CHECK(!TvExchange(true, host).authorizeAnswer(family, {}, {}, host));
    store("tv-group-relay.json", groupPass);
    CHECK(tvSetupStatus() == "pair direct ready\ngroup1 direct ready\n");
    Fixture privateVisit, trio(true, host);
    const QJsonObject privateOptions{{"family", family}, {"paired", true}, {"relay", address}};
    const QJsonObject trioOptions{{"family", family}, {"groupSeat", 0}, {"groupOnly", true}, {"relay", address}};
    CHECK(trio.exchange.relayGrant(address).isEmpty());
    CHECK(privateVisit.post(options) == privateOptions);
    CHECK(trio.post(options) == trioOptions);
    CHECK(privateVisit.exchange.relayGrant(address) == pass);
    CHECK(trio.exchange.relayGrant(address) == groupPass);
    for (const auto action : {"local", "host", "join", "reply", "poll", "ring", "family-host", "family-join"})
        trio.post({{"action", action}}, 403);
    for (const auto field : {"credential", "user"}) {
        auto conflict = groupPass;
        conflict[field] = pass.value(field);
        store("tv-group-relay.json", conflict);
        CHECK(tvSetupStatus() == "pair direct ready\ngroup1 direct invalid\n");
        CHECK(trio.exchange.relayGrant(address).isEmpty());
        CHECK(!TvMeeting(true).options().contains("relay"));
    }
    auto replacement = groupPass;
    replacement["credential"] = QString(64, 'e');
    store("tv-group-relay.json", replacement);
    CHECK(trio.exchange.relayGrant(address).isEmpty());
    store("tv-group-relay.json", groupPass);
    for (const auto field : {"signingKey", "token"}) {
        auto conflict = primary;
        conflict[field] = group.value(field);
        store("tv-call.json", conflict);
        CHECK(tvSetupStatus() == "pair direct ready\ninvalid direct invalid\n");
        CHECK(!trio.exchange.readyToShow());
    }
    store("tv-call.json", group);
    CHECK(tvSetupStatus() == "group1 direct ready\ninvalid direct invalid\n");
    CHECK(!trio.exchange.readyToShow());
    CHECK(TvMeeting().options().value("groupSeat").toInt(-1) == 0);
    tvTestGrants["tv-call.json"] = {};
    CHECK(!trio.exchange.readyToShow());
    tvTestGrants.remove("tv-call.json");
    CHECK(tvSetupStatus() == "empty direct invalid\ngroup1 direct ready\n");
    CHECK(trio.exchange.readyToShow() && TvMeeting().options().isEmpty());
    store("tv-call.json", primary);
    group["groupKeys"] = QJsonArray{second, local, third};
    store("tv-group.json", group);
    CHECK(!trio.exchange.readyToShow() && trio.exchange.relayGrant(address).isEmpty());
    CHECK(privateVisit.exchange.relayGrant(address) == pass);
    const auto guest = tvGroupTag(group, true);
    CHECK(guest.startsWith("group:2:"));
    CHECK(tvSetupStatus() == "pair direct ready\ngroup2 direct ready\n");
    Fixture answering(true, guest);
    CHECK(answering.exchange.authorizeAnswer(family, address, {}, guest));
    const auto result = answering.post(options);
    CHECK(result.value("answerRelay") == address && !result.contains("groupOnly"));
    answering.post(options, 409);
    Fixture revoked(true, guest);
    CHECK(revoked.exchange.authorizeAnswer(family, address, {}, guest));
    tvTestGrants.remove("tv-group-relay.json");
    revoked.post(options, 403);
    group["groupKeys"] = QJsonArray{third, local, second};
    store("tv-group.json", group);
    CHECK(!answering.exchange.readyToShow());
    group["groupKeys"] = QJsonArray{third, second, local};
    group["discovery"] = "stun:home.example:3478";
    store("tv-group.json", group);
    CHECK(tvSetupStatus() == "pair direct ready\ngroup3 lookup none\n");
    groupPass["expires"] = QDateTime::currentSecsSinceEpoch() - 1;
    store("tv-group-relay.json", groupPass);
    CHECK(tvSetupStatus() == "pair direct ready\ngroup3 lookup expired\n");
    tvTestGrants.clear();
    qInfo("PASS: local TV setup status for both slots, route and relay states, no identifying output");
    qInfo("PASS: separate private and trio TV grants, roster pinning, relay isolation and revocation");
}

static QString description(const QString &type, int lifetime = 60000,
                           const QString &host = "127.0.0.1", const QString &extra = {}) {
    const auto sdp = "v=0\r\ns=" + QString(40960, 'a') + "\r\na=candidate:700 1 udp 1234 " +
        host + " 54444 typ host generation 0 network-cost 999\r\n" + extra;
    const QJsonObject data{{"type", type}, {"sdp", sdp},
                           {"until", QDateTime::currentMSecsSinceEpoch() + lifetime}};
    return "crux-visit-1." + QString::fromLatin1(QJsonDocument(data).toJson(QJsonDocument::Compact).toBase64());
}

int main(int argc, char **argv) {
    QCoreApplication app(argc, argv);
    if (!QSslSocket::setActiveBackend("openssl") && QSslSocket::activeBackend() != "openssl")
        qFatal("Qt OpenSSL backend required");
    auto mode = app.arguments().value(1);
    const bool group = mode.contains("-group");
    if (group) mode.remove("-group");
    const auto family = "127.0.0.1:" + app.arguments().value(2);
    const bool viaRelay = mode == "--listen-relay" || mode == "--answer-relay";
    const auto relay = viaRelay ? QString::fromLatin1(qgetenv("CG_TV_TEST_RELAY_ADDRESS")) : QString();
    const bool lookup = mode == "--listen-lookup" || mode == "--answer-lookup";
    const auto discovery = lookup ? QString::fromLatin1(qgetenv("CG_TV_TEST_DISCOVERY")) : QString();
    if ((viaRelay && relay.isEmpty()) || (lookup && discovery.isEmpty())) return 2;
    const auto changeRoster = qEnvironmentVariableIntValue("CG_TV_TEST_CHANGE_ROSTER_MS");
    if (changeRoster > 0) QTimer::singleShot(changeRoster, &app, [] {
        auto keys = qgetenv("CG_TV_TEST_GROUP_KEYS").split(',');
        if (keys.size() == 3) {
            keys.swapItemsAt(1, 2);
            qputenv("CG_TV_TEST_GROUP_KEYS", keys.join(','));
        }
    });
    const auto revokePair = qEnvironmentVariableIntValue("CG_TV_TEST_REVOKE_PAIR_MS");
    if (revokePair > 0) QTimer::singleShot(revokePair, &app, [] {
        qunsetenv("CG_TV_TEST_SIGNING_KEY");
        qunsetenv("CG_TV_TEST_PEER_KEY");
    });
    const auto revokeLookup = qEnvironmentVariableIntValue("CG_TV_TEST_REVOKE_LOOKUP_MS");
    if (revokeLookup > 0)
        QTimer::singleShot(revokeLookup, &app, [] { qunsetenv("CG_TV_TEST_DISCOVERY"); });
    const auto revokeRelay = qEnvironmentVariableIntValue("CG_TV_TEST_REVOKE_RELAY_MS");
    if (revokeRelay > 0)
        QTimer::singleShot(revokeRelay, &app, [] { qunsetenv("CG_TV_TEST_RELAY_ADDRESS"); });
    const auto replaceRelay = qEnvironmentVariableIntValue("CG_TV_TEST_REPLACE_RELAY_MS");
    if (replaceRelay > 0)
        QTimer::singleShot(replaceRelay, &app, [] { qputenv("CG_TV_TEST_RELAY_REVISION", "replaced"); });
    if (mode == "--listen" || mode == "--listen-relay" || mode == "--listen-lookup") {
        TvMeeting listener;
        if (listener.options().value("family").toString() != family) return 2;
        QJsonObject route{{"family", family}};
        if (viaRelay) route.insert("relay", relay);
        if (lookup) route.insert("discovery", discovery);
        if (group) {
            const auto tag = qEnvironmentVariable("CG_TV_TEST_GROUP_TAG", listener.groupTag());
            if (!listener.approveGroup(route, tag)) return 2;
        } else if ((viaRelay || lookup) && !listener.matches(route)) return 2;
        const auto revoke = qEnvironmentVariableIntValue("CG_TV_TEST_REVOKE_MS");
        if (revoke > 0)
            QTimer::singleShot(revoke, &listener, [] { qunsetenv("CG_TV_TEST_MEETING_TOKEN"); });
        QTimer::singleShot(0, &listener, [&] {
            listener.listenForRing([&](bool ok) {
                puts(ok ? "RING" : "FAILED");
                fflush(stdout);
                app.quit();
            });
        });
        return app.exec();
    }
    Fixture a;
    const bool answerMode = mode == "--answer" || mode == "--answer-relay" || mode == "--answer-lookup";
    if (answerMode || mode == "--serve") {
        QString tag;
        if (group) {
            TvMeeting profile;
            if (profile.options().isEmpty()) return 2;
            tag = qEnvironmentVariable("CG_TV_TEST_GROUP_TAG", profile.groupTag());
            if (tag.isEmpty()) return 2;
        }
        if (answerMode && !a.exchange.authorizeAnswer(family, relay, discovery, tag)) return 2;
        puts(a.host.constData());
        fflush(stdout);
        return app.exec();
    }
    for (auto raw : {"0.0.0.0", "127.0.0.1", "169.254.169.254", "100.64.0.2", "10.2.1.1",
                     "192.168.1.2", "198.18.1.1", "224.0.0.2", "255.255.255.255", "::1", "fc00::5",
                     "fe80::1", "::ffff:127.0.0.1", "2001:db8::1", "ff02::1", "2002::1"}) {
        quint16 port;
        CHECK(TvDirect::decode(TvDirect::encode(QHostAddress(raw), 50000), port).isNull());
    }
    for (auto raw : {"11.12.13.14", "2600:1234:1111::abcd", "2fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff"}) {
        // Pure codec tests only, no network requests.
        quint16 port;
        const QHostAddress ip(raw);
        auto digits = TvDirect::encode(ip, 65535);
        CHECK(TvDirect::decode(digits, port) == ip && port == 65535);
        CHECK(TvDirect::decode(TvDirect::encode(ip, 49151), port).isNull());
        CHECK(TvDirect::decode(digits + "0", port).isNull());
        for (qsizetype i = 0; i < digits.size(); ++i) {
            auto wrong = digits;
            wrong[i] = wrong[i] == '0' ? '1' : '0';
            CHECK(TvDirect::decode(wrong, port).isNull());
        }
    }
    checkSavedChoices();
    checkContact();
    checkTrioSlot();
    QJsonObject config{{"origin", "https://family.example:8443"}, {"token", QString(64, 'a')}};
    const QJsonObject shown{{"family", "family.example:8443"}};
    CHECK(tvMeetingOptions(config) == shown);
    for (auto wrong : {"http://family.example", "https://owner@family.example", "https://bad..example",
                       "https://family.example/", "https://family.example/meet", "https://family.example:0",
                       "https://family.example?redirect", "https://family.example#fragment"}) {
        auto bad = config;
        bad.insert("origin", wrong);
        CHECK(tvMeetingOptions(bad).isEmpty());
    }
    config.insert("discovery", "stun:family.example:3478");
    CHECK(tvMeetingOptions(config).value("discovery") == "stun:family.example:3478");
    for (auto wrong : {"stun:family.example:0", "stun:other.example:3478", "turn:family.example:3478",
                       "stun:family.example:65536", "stun:family.example:3478/path"}) {
        config.insert("discovery", wrong);
        CHECK(tvMeetingOptions(config).isEmpty());
    }
    config.remove("discovery");
    config.insert("token", "short");
    CHECK(tvMeetingOptions(config).isEmpty());
    Fixture b;
    b.exchange.restrictToPeers();
    tvTestGrants["tv-call.json"] = QJsonDocument({{"origin", "https://family.example"},
                                                 {"token", QString(64, 'b')}}).toJson();
    CHECK(b.post({{"action", "options"}}).isEmpty());
    for (auto action : {"family-host", "family-join", "ring", "group-host", "group-ring", "contact-start"})
        b.post({{"action", action}, {"family", "family.example"}}, 403);
    CHECK(b.exchange.relayGrant("turns:family.example:5349").isEmpty());
    CHECK(b.post({{"action", "direct-status"}}).contains("saved"));
    tvTestGrants.clear();
    TvMeeting noOptions;
    bool refused = false;
    noOptions.listenForRing([&](bool ok) { refused = !ok; });
    CHECK(refused);
    CHECK(!a.exchange.authorizeAnswer(""));
    CHECK(!a.exchange.authorizeAnswer("family.example"));
    a.post({{"action", "ring"}, {"family", "unknown.example"}}, 403);
    CHECK(a.post({{"action", "options"}}).isEmpty());
    a.post({{"action", "family-join"}, {"family", "unconfigured.example"}}, 403);
    const auto offer = description("offer", 60000, "12345678-abcd-1234-9876-1234567890ab.local");
    const auto answer = description("answer", 60000, "127.0.0.1",
        "c=IN IP4 203.0.113.1\r\n"
        "a=rtcp:9 IN IP6 2001:db8::1\r\n"
        "a=candidate:333 1 udp 1234 203.0.113.1 35000 typ host\r\n"
        "a=candidate:333 1 udp 1234 127.0.0.1 35000 typ relay\r\n"
        "a=candidate:333 1 tcp 1234 127.0.0.1 35000 typ host\r\n");
    // Pair two independent peers to the same TV, then cold-start the
    // authenticated doorbell. Exercise the real TLS channel with no media.
    {
        QTemporaryDir h, x, y;
        auto profile = [](const QString &dir) {
            QFile marker(dir + "/.crux-home-profile");
            CHECK(marker.open(QIODevice::WriteOnly));
            CHECK(marker.setPermissions(QFile::ReadOwner | QFile::WriteOwner));
            CHECK(marker.write(QByteArray(64, 'b')) == 64);
        };
        profile(h.path()); profile(x.path()); profile(y.path());
        const QJsonObject status{{"action", "direct-status"}};
        auto pair = [&](const QString &home) {
            Fixture host, guest;
            host.exchange.enableDirectContact(h.path());
            guest.exchange.enableDirectContact(home);
            auto invite = host.post({{"action","direct-host"},{"code",offer}});
            invite["action"] = "direct-join";
            CHECK(guest.post(invite)["code"] == offer);
            guest.post({{"action","reply"},{"code",answer}});
            CHECK(host.post({{"action","poll"}}).contains("code"));
            auto left = host.post({{"action","direct-card"}}).value("card");
            auto right = guest.post({{"action","direct-card"}}).value("card");
            CHECK(!left.toString().isEmpty() && left != right);
            host.post({{"action","direct-save"},{"card",right}});
            guest.post({{"action","direct-save"},{"card",left}});
        };
        pair(x.path()); pair(y.path());
        Fixture home, first, second;
        home.exchange.enableDirectContact(h.path());
        home.exchange.restrictToPeers();
        first.exchange.enableDirectContact(x.path());
        second.exchange.enableDirectContact(y.path());
        const auto list = home.post(status)["contacts"].toArray();
        CHECK(list.size() == 2);
        const auto aId = list.at(0).toObject()["id"].toString();
        const auto bId = list.at(1).toObject()["id"].toString();
        CHECK(aId != bId && !aId.isEmpty() && !bId.isEmpty());
        CHECK(!QJsonDocument(list).toJson().contains("127.0.0.1"));
        home.post({{"action","direct-call"}},409);
        home.post({{"action","direct-forget"}},409);
        home.post({{"action","direct-rename"},{"id",bId},{"label","Family"}});
        home.post({{"action","direct-rename"},{"id",aId},{"label","Family"}},409);
        home.post({{"action","direct-rename"},{"id",aId},{"label","TV 3"}},409);
        home.post({{"action","direct-rename"},{"id",aId},{"label","bad/name"}},409);
        home.post({{"action","direct-ringing"},{"id",bId},{"enabled","yes"}},400);
        int rings = 0;
        CHECK(home.exchange.listenForSaved([&] { ++rings; }, [] {}) == 0);
        home.post({{"action","direct-ringing"},{"id",bId},{"enabled",true}});
        const auto armed = home.post(status)["contacts"].toArray();
        int enabled = 0;
        for (auto item : armed) enabled += int(item.toObject().value("ringing").toBool());
        Fixture standby;
        standby.exchange.restrictToPeers();
        standby.exchange.enableDirectContact(h.path());
        CHECK(standby.exchange.listenForSaved([&] {
            ++rings;
            QTimer::singleShot(0, &standby.server, [&] {
                const auto info = standby.post({{"action","options"}})["incoming"].toObject();
                CHECK(info["id"] == bId && info["label"] == "Family");
                standby.post({{"action","direct-wait"},{"id",aId},{"code",offer}},403);
                standby.post({{"action","direct-wait"},{"id",bId},{"code",offer}});
            });
        }, [] { qFatal("unintentional disconnect"); }) == 1);
        first.post({{"action","direct-call"}},409);
        CHECK(rings == 0);
        CHECK(second.post({{"action","direct-call"}})["code"] == offer);
        CHECK(rings == 1);
        second.post({{"action","reply"},{"code",answer}});
        CHECK(standby.post({{"action","poll"}}).contains("code"));
        // Two listeners. A second caller cannot replace a pending
        // prompt, and turning off the first before Open cancels its wire.
        home.post({{"action","direct-ringing"},{"id",aId},{"enabled",true}});
        {
            Fixture active;
            active.exchange.restrictToPeers();
            active.exchange.enableDirectContact(h.path());
            int stopped = 0;
            CHECK(active.exchange.listenForSaved([&] {
                ++rings;
                QTimer::singleShot(0, &active.server, [&] {
                    CHECK(active.post({{"action","options"}})["incoming"].toObject()["id"] == aId);
                    second.post({{"action","direct-call"}},409);
                    CHECK(active.post({{"action","options"}})["incoming"].toObject()["id"] == aId);
                    home.post({{"action","direct-ringing"},{"id",aId},{"enabled",false}});
                    active.post({{"action","direct-wait"},{"id",aId},{"code",offer}},409);
                });
            }, [&] { ++stopped; }) == 2);
            first.post({{"action","direct-call"}},409);
            CHECK(rings == 2 && stopped == 1);
        }
        home.post({{"action","direct-ringing"},{"id",bId},{"enabled",false}});
        home.post({{"action","direct-forget"},{"id",aId}});
        home.post({{"action","direct-forget"},{"id",aId}},409);
        const auto left = home.post(status)["contacts"].toArray();
        CHECK(left.size() == 1 && left.first().toObject()["id"] == bId);
        CHECK(left.first().toObject()["ringing"] == false);
        home.post({{"action","direct-ringing"},{"id",aId},{"enabled",true}},409);
        home.post({{"action","direct-ringing"},{"id",bId},{"enabled",true}});
        Fixture stale;
        stale.exchange.restrictToPeers();
        stale.exchange.enableDirectContact(h.path());
        CHECK(stale.exchange.listenForSaved([&] { ++rings; }, [] {}) == 1);
        home.post({{"action","direct-forget"},{"id",bId}});
        second.post({{"action","direct-call"}},409);
        CHECK(rings == 2 && home.post(status)["saved"] == false);
        printf("DIRECT_CONTACTS %d %d %d %d\n", int(list.size()), enabled, int(left.size()),
               int(left.first().toObject()["ringing"].toBool()));
    }
    const QJsonObject local{{"action", "local"}};
    CHECK(a.post(local)["address"] == "127.0.0.1");
    const QJsonObject host{{"action", "host"}, {"code", offer}};
    const QJsonObject reply{{"action", "reply"}, {"code", answer}};
    const QJsonObject poll{{"action", "poll"}};
    const QJsonObject stop{{"action", "stop"}};
    for (auto invalid : {"origin", "host", "type", "duplicate"})
        a.post(stop, 400, invalid);
    a.post({{"action", "host"}, {"code", "wrong"}}, 400);
    a.post({{"action", "host"}, {"code", description("offer", -1)}}, 400);
    a.post({{"action", "host"}, {"code", answer}}, 400);
    for (auto invalid : {"example.org", "bad.local", "2001:db8::1", "198.51.100.18"})
        a.post({{"action", "host"}, {"code", description("offer", 60000, invalid)}}, 400);
    const auto where = a.post(host);
    CHECK(where["address"] == "127.0.0.1");
    CHECK(where["port"].toInt() >= 49152 && where["port"].toInt() <= 65535);
    QJsonObject join = where;
    join["action"] = "join";
    for (auto invalid : {"localhost", "127.1", "192.168.0.2", "127.0.0.2", "::1"})
        b.post({{"action", "join"}, {"address", invalid}, {"port", where["port"]}}, 400);
    b.post({{"action", "join"}, {"address", "127.0.0.1"}, {"port", 80}}, 400);
    a.post(local, 409);
    a.post(host, 409);
    CHECK(a.post(poll).isEmpty());
    CHECK(b.post(join)["code"] == offer);
    CHECK(a.post(poll).isEmpty());
    b.post(join, 409);
    b.post({{"action", "reply"}, {"code", offer}}, 409);
    CHECK(b.post(reply).isEmpty());
    const auto cleaned = a.post(poll)["code"].toString();
    const auto json = QByteArray::fromBase64(cleaned.toLatin1().sliced(13));
    CHECK(json.contains("a=candidate:700") && !json.contains("a=candidate:333"));
    CHECK(!json.contains("203.0.113.1") && !json.contains("2001:db8::1"));
    a.post(poll, 409);
    b.post(reply, 409);

    // The invitation cannot be used twice or survive either side leaving.
    b.post(join, 409);
    auto second = a.post(host);
    second["action"] = "join";
    CHECK(b.post(second)["code"] == offer);
    a.post(stop);
    a.post(poll, 409);
    b.post(reply, 409);
    b.post(stop);
    a.post(host);
    a.post(stop);
    a.post(poll, 409);
    puts("TV introduction over loopback TLS, local origin, cancellation and replay checks passed");
    return 0;
}
