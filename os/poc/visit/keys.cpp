#include <QGuiApplication>
#include <QKeyEvent>
#include <QTimer>
#include <QTest>
#include <QWindow>

// Only linked in check-visit. Decline the first request, allow three fresh
// requests, and require the page to report success and exit by title.
static void exercise() {
    QTimer::singleShot(15000, [] { qFatal("Visit probe timed out"); });
    auto timer = new QTimer(qApp);
    QObject::connect(timer, &QTimer::timeout, [step = 0]() mutable {
        auto *window = QGuiApplication::focusWindow();
        if (!window)
            return;
        auto *review = window->findChild<QObject *>("review");
        if (!review || !review->property("visible").toBool())
            return;
        if (review->property("allow").toBool() || ++step > 4)
            qFatal("Unexpected approval");
        qInfo("Review %d", step);
        // The key that opened the page action may still be held down.
        for (auto code : {Qt::Key_Right, Qt::Key_Select, Qt::Key_Return}) {
            QKeyEvent repeat(QEvent::KeyPress, code, Qt::NoModifier, {}, true);
            QCoreApplication::sendEvent(window, &repeat);
        }
        if (!review->property("visible").toBool() || review->property("allow").toBool())
            qFatal("Held input changed review");
        QTest::keyClick(window, Qt::Key_Right);
        QTest::keyClick(window, step == 1 ? Qt::Key_Back : Qt::Key_Select);
    });
    timer->start(150);
}
Q_COREAPP_STARTUP_FUNCTION(exercise)
