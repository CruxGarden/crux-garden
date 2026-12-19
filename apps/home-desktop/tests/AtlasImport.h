#pragma once
// Compiled only for an explicitly pinned, isolated trial. Exercise the real
// display clock and service. Image capture is outside the measured intervals.
#include <algorithm>
#include <cmath>
#include <QElapsedTimer>
#include <QEventLoop>
#include <QMutex>
#include <QKeyEvent>
#include <QQuickItem>
#include <QQuickWindow>
#include <QQmlApplicationEngine>
#include <QTimer>

inline int checkAtlasImport(QQmlApplicationEngine &engine, QQuickWindow *window) {
    auto spin=[](int ms) {
        QEventLoop loop;
        QTimer::singleShot(ms,&loop,&QEventLoop::quit);
        loop.exec();
    };
    const auto key=[&](int code) {
        for (auto type : {QEvent::KeyPress,QEvent::KeyRelease}) {
            QKeyEvent event(type,code,Qt::NoModifier);
            QCoreApplication::sendEvent(window,&event);
        }
    };
    window->show();
    window->raise();
    window->requestActivate();
    spin(1800);
    auto view=engine.newQObject(window);
    QElapsedTimer timer;
    timer.start();
    // A cold owner may still be opening the large fixture after first paint.
    while (!view.property("mapOpen").toBool() && timer.elapsed()<10000) {
        view.property("openMap").callWithInstance(view);
        if (!view.property("mapOpen").toBool()) spin(50);
    }
    // Preserve the regular deadline. A diagnostic run can still measure
    // interaction if the service eventually responds to the original hello.
    if (!view.property("mapOpen").toBool() &&
        QCoreApplication::arguments().contains("--atlas-after-startup")) {
        qWarning()<<"Atlas missed initial open deadline";
        while (!view.property("mapOpen").toBool() && timer.elapsed()<90000) {
            spin(100);
            view.property("openMap").callWithInstance(view);
        }
        qInfo()<<"Atlas delayed open requested ms"<<timer.elapsed();
        timer.restart();
    }
    auto *item=window->findChild<QObject *>("homeMap");
    if (!item) return 110;
    auto map=engine.newQObject(item);
    auto waitForPage=[&]() {
        while (!item->property("available").toBool() && timer.elapsed()<10000) spin(4);
        return item->property("available").toBool();
    };
    if (!waitForPage()) return 111;
    const int count=map.property("branchPage").property("count").toInt();
    qInfo()<<"Atlas open ms"<<timer.elapsed()<<"identities"<<count
           <<"pixels"<<window->size()*window->devicePixelRatio();
    int copies=1;
    for (const auto &arg : QCoreApplication::arguments()) {
        if (!arg.startsWith("--atlas-files=")) continue;
        const int files=arg.section('=',1).toInt();
        if (files<100000 || files%100000 || files>1600000) return 112;
        copies=files/100000;
    }
    if (count!=13+101023*copies) return 112;
    auto visit=[&](QString title) {
        const auto rows=map.property("rows");
        for(int i=0;i<rows.property("length").toInt();++i) {
            if (rows.property(i).property("title").toString()!=title) continue;
            timer.restart();
            map.property("inspect").callWithInstance(map,{i});
            if (!waitForPage()) return false;
            qInfo()<<title<<"ms"<<timer.elapsed()<<"loaded"<<map.property("rows").property("length").toInt();
            spin(680);
            return map.property("selected").property("title").toString()==title;
        }
        return false;
    };
    spin(600);
    if(!visit("Library") || !visit("Expeditions")) return 113;
    auto capture=[&](QString name) {
        if (QCoreApplication::arguments().contains("--atlas-grabs"))
            window->grabWindow().save(name+".png");
    };
    capture("Atlas");
    QElapsedTimer clock;
    clock.start();
    QVector<double> swaps;
    QMutex mutex;
    QObject listener;
    QObject::connect(window,&QQuickWindow::frameSwapped,&listener,[&]{
        QMutexLocker guard(&mutex);
        swaps.push_back(clock.nsecsElapsed()/1.e6);
    },Qt::DirectConnection);
    auto reset=[&] { QMutexLocker guard(&mutex); swaps.clear(); };
    auto report=[&](const char *label) {
        QMutexLocker guard(&mutex);
        if (swaps.size()<2) return false;
        QVector<double> gaps;
        for (int i=1;i<swaps.size();++i) gaps.push_back(swaps[i]-swaps[i-1]);
        std::sort(gaps.begin(),gaps.end());
        qInfo()<<label<<"FPS"<<gaps.size()*1000./(swaps.last()-swaps.first())
               <<"p95"<<gaps[int(.95*gaps.size())]<<"p99"<<gaps[int(.99*gaps.size())]
               <<"max"<<gaps.last()<<"over 16.67"
               <<std::count_if(gaps.begin(),gaps.end(),[](double x){return x>1000./60;})<<"of"<<gaps.size();
        return true;
    };
    reset();
    for (int i=0;i<2;i++) {
        if (!visit("Field recordings 2017") || !visit("Aurora") ||
            !visit("Field recordings 2017") || !visit("Expeditions")) return 114;
    }
    if (!report("Branch changes")) return 115;
    for (int dimensions : {3,2}) {
        map.property("switchView").callWithInstance(map,{dimensions});
        spin(700);
        capture(dimensions==3 ? "Orbit" : "Flat");
        QElapsedTimer motion;
        motion.start();
        bool dragging=false;
        int ticks=0;
        auto drive=QObject::connect(window,&QQuickWindow::afterAnimating,&listener,[&] {
            const auto seconds=motion.elapsed()/1000.;
            if (dimensions==3) map.setProperty("yaw",seconds*.65);
            else map.setProperty("panX",75*std::sin(seconds*1.5));
            map.setProperty("zoom",1.4+.4*std::sin(2*seconds));
            if (seconds>1 && seconds<5.5) {
                map.property("dragNode").callWithInstance(map,{0,.55*std::cos(seconds*1.4),.45*std::sin(seconds*1.4)});
                dragging=true;
            } else if (dragging) {
                map.property("releaseNode").callWithInstance(map);
                dragging=false;
            }
            ++ticks;
        });
        reset();
        spin(7100);
        QObject::disconnect(drive);
        qInfo()<<"Interaction updates"<<ticks;
        if (!ticks || !report(dimensions==3 ? "3D" : "2D")) return 116;
    }
    auto *search=window->findChild<QObject *>("mapSearch");
    if (!search) return 117;
    if (QCoreApplication::arguments().contains("--atlas-tags")) {
        const auto origin=map.property("currentId").toString();
        const auto originalZoom=map.property("zoom").toNumber();
        search->setProperty("text","#");
        spin(550);
        if (!map.property("results").property("length").toInt()) return 125;
        capture("Tags");
        map.property("selectResult").callWithInstance(map,{map.property("results").property(0)});
        spin(550);
        if (!map.property("results").property("length").toInt() ||
            !search->property("text").toString().startsWith('#') ||
            search->property("text").toString().size()<2) return 126;
        const auto topic=map.property("rows");
        if (!map.property("inTopic").toBool() || topic.property("length").toInt()!=5 ||
            map.property("currentId").toString()!="#field-notes") return 127;
        for (int i=1; i<=4; ++i) {
            if (topic.property(i).property("parent").toInt()!=0 ||
                topic.property(i).property("id").toString()!=map.property("results").property(i-1).property("id").toString()) return 128;
        }
        spin(650);
        capture("Topic");
        map.property("switchView").callWithInstance(map,{3});
        spin(900);
        capture("Topic3D");
        map.property("switchView").callWithInstance(map,{2});
        map.property("openSelection").callWithInstance(map);
        spin(600);
        if (map.property("inTopic").toBool() || map.property("currentId").toString()!=origin ||
            std::abs(map.property("zoom").toNumber()-originalZoom)>.001) return 129;
        search->setProperty("text","#field-notes");
        spin(550);
        const auto member=map.property("rows").property(4).property("id").toString();
        map.property("choose").callWithInstance(map,{4});
        timer.restart();
        if (!waitForPage() || map.property("currentId").toString()!=member ||
            map.property("inTopic").toBool()) return 130;
        map.property("step").callWithInstance(map,{-1});
        spin(700);
        if (!map.property("inTopic").toBool() || map.property("currentId").toString()!="#field-notes" ||
            map.property("rows").property(4).property("id").toString()!=member) return 136;
        map.property("step").callWithInstance(map,{1});
        spin(600);
        if (map.property("currentId").toString()!=member || map.property("inTopic").toBool()) return 137;
    }
    for (auto term : {QStringLiteral("First light"),QStringLiteral("Specimen 9999")}) {
        timer.restart();
        search->setProperty("text",term);
        while (map.property("hits").property("query").toString()!=term && timer.elapsed()<5000) spin(4);
        const auto hits=map.property("hits");
        const int total=hits.property("total").toInt();
        qInfo()<<term<<"including debounce ms"<<timer.elapsed()<<"matches"<<total;
        if (hits.property("query").toString()!=term || total!=(term.startsWith("First")?9000*copies:1)) return 118;
        spin(500);
        if (total>1) {
            capture("Search");
            map.property("turnPage").callWithInstance(map,{1});
            spin(500);
            // Return to a scrolled row, not just the correct page of results.
            auto *rail=item->findChild<QQuickItem *>("mapNeighbors");
            if (!rail || map.property("paging").property("start").toInt()!=24) return 138;
            rail->forceActiveFocus(Qt::TabFocusReason);
            rail->setProperty("currentIndex",16);
            auto list=engine.newQObject(rail);
            list.property("positionViewAtIndex").callWithInstance(list,{16,1}); // ListView.Center
            map.property("moveCamera").callWithInstance(map,{31,-14});
            map.property("zoomAt").callWithInstance(map,{1.25});
            spin(400);
            const auto offset=[&] {
                auto *row=rail->property("currentItem").value<QQuickItem *>();
                return row ? row->mapToItem(rail,QPointF()).y() : -1000.;
            };
            const auto y=offset();
            const auto zoom=map.property("zoom").toNumber(), pan=map.property("panX").toNumber();
            const auto entry=map.property("results").property(16).property("id").toString();
            if (entry.isEmpty() || y<0 || y>=rail->height()) return 147;
            key(Qt::Key_Return);
            spin(600);
            if (map.property("currentId").toString()!=entry) return 139;
            // Simulate an obsolete offset. The real service must seek the
            // focused ID again rather than trusting the original page.
            auto trail=map.property("backTrail");
            auto visitState=trail.property(trail.property("length").toInt()-1);
            if (visitState.property("anchor").toString()!=entry || visitState.property("result").toInt()!=24) return 151;
            visitState.setProperty("result",0);
            map.property("step").callWithInstance(map,{-1});
            spin(700);
            qInfo()<<"Atlas return row"<<rail->property("currentIndex")<<"offset"<<y<<offset()
                   <<"zoom"<<zoom<<map.property("zoom").toNumber()<<"pan"<<pan<<map.property("panX").toNumber();
            if (map.property("paging").property("start").toInt()!=24 ||
                map.property("results").property(16).property("id").toString()!=entry ||
                !rail->hasActiveFocus() || rail->property("currentIndex").toInt()!=16 ||
                std::abs(offset()-y)>1 || std::abs(map.property("zoom").toNumber()-zoom)>.001 ||
                std::abs(map.property("panX").toNumber()-pan)>.1) return 140;
            capture("AtlasReturn");
            key(Qt::Key_Down);
            if (rail->property("currentIndex").toInt()!=17) return 148;
            map.property("step").callWithInstance(map,{1});
            spin(500);
            if (map.property("currentId").toString()!=entry) return 149;
            map.property("step").callWithInstance(map,{-1});
            spin(700);
            if (rail->property("currentIndex").toInt()!=17 || !rail->hasActiveFocus()) return 150;
        }
    }
    map.property("selectResult").callWithInstance(map,{map.property("results").property(0)});
    timer.restart();
    if (!waitForPage() || !visit("Research library 2026")) return 119;
    if (map.property("paging").property("total").toInt()!=10000) return 120;
    capture("Wide");
    map.property("turnPage").callWithInstance(map,{1});
    spin(500);
    if (map.property("paging").property("start").toInt()!=24) return 121;
    const auto wide=map.property("selected").property("id");
    view.setProperty("mapOpen",false);
    view.property("openFiles").callWithInstance(view,{QString()});
    spin(600);
    QObject *manager=nullptr;
    for(auto *candidate : window->findChildren<QObject *>("fileManager"))
        if (candidate->property("page").isValid() && !candidate->property("page").isNull()) manager=candidate;
    if(!manager) return 122;
    auto files=engine.newQObject(manager);
    files.property("openDestination").callWithInstance(files,{wide});
    spin(1200);
    if (files.property("page").property("total").toInt()!=10000) return 123;
    files.property("loadPage").callWithInstance(files,{wide,9984});
    spin(700);
    if (files.property("items").property("length").toInt()!=16) return 124;
    capture("Files");
    files.property("up").callWithInstance(files);
    spin(600);
    if (files.property("host").property("currentId").toString()==wide.toString()) return 131;
    files.property("stepPage").callWithInstance(files,{-1});
    spin(600);
    if (files.property("host").property("currentId").toString()!=wide.toString() ||
        files.property("page").property("start").toInt()!=9984) return 132;
    auto *field=manager->findChild<QObject *>("filesSearch");
    if (!field) return 133;
    field->setProperty("text","type:csv");
    timer.restart();
    while(files.property("page").property("total").toInt()!=25000*copies && timer.elapsed()<5000) spin(10);
    if (files.property("page").property("total").toInt()!=25000*copies) return 134;
    files.property("loadPage").callWithInstance(files,{wide,96});
    spin(600);
    auto *shelf=manager->findChild<QQuickItem *>("filesShelf");
    if (!shelf) return 152;
    auto grid=engine.newQObject(shelf);
    shelf->forceActiveFocus(Qt::TabFocusReason);
    shelf->setProperty("currentIndex",43);
    grid.property("positionViewAtIndex").callWithInstance(grid,{43,1});
    spin(300);
    auto fileOffset=[&] {
        auto *row=shelf->property("currentItem").value<QQuickItem *>();
        return row ? row->mapToItem(shelf,QPointF()).y() : -1000.;
    };
    const auto fileY=fileOffset();
    if (fileY<0 || fileY>=shelf->height()) return 153;
    auto fileMatch=files.property("page").property("ids").property(43).toString();
    if (fileMatch.isEmpty()) return 141;
    key(Qt::Key_Return);
    spin(600);
    if (files.property("host").property("currentId").toString()!=fileMatch ||
        !field->property("text").toString().isEmpty()) return 143;
    auto previous=files.property("visits").property(files.property("location").toInt()-1);
    if (previous.property("start").toInt()!=96) return 154;
    previous.setProperty("start",0);
    files.property("back").callWithInstance(files);
    spin(700);
    qInfo()<<"Files return row"<<shelf->property("currentIndex")<<"offset"<<fileY<<fileOffset();
    if (!shelf->hasActiveFocus() || shelf->property("currentIndex").toInt()!=43 ||
        std::abs(fileOffset()-fileY)>1) return 155;
    if (field->property("text").toString()!="type:csv" ||
        files.property("page").property("start").toInt()!=96 ||
        files.property("page").property("ids").property(43).toString()!=fileMatch) return 142;
    capture("FilesReturn");
    const auto nextKey=grid.property("layoutGrid").property("columns").toInt();
    key(Qt::Key_Down);
    if (nextKey<=0 || shelf->property("currentIndex").toInt()!=43+nextKey) return 156;
    key(Qt::Key_Up);
    if (shelf->property("currentIndex").toInt()!=43) return 157;
    const auto beforeAtlas=fileOffset();
    key(Qt::Key_B);
    spin(800);
    if (!view.property("mapOpen").toBool() || map.property("currentId").toString()!=fileMatch) return 158;
    map.property("step").callWithInstance(map,{-1});
    spin(850);
    if (view.property("mapOpen").toBool() || !shelf->hasActiveFocus() ||
        field->property("text").toString()!="type:csv" ||
        files.property("page").property("ids").property(43).toString()!=fileMatch ||
        shelf->property("currentIndex").toInt()!=43 || std::abs(fileOffset()-beforeAtlas)>1) return 159;
    key(Qt::Key_Down);
    if (shelf->property("currentIndex").toInt()!=43+nextKey) return 160;
    qInfo()<<"Atlas and Files restored topic, result pages and stable identities";
    if (QCoreApplication::arguments().contains("--atlas-tags")) {
        field->setProperty("text","type:md #field-notes text:garden");
        timer.restart();
        while(files.property("page").property("total").toInt()!=1 && timer.elapsed()<5000) spin(10);
        if (files.property("page").property("total").toInt()!=1 ||
            files.property("items").property("length").toInt()!=1) return 135;
        spin(500);
        capture("Filtered");
    }
    return 0;
}
