#pragma once

#include "idle.h"
#include <QDateTime>
#include <QJsonArray>
#include <QJsonDocument>
#include <QAccessible>
#include <QQuickItem>
#include <QTest>
#include <QQmlApplicationEngine>
#include <QQuickWindow>

// Observe the same Settings handler and material input in the desktop shell.
// The parity runner owns expected values. No platform reports its own verdict.
static bool probeLighting(QQmlApplicationEngine &engine, QQuickWindow *window) {
    auto view = engine.newQObject(window);
    if (view.property("storeEnabled").toBool() || view.property("rememberChats").toBool())
        return false;
    const auto labels = view.property("lighting");
    const int count = labels.property("length").toInt();
    QJsonArray rows;
    for (int minutes : {195, 1215}) {
        if (!window->setProperty("wallTime", QDateTime(QDate(2026, 1, 15), QTime(minutes/60, minutes%60))))
            return false;
        for (int i = 0; i < count; ++i) {
            if (view.property("choose").callWithInstance(view, {2, i}).isError())
                return false;
            const auto hour = view.property("skyHour");
            if (!hour.isNumber() || view.property("lightChoice").toInt() != i)
                return false;
            rows.append(QJsonArray{minutes, labels.property(i).toString(), hour.toNumber()});
        }
    }
    qInfo().noquote() << "HOME_LIGHTING" << QJsonDocument(rows).toJson(QJsonDocument::Compact);
    return true;
}

// Resolve actual visible items each time. Repeater replaces its delegates
// on entry and exit, so keeping their pointers across clicks is unsafe.
static QQuickItem *findControl(QQuickItem *item, const QString &name) {
    if (!item->isVisible() || !item->isEnabled() || item->opacity() <= 0)
        return nullptr;
    if (item->property("title").toString() == name)
        return item;
    if (name == "Customize Home" && item->acceptedMouseButtons().testFlag(Qt::LeftButton)) {
        auto accessible = QAccessible::queryAccessibleInterface(item);
        if (accessible && accessible->text(QAccessible::Name) == name)
            return item;
    }
    for (auto child : item->childItems())
        if (auto hit = findControl(child, name)) return hit;
    return nullptr;
}

static bool checkDemo(QQmlApplicationEngine &engine, QQuickWindow *window) {
    if (QCoreApplication::arguments().contains("--probe-lighting"))
        return probeLighting(engine, window);
    if (window->property("storeEnabled").toBool() || window->property("rememberChats").toBool())
        return false;
    if (!QTest::qWaitForWindowExposed(window)) return false;
    auto click = [window](const QString &name) {
        auto item = findControl(window->contentItem(), name);
        if (!item) {
            qWarning() << "Visible control missing" << name;
            return false;
        }
        const auto point = item->mapToScene(item->boundingRect().center()).toPoint();
        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, point);
        QCoreApplication::processEvents();
        return true;
    };
    if (!click("Customize Home")) return false;
    QJsonArray rows;
    if (QCoreApplication::arguments().contains("--probe-weather")) {
        // The shell starts with --calm. Verify that the startup choice does
        // not mask the user's later choices, including the return to Clear.
        auto observeWeather = [&]() {
            auto entry = findControl(window->contentItem(), "Weather");
            if (!entry || window->property("settingsDetail").toBool()) return false;
            QJsonArray sample{entry->property("summary").toString()};
            for (auto input : {"drizzle", "squall", "snowfall"}) {
                const auto value = window->property(input);
                if (!value.isValid()) return false;
                sample.append(value.toDouble());
            }
            rows.append(sample);
            return true;
        };
        if (!observeWeather()) return false;
        for (auto mode : {"Rain", "Storm", "Snow", "Clear"})
            if (!click("Weather") || !click(mode) || !observeWeather()) return false;
        qInfo().noquote() << "HOME_WEATHER" << QJsonDocument(rows).toJson(QJsonDocument::Compact);
        return true;
    }
    for (auto mode : {"Daylight", "Evening", "Night", "Midnight", "Local time"}) {
        if (!click("Light") || !click(mode)) return false;
        // Inject only the civil clock. Selection must come through the actual mouse handler.
        if (!window->setProperty("wallTime", QDateTime(QDate(2026, 1, 15), QTime(12, 30))))
            return false;
        auto light = findControl(window->contentItem(), "Light");
        if (!light || window->property("settingsDetail").toBool()) return false;
        auto view = engine.newQObject(window);
        const auto midnight = view.property("sunlight").property("midnight");
        if (!midnight.isNumber()) return false;
        rows.append(QJsonArray{light->property("summary").toString(),
                              view.property("skyHour").toNumber(), midnight.toNumber(),
                              window->property("fieldTint").value<QColor>().name()});
    }
    qInfo().noquote() << "HOME_PICKER" << QJsonDocument(rows).toJson(QJsonDocument::Compact);
    return true;
}
