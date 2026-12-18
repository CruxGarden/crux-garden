#pragma once

#include <QElapsedTimer>
#include <QThread>
#include "GardenNavigation.h"

// Exercise the installed scene and its real child with a temporary profile.
// Advance the same transition clock even on headless builders without vsync.
static int checkHomeNavigation(QQmlApplicationEngine &engine, QQuickWindow *window,
                               GardenNavigation &nav, FileSession &files) {
    auto view = engine.newQObject(window);
    auto call = [&](const char *name, QJSValueList args = {}) {
        auto value = view.property(name).callWithInstance(view, args);
        if (value.isError()) qWarning() << value.toString();
        return !value.isError();
    };
    QElapsedTimer deadline;
    deadline.start();
    const auto wait = [&](auto ready) {
        while (deadline.elapsed() < 30000) {
            QCoreApplication::processEvents();
            if (!nav.error().isEmpty() || !call("tick", {1.0/30})) break;
            if (!nav.busy() && ready()) return true;
            QThread::msleep(5);
        }
        qWarning() << "Navigation check failed" << nav.error() << nav.route();
        return false;
    };
    const auto settled = [&](int tab) {
        return wait([&] {
            return view.property("shownTab").toInt()==tab &&
                   view.property("tabVisibility").toNumber()==1;
        });
    };
    if (!settled(0) || !call("showSection",{1}) || !settled(1) || nav.count()) return 51;
    nav.change(false,"Observatory");
    if (!settled(1) || !nav.page()["breadcrumb"].toString().endsWith("Observatory")) return 52;
    const auto garden = nav.page()["garden"].toMap()["id"].toString();
    if (!files.send({{"op","create"},{"id",garden},{"revision",nav.page()["revision"]},
                     {"value",QVariantMap{{"garden",false},{"title","First light"},
                                          {"description","Morning in the Garden"}}}}) ||
        !wait([&]{ return nav.count()==1; })) return 53;
    if (!call("activateHome") || !settled(1) ||
        nav.page()["teaser"].toString()!="Morning in the Garden") return 54;
    const auto note = nav.page()["cruxId"].toString();
    if (!call("backHome") || !settled(1) || nav.count()!=1 || !nav.canForward()) return 55;
    if (QCoreApplication::arguments().contains("--screenshots"))
        window->grabWindow().save("Library.png");
    nav.forward();
    if (!settled(1) || nav.page()["cruxId"].toString()!=note || !call("openMap")) return 56;
    auto *atlas=window->findChild<QObject *>("homeMap");
    if (!atlas || !wait([&]{return atlas->property("currentId").toString()==note;})) return 58;
    auto map=engine.newQObject(atlas);
    const auto choose=[&](const QString &id) {
        map.property("browse").callWithInstance(map,{id});
        return wait([&]{return atlas->property("available").toBool() && atlas->property("currentId").toString()==id;});
    };
    const auto ids=nav.destinations()["ids"].toMap();
    if (!choose(ids["home"].toString())) return 59;
    if (QCoreApplication::arguments().contains("--screenshots")) {
        for(int i=0;i<80;i++) { QCoreApplication::processEvents(); QThread::msleep(10); }
        window->grabWindow().save("Map.png");
    }
    QStringList members;
    for (const auto &entry : map.property("neighbors").toVariant().toList()) {
        const auto row=entry.toMap();
        if (row["group"]=="Gardens") members << row["title"].toString();
    }
    members.sort();
    if (!choose(ids["apps"].toString())) return 60;
    map.property("openSelection").callWithInstance(map);
    if (!settled(2)) return 62;
    const auto section=nav.page()["role"].toString();
    if (!call("backHome") || !settled(1) ||
        nav.page()["cruxId"].toString()!=note || !call("openDestination")) return 61;
    if (!wait([&]{
        auto pane=window->findChild<QObject *>("homeFiles");
        return pane && pane->property("expanded").toBool() &&
               pane->property("currentId").toString()==note;
    })) return 57;
    QJsonObject observed{{"map",QJsonArray::fromStringList(members)},
        {"return",QJsonArray{section,nav.page()["item"].toMap()["title"].toString(),
        window->findChild<QObject *>("homeFiles")->property("currentId").toString()==note}}};
    auto *pane=window->findChild<QObject *>("homeFiles");
    if(!pane) return 63;
    auto *manager=pane->findChild<QObject *>("fileManager");
    auto *search=pane->findChild<QObject *>("filesSearch");
    auto *query=atlas->findChild<QObject *>("mapSearch");
    if(!manager || !search || !query) return 63;
    auto ui=engine.newQObject(manager), filesView=engine.newQObject(pane);
    auto idle=[&]{return !manager->property("busy").toBool() && !manager->property("externalChange").toBool();};
    if(!wait(idle)) return 64;
    filesView.property("showCrux").callWithInstance(filesView,{false});
    search->setProperty("text","MORNING");
    const auto found=ui.property("items");
    const int index=found.property(0).toInt();
    if (found.property("length").toInt()!=1 || ui.property("rows").property(index).property("id").toString()!=note) return 65;
    ui.property("visit").callWithInstance(ui,{index});
    auto mutate=[&](const char *op, QJSValue value) {
        const auto before=ui.property("revision").toString();
        ui.property("apply").callWithInstance(ui,{op,index,value,-1});
        return wait([&]{return idle() && ui.property("revision").toString()!=before;}) &&
               ui.property("notice").toString().isEmpty();
    };
    if(!mutate("move",0) || !ui.property("canUndo").toBool()) return 66;
    const auto parentId=[&]{
        const auto rows=ui.property("rows");
        return rows.property(rows.property(index).property("parent").toInt()).property("id").toString();
    };
    const bool moved=parentId()==ids["library"].toString();
    if(!moved || !mutate("undo",QJSValue::NullValue) || parentId()!=garden) return 67;
    const bool returned=parentId()==garden;
    if(!mutate("trash",QJSValue::NullValue)) return 68;
    search->setProperty("text","morning");
    const bool hidden=ui.property("items").property("length").toInt()==0;
    if(!hidden || !mutate("undo",QJSValue::NullValue)) return 69;
    ui.property("visit").callWithInstance(ui,{index});
    filesView.property("revealInGarden").callWithInstance(filesView);
    if(!settled(1) || view.property("filesOpen").toBool() || nav.page()["cruxId"].toString()!=note) return 70;
    if(!call("openMap",{true}) || !wait([&]{return atlas->property("available").toBool();})) return 71;
    query->setProperty("text","FIRST LIGHT");
    const auto matches=map.property("results");
    if(matches.property("length").toInt()!=1) return 72;
    map.property("inspect").callWithInstance(map,{matches.property(0).property("index")});
    if(atlas->property("currentId").toString()!=note) return 73;
    if (QCoreApplication::arguments().contains("--screenshots")) {
        for(int i=0;i<50;i++) { QCoreApplication::processEvents(); QThread::msleep(10); }
        window->grabWindow().save("Found.png");
    }
    map.property("dismissed").callWithInstance(map);
    if(!call("showSection",{2}) || !settled(2) || !call("visitView",{"photos"}) ||
        !wait([&]{return view.property("filesOpen").toBool() && idle();})) return 74;
    const auto collection=ui.property("collection").property("role").toString();
    if(collection!="photos") return 75;
    observed.insert("find",found.property("length").toInt());
    observed.insert("placement",QJsonArray{moved,returned});
    observed.insert("recovery",QJsonArray{hidden,ui.property("rows").property(index).property("id").toString()==note && parentId()==garden});
    observed.insert("collection",QJsonArray{nav.page()["role"].toString(),collection});
    std::puts(QJsonDocument(observed).toJson(QJsonDocument::Compact).constData());
    return 0;
}
