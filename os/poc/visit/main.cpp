// Standalone Fedora test client. No Home profile, credentials, or IPC.
#include <QGuiApplication>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QTemporaryDir>
#include <QTcpServer>
#include <QTcpSocket>
#include <QtWebEngineQuick/qtwebenginequickglobal.h>
#include "../../../apps/home-desktop/navigation/LinuxGamepad.h"

int main(int argc, char **argv) {
    if (argc != 2 || argv[1][0] != '/') {
        qCritical("Usage: crux-visit /absolute/path/to/test-assets");
        return 2;
    }
    if (qEnvironmentVariableIsSet("CRUX_OS_SESSION") ||
        qEnvironmentVariableIsSet("QTWEBENGINE_DISABLE_SANDBOX")) {
        qCritical("Run only in an isolated sandboxed test session.");
        return 2;
    }
    QTemporaryDir scratch;
    if (!scratch.isValid())
        return 2;
    for (auto key : {"HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"})
        qputenv(key, QFile::encodeName(scratch.path()));
    // The probe never needs an actual camera or microphone.
    qputenv("QTWEBENGINE_CHROMIUM_FLAGS", "--use-fake-device-for-media-stream");
    QtWebEngineQuick::initialize();
    QGuiApplication app(argc, argv);

    // A secure context for getUserMedia, independent of the Home HTTP server.
    // Snapshot four static files only. No directory serving or write endpoints.
    const QDir assets(QString::fromLocal8Bit(argv[1]));
    const QMap<QByteArray, QByteArray> types = {{"visit.html", "text/html; charset=utf-8"},
                                                {"visit.css", "text/css"},
                                                {"visit.js", "text/javascript"},
                                                {"face.ttf", "font/ttf"}};
    QMap<QByteArray, QByteArray> replies;
    for (auto it = types.begin(); it != types.end(); ++it) {
        QFile file(assets.filePath(QString::fromLatin1(it.key())));
        const QFileInfo info(file);
        if (!info.isFile() || info.isSymLink() || info.size() > 8 * 1024 * 1024 ||
            !file.open(QIODevice::ReadOnly)) {
            qCritical("Missing or invalid asset: %s", it.key().constData());
            return 2;
        }
        replies["/" + it.key()] =
            "HTTP/1.1 200 OK\r\nConnection: close\r\nCache-Control: no-store\r\n"
            "X-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; "
            "script-src 'self'; style-src 'self'; font-src 'self'; frame-ancestors 'none'; "
            "base-uri 'none'; form-action 'none'\r\nContent-Type: " +
            it.value() + "\r\n\r\n" + file.readAll();
    }
    replies["/"] = replies["/visit.html"];
    QTcpServer server;
    if (!server.listen(QHostAddress::LocalHost))
        return 2;
    const QByteArray host = "127.0.0.1:" + QByteArray::number(server.serverPort());
    QObject::connect(&server, &QTcpServer::newConnection, &app, [&] {
        auto socket = server.nextPendingConnection();
        socket->setReadBufferSize(8192);
        QObject::connect(socket, &QTcpSocket::disconnected, socket, &QObject::deleteLater);
        QTimer::singleShot(3000, socket, &QTcpSocket::abort);
        QObject::connect(socket, &QTcpSocket::readyRead, socket, [&, socket] {
            auto head = socket->peek(8192);
            if (!head.contains("\r\n\r\n"))
                return;
            const auto line = head.left(head.indexOf("\r\n")).split(' ');
            if (line.size() == 3 && line.first() == "GET" && line.last() == "HTTP/1.1" &&
                head.contains("\r\nHost: " + host + "\r\n") && replies.contains(line[1]))
                socket->write(replies.value(line[1]));
            else
                socket->write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
            socket->disconnectFromHost();
        });
    });

    QQmlApplicationEngine engine;
    engine.rootContext()->setContextProperty("visitOrigin", QString::fromLatin1("http://" + host));
    engine.load(QUrl("qrc:/Visit.qml"));
    if (engine.rootObjects().isEmpty())
        return 2;
    auto window = qobject_cast<QWindow *>(engine.rootObjects().first());
    if (!window)
        return 2;
    HomePad::Reader pads(window, [](bool foreground) {
        if (foreground)
            QCoreApplication::quit();
        return foreground;
    });
    return app.exec();
}
