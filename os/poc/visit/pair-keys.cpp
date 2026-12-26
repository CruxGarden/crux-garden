// Linked only into check-tv-pair. Accept remote keys only from the test pipe.
#include <QGuiApplication>
#include <QSocketNotifier>
#include <QTest>
#include <QTimer>
#include <QWindow>
#include <unistd.h>
#include <cstring>
#include <sys/socket.h>
#include <sys/un.h>
#include "TvEntry.h"

// In the remote menu tests the *real* owner pipe is stdin. Keep it for
// tvReadContact and use a separate local socket for test keys and state.
bool prepareRemoteProbe(int argc, char **argv) {
    const auto entry = TvEntry::parse(argc, argv);
    const auto path = qgetenv("CG_TV_TEST_CONTROL");
    static auto assets = qgetenv("CG_TV_TEST_ASSETS");
    sockaddr_un address{};
    if ((!entry.contact() && entry.mode != TvEntry::InvitedTrio) || qEnvironmentVariableIsSet("CRUX_OS_SESSION") ||
        !assets.startsWith('/') || !path.startsWith('/') || size_t(path.size()) >= sizeof(address.sun_path) ||
        qEnvironmentVariable("QT_QPA_PLATFORM") != "offscreen") return false;
    address.sun_family = AF_UNIX;
    std::memcpy(address.sun_path, path.constData(), path.size());
    const int profile = ::dup(STDIN_FILENO);
    const int control = ::socket(AF_UNIX, SOCK_STREAM, 0);
    if (profile < 3 || control < 3 ||
        ::connect(control, reinterpret_cast<sockaddr *>(&address), sizeof(address)) ||
        ::dup2(control, STDIN_FILENO) < 0 || ::dup2(control, STDERR_FILENO) < 0) return false;
    ::close(control);
    if (entry.mode == TvEntry::ContactHost) qputenv("CG_TV_TEST_CALLER", "1");
    else qunsetenv("CG_TV_TEST_CALLER");
    if (entry.mode == TvEntry::InvitedTrio) qputenv("CG_TV_TEST_TEMPORARY", "1");
    else qunsetenv("CG_TV_TEST_TEMPORARY");
    argv[1] = assets.data();
    return qputenv("CG_TV_TEST_CONTACT_FD", QByteArray::number(profile));
}

static void exercise() {
    auto *reader = new QSocketNotifier(STDIN_FILENO, QSocketNotifier::Read, qApp);
    QObject::connect(reader, &QSocketNotifier::activated, [] {
        char key;
        if (read(STDIN_FILENO, &key, 1) != 1)
            return QCoreApplication::quit();
        auto *window = QGuiApplication::focusWindow();
        if (!window)
            return;
        auto *page = window->findChild<QObject *>("visitWebPage");
        if (!page || !page->property("audioMuted").toBool())
            qFatal("Simulated call output must stay muted");
        auto *review = window->findChild<QObject *>("review");
        if (review && review->property("visible").toBool()) {
            if (key == 'x') QTest::keyClick(window, Qt::Key_Back);
            if (key == 'y' || key == 'n') {
                if (review->property("allow").toBool())
                    qFatal("Permission started on Allow");
                if (key == 'y') QTest::keyClick(window, Qt::Key_Right);
                QTest::keyClick(window, Qt::Key_Select);
            }
            return;
        }
        if (key == 'r') QTest::keyClick(window, Qt::Key_Right);
        if (key == 'm') QTest::keyClick(window, Qt::Key_F6);
        if (key == 'v') QTest::keyClick(window, Qt::Key_F7);
        if (key == 'i') QTest::keyClick(window, Qt::Key_F8);
        if (key == 'c') QTest::keyClick(window, Qt::Key_F9);
        if (key == 'f') QTest::keyClick(window, Qt::Key_F10);
        if (key == 'o') QTest::keyClick(window, Qt::Key_Select);
        if (key == 'x') QTest::keyClick(window, Qt::Key_Back);
    });
    auto *timer = new QTimer(qApp);
    QObject::connect(timer, &QTimer::timeout, [] {
        auto *window = QGuiApplication::focusWindow();
        auto *review = window ? window->findChild<QObject *>("review") : nullptr;
        if (review && review->property("visible").toBool()) {
            if (review->property("capture").toString() == "camera") qInfo("Review camera");
            else qInfo("Review");
        }
    });
    timer->start(100);
}
Q_COREAPP_STARTUP_FUNCTION(exercise)
