#pragma once
#include "GardenNavigation.h"
#include <QQuickWindow>
#include <QtTest/QTest>
#include <QKeyEvent>
#include <QImage>
#include <QTemporaryDir>

// Black-box check of the staged QML view, with real edits in a disposable owner.
inline void checkNavigation(QQuickWindow *w, GardenNavigation *nav, FrameStats *stats) {
    const QString id = "00000000-0000-4000-8000-000000000001";
    QJsonObject parsed;
    if (!GardenNavigation::parse("/c/" + id + "?garden=" + id, parsed) || parsed["cruxId"] != id ||
        parsed["gardenId"] != id ||
        GardenNavigation::parse("/home?garden=" + id + "&garden=" + id, parsed) ||
        GardenNavigation::parse("/c/invalid", parsed) || GardenNavigation::parse("/settings", parsed))
        qFatal("Bad internal route grammar");
    auto timer = new QTimer(w);
    stats->measure(true);
    auto fail = [w, nav](int step) {
        qCritical() << "Navigation failed" << step << nav->error() << nav->route()
                    << nav->page().value("breadcrumb") << w->property("activeTab")
                    << w->property("tabVisibility");
        QCoreApplication::exit(24);
    };
    QObject::connect(
        timer, &QTimer::timeout, w,
        [w, nav, fail, stats, step = 0, wait = 0, film = QString(), root = QString(),
         family = QString()]() mutable {
            if (step == 5 && w->property("menuOpen").toBool() && wait == 4) {
                auto name = w->findChild<QObject *>("gardenName");
                auto dialog = w->findChild<QObject *>("newGardenDialog");
                if (!name || !dialog || !name->setProperty("text", "Family films"))
                    return fail(step);
                if (QCoreApplication::arguments().contains("--screenshots"))
                    w->grabWindow().save("NewGarden.png");
                if (!QMetaObject::invokeMethod(dialog, "submit"))
                    return fail(step);
            }
            if (++wait > 300)
                return fail(step);
            if (step == 13 && !nav->error().isEmpty()) {
                nav->retry();
                ++step;
                return;
            }
            if (step == 13 || nav->busy() || w->property("tabVisibility").toDouble() != 1 ||
                !w->property("headerEnabled").toBool() || w->property("changingGarden").toBool())
                return;
            if (!nav->error().isEmpty())
                return fail(step);
            auto page = nav->page();
            auto title = page["item"].toMap()["title"].toString();
            // Dispatch the exact QML shortcut handlers even if another app holds OS focus.
            auto key = [w](int code) {
                if (code == Qt::Key_Right || code == Qt::Key_Down)
                    QMetaObject::invokeMethod(w, code == Qt::Key_Right ? "horizontal" : "vertical",
                                              Q_ARG(QVariant, QVariant(1)));
                else
                    QMetaObject::invokeMethod(w, code == Qt::Key_Return ? "activateHome" : "backHome");
            };
            auto save = [w](QString name) {
                if (QCoreApplication::arguments().contains("--screenshots"))
                    w->grabWindow().save(name + ".png");
            };
            qInfo() << "Visit" << step << title << page["breadcrumb"].toString() << stats->timing();
            switch (step) {
            case 0:
                root = nav->route();
                save("Root");
                key(Qt::Key_Right);
                break;
            case 1:
                if (title != "Library" || nav->count() != 4)
                    return fail(step);
                save("Library");
                key(Qt::Key_Down);
                key(Qt::Key_Return);
                break;
            case 2:
                if (title != "Films")
                    return fail(step);
                save("Films");
                key(Qt::Key_Return);
                break;
            case 3:
                if (page["view"] != "film")
                    return fail(step);
                film = page["cruxId"].toString();
                save("Film");
                key(Qt::Key_Escape);
                break;
            case 4:
                if (title != "Films" || w->property("libraryIndex").toInt() != 0)
                    return fail(step);
                QMetaObject::invokeMethod(w, "newGarden");
                break;
            case 5: {
                if (nav->count() != 2)
                    return fail(step);
                const int i = page["items"].toList().first().toMap()["title"] == "Family films" ? 0 : 1;
                save("Created");
                nav->select(i);
                break;
            }
            case 6:
                if (title != "Family films" || nav->count() != 0)
                    return fail(step);
                family = nav->route();
                save("Empty");
                nav->change(false, "Holidays");
                break;
            case 7:
                if (nav->count() != 1)
                    return fail(step);
                nav->change(true, {});
                break;
            case 8:
                if (nav->count() != 2)
                    return fail(step);
                nav->header(0);
                break;
            case 9:
                if (nav->route() != root)
                    return fail(step);
                nav->originalLink();
                break;
            case 10:
                if (page["cruxId"] != film || page["up"] != family ||
                    !page["breadcrumb"].toString().endsWith("Family films"))
                    return fail(step);
                save("Moved");
                nav->back();
                break;
            case 11:
                if (nav->route() != root)
                    return fail(step);
                nav->forward();
                break;
            case 12:
                if (page["cruxId"] != film)
                    return fail(step);
                nav->restartTest();
                break;
            case 14:
                if (page["cruxId"] != film || page["up"] != family)
                    return fail(step);
                nav->up();
                break;
            case 15:
                if (nav->route() != family)
                    return fail(step);
                nav->header(2);
                nav->header(1);
                nav->header(0);
                break;
            case 16:
                if (nav->route() != root)
                    return fail(step);
                nav->contents();
                break;
            case 17:
                if (nav->count() != 2)
                    return fail(step);
                nav->change(false, "One");
                break;
            case 18:
                nav->change(false, "Two");
                break;
            case 19:
                nav->change(false, "Three");
                break;
            case 20:
                if (nav->count() != 4 || page["next"].toString().isEmpty())
                    return fail(step);
                nav->nextPage();
                break;
            case 21:
                if (nav->count() != 1)
                    return fail(step);
                nav->back();
                break;
            case 22:
                if (nav->count() != 4 || nav->route() != root)
                    return fail(step);
                nav->header(1);
                break;
            case 23: {
                if (title != "Library")
                    return fail(step);
                QTest::mouseClick(w, Qt::LeftButton, Qt::NoModifier,
                                  QPoint(w->width() / 3, w->height() / 2));
                break;
            }
            case 24:
                if (title != "Films")
                    return fail(step);
                qInfo() << "Navigation, move, history, reconnect, paging and pointer verified"
                        << stats->renderer();
                QCoreApplication::exit(0);
                return;
            }
            wait = 0;
            ++step;
        });
    timer->start(120);
}

// Fixed-step preview. Use the actual owner and shelf animations. Do not
// include waiting for the host or screenshot readback in the render clock.
inline int recordJourney(QQuickWindow *w, GardenNavigation *nav) {
    w->setProperty("displayClock", true);
    w->resize(qRound(1280 / w->devicePixelRatio()), qRound(720 / w->devicePixelRatio()));
    QFile output;
#ifdef Q_OS_WIN
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    if (!output.open(stdout, QIODevice::WriteOnly))
        return 25;
    for (int frame = -4; frame < 900; frame++) {
        switch (frame) {
        case 110:
            nav->header(1);
            break;
        case 250:
            nav->select(0);
            break;
        case 360:
            nav->select(0);
            break;
        case 500:
            nav->back();
            break;
        case 575:
            nav->back();
            break;
        case 650:
            nav->header(2);
            break;
        case 765:
            nav->header(0);
            break;
        }
        QElapsedTimer deadline;
        deadline.start();
        do {
            QCoreApplication::processEvents(QEventLoop::AllEvents, 10);
            if (deadline.elapsed() > 10000 || !nav->error().isEmpty())
                return 26;
        } while (nav->busy() && !w->property("changingGarden").toBool());
        if (!QMetaObject::invokeMethod(w, "tick", Q_ARG(QVariant, QVariant(1. / 60))))
            return 27;
        auto image = w->grabWindow();
        if (image.isNull() || !w->property("issue").toString().isEmpty())
            return 28;
        if (frame < 0)
            continue;
        if (image.size() != QSize(1280, 720))
            image = image.scaled(1280, 720, Qt::IgnoreAspectRatio, Qt::SmoothTransformation);
        auto bytes = image.convertToFormat(QImage::Format_RGBA8888);
        if (output.write(reinterpret_cast<const char *>(bytes.constBits()), bytes.sizeInBytes()) !=
            bytes.sizeInBytes())
            return 29;
    }
    return 0;
}
