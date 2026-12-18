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
    if (QCoreApplication::arguments().contains("--files")) {
        // Two actual tiles, then the Make Garden button in the film cover.
        click({146,282});
        click({146,282});
        // The cover's Row is laid out on polish, after selection. Wait for
        // the visible button to be positioned beside Open, then hit-test
        // its actual center. The observed Garden capability must still change.
        QPoint makeGarden;
        if (!QTest::qWaitFor([&] {
            for (auto *item : window->findChildren<QQuickItem *>()) {
                if (!item->isVisible() || !item->isEnabled() || item->x() <= 0 ||
                    item->width() <= 0 || item->height() <= 0 ||
                    item->metaObject()->indexOfSignal("clicked()") < 0 ||
                    item->property("text").toString() != "Make Garden") continue;
                makeGarden = item->mapToScene(item->boundingRect().center()).toPoint();
                return window->contentItem()->contains(makeGarden);
            }
            return false;
        }, 2500)) return 33;
        click(makeGarden);
        const auto rows=window->property("rows").value<QJSValue>();
        trail.append(rows.property(2).property("garden").toBool());
        window->resize(390,740);
        QTest::qWait(50);
        trail.append(window->property("layoutMode").toInt());
        click({332,48});
        trail.append(window->property("layoutMode").toInt());
        puts(QJsonDocument(QJsonObject{{"files",trail}}).toJson(QJsonDocument::Compact));
        return 0;
    }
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
