#include <QJsonArray>
#include <QJsonObject>
#include <QJSValue>
#include <QtTest/QTest>
#include <QQuickItem>

// Only injected in a disposable test kit. Exercise hit testing, including
// selecting a projected point after the overlay has closed.
static int observeGarden(QQuickWindow *window) {
    if (!QTest::qWaitForWindowExposed(window)) return 32;
    QJsonArray trail;
    auto click = [&](QPoint p) {
        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, p);
        QCoreApplication::processEvents();
        QMetaObject::invokeMethod(window, "tick", Q_ARG(QVariant,QVariant(0)));
        QCoreApplication::processEvents();
        trail.append(QJsonArray{window->property("current").toInt(),
                                window->property("expanded").toBool()});
    };
    // Fixed 1440 x 900 test viewport. Select the film, Open, Back.
    click({160,285});
    click({1156,720});
    click({68,47});
    const auto projected = window->property("screenPoints").value<QJSValue>();
    const auto point = projected.property(7);
    click({qRound(point.property("x").toNumber()),qRound(point.property("y").toNumber())});
    puts(QJsonDocument(QJsonObject{{"clicks",trail}}).toJson(QJsonDocument::Compact));
    return 0;
}
