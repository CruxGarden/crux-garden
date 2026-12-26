// Linked only into check-tv-pair. Accept remote keys only from the test pipe.
#include <QGuiApplication>
#include <QSocketNotifier>
#include <QTest>
#include <QTimer>
#include <QWindow>
#include <unistd.h>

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
        if (review && review->property("visible").toBool()) qInfo("Review");
    });
    timer->start(100);
}
Q_COREAPP_STARTUP_FUNCTION(exercise)
