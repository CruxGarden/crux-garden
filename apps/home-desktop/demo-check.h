#pragma once

#include "idle.h"
#include <QImageReader>
#include <QQmlApplicationEngine>
#include <QQuickWindow>

// Exercise the packaged QML in a separate process. Only use synthetic topics.
// No desktop input, user settings, audio, power actions or network access.
static bool checkDemo(QQmlApplicationEngine &engine, QQuickWindow *window) {
    if (!QImageReader::supportedImageFormats().contains("svg")) {
        qCritical() << "Missing SVG support for Plasma icons";
        return false;
    }
    auto view = engine.newQObject(window);
    auto call = [&](const char *name, QJSValueList args = {}) {
        const auto result = view.property(name).callWithInstance(view, args);
        if (result.isError()) qCritical() << name << result.toString();
        return !result.isError();
    };
    auto state = [&](const char *name) { return view.property(name).toInt(); };
    if (state("storeEnabled") || state("rememberChats") || state("micPreview")) return false;
    // Check the rendered inputs immediately, even when started with --calm.
    // A changed checkmark alone does not establish a visible weather change.
    if (!call("choose", {2, 2}) || view.property("skyHour").toNumber() != 12.5 ||
        !call("choose", {4, 2}) || state("drizzle") != 1 ||
        !call("choose", {2, 4}) || view.property("skyHour").toNumber() != 20.5 ||
        !call("choose", {2, 5}) || view.property("skyHour").toNumber() != 22 ||
        !call("choose", {2, 6}) || state("climateChoice") != 2 ||
        view.property("forestLevels").property("length").toInt() != 6 ||
        view.property("skyHour").toNumber() != 0 ||
        !call("choose", {4, 3}) || state("squall") != 1 || state("drizzle") ||
        !call("choose", {4, 4}) || state("snowfall") != 1 || state("squall") ||
        !call("choose", {4, 1}) || state("weatherActive") || state("snowfall") ||
        !call("choose", {4, 0}) || !call("choose", {2, 0}) ||
        !call("choose", {0, 2}) || state("arrangement") != 2) return false;
    // Advance the same animation property the renderer reads, without
    // depending on wall-clock scheduling on software-rendered CI hosts.
    const bool wasFrozen = state("frozen");
    if (state("smoothLight")) {
        if (!call("choose", {2, 2})) return false;
        view.setProperty("lightProgress", 1.);
        if (!call("choose", {2, 6})) return false;
        view.setProperty("lightProgress", .4);
        const auto current = view.property("dawn").toNumber();
        if (current <= 0 || current >= 1 || !call("choose", {2, 1}) ||
            view.property("dawn").toNumber() != current) return false;
    }
    view.setProperty("frozen", true);
    if (!call("choose", {2, 6}) || view.property("sunlight").property("midnight").toNumber()!=1 ||
        !call("choose", {2, 2}) || view.property("dawn").toNumber()!=1 ||
        !call("choose", {2, 0})) return false;
    view.setProperty("frozen", wasFrozen);
    view.setProperty("activeTab", 2);
    view.setProperty("customizing", true);
    if (state("choiceRow") != 3 || state("finish") != 1 ||
        !call("horizontal", {1}) || state("finish") != 2 ||
        !call("horizontal", {1}) || state("finish") != 0 ||
        !call("horizontal", {-1}) || state("finish") != 2 ||
        !call("choose", {3, 1}) || state("activeTab") != 2) return false;
    if (!call("activateHome") || !state("settingsDetail") || state("detailIndex") != 1 ||
        !call("vertical", {1}) || !call("activateHome") || state("finish") != 2 ||
        state("settingsDetail") || !call("openSetting", {0}) ||
        !call("backHome") || state("settingsDetail") || !state("customizing") ||
        !call("backHome") || state("customizing") || !call("choose", {3, 1})) return false;
    for (int index = 0; index < 12; ++index) {
        view.setProperty("activeTab", index < 4 ? 1 : 2);
        if (!call("openExample", {index}) || state("preview") != index ||
            !call("backHome") || state("preview") != -1) return false;
    }
    if (!call("openExample", {9}) || !call("activateHome") || !state("engaged") ||
        !state("reading") || state("topicIndex") != 1 || state("preview") != -1) return false;
    auto input = window->findChild<QObject *>("composer");
    if (!input || !input->setProperty("text", "flowers") || !call("submitTurn") ||
        !view.property("focusReply").toString().contains("rings")) return false;
    if (!input->setProperty("text", "draft") || !call("showHistory", {true}) ||
        !state("historyOpen") || !call("selectTopic", {0}) || state("historyOpen") ||
        !input->property("text").toString().isEmpty() || !call("selectTopic", {1}) ||
        input->property("text").toString() != "draft") return false;
    if (!call("backHome") || state("reading") || !state("engaged") ||
        !call("backHome") || state("engaged") || state("micPreview")) return false;
    if (!state("frozen")) {
        // Use the isolated sample profile to exercise the real route and
        // interrupt it with a key normally bound to opening a conversation.
        GardenActivity filter(window);
        if (!call("playDemo") || !state("showingDemo") || state("topicIndex") ||
            !input->property("text").toString().isEmpty() ||
            !call("demoTick", {5}) || state("arrangement") != 1 ||
            !call("demoTick", {6}) || state("activeTab") != 1 ||
            !call("demoTick", {5}) || state("activeTab") != 2 || state("appIndex") != 2 ||
            !call("demoTick", {7}) || !state("engaged") || state("reading") ||
            !call("demoTick", {7}) || !state("reading") || !state("historyOpen") ||
            !call("demoTick", {11}) || !state("quiet") || state("engaged") ||
            !call("demoTick", {8}) || state("quiet") || state("demoTime") != 1 ||
            !call("demoTick", {29}) || !state("historyOpen")) return false;
        QKeyEvent interrupt(QEvent::KeyPress, Qt::Key_Space, Qt::NoModifier);
        QCoreApplication::sendEvent(window, &interrupt);
        if (state("showingDemo") || state("engaged") || state("activeTab") != 2 ||
            state("topicIndex") != 1 || state("historyOpen") || state("arrangement") != 2 ||
            input->property("text").toString() != "draft") return false;
        qInfo() << "Screen tour, loop, interruption and draft restoration verified";
    }
    qInfo() << "Plasma icons, lighting, layouts, 12 previews, sample chat, history and drafts verified";
    return true;
}
