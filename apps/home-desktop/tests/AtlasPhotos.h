#pragma once
// Only built into a pinned, disposable trial. Use the real Qt scene and owner.
#include <cmath>
#include <QEventLoop>
#include <QElapsedTimer>
#include <QSet>
#include <QKeyEvent>
#include <QQmlApplicationEngine>
#include <QQuickWindow>
#include <QQuickItem>
#include <QTimer>

inline int checkAtlasPhotos(QQmlApplicationEngine &engine,QQuickWindow *window) {
    const auto spin=[](int ms) {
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
    const auto capture=[&](QString name) {
        if (QCoreApplication::arguments().contains("--atlas-grabs"))
            window->grabWindow().save(name+".png");
    };
    window->show();
    window->raise();
    window->requestActivate();
    spin(1700);
    auto view=engine.newQObject(window);
    view.property("openFiles").callWithInstance(view,{QString()});
    spin(800);
    auto *manager=window->findChild<QObject *>("fileManager");
    if (!manager) return 171;
    auto files=engine.newQObject(manager);
    const auto rows=files.property("rows");
    QString camera,photo,next;
    for (int i=0;i<rows.property("length").toInt();i++) {
        const auto row=rows.property(i);
        const auto title=row.property("title").toString();
        if (title=="Camera") camera=row.property("id").toString();
        if (title=="Photo 0438.png") next=row.property("id").toString();
        if (title=="Photo 0437.png") photo=row.property("id").toString();
    }
    if (camera.isEmpty() || photo.isEmpty() || next.isEmpty()) return 172;
    files.property("openDestination").callWithInstance(files,{camera});
    spin(600);
    auto *shelf=manager->findChild<QQuickItem *>("filesShelf");
    if (!shelf || files.property("items").property("length").toInt()!=2000) return 173;
    auto grid=engine.newQObject(shelf);
    auto offset=[&](){
        auto *tile=shelf->property("currentItem").value<QQuickItem *>();
        return tile?tile->mapToItem(shelf,QPointF()).y():-1000.;
    };
    const auto rowAt=[&](int slot) {
        return files.property("rows").property(files.property("items").property(slot).toInt());
    };
    const auto mutate=[&](QString op,int index,QJSValue value) {
        const auto rev=files.property("revision").toString();
        files.property("apply").callWithInstance(files,{op,index,value,files.property("chosen")});
        for (int i=0;i<100 && files.property("busy").toBool();i++) spin(50);
        spin(750);
        return files.property("revision").toString()!=rev;
    };
    // Walk the rail without opening twenty separate visits. Re-deliver
    // one old reply and an error at the Qt boundary after selection changes.
    view.property("openMap").callWithInstance(view,{false,camera});
    spin(850);
    auto *atlas=window->findChild<QObject *>("homeMap");
    if (!atlas) return 192;
    auto map=engine.newQObject(atlas);
    auto *rail=atlas->findChild<QQuickItem *>("mapNeighbors");
    if (!rail || map.property("currentId").toString()!=camera) return 193;
    map.property("switchView").callWithInstance(map,{0});
    spin(400);
    rail->forceActiveFocus(Qt::TabFocusReason);
    rail->setProperty("currentIndex",0);
    QSet<QString> seen;
    QJSValue earlier;
    auto nav=map.property("navigation");
    const auto route=nav.property("route").toString();
    for (int i=0;i<20;i++) {
        key(Qt::Key_Down);
        const auto expected=map.property("previewId").toString();
        if (expected.isEmpty() || seen.contains(expected) || expected==camera) return 194;
        seen.insert(expected);
        const auto deliver=[&](QJSValue data) {
            return !nav.property("previewResult").callWithInstance(nav,{data}).isError();
        };
        if (i==1) {
            auto stale=engine.newObject();
            stale.setProperty("requestId",1);
            if (!deliver(stale) || map.property("previewFailed").toBool()) return 195;
        }
        QElapsedTimer wait;
        wait.start();
        while (map.property("detail").property("id").toString()!=expected && wait.elapsed()<3000) spin(15);
        if (i==0) {
            earlier=engine.newObject();
            earlier.setProperty("revision",map.property("revision"));
            earlier.setProperty("detail",map.property("detail"));
            earlier.setProperty("requestId",1);
        }
        if (i==1 && !deliver(earlier)) return 196;
        const auto detail=map.property("detail");
        if (detail.property("id").toString()!=expected ||
            !detail.property("image").toString().startsWith("data:image/png;base64,") ||
            map.property("currentId").toString()!=camera || nav.property("route").toString()!=route ||
            map.property("backTrail").property("length").toInt()!=0) return 197;
    }
    qInfo()<<"Inspected"<<seen.size()<<"photos with no new visits";
    capture("Twenty");
    map.property("switchView").callWithInstance(map,{3});
    map.property("step").callWithInstance(map,{-1});
    spin(650);
    if (view.property("mapOpen").toBool()) return 198;
    for (int pass=0;pass<4;pass++) {
        const bool tagged=pass==1, insert=pass==2, remove=pass==3;
        if (tagged || insert) {
            auto *field=manager->findChild<QObject *>("filesSearch");
            if (!field) return 174;
            field->setProperty("text",tagged?"#vacation":"");
            if (insert) files.setProperty("sortByName",true);
            spin(550);
        }
        shelf->forceActiveFocus(Qt::TabFocusReason);
        const int at=remove?446:436;
        if (rowAt(at).property("id").toString()!=photo) return 187;
        shelf->setProperty("currentIndex",at);
        grid.property("positionViewAtIndex").callWithInstance(grid,{at,1});
        spin(350);
        const auto y=offset();
        if (y<0 || y>=shelf->height()) return 175;
        if (pass<2) capture(tagged?"Vacation":"Camera");
        if (!tagged) key(Qt::Key_B);
        else {
            key(Qt::Key_Menu);
            spin(400);
            if (!files.property("dialogReady").toBool() ||
                !files.property("actions").callWithInstance(files).toVariant().toList().contains("Show in Atlas")) return 176;
            files.property("action").callWithInstance(files,{"Show in Atlas"});
        }
        spin(700);
        if (!view.property("mapOpen").toBool()) return 177;
        if (map.property("currentId").toString()!=photo) return 178;
        map.property("switchView").callWithInstance(map,{0});
        spin(450);
        const auto detail=map.property("detail");
        if (detail.property("id").toString()!=photo ||
            !detail.property("image").toString().startsWith("data:image/png;base64,")) return 179;
        capture("Photo437");
        map.property("switchView").callWithInstance(map,{3});
        spin(450);
        const auto title=[&]() { return map.property("selected").property("title").toString(); };
        const auto follow=[&](QString name) {
            const auto results=map.property("results");
            for (int i=0;i<results.property("length").toInt();i++) {
                if (results.property(i).property("title").toString()!=name) continue;
                map.property("activate").callWithInstance(map,{results.property(i)});
                spin(650);
                return title()==name;
            }
            return false;
        };
        if (!follow("Mira")) return 180;
        capture("Person");
        if (!follow("Planning the trip")) return 181;
        capture("Conversation");
        const auto back=[&]() {
            auto *button=atlas->findChild<QQuickItem *>("atlasBack");
            if (!button || !button->isVisible() || !button->isEnabled()) return false;
            engine.newQObject(button).property("click").callWithInstance(engine.newQObject(button));
            spin(650);
            return true;
        };
        // Exercise real owner writes while the original grid is covered.
        if (insert) {
            auto ids=engine.newArray(10);
            for (int i=0;i<10;i++) ids.setProperty(i,rowAt(i).property("id"));
            auto request=engine.newObject();
            request.setProperty("op","duplicate");
            request.setProperty("ids",ids);
            request.setProperty("to",camera);
            if (!mutate("batch",files.property("folder").toInt(),request) ||
                files.property("items").property("length").toInt()!=2010) return 188;
        }
        if (!back() || title()!="Mira") return 182;
        if (!back() || map.property("currentId").toString()!=photo) return 183;
        if (remove && (!mutate("trash",files.property("items").property(at).toInt(),QJSValue::NullValue) ||
                       files.property("items").property("length").toInt()!=2009)) return 189;
        if (!back() || view.property("mapOpen").toBool() || !view.property("filesOpen").toBool()) return 184;
        const int expected=insert?at+10:at;
        qInfo()<<"Return pass"<<pass<<"row"<<shelf->property("currentIndex")
               <<"offset"<<y<<offset()<<"focused"<<shelf->hasActiveFocus();
        if (!shelf->hasActiveFocus() || shelf->property("currentIndex").toInt()!=expected ||
            rowAt(expected).property("id").toString()!=(remove?next:photo) ||
            std::abs(offset()-y)>1 || files.property("searching").toBool()!=tagged) return 185;
        capture(remove?"AfterRemoval":insert?"AfterInsert":tagged?"ReturnToVacation":"ReturnToCamera");
        const int columns=grid.property("layoutGrid").property("columns").toInt();
        key(Qt::Key_Down);
        if (columns<=0 || shelf->property("currentIndex").toInt()!=expected+columns) return 186;
    }
    // Undo Trash and the ten copies so the live folder can be exercised again.
    for (int i=0;i<2;i++)
        if (!mutate("undo",files.property("folder").toInt(),QJSValue::NullValue)) return 190;
    if (files.property("items").property("length").toInt()!=2000 ||
        rowAt(436).property("id").toString()!=photo) return 191;
    return 0;
}
