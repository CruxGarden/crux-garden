// A separate process and origin. Never expose the Home API, profile or session.
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QKeyEvent>
#include <QTimer>
#include <QWindow>
#include <QSocketNotifier>
#include <QEventLoop>
#include <QGuiApplication>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QTemporaryDir>
#include <QTcpServer>
#include <QTcpSocket>
#include <QtWebEngineQuick/qtwebenginequickglobal.h>
#include "../../../apps/home-desktop/navigation/LinuxGamepad.h"

#if defined(VISIT_DEVICE) || defined(TV_EXCHANGE_LOOPBACK_TEST)
#include "TvExchange.h"
#include "RelayTicket.h"
#endif
#ifdef VISIT_DEVICE
#include "TvEntry.h"
#include <sys/prctl.h>
#include <signal.h>
#include <unistd.h>
#endif

// Some remotes report Select and Back instead of Enter and Escape. Never let
// a held key move from the page to a new microphone or camera confirmation.
class RemoteKeys final : public QObject {
    bool eventFilter(QObject *target, QEvent *event) override {
        if (event->type() != QEvent::KeyPress && event->type() != QEvent::KeyRelease)
            return false;
        auto *key = static_cast<QKeyEvent *>(event);
        switch (key->key()) {
        case Qt::Key_Back:
        case Qt::Key_Select: {
            if (!key->isAutoRepeat()) {
                const int code = key->key() == Qt::Key_Select ? Qt::Key_Return : Qt::Key_Escape;
                QKeyEvent mapped(event->type(), code, Qt::NoModifier);
                QCoreApplication::sendEvent(target, &mapped);
            }
            return true;
        }
        case Qt::Key_Enter:
        case Qt::Key_Return:
        case Qt::Key_Escape:
        case Qt::Key_Space:
        case Qt::Key_Left:
        case Qt::Key_Right:
        case Qt::Key_Up:
        case Qt::Key_Down:
            return key->isAutoRepeat();
        default:
            return false;
        }
    }
};

#if defined(VISIT_DEVICE) || defined(TV_DIRECT_ROUTED_TEST)
static constexpr char directNetworkFlags[] =
    "--disable-features=WebRtcHideLocalIpsWithMdns "
    "--force-webrtc-ip-handling-policy=default_public_and_private_interfaces";
#endif

int main(int argc, char **argv) {
    if (qEnvironmentVariableIsSet("QTWEBENGINE_DISABLE_SANDBOX"))
        return 2;
#ifdef VISIT_DEVICE
    const auto parent = getppid();
    const auto entry = TvEntry::parse(argc, argv);
    if (entry.mode == TvEntry::Invalid || getuid() == 0 || qgetenv("CRUX_OS_SESSION") != "1" ||
        qgetenv("QT_QPA_PLATFORM") != "wayland" ||
        qEnvironmentVariableIsSet("QTWEBENGINE_CHROMIUM_FLAGS") ||
        qEnvironmentVariableIsSet("QTWEBENGINE_REMOTE_DEBUGGING") ||
        parent <= 1 || prctl(PR_SET_PDEATHSIG, SIGKILL) != 0 || getppid() != parent)
        return 2;
    TvStartup startup(argc == 1);
    // Without prior capture permission a masked local name can leave the
    // installed browser with no host candidates. Limit numeric interfaces
    // to the dedicated peer window, including an opted-in return ring.
    const bool standby = entry.mode == TvEntry::Standby;
    bool peerOnly = standby;
    const bool localChooser = argc == 1 && entry.mode == TvEntry::Visit && !entry.trio;
    if (localChooser) {
        tvProvision("tv-call.json", &peerOnly);
    }
    if (peerOnly && !qputenv("QTWEBENGINE_CHROMIUM_FLAGS", directNetworkFlags)) return 2;
    const QDir assets(QStringLiteral("/usr/libexec/crux-home/tv-call"));
    QJsonObject contact;
    const bool temporary = entry.mode == TvEntry::InvitedTrio;
    if (entry.contact() || temporary) {
        contact = tvContactProfile(tvReadContact(STDIN_FILENO), temporary);
        if (contact.isEmpty()) return 2;
    }
#else
#ifdef TV_EXCHANGE_LOOPBACK_TEST
    // Only check-tv-pair can receive control keys on a second test pipe.
    if (qEnvironmentVariableIsSet("CG_TV_TEST_CONTROL")) {
        extern bool prepareRemoteProbe(int, char **);
        if (!prepareRemoteProbe(argc, argv)) return 2;
    }
#endif
    if (argc != 2 || argv[1][0] != '/') {
        qCritical("Usage: crux-visit /absolute/path/to/test-assets");
        return 2;
    }
    if (qEnvironmentVariableIsSet("CRUX_OS_SESSION")) {
        qCritical("Run only in an isolated sandboxed test session.");
        return 2;
    }
    const QDir assets(QString::fromLocal8Bit(argv[1]));
    // Only the standalone probe permits test inputs and simulated capture.
    // Fake microphones generate a periodic tone. Keep it off the host speakers.
    QByteArray flags("--use-fake-device-for-media-stream --mute-audio");
#if defined(TV_DIRECT_ROUTED_TEST)
    flags += ' ';
    flags += directNetworkFlags;
#elif defined(TV_EXCHANGE_LOOPBACK_TEST)
    // The isolated assisted fixture uses a dummy interface.
    if (qgetenv("CG_TV_TEST_ISOLATED") == "1")
        flags += " --disable-features=WebRtcHideLocalIpsWithMdns";
#endif
    qputenv("QTWEBENGINE_CHROMIUM_FLAGS", flags);
#endif
    const auto isolate = [](const QByteArray &path) {
        for (auto key : {"HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"})
            if (!qputenv(key, path)) return false;
        return true;
    };
#ifdef VISIT_DEVICE
    // The host is only a confirmation of the provisioned destination. Keep
    // it out of Qt's option parser and Chromium's child process arguments.
    argc = 1;
    argv[1] = nullptr;
    if (entry.mode == TvEntry::SetupStatus || entry.mode == TvEntry::FamilyName || entry.listening()) {
        // Home may kill a listener on cancellation. Leave no scratch
        // directory behind and never inherit the household profile.
        if (!isolate("/dev/null")) return 2;
        QCoreApplication app(argc, argv);
        if (entry.mode == TvEntry::SetupStatus) {
            const auto text = tvSetupStatus();
            const auto size = static_cast<size_t>(text.size());
            return std::fwrite(text.constData(), 1, size, stdout) == size && !std::fflush(stdout) ? 0 : 2;
        }
        if (entry.listening() &&
            !QSslSocket::setActiveBackend("openssl") && QSslSocket::activeBackend() != "openssl")
            return 2;
        TvMeeting meeting(entry.trio, entry.groupTag);
        return entry.runHeadless(meeting);
    }
    if (entry.answering() || (entry.trio && !temporary)) {
        const auto config = tvCallProfile(entry.trio);
        const auto tag = tvGroupTag(config, entry.trio);
        if (entry.trio && (tag.isEmpty() || tag != entry.groupTag)) return 2;
        if (entry.answering()) {
            auto options = tvMeetingOptions(config);
            if (entry.mode == TvEntry::AnswerRelay) options.insert("relay", tvRelayAddress(entry.trio));
            if (!entry.approved(options, tag)) return 2;
        }
    }
#endif
#ifdef VISIT_DEVICE
    const auto directHome = (standby || entry.mode == TvEntry::Visit) && !entry.trio
        ? qEnvironmentVariable("HOME") : QString();
#endif
    QTemporaryDir scratch;
    if (!scratch.isValid() || !isolate(QFile::encodeName(scratch.path())))
        return 20;

#ifdef VISIT_DEVICE
    // Use the same Qt Quick backend as the headless Wayland call checks
    // when the system only has a software display. Keep Chromium sandboxed.
    if (TvEntry::needsSoftware(QDir("/dev/dri")))
        qputenv("QT_QUICK_BACKEND", "software");
    startup.mark('T');
#endif
    QtWebEngineQuick::initialize();
#ifdef VISIT_DEVICE
    startup.mark('Q');
#endif
    QGuiApplication app(argc, argv);
#ifdef VISIT_DEVICE
    startup.mark('A');
    QGuiApplication::setDesktopFileName(QStringLiteral("garden.crux.TVCall"));
#endif

    // A secure context for getUserMedia, independent of the Home HTTP server.
    // Snapshot four static files only. Never serve arbitrary local paths.
    const QMap<QByteArray, QByteArray> types = {{"visit.html", "text/html; charset=utf-8"},
                                                {"visit.css", "text/css"},
                                                {"visit.js", "text/javascript"},
                                                {"face.ttf", "font/ttf"}};
    QMap<QByteArray, QByteArray> replies;
    for (auto it = types.begin(); it != types.end(); ++it) {
        QFile file(assets.filePath(QString::fromLatin1(it.key())));
        const QFileInfo info(file);
        if (!info.isFile() || info.isSymLink() || info.size() <= 0 || info.size() > 8 * 1024 * 1024 ||
            !file.open(QIODevice::ReadOnly)) {
            qCritical("Missing or invalid asset: %s", it.key().constData());
            return 21;
        }
        replies["/" + it.key()] =
            "HTTP/1.1 200 OK\r\nConnection: close\r\nCache-Control: no-store\r\n"
            "X-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; "
            "script-src 'self'; style-src 'self'; font-src 'self'; frame-ancestors 'none'; "
#if defined(VISIT_DEVICE) || defined(TV_EXCHANGE_LOOPBACK_TEST)
            "connect-src 'self'; "
#endif
            "base-uri 'none'; form-action 'none'\r\nContent-Type: " +
            it.value() + "\r\n\r\n" + file.readAll();
    }
    replies["/"] = replies["/visit.html"];
#if defined(VISIT_DEVICE) || defined(TV_EXCHANGE_LOOPBACK_TEST)
    if (!QSslSocket::setActiveBackend("openssl") && QSslSocket::activeBackend() != "openssl")
        return 22;
#ifdef VISIT_DEVICE
    TvExchange exchange(entry.trio, entry.groupTag);
    if (peerOnly) exchange.restrictToPeers();
    if (!directHome.isEmpty()) exchange.enableDirectContact(directHome);
    if (standby) {
        // No web page, capture or Home API while idle. The parent must
        // still be available to present a ring after mutual authentication.
        if (directHome.isEmpty()) return 2;
        QEventLoop loop;
        bool pending = false, approved = false;
        QSocketNotifier control(STDIN_FILENO, QSocketNotifier::Read);
        QObject::connect(&control, &QSocketNotifier::activated, &loop, [&] {
            char key = 0;
            approved = ::read(STDIN_FILENO, &key, 1) == 1 && key == 'Y' && pending;
            loop.quit();
        });
        const int count = exchange.listenForSaved([&] {
            pending = true;
            if (::write(STDOUT_FILENO, "R", 1) != 1) loop.quit();
        }, [&] {
            if (pending) { pending = false; loop.quit(); }
            else QCoreApplication::quit();
        });
        if (!count) return 10;
        if (count < 0) return 11;
        loop.exec();
        if (!pending || !approved) return 0;
        pending = false;
        exchange.onAbandoned([] { QCoreApplication::quit(); });
    }
    if (temporary && !exchange.useTemporaryGroup(contact)) return 2;
    if (entry.contact() && !exchange.useContact(contact, entry.mode == TvEntry::ContactHost)) return 2;
    if (!exchange.readyToShow()) return 2;
    if (entry.answering() && !exchange.authorizeAnswer(entry.family, entry.relay, entry.discovery, entry.groupTag))
        return 2;
#elif defined(TV_EXCHANGE_LOOPBACK_TEST)
    const auto slot = QString::fromLatin1(qgetenv("CG_TV_TEST_TRIO_TAG"));
    const bool temporary = qEnvironmentVariableIsSet("CG_TV_TEST_TEMPORARY");
    TvExchange exchange(temporary || !slot.isEmpty(), slot);
#ifdef TV_DIRECT_ROUTED_TEST
    exchange.restrictToPeers();
#endif
    if (qEnvironmentVariableIsSet("CG_TV_TEST_DIRECT_HOME"))
        exchange.enableDirectContact(qEnvironmentVariable("CG_TV_TEST_DIRECT_HOME"));
    if (qEnvironmentVariableIsSet("CG_TV_TEST_CONTACT_FD")) {
        const int fd = qEnvironmentVariableIntValue("CG_TV_TEST_CONTACT_FD");
        if (fd < 3) return 2;
        const auto fixture = tvContactProfile(tvReadContact(fd), temporary);
        ::close(fd);
        if (temporary) {
            if (!exchange.useTemporaryGroup(fixture)) return 2;
        } else if (!exchange.useContact(fixture, qEnvironmentVariableIsSet("CG_TV_TEST_CALLER"))) return 2;
    }
    if (!exchange.readyToShow()) return 2;
    // check_pair.py launches this guest only after a synthetic listener rang.
    if (qEnvironmentVariableIsSet("CG_TV_TEST_GROUP_ANSWER")) {
        TvMeeting fixture(!slot.isEmpty(), slot);
        const auto options = fixture.options();
        const auto family = options.value("family").toString();
        const auto tag = fixture.groupTag();
        const auto relay = options.value("relay").toString();
        if (tag.isEmpty() || !exchange.authorizeAnswer(family, relay, {}, tag)) return 2;
    }
#endif
#endif
    QTcpServer server;
    if (!server.listen(QHostAddress::LocalHost))
        return 23;
    const QByteArray host = "127.0.0.1:" + QByteArray::number(server.serverPort());
    QObject::connect(&server, &QTcpServer::newConnection, &app, [&] {
        auto socket = server.nextPendingConnection();
        socket->setReadBufferSize(80 * 1024);
        QObject::connect(socket, &QTcpSocket::disconnected, socket, &QObject::deleteLater);
        auto *deadline = new QTimer(socket);
        deadline->setSingleShot(true);
        QObject::connect(deadline, &QTimer::timeout, socket, &QTcpSocket::abort);
        deadline->start(15000);
        QObject::connect(socket, &QTcpSocket::readyRead, socket, [&, socket, deadline] {
            auto head = socket->peek(8192);
            if (!head.contains("\r\n\r\n"))
                return;
            const auto line = head.left(head.indexOf("\r\n")).split(' ');
#if defined(VISIT_DEVICE) || defined(TV_EXCHANGE_LOOPBACK_TEST)
            if (line.first() == "POST" && exchange.handle(socket, host)) {
                // Only complete, validated requests can keep the socket open
                // while waiting for a family meeting. Never extend it twice.
                if (deadline->interval() == 15000 && socket->property("tvProcessed").toBool())
                    deadline->start(90000);
                return;
            }
#endif
            if (line.size() == 3 && line.first() == "GET" && line.last() == "HTTP/1.1" &&
                head.contains("\r\nHost: " + host + "\r\n") && replies.contains(line[1])) {
#ifdef VISIT_DEVICE
                startup.mark('R');
#endif
                socket->write(replies.value(line[1]));
            } else
                socket->write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
            socket->disconnectFromHost();
        });
    });

#if defined(VISIT_DEVICE) || defined(TV_EXCHANGE_LOOPBACK_TEST)
    RelayTicket relayTicket(exchange);
#endif
#ifdef VISIT_DEVICE
    startup.mark('L');
#endif
    QQmlApplicationEngine engine;
    engine.rootContext()->setContextProperty("visitOrigin", QString::fromLatin1("http://" + host));
#if defined(VISIT_DEVICE) || defined(TV_EXCHANGE_LOOPBACK_TEST)
    engine.rootContext()->setContextProperty("relayTicket", &relayTicket);
    engine.rootContext()->setContextProperty("contactCall", exchange.isContact());
#endif
#ifdef VISIT_DEVICE
    engine.rootContext()->setContextProperty("simulatedCapture", false);
#else
    engine.rootContext()->setContextProperty("simulatedCapture", true);
#endif
    engine.load(QUrl("qrc:/Visit.qml"));
    if (engine.rootObjects().isEmpty())
        return 24;
    auto window = qobject_cast<QWindow *>(engine.rootObjects().first());
    if (!window)
        return 24;
#ifdef VISIT_DEVICE
    startup.mark('W');
#endif
    RemoteKeys remote;
    window->installEventFilter(&remote);
#ifdef Q_OS_LINUX
    HomePad::Reader pads(window, [](bool foreground) {
        if (foreground)
            QCoreApplication::quit();
        return foreground;
    });
#endif
    const int result = app.exec();
#ifdef VISIT_DEVICE
    if (result == 43 && !localChooser) return 2;
#endif
#if defined(VISIT_DEVICE) || defined(TV_EXCHANGE_LOOPBACK_TEST)
    if (result == 42 && !exchange.canReviewAgain()) return 2;
#endif
    return result;
}
