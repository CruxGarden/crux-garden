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
        // Two actual tiles, then the Allow contents button in the film cover.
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
                    item->property("text").toString() != "Allow contents") continue;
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
    // Tree delegates move when toolbar spacing or the row height changes.
    // Find the visible film, then hit-test its center with a real mouse event.
    QPoint film;
    const auto locateFilm = [&](auto &&visit, QQuickItem *item) -> bool {
        if (!item->isVisible() || !item->isEnabled()) return false;
        if (item->property("row").value<QJSValue>().property("title").toString()=="Across the Stillwater") {
            film = item->mapToScene(item->boundingRect().center()).toPoint();
            return window->contentItem()->contains(film);
        }
        for (auto *child : item->childItems())
            if (visit(visit,child)) return true;
        return false;
    };
    if (!QTest::qWaitFor([&]{return locateFilm(locateFilm,window->contentItem());},2500)) return 39;
    click(film);
    click({1156,720});
    click({68,47});
    const auto projected = window->property("screenPoints").value<QJSValue>();
    const auto point = projected.property(7);
    click({qRound(point.property("x").toNumber()),qRound(point.property("y").toNumber())});
    // The installed check covers the camera and owner. Test the actual
    // mouse grab here, where QtTest can send platform pointer events.
    auto *graph=window->findChild<QQuickItem *>("homeFiles");
    if (!graph) return 35;
    const auto selected=window->property("current").toInt();
    for (int dim:{3,2}) {
        if (dim==2) {
            if (!QMetaObject::invokeMethod(graph,"switchView",Q_ARG(QVariant,QVariant(2)))) return 36;
            QMetaObject::invokeMethod(window,"tick",Q_ARG(QVariant,QVariant(0)));
        }
        const auto position=[&] {
            const auto p=window->property("screenPoints").value<QJSValue>().property(selected);
            return QPoint(qRound(p.property("x").toNumber()),qRound(p.property("y").toNumber()));
        };
        const auto start=position();
        const QPoint delta(48,27);
        QTest::mousePress(window,Qt::LeftButton,Qt::NoModifier,start);
        QTest::mouseMove(window,start+delta,20);
        if (!QTest::qWaitFor([&]{return graph->property("grabbed").toInt()==selected;},500)) {
            qWarning()<<"Failed to grab"<<dim<<selected<<start<<graph->property("grabbed");
            return 37;
        }
        QMetaObject::invokeMethod(window,"tick",Q_ARG(QVariant,QVariant(0)));
        const auto actual=position()-start;
        QTest::mouseRelease(window,Qt::LeftButton,Qt::NoModifier,start+delta);
        if ((actual-delta).manhattanLength()>2 || graph->property("grabbed").toInt()!=-1 ||
            window->property("current").toInt()!=selected) return 38;
    }
    puts(QJsonDocument(QJsonObject{{"clicks",trail}}).toJson(QJsonDocument::Compact));
    return 0;
}
