#pragma once
// Only built into a pinned, disposable trial. Use the real Qt scene and owner.
#include <cmath>
#include "AtlasFrames.h"
#include <QClipboard>
#include <QElapsedTimer>
#include <QEventLoop>
#include <QTimer>
#include <QUuid>
#include <QSet>
#include <QSignalSpy>
#include <QtTest/QTest>
#include <QQmlApplicationEngine>
#include <QQuickWindow>
#include <QQuickItem>


inline int checkAtlasPhotos(QQmlApplicationEngine &engine,QQuickWindow *window) {
    const auto spin=[](int ms) { QTest::qWait(ms); };
    const auto key=[&](Qt::Key code,Qt::KeyboardModifiers mods=Qt::NoModifier) {
        QTest::keyClick(window,code,mods);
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
    if (QCoreApplication::arguments().contains("--ai-off") &&
        (files.property("gyroAccess").toString()!="off" || files.property("gyroLimit").toString()!="off")) return 170;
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
    if (QCoreApplication::arguments().contains("--atlas-photo-frames")) {
        auto graph=files.property("host");
        if (graph.property("graphReveal").toNumber()<.99) return 228;
        graph.setProperty("orbit",true);
        spin(800);
        AtlasFrames frames(window);
        QElapsedTimer motion;
        motion.start();
        QEventLoop loop;
        QObject::connect(window,&QQuickWindow::afterAnimating,&loop,[&] {
            graph.setProperty("yaw",motion.elapsed()*.00065);
            if (motion.elapsed()>=5000) loop.quit();
        });
        QTimer::singleShot(6500,&loop,&QEventLoop::quit);
        loop.exec();
        qInfo()<<"Camera Files pixels"<<window->size()*window->devicePixelRatio()
               <<"rows"<<files.property("items").property("length").toInt()
               <<"visible nodes"<<graph.property("mapIds").property("length").toInt();
        return frames.report("Files 3D")?0:229;
    }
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
    if (QCoreApplication::arguments().contains("--files-views")) {
        window->resize(1520,880);
        files.property("setMode").callWithInstance(files,{0});
        spin(800);
        shelf->forceActiveFocus(Qt::TabFocusReason);
        shelf->setProperty("currentIndex",436);
        grid.property("positionViewAtIndex").callWithInstance(grid,{436,1});
        spin(350);
        const auto oldY=offset();
        const int depth=files.property("host").property("cursor").toInt();
        auto *places=manager->findChild<QQuickItem *>("filesPlaces");
        const bool still=QCoreApplication::arguments().contains("--reduce-motion");
        if (!places || (still && !files.property("host").property("immediate").toBool())) return 185;
        bool ok=oldY>=0 && oldY<shelf->height();
        for (const auto &mode : {QString("List"),QString("Gallery"),QString("Columns"),QString("Grid")}) {
            const auto name="filesView"+mode;
            QQuickItem *button=nullptr;
            // Repeater delegates have visual parents, not necessarily QObject parents.
            const auto findButton=[&](auto &&walk,QQuickItem *item)->void {
                if (item->objectName()==name) button=item;
                else for (auto *child:item->childItems()) walk(walk,child);
            };
            findButton(findButton,qobject_cast<QQuickItem *>(manager));
            if (!button || !button->isVisible() || !button->isEnabled()) return 185;
            QTest::mouseClick(window,Qt::LeftButton,Qt::NoModifier,button->mapToScene(button->boundingRect().center()).toPoint());
            for (int i=0;i<100 && files.property("busy").toBool();i++) spin(50);
            if (still && !qFuzzyCompare(shelf->opacity(),1.0)) return 185;
            spin(600);
            if (places->property("populated").toBool()!=(mode=="Columns")) return 185;
            const auto index=shelf->property("currentIndex").toInt();
            const auto y=offset();
            qInfo()<<"Files view"<<mode<<files.property("mode").toString()<<"index"<<index<<"offset"<<oldY<<y<<"focus"<<shelf->hasActiveFocus();
            capture(mode);
            if (files.property("mode").toString()!=mode || index!=436 || rowAt(index).property("id").toString()!=photo ||
                !shelf->hasActiveFocus() || std::abs(y-oldY)>1 ||
                files.property("host").property("cursor").toInt()!=depth) ok=false;
            if (ok && mode=="Columns") {
                auto *card=manager->findChild<QQuickItem *>("filesDetails");
                auto *image=manager->findChild<QQuickItem *>("filesImage");
                if (!card || !card->isVisible() || !image || !image->isVisible()) return 186;
                auto details=engine.newQObject(card);
                const auto original=details.property("preview");
                if (original.property("id").toString()!=photo) return 187;
                key(Qt::Key_Down);
                if (details.property("preview").isObject()) return 188;
                spin(500);
                if (details.property("preview").property("id").toString()!=next) return 189;
                key(Qt::Key_Up);
                spin(450);
                window->resize(760,650);
                spin(500);
                capture("Compact");
                if (card->isVisible() || details.property("preview").isObject() ||
                    shelf->property("currentIndex").toInt()!=436) return 190;
                window->resize(1520,880);
                spin(500);
            }
            if (ok && (mode=="List" || mode=="Columns")) {
                key(Qt::Key_Down);
                if (shelf->property("currentIndex").toInt()!=437 || rowAt(437).property("id").toString()!=next) ok=false;
                key(Qt::Key_Up);
            }
        }
        return ok?0:184;
    }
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
    const auto until=[&](auto ready) {
        QElapsedTimer wait;
        wait.start();
        while (!ready() && wait.elapsed()<5000) spin(15);
        return ready();
    };
    if (QCoreApplication::arguments().contains("--atlas-excerpts")) {
        auto *field=atlas->findChild<QQuickItem *>("mapSearch");
        auto *label=atlas->findChild<QQuickItem *>("atlasExcerptLabel");
        auto *text=atlas->findChild<QQuickItem *>("atlasExcerpt");
        if (!field || !label || !text) return 131;
        field->forceActiveFocus(Qt::TabFocusReason);
        QElapsedTimer timer;
        timer.start();
        field->setProperty("text","Canopy.ts");
        if (!until([&] {
            return map.property("detail").property("title").toString()=="Canopy.ts" &&
                text->isVisible() && label->isVisible();
        })) return 132;
        const auto elapsed=timer.elapsed();
        const auto previous=map.property("detail");
        const auto shown=text->property("text").toString();
        if (shown.size()!=4096 || !shown.startsWith("export const canopy = '<b>Fern</b>';") ||
            !previous.property("truncated").toBool() || previous.property("size").toNumber()<=32*1024*1024) return 133;
        spin(500);
        capture("Excerpt");
        auto late=engine.newObject();
        late.setProperty("requestId",nav.property("inspectCrux").callWithInstance(nav,{previous.property("id"),map.property("revision"),0}));
        if (late.property("requestId").toInt()<=0) return 134;
        late.setProperty("detail",previous);
        late.setProperty("revision",map.property("revision"));
        field->setProperty("text","Opaque.txt");
        const auto metadataOnly=[&] {
            const auto detail=map.property("detail");
            return detail.property("title").toString()=="Opaque.txt" && detail.property("size").toInt()==160*1024 &&
                !detail.property("text").isString() && text->property("text").toString().isEmpty() && !label->isVisible();
        };
        if (!until(metadataOnly)) return 135;
        if (nav.property("previewResult").callWithInstance(nav,{late}).isError()) return 136;
        spin(400);
        if (!metadataOnly()) return 137;
        field->setProperty("text","Wetlands.png");
        if (!until([&] {
            const auto detail=map.property("detail");
            return detail.property("title").toString()=="Wetlands.png" && detail.property("size").toInt()>128*1024 &&
                detail.property("pixelWidth").toInt()==512 && detail.property("pixelHeight").toInt()==384 &&
                detail.property("image").isUndefined() && text->property("text").toString().isEmpty();
        })) return 138;
        spin(500);
        capture("Dimensions");
        qInfo()<<"Atlas large code excerpt, binary metadata, delayed reply and dimensions passed. Query to text ms"<<elapsed;
        return 0;
    }
    if (QCoreApplication::arguments().contains("--graph-controls")) {
        const auto checkCamera=[&](QObject *parent,QJSValue graph,bool isAtlas) {
            auto *button=parent->findChild<QQuickItem *>(isAtlas?"atlasCamera":"filesCamera");
            if (!button || !button->isVisible()) return false;
            const auto shown=[&]{return button->property("showing").toBool();};
            const auto value=[&](const char *name){return graph.property(name).toNumber();};
            const auto selected=graph.property("currentId").toString();
            for (const int dimensions:{3,2}) {
                graph.property("switchView").callWithInstance(graph,{dimensions});
                spin(400);
                auto *origin=dimensions==3 ? (isAtlas ? rail : shelf) : button;
                origin->forceActiveFocus(Qt::TabFocusReason);
                key(dimensions==3 ? Qt::Key_G : Qt::Key_Return);
                if (!until(shown)) return false;
                spin(400);
                capture((isAtlas?QString("Atlas"):QString("Files"))+"Controls"+QString::number(dimensions));
                // Directional focus starts on Fit. Walk the pad with native window events.
                const auto pan=value("panX"), yaw=value("yaw"), zoom=value("zoom");
                key(Qt::Key_Right);
                key(Qt::Key_Select);
                if (value("panX")<=pan || value("yaw")!=yaw) return false;
                key(Qt::Key_Plus);
                if (value("zoom")<=zoom) return false;
                key(Qt::Key_Left);
                key(Qt::Key_Return);
                if (value("zoom")!=1 || value("panX")!=0) return false;
                if (dimensions==3) {
                    key(Qt::Key_Down);
                    key(Qt::Key_Left);
                    key(Qt::Key_Return);
                    key(Qt::Key_Up);
                    key(Qt::Key_Return);
                    if (value("yaw")>=yaw || value("panX")!=0) return false;
                }
                key(dimensions==3 ? Qt::Key_Back : Qt::Key_Escape);
                if (!until([&]{return !shown() && origin->hasActiveFocus();}) ||
                    graph.property("currentId").toString()!=selected) return false;
            }
            return true;
        };
        map.property("switchView").callWithInstance(map,{3});
        spin(450);
        if (!checkCamera(atlas,map,true) || map.property("backTrail").property("length").toInt()!=0 ||
            !view.property("mapOpen").toBool()) return 115;
        auto *field=atlas->findChild<QQuickItem *>("mapSearch");
        if (!field) return 116;
        field->forceActiveFocus(Qt::TabFocusReason);
        const auto zoom=map.property("zoom").toNumber();
        key(Qt::Key_Plus);
        if (map.property("zoom").toNumber()!=zoom || field->property("text").toString()!="+") return 117;
        field->setProperty("text","");
        map.property("dismissed").callWithInstance(map);
        spin(550);
        view.property("openFiles").callWithInstance(view,{QString()});
        spin(650);
        files.property("setMode").callWithInstance(files,{1});
        spin(550);
        if (!checkCamera(manager,files.property("host"),false) || !view.property("filesOpen").toBool()) return 118;
        qInfo()<<"Graph pad, zoom, fit, rotation, focus and dismissal passed in Atlas and Files";
        return 0;
    }
    if (QCoreApplication::arguments().contains("--atlas-folder")) {
        auto *desk=window->findChild<QQuickItem *>("atlasWorkspace");
        auto *search=manager->findChild<QQuickItem *>("filesSearch");
        if (!desk || !search) return 100;
        auto workspace=engine.newQObject(desk);
        const auto click=[](QObject *owner,const char *name) {
            auto *item=owner->findChild<QQuickItem *>(name);
            return item && item->isVisible() && item->isEnabled() && QMetaObject::invokeMethod(item,"click");
        };
        // Leave a filtered Columns shelf underneath Atlas at an unrelated row.
        map.property("dismissed").callWithInstance(map);
        window->resize(1600,920);
        spin(600);
        files.property("setMode").callWithInstance(files,{0});
        spin(500);
        files.property("layout").callWithInstance(files,{"Columns"});
        search->setProperty("text","#vacation");
        spin(500);
        shelf->forceActiveFocus(Qt::TabFocusReason);
        shelf->setProperty("currentIndex",137);
        grid.property("positionViewAtIndex").callWithInstance(grid,{137,1});
        spin(300);
        const auto y=offset();
        const auto original=rowAt(137).property("id").toString();
        key(Qt::Key_B);
        if (!until([&]{return view.property("mapOpen").toBool() && map.property("available").toBool() &&
                map.property("currentId").toString()==original;})) return 101;
        spin(500);
        if (!click(desk,"atlasAddPane")) return 102;
        auto right=workspace.property("currentPane");
        if (!until([&]{return right.property("currentId").toString()==original && right.property("available").toBool();})) return 103;
        const auto byTitle=[&](QString name){
            for (int i=0;i<rows.property("length").toInt();i++)
                if (rows.property(i).property("title").toString()==name) return rows.property(i).property("id").toString();
            return QString();
        };
        const auto conversation=byTitle("Planning the trip");
        if (conversation.isEmpty()) return 104;
        right.property("jump").callWithInstance(right,{conversation});
        if (!until([&]{return right.property("currentId").toString()==conversation && right.property("available").toBool();})) return 105;
        right.property("switchView").callWithInstance(right,{0});
        auto *pane=desk->findChild<QObject *>("secondaryAtlas");
        auto *links=pane ? pane->findChild<QQuickItem *>("mapNeighbors") : nullptr;
        if (!links) return 106;
        links->forceActiveFocus(Qt::TabFocusReason);
        const auto related=right.property("results");
        int attachment=-1;
        for (int i=0;i<related.property("length").toInt();i++)
            if (right.property("rowId").callWithInstance(right,{related.property(i)}).toString()==photo) attachment=i;
        if (attachment<0) return 107;
        right.property("highlight").callWithInstance(right,{related.property(attachment)});
        const auto inspecting=[&]{return view.property("mapOpen").toBool() &&
            right.property("currentId").toString()==conversation && right.property("detail").property("id").toString()==photo &&
            map.property("currentId").toString()==original && workspace.property("activeIndex").toInt()==1;};
        if (!until(inspecting)) return 108;
        const auto rename=[&](QString id,QString name) {
            auto params=engine.newObject();
            params.setProperty("title",name);
            for (int i=0;i<files.property("rows").property("length").toInt();i++)
                if (files.property("rows").property(i).property("id").toString()==id) return mutate("rename",i,params);
            return false;
        };
        const auto replacement=QStringLiteral("Morning at the lake.png");
        for (int pass=0;pass<2;pass++) {
            spin(600);
            capture(pass?"RenamedAttachment":"Attachment");
            if (pass) {
                auto *reveal=pane->findChild<QQuickItem *>("showInFolder");
                key(Qt::Key_Right);
                key(Qt::Key_Right);
                if (!reveal || !reveal->hasActiveFocus()) return 109;
                key(Qt::Key_Select);
            } else if (!click(pane,"showInFolder")) return 109;
            const auto located=[&] {
                const int slot=shelf->property("currentIndex").toInt();
                return !view.property("mapOpen").toBool() && view.property("filesOpen").toBool() &&
                    search->property("text").toString().isEmpty() && shelf->hasActiveFocus() && slot>=0 &&
                    rowAt(slot).property("id").toString()==photo && files.property("host").property("currentId").toString()==camera &&
                    !files.property("host").property("expanded").toBool();
            };
            if (!until(located)) {
                qWarning()<<"Reveal"<<view.property("mapOpen").toBool()<<shelf->hasActiveFocus()<<shelf->property("currentIndex")
                          <<files.property("notice").toString()<<files.property("host").property("currentId").toString()<<photo;
                return 110;
            }
            spin(450);
            capture(pass?"RenamedLocation":"Location");
            if (!pass) {
                if (!rename(photo,replacement) || !rename(next,"Photo 0437.png")) return 111;
                if (!click(manager,"filesBack")) return 112;
            } else {
                if (rowAt(436).property("title").toString()!=replacement || rowAt(437).property("id").toString()!=next ||
                    rowAt(437).property("title").toString()!="Photo 0437.png") return 113;
                // The open attachment belongs to the second pane. Cross the
                // split threshold while in Files and keep both places on Back.
                if (!workspace.property("divided").toBool()) return 126;
                window->resize(960,640);
                spin(600);
                if (workspace.property("divided").toBool() || !located()) return 127;
                key(Qt::Key_Back);
            }
            if (!until(inspecting) || right.property("detail").property("title").toString()!=replacement ||
                !links->hasActiveFocus() || links->property("currentIndex").toInt()!=attachment) {
                qWarning()<<"Return"<<pass<<view.property("mapOpen").toBool()<<right.property("currentId").toString()
                          <<right.property("previewId").toString()<<links->hasActiveFocus()<<links->property("currentIndex");
                return 114;
            }
            if (pass) {
                window->resize(1600,920);
                spin(600);
                if (!workspace.property("divided").toBool() || !inspecting() ||
                    !links->hasActiveFocus() || links->property("currentIndex").toInt()!=attachment) return 128;
                qInfo()<<"Attachment kept both panes, preview and focus across tabs and split";
            }
        }
        // From the same attachment, distinguish hierarchy, root and Back.
        right.property("jump").callWithInstance(right,{photo});
        if (!until([&]{return right.property("available").toBool() && right.property("currentId").toString()==photo;})) return 117;
        const auto entries=right.property("results");
        int up=-1;
        for (int i=0;i<entries.property("length").toInt();i++)
            if (entries.property(i).property("group").toString()=="Up" &&
                right.property("rowId").callWithInstance(right,{entries.property(i)}).toString()==camera) up=i;
        if (up<0) return 118;
        right.property("selectResult").callWithInstance(right,{entries.property(up)});
        const auto arrive=[&](const QString &id){return until([&]{
            return right.property("available").toBool() && right.property("currentId").toString()==id;});};
        if (!arrive(camera) || !click(pane,"atlasBack") || !arrive(photo)) return 119;
        const auto home=right.property("rows").property(0).property("id").toString();
        if (!click(pane,"atlasHome") || !arrive(home) || !click(pane,"atlasBack") || !arrive(photo) ||
            !click(pane,"atlasBack") || !until(inspecting)) return 120;
        // Move the original to Library. The old name now refers to a different
        // file in Camera. Reveal must follow placement and forget a lost link.
        const auto byId=[&](const QString &id){
            const auto current=files.property("rows");
            for (int i=0;i<current.property("length").toInt();i++)
                if (current.property(i).property("id").toString()==id) return i;
            return -1;
        };
        if (!click(pane,"showInFolder") || !until([&]{return shelf->hasActiveFocus();}) ||
            !mutate("move",byId(photo),0) || !click(manager,"filesBack") || !until(inspecting)) return 121;
        const auto prior=right.property("position").callWithInstance(right);
        if (prior.property("anchor").toString()!=photo) return 132;
        if (right.property("detail").property("parent").toString()!=rows.property(0).property("id").toString() ||
            !click(pane,"showInFolder") || !until([&]{return shelf->hasActiveFocus() && shelf->property("currentIndex").toInt()>=0 &&
                rowAt(shelf->property("currentIndex").toInt()).property("id").toString()==photo;})) return 122;
        // Lose the selected attachment while its owner is collapsed into
        // tabs. The old filename still exists under a different identity.
        window->resize(960,640);
        spin(600);
        if (workspace.property("divided").toBool() || !mutate("trash",byId(photo),QJSValue::NullValue) ||
            !click(manager,"filesBack") ||
            !until([&]{return view.property("mapOpen").toBool() && right.property("available").toBool() &&
                right.property("currentId").toString()==conversation && links->hasActiveFocus();})) return 123;
        spin(400);
        if (right.property("detail").property("id").toString()==photo || right.property("previewId").toString()==photo) return 124;
        const auto remaining=right.property("results");
        for (int i=0;i<remaining.property("length").toInt();i++)
            if (right.property("rowId").callWithInstance(right,{remaining.property(i)}).toString()==photo) return 125;
        auto fallback=prior.property("next").toString();
        if (fallback.isEmpty()) fallback=prior.property("previous").toString();
        auto selected=[&]{return right.property("anchorAt").callWithInstance(right,
            {links->property("currentIndex").toInt()}).toString();};
        const auto safeReturn=[&]{
            return links->hasActiveFocus() && workspace.property("activeIndex").toInt()==1 &&
                map.property("currentId").toString()==original && right.property("currentId").toString()==conversation &&
                !fallback.isEmpty() && fallback!=next && selected()==fallback &&
                right.property("detail").property("id").toString()==fallback;
        };
        if (!until(safeReturn)) return 129;
        window->resize(1600,920);
        spin(600);
        if (!workspace.property("divided").toBool() || !safeReturn()) return 130;
        const int index=links->property("currentIndex").toInt();
        const int delta=index>0 ? -1 : 1;
        key(delta<0?Qt::Key_Up:Qt::Key_Down);
        if (!until([&]{return links->hasActiveFocus() && links->property("currentIndex").toInt()==index+delta &&
                !selected().isEmpty() && selected()!=photo && selected()!=next &&
                right.property("detail").property("id").toString()==selected();})) return 131;
        qInfo()<<"Missing selection recovered by neighbor ID across tabs and split, next key passed";
        qInfo()<<"Folder, Up, Home, Back, move and removed attachment passed";
        right.property("dismissed").callWithInstance(right);
        spin(750);
        const bool restored=shelf->hasActiveFocus() && shelf->property("currentIndex").toInt()==137 &&
            rowAt(137).property("id").toString()==original && std::abs(offset()-y)<=1 &&
            search->property("text").toString()=="#vacation" && files.property("mode").toString()=="Columns";
        qInfo()<<"Attachment, rename, name reuse, two reveals, Back, filtered Columns origin"<<restored<<y<<offset();
        for (int i=0;i<4;i++)
            if (!mutate("undo",files.property("folder").toInt(),QJSValue::NullValue)) return 115;
        return restored?0:116;
    }
    if (QCoreApplication::arguments().contains("--atlas-collections")) {
        auto *saved=atlas->findChild<QObject *>("savedPlaces");
        auto *entries=atlas->findChild<QQuickItem *>("savedEntries");
        auto *draft=atlas->findChild<QQuickItem *>("collectionName");
        auto *filter=atlas->findChild<QQuickItem *>("collectionSearch");
        if (!saved || !entries || !draft || !filter) return 131;
        const auto places=engine.newQObject(saved);
        const auto click=[&](const char *name) {
            auto *control=atlas->findChild<QQuickItem *>(name);
            return control && control->isEnabled() && control->isVisible() && QMetaObject::invokeMethod(control,"click");
        };
        const auto ready=[&] { return places.property("opened").toBool() && places.property("ready").toBool(); };
        const auto page=[&]{ return places.property("page"); };
        const auto directory=[&]{return ready() && places.property("directory").toBool();};
        const auto members=[&]{return ready() && places.property("members").toBool();};
        const auto jump=[&](QString id) {
            map.property("jump").callWithInstance(map,{id});
            return until([&]{return map.property("available").toBool() && map.property("currentId").toString()==id;});
        };
        const auto open=[&](QString id) {
            return jump(id) && click("atlasSaved") && until(ready) && places.property("target").toString()==id &&
                click("collectionSection") && until(directory);
        };
        map.property("switchView").callWithInstance(map,{3});
        spin(450);
        if (!open(photo) || !click("collectionEdit")) return 132;
        const auto name=QString("Vacation ")+QUuid::createUuid().toString(QUuid::Id128).left(6);
        draft->setProperty("text",name);
        key(Qt::Key_Return);
        if (!until(members) || page().property("collection").property("title").toString()!=name) return 133;
        const auto collection=page().property("collection").property("id").toString();
        if (!click("toggleSaved") || !until([&]{return members() && page().property("current").toBool();})) return 134;
        if (!click("closeSaved") || !until([&]{return !places.property("visible").toBool();}) || !open(next)) return 135;
        int index=-1;
        for (int i=0;i<page().property("items").property("length").toInt();i++)
            if (page().property("items").property(i).property("id").toString()==collection) index=i;
        if (index<0) return 136;
        const auto choose=[&](int i){
            entries->forceActiveFocus(Qt::TabFocusReason);
            entries->setProperty("currentIndex",i);
            key(Qt::Key_Return);
        };
        choose(index);
        if (!until(members) || page().property("current").toBool()) return 137;
        if (!click("toggleSaved") || !until([&]{return members() && page().property("total").toInt()==2;})) return 138;
        filter->forceActiveFocus(Qt::TabFocusReason);
        filter->setProperty("text","0437");
        key(Qt::Key_Return);
        if (!until([&]{return members() && page().property("total").toInt()==1;})) return 139;
        spin(500);
        capture("Collection");
        choose(0);
        if (!until([&]{return !places.property("visible").toBool() && map.property("currentId").toString()==photo;})) return 140;
        map.property("step").callWithInstance(map,{-1});
        if (!until([&]{return members() && entries->hasActiveFocus();}) ||
            filter->property("text").toString()!="0437" || page().property("items").property(0).property("id").toString()!=photo ||
            map.property("currentId").toString()!=next || places.property("target").toString()!=next) return 141;
        if (!click("toggleSaved") || !until([&]{return members() && !page().property("current").toBool();})) return 142;
        // Fill the set through the real command pipe in bounded selections.
        // Return from a linked visit to page 19, then use the very next key.
        filter->forceActiveFocus(Qt::TabFocusReason);
        filter->setProperty("text","");
        key(Qt::Key_Return);
        if (!until(members) || !click("closeSaved") || !until([&]{return !places.property("visible").toBool();}) ||
            !open(photo)) return 145;
        choose(index);
        if (!until(members) || !click("toggleSaved") || !until([&]{return members() && page().property("total").toInt()==0;})) return 146;
        for (int start=0;start<2000;start+=128) {
            const int end=std::min(2000,start+128);
            auto ids=engine.newArray(end-start);
            for (int i=start;i<end;i++) ids.setProperty(i-start,rowAt(i).property("id"));
            auto command=engine.newObject();
            command.setProperty("action","add");
            command.setProperty("id",collection);
            command.setProperty("ids",ids);
            places.property("load").callWithInstance(places,{0,QJSValue::UndefinedValue,command});
            if (!until([&]{return members() && page().property("total").toInt()==end;})) return 147;
        }
        places.property("load").callWithInstance(places,{432});
        if (!until([&]{return members() && page().property("start").toInt()==432;}) ||
            page().property("items").property(4).property("id").toString()!=photo) return 148;
        spin(500);
        entries->forceActiveFocus(Qt::TabFocusReason);
        entries->setProperty("currentIndex",4);
        auto list=engine.newQObject(entries);
        list.property("positionViewAtIndex").callWithInstance(list,{4,1});
        spin(250);
        const auto rowY=[&]() {
            auto *row=entries->property("currentItem").value<QQuickItem *>();
            return row ? row->mapToItem(entries,QPointF()).y() : -1000.;
        };
        const auto y=rowY();
        qInfo()<<"Collection starting row"<<y<<entries->height()<<entries->property("contentY");
        if (y<0 || y>=entries->height()) return 149;
        capture("VacationCollection");
        key(Qt::Key_Return);
        if (!until([&]{return !places.property("visible").toBool() && map.property("currentId").toString()==photo;})) return 150;
        const auto follow=[&](QString name) {
            const auto results=map.property("results");
            for (int i=0;i<results.property("length").toInt();i++) {
                if (results.property(i).property("title").toString()!=name) continue;
                map.property("activate").callWithInstance(map,{results.property(i)});
                return until([&]{return map.property("selected").property("title").toString()==name;});
            }
            return false;
        };
        if (!follow("Mira") || !follow("Planning the trip")) return 151;
        if (!click("atlasBack") || !until([&]{return map.property("selected").property("title").toString()=="Mira";}) ||
            !click("atlasBack") || !until([&]{return map.property("currentId").toString()==photo;}) ||
            !click("atlasBack") || !until([&]{return members() && entries->hasActiveFocus();})) return 152;
        spin(500);
        qInfo()<<"Collection return"<<page().property("start").toInt()<<entries->property("currentIndex")<<y<<rowY();
        if (page().property("start").toInt()!=432 || entries->property("currentIndex").toInt()!=4 ||
            std::abs(rowY()-y)>1) return 153;
        key(Qt::Key_Down);
        if (entries->property("currentIndex").toInt()!=5) return 154;
        // Keep the same photo selected when it moves to another page.
        key(Qt::Key_Up);
        const auto anchored=[&](QString sort,int start,int slot) {
            return members() && page().property("sort").toString()==sort &&
                page().property("start").toInt()==start && entries->property("currentIndex").toInt()==slot &&
                page().property("items").property(slot).property("id").toString()==photo;
        };
        if (!click("collectionView") || !click("collectionLarger")) return 155;
        spin(450);
        const auto columns=entries->property("columns").toInt();
        const auto size=entries->property("cellHeight").toReal();
        if (columns<2 || !click("collectionSort") ||
            !until([&]{return anchored("newest",1560,3);})) return 156;
        entries->forceActiveFocus(Qt::TabFocusReason);
        list.property("positionViewAtIndex").callWithInstance(list,{3,1});
        spin(400);
        const auto tileY=rowY();
        if (tileY<0 || tileY+size>entries->height()+1) return 157;
        capture("VacationGrid");
        key(Qt::Key_Return);
        if (!until([&]{return !places.property("visible").toBool() && map.property("currentId").toString()==photo;})) return 158;
        if (!follow("Mira") || !follow("Planning the trip")) return 159;
        if (!click("atlasBack") || !until([&]{return map.property("selected").property("title").toString()=="Mira";}) ||
            !click("atlasBack") || !until([&]{return map.property("currentId").toString()==photo;}) ||
            !click("atlasBack") || !until([&]{return anchored("newest",1560,3) && entries->hasActiveFocus();})) return 160;
        spin(500);
        qInfo()<<"Collection grid return"<<columns<<size<<tileY<<rowY()<<entries->property("currentIndex");
        if (entries->property("columns").toInt()!=columns || entries->property("cellHeight").toReal()!=size ||
            std::abs(rowY()-tileY)>1) return 161;
        key(Qt::Key_Down);
        if (entries->property("currentIndex").toInt()!=3+columns) return 162;
        key(Qt::Key_Up);
        if (!click("collectionSort") || !until([&]{return anchored("name",432,4);})) return 163;
        if (!click("collectionSmaller") || !click("collectionView")) return 164;
        spin(450);
        if (entries->property("columns").toInt()!=1 || !anchored("name",432,4)) return 165;
        if (!click("collectionDelete") || !click("collectionConfirm") || !until(directory)) return 143;
        if (!click("closeSaved") || !until([&]{return !places.property("visible").toBool();}) || !jump(photo) || !jump(next)) return 144;
        qInfo()<<"Atlas collection, current membership, filter, Back, remove and delete passed";
        return 0;
    }
    if (QCoreApplication::arguments().contains("--atlas-panes")) {
        auto *desk=window->findChild<QQuickItem *>("atlasWorkspace");
        if (!desk) return 111;
        const auto workspace=engine.newQObject(desk);
        const auto trigger=[&](const char *name) {
            auto *control=desk->findChild<QQuickItem *>(name);
            if (!control || !control->isEnabled() || !control->isVisible()) return false;
            return QMetaObject::invokeMethod(control,"click");
        };
        const auto at=[](const QJSValue &pane,const QString &id,int depth) {
            return pane.property("available").toBool() && pane.property("currentId").toString()==id &&
                pane.property("backTrail").property("length").toInt()==depth;
        };
        const auto jump=[](const QJSValue &pane,const QString &id) {
            pane.property("jump").callWithInstance(pane,{id});
        };
        window->resize(1600,920);
        spin(350);
        jump(map,photo);
        if (!until([&]{return at(map,photo,1) &&
            map.property("detail").property("id").toString()==photo;})) return 112;
        if (!trigger("atlasAddPane")) return 113;
        const auto right=workspace.property("currentPane");
        qInfo()<<"Two panes"<<desk->size()<<workspace.property("activeIndex").toInt();
        if (!until([&]{return at(right,photo,0) && workspace.property("divided").toBool();})) return 114;
        // Two owner reads outstanding in the same event turn must both finish.
        jump(map,camera);
        jump(right,next);
        if (!until([&]{return at(map,camera,2) && at(right,next,1);})) return 115;
        map.property("step").callWithInstance(map,{-1});
        right.property("step").callWithInstance(right,{-1});
        if (!until([&]{return at(map,photo,1) && at(right,photo,0);})) return 116;
        right.property("step").callWithInstance(right,{1});
        if (!until([&]{return at(map,photo,1) && at(right,next,1) &&
            map.property("detail").property("id").toString()==photo;})) return 117;
        if (map.property("forwardTrail").property("length").toInt()!=1) return 118;
        // A second independent preview must not cancel the first. The
        // owner can deliver both responses after focus has changed.
        right.property("switchView").callWithInstance(right,{0});
        if (!until([&]{return right.property("detail").property("id").toString()==next &&
            map.property("detail").property("id").toString()==photo;})) return 126;
        workspace.property("activate").callWithInstance(workspace,{1});
        right.property("openSelection").callWithInstance(right);
        if (!until([&]{return !view.property("mapOpen").toBool() &&
            view.property("headerEnabled").toBool() &&
            nav.property("page").property("cruxId").toString()==next;})) return 127;
        nav.property("back").callWithInstance(nav);
        if (!until([&]{return view.property("mapOpen").toBool() && at(map,photo,1) &&
            at(right,next,1) && workspace.property("activeIndex").toInt()==1 &&
            map.property("detail").property("id").toString()==photo &&
            right.property("detail").property("id").toString()==next &&
            map.property("forwardTrail").property("length").toInt()==1;})) {
            qWarning()<<"Two-pane resume failed"<<view.property("mapOpen").toBool()
                       <<map.property("available").toBool()<<right.property("available").toBool()
                       <<workspace.property("activeIndex").toInt();
            return 128;
        }
        spin(500);
        capture("Compare");
        right.property("switchView").callWithInstance(right,{3});
        spin(700);
        capture("Split");
        if (!trigger("toggleAtlasSplit") || workspace.property("divided").toBool()) return 119;
        workspace.property("activate").callWithInstance(workspace,{0});
        if (!until([&]{return workspace.property("activeIndex").toInt()==0 &&
            at(map,photo,1) && at(right,next,1);})) return 120;
        spin(400);
        capture("Tabs");
        if (!trigger("toggleAtlasSplit")) return 121;
        window->resize(840,570);
        spin(500);
        if (workspace.property("divided").toBool() || !workspace.property("paired").toBool()) return 122;
        if (QGuiApplication::platformName()=="offscreen") key(Qt::Key_Tab,Qt::ControlModifier);
        else workspace.property("activate").callWithInstance(workspace,{1});
        if (!until([&]{return workspace.property("activeIndex").toInt()==1 && at(right,next,1);})) return 123;
        spin(400);
        capture("Narrow");
        if (!trigger("closeSecondPane") || !until([&]{return !workspace.property("paired").toBool() &&
            at(map,photo,1);})) return 124;
        map.property("step").callWithInstance(map,{1});
        if (!until([&]{return at(map,camera,2);})) return 125;
        if (!trigger("atlasAddPane")) return 129;
        const auto sibling=workspace.property("currentPane");
        if (!until([&]{return at(sibling,camera,0);})) return 130;
        jump(sibling,photo);
        sibling.property("switchView").callWithInstance(sibling,{0});
        if (!until([&]{return at(sibling,photo,1) &&
            sibling.property("detail").property("id").toString()==photo;})) return 131;
        workspace.property("activate").callWithInstance(workspace,{0});
        const auto old=map.property("revision").toString();
        if (!mutate("trash",files.property("items").property(436).toInt(),QJSValue::NullValue)) return 132;
        const bool clean=until([&]{return map.property("revision").toString()!=old && at(map,camera,2) &&
            sibling.property("available").toBool() && sibling.property("revision").toString()!=old &&
            sibling.property("currentId").toString()!=photo &&
            sibling.property("detail").property("id").toString()!=photo &&
            workspace.property("activeIndex").toInt()==0;});
        if (!mutate("undo",files.property("folder").toInt(),QJSValue::NullValue)) return 133;
        if (!clean) return 134;
        window->resize(1600,920);
        if (!until([&]{return workspace.property("divided").toBool();})) return 135;
        auto *leftQuery=map.toQObject()->findChild<QQuickItem *>("mapSearch");
        auto *rightQuery=sibling.toQObject()->findChild<QQuickItem *>("mapSearch");
        auto *meta=sibling.toQObject()->findChild<QObject *>("atlasMetaPanel");
        if (!leftQuery || !rightQuery || !meta) return 136;
        leftQuery->setProperty("text","year:1986");
        rightQuery->setProperty("text","1986 type:png");
        if (!until([&]{return map.property("matchReason").toString()=="Modified" &&
            meta->property("matched").toString()=="Title + type";})) return 137;
        rightQuery->setProperty("text","year:198");
        if (!meta->property("matched").toString().isEmpty() ||
            !until([&]{return sibling.property("hits").property("hint").isString();}) ||
            !sibling.property("matchReason").toString().isEmpty() ||
            map.property("matchReason").toString()!="Modified") return 138;
        qInfo()<<"Independent match fields and clearing Meta on a new query passed";
        qInfo()<<"Split, independent Back and Forward, Open, tabs, resize and hidden pane removal passed";
        return 0;
    }
    // An active visit and a trail entry must both lose their search, label
    // and preview when the owner stops returning the underlying identity.
    const auto historyPrivacy=[&]() -> int {
        const auto readyAt=[&](const QString &id) {
            return map.property("available").toBool() && map.property("currentId").toString()==id;
        };
        auto *field=atlas->findChild<QQuickItem *>("mapSearch");
        if (!field) return 101;
        if (!map.property("showPreview").toBool()) map.property("switchView").callWithInstance(map,{0});
        map.property("jump").callWithInstance(map,{photo});
        if (!until([&]{return readyAt(photo) &&
            map.property("detail").property("id").toString()==photo;})) return 102;
        const auto previous=map.property("detail");
        auto late=engine.newObject();
        late.setProperty("requestId",nav.property("inspectCrux").callWithInstance(nav,{photo,map.property("revision"),0}));
        if (late.property("requestId").toInt()<=0) return 110;
        late.setProperty("detail",previous);
        late.setProperty("revision",map.property("revision"));
        field->forceActiveFocus(Qt::TabFocusReason);
        field->setProperty("text","Photo 0437");
        map.property("changeScope").callWithInstance(map,{camera});
        if (!until([&]{return map.property("hits").property("within").toString()==camera &&
            map.property("hits").property("total").toInt()==1 && readyAt(photo);})) return 103;
        key(Qt::Key_Return);
        if (!until([&]{return rail->hasActiveFocus();})) return 104;
        map.property("jump").callWithInstance(map,{camera});
        if (!until([&]{return readyAt(camera);})) return 105;
        auto *filters=atlas->findChild<QObject *>("atlasFilters");
        const auto showFilters=[&] {
            return filters && QMetaObject::invokeMethod(filters,"click") &&
                until([&]{return filters->property("showing").toBool();});
        };
        if (!showFilters()) return 111;
        if (QCoreApplication::arguments().contains("--atlas-keys")) {
            if (!window->isActive()) return 209;
            key(Qt::Key_Back);
        } else key(Qt::Key_Escape);
        if (!until([&]{return !filters->property("showing").toBool();}) || !readyAt(camera)) return 112;
        if (!showFilters()) return 113;
        if (!mutate("trash",files.property("items").property(436).toInt(),QJSValue::NullValue)) return 106;
        const auto restore=[&]{return mutate("undo",files.property("folder").toInt(),QJSValue::NullValue);};
        if (!until([&]{return readyAt(camera) && map.property("revision").toString()!=
                late.property("revision").toString();})) { restore(); return 107; }
        if (!until([&]{return !filters->property("showing").toBool();})) {
            qWarning()<<"Atlas filters survived invalidation";
            restore();
            return 114;
        }
        map.property("step").callWithInstance(map,{-1});
        const bool early=map.property("loading").toBool() && !field->property("text").toString().isEmpty();
        const bool settled=until([&]{return map.property("available").toBool();});
        spin(350);
        nav.property("previewResult").callWithInstance(nav,{late});
        const auto graph=map.property("rows");
        bool exposed=false;
        for (int i=0;i<graph.property("length").toInt();++i)
            if (graph.property(i).property("id").toString()==photo) exposed=true;
        const bool safe=settled && !early && !exposed && field->property("text").toString().isEmpty() &&
            map.property("within").toString().isEmpty() && map.property("hits").isNull() &&
            map.property("detail").property("id").toString()!=photo &&
            map.property("previewId").toString()!=photo && field->property("placeholderText").toString().endsWith("unavailable",Qt::CaseInsensitive);
        qInfo()<<"Removed visit on Back, early query"<<early<<"settled"<<settled
               <<"retained query"<<map.property("finding").toBool()<<"safe"<<safe;
        capture("UnavailableVisit");
        map.property("step").callWithInstance(map,{1});
        const bool returned=until([&]{return readyAt(camera);});
        if (!restore()) return 108;
        if (!safe || !returned) return 109;
        return 0;
    };
    if (QCoreApplication::arguments().contains("--atlas-history")) return historyPrivacy();
    auto *thumbnail=atlas->findChild<QQuickItem *>("atlasThumbnail");
    if (!thumbnail) return 230;
    const auto painted=[&]{
        return thumbnail->isVisible() && thumbnail->property("paintedWidth").toReal()>0;
    };
    if (QCoreApplication::arguments().contains("--atlas-preview-frames")) {
        if (QCoreApplication::arguments().contains("--atlas-grabs")) return 231;
        qInfo()<<"Meta preview start active"<<window->isActive()<<"pixels"<<window->size()*window->devicePixelRatio();
        AtlasFrames frames(window);
        QVector<double> times;
        for (int i=0;i<20;++i) {
            QString expected;
            const auto ms=frames.timeToSwap([&] {
                key(Qt::Key_Down);
                expected=map.property("previewId").toString();
            },[&](double) {
                if (expected.isEmpty() || map.property("detail").property("id").toString()!=expected ||
                    !painted()) return false;
                auto rect=thumbnail->mapRectToScene(thumbnail->boundingRect());
                for (auto *parent=thumbnail->parentItem();parent;parent=parent->parentItem()) {
                    if (parent->opacity()<=0) return false;
                    if (parent->clip()) rect=rect.intersected(parent->mapRectToScene(parent->boundingRect()));
                }
                return rect.intersects(window->contentItem()->boundingRect());
            });
            if (!ms || seen.contains(expected) || map.property("currentId").toString()!=camera ||
                map.property("backTrail").property("length").toInt()!=0) return 232;
            seen.insert(expected);
            times.append(ms);
            spin(200);
        }
        std::sort(times.begin(),times.end());
        qInfo()<<"Meta preview end key to swap ms median"<<(times[9]+times[10])/2
               <<"p95"<<times[18]<<"max"<<times.last()<<"over 100 ms"
               <<std::count_if(times.begin(),times.end(),[](double ms){return ms>100;});
        if (!frames.report("Meta preview")) return 233;
        if (!map.property("immediate").toBool()) {
            // Each dispatched request sets a serial and clears it on reply
            // or supersession. A burst needs at most the first and last.
            QSignalSpy changes(atlas,SIGNAL(inspectionChanged()));
            if (!changes.isValid()) return 230;
            for (int i=0;i<8;++i) { key(Qt::Key_Down); spin(10); }
            const auto target=map.property("previewId").toString();
            if (target.isEmpty() || seen.contains(target) || !until([&]{
                return map.property("detail").property("id").toString()==target && painted();
            })) return 232;
            qInfo()<<"Meta burst of eight issued"<<changes.size()/2<<"requests";
            if (changes.size()<2 || changes.size()>4) return 233;
        }
        return 0;
    }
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
            detail.property("pixelWidth").toInt()!=96 || detail.property("pixelHeight").toInt()!=64 ||
            !detail.property("image").toString().startsWith("data:image/png;base64,") ||
            map.property("currentId").toString()!=camera || nav.property("route").toString()!=route ||
            map.property("backTrail").property("length").toInt()!=0) return 197;
    }
    qInfo()<<"Inspected"<<seen.size()<<"photos with no new visits";
    spin(400);
    if (!until(painted)) return 230;
    capture("Twenty");
    // Only the deliberate Open adds a shell visit. A single Back must
    // recover the active preview, with Forward available in Atlas itself.
    const auto selected=map.property("previewId").toString();
    const auto index=rail->property("currentIndex").toInt();
    // ListView can move its internal origin after recycling delegates.
    const auto rowY=[&]() {
        auto *row=rail->property("currentItem").value<QQuickItem *>();
        return row ? row->mapToItem(rail,QPointF()).y() : -1000.;
    };
    const auto railY=rowY();
    if (railY<0 || railY>=rail->height()) return 207;
    const auto inReader=[&] {
        return !view.property("mapOpen").toBool() && nav.property("canBack").toBool() &&
            !nav.property("canForward").toBool() && view.property("headerEnabled").toBool() &&
            nav.property("page").property("cruxId").toString()==selected;
    };
    const auto resumed=[&] {
        return view.property("mapOpen").toBool() && !nav.property("canBack").toBool() &&
            nav.property("canForward").toBool() && nav.property("route").toString()==route &&
            map.property("currentId").toString()==camera && map.property("showPreview").toBool() &&
            map.property("detail").property("id").toString()==selected &&
            rail->hasActiveFocus() && rail->property("currentIndex").toInt()==index &&
            std::abs(rowY()-railY)<=1;
    };
    if (nav.property("canBack").toBool() || selected.isEmpty()) return 199;
    map.property("openSelection").callWithInstance(map);
    if (!until(inReader)) return 200;
    spin(400);
    capture("Opened");
    const auto backButton=[&]() {
        auto *back=window->findChild<QQuickItem *>("shellBack");
        if (!back || !back->isVisible() || !back->isEnabled()) return false;
        QTest::mouseClick(window,Qt::LeftButton,Qt::NoModifier,back->mapToScene(back->boundingRect().center()).toPoint());
        return true;
    };
    if (!backButton()) return 208;
    if (!until(resumed)) {
        qWarning()<<"Back failed"<<view.property("mapOpen").toBool()<<nav.property("canBack").toBool()
                  <<nav.property("canForward").toBool()<<map.property("showPreview").toBool()
                  <<rail->hasActiveFocus()<<index<<rail->property("currentIndex")<<railY<<rowY()<<selected<<map.property("previewId").toString();
        return 201;
    }
    spin(400);
    capture("Resume");
    auto *forward=atlas->findChild<QQuickItem *>("atlasForward");
    if (!forward || !forward->isVisible() || !forward->isEnabled()) return 202;
    auto button=engine.newQObject(forward);
    button.property("click").callWithInstance(button);
    if (!until(inReader)) return 203;
    spin(400);
    if (QCoreApplication::arguments().contains("--atlas-keys")) {
        if (!window->isActive()) return 209;
        key(Qt::Key_Back);
        if (!until(resumed)) return 204;
        spin(400);
        key(Qt::Key_Forward);
        if (!until(inReader)) return 205;
        spin(400);
        key(Qt::Key_Left,Qt::AltModifier);
        if (!until(resumed)) return 206;
        qInfo()<<"Simulated Back, Forward and Alt+Left passed";
    } else if (!backButton() || !until(resumed)) return 210;
    qInfo()<<"One Open, restored Meta and visible Forward";
    spin(400);
    map.property("switchView").callWithInstance(map,{3});
    map.property("step").callWithInstance(map,{-1});
    spin(650);
    if (view.property("mapOpen").toBool() || !view.property("filesOpen").toBool()) return 198;
    // A saved item follows its ID through a rename. Reusing the old name
    // on a different file must never retarget the favorite or its preview.
    const auto byId=[&](const QString &id) {
        const auto rows=files.property("rows");
        for (int i=0;i<rows.property("length").toInt();i++)
            if (rows.property(i).property("id").toString()==id) return i;
        return -1;
    };
    const auto rename=[&](const QString &id,const QString &title) {
        auto params=engine.newObject();
        params.setProperty("title",title);
        return mutate("rename",byId(id),params);
    };
    const auto original=rowAt(436).property("title").toString();
    const auto replacement=QStringLiteral("Morning at the lake.png");
    // Save from Graph before the rename. Re-enter through the other
    // file after it takes the old name, then follow the private reference.
    auto *saved=atlas->findChild<QObject *>("savedPlaces");
    if (!saved) return 242;
    auto places=engine.newQObject(saved);
    const auto click=[&](const QString &name) {
        // Repeater delegates belong to a visual parent outside the QObject tree.
        const auto locate=[&](auto &self,QQuickItem *item)->QQuickItem * {
            if (item->objectName()==name) return item;
            for (auto *child:item->childItems())
                if (auto *match=self(self,child)) return match;
            return nullptr;
        };
        auto *control=atlas->findChild<QQuickItem *>(name);
        if (!control) {
            if (auto *root=qobject_cast<QQuickItem *>(atlas)) control=locate(locate,root);
        }
        if (!control || !control->isEnabled() || !control->isVisible()) {
            qWarning()<<"Control unavailable"<<name<<control;
            return false;
        }
        QTest::mouseClick(window,Qt::LeftButton,Qt::NoModifier,
            control->mapToScene(control->boundingRect().center()).toPoint());
        return true;
    };
    const auto openSaved=[&](int at,const QString &id) {
        shelf->forceActiveFocus(Qt::TabFocusReason);
        shelf->setProperty("currentIndex",at);
        key(Qt::Key_B);
        if (!until([&]{return view.property("mapOpen").toBool() && map.property("available").toBool() &&
                map.property("currentId").toString()==id;})) return false;
        spin(500);
        return click("atlasSaved") && until([&]{return places.property("opened").toBool() &&
            places.property("ready").toBool() && places.property("target").toString()==id;});
    };
    const auto setSaved=[&](bool state) {
        return click("toggleSaved") && until([&]{return places.property("ready").toBool() &&
            places.property("page").property("current").toBool()==state;});
    };
    if (!openSaved(436,photo) || !setSaved(true)) return 243;
    if (!click("closeSaved") || !until([&]{return !places.property("visible").toBool();})) return 244;
    map.property("step").callWithInstance(map,{-1});
    spin(650);
    if (!mutate("star",byId(photo),QJSValue::NullValue)) return 234;
    if (!rename(photo,replacement) || !rename(next,original)) return 235;
    const int other=files.property("items").property("indexOf").callWithInstance(files.property("items"),{byId(next)}).toInt();
    if (other<0 || !openSaved(other,next)) return 245;
    const auto page=places.property("page");
    const auto first=page.property("items").property(0);
    if (page.property("current").toBool() || page.property("total").toInt()!=1 ||
        first.property("id").toString()!=photo || first.property("title").toString()!=replacement) return 246;
    capture("SavedPlaces");
    auto *entries=atlas->findChild<QQuickItem *>("savedEntries");
    if (!entries) return 247;
    entries->forceActiveFocus(Qt::TabFocusReason);
    key(Qt::Key_Return);
    if (!until([&]{return !places.property("visible").toBool() && map.property("available").toBool() &&
            map.property("currentId").toString()==photo;})) return 248;
    if (!click("atlasSaved") || !until([&]{return places.property("opened").toBool() &&
            places.property("ready").toBool() && places.property("page").property("current").toBool();}) ||
        !setSaved(false) || places.property("page").property("total").toInt()!=0) return 249;
    key(Qt::Key_Escape);
    if (!until([&]{return !places.property("visible").toBool();}) || !view.property("mapOpen").toBool()) return 250;
    map.property("step").callWithInstance(map,{-1});
    if (!until([&]{return map.property("available").toBool() && map.property("currentId").toString()==next;}))
        return 251;
    map.property("step").callWithInstance(map,{-1});
    spin(650);
    if (!shelf->hasActiveFocus() || rowAt(shelf->property("currentIndex").toInt()).property("id").toString()!=next)
        return 252;
    qInfo()<<"Saved identity survived name reuse and removal preserved the original";
    files.property("action").callWithInstance(files,{"Favorites"});
    spin(550);
    if (!files.property("favorites").toBool() || files.property("items").property("length").toInt()!=1 ||
        rowAt(0).property("id").toString()!=photo || rowAt(0).property("title").toString()!=replacement ||
        files.property("rows").property(byId(next)).property("title").toString()!=original) return 236;
    shelf->forceActiveFocus(Qt::TabFocusReason);
    shelf->setProperty("currentIndex",0);
    key(Qt::Key_B);
    if (!until([&]{return view.property("mapOpen").toBool() && map.property("available").toBool() &&
            map.property("currentId").toString()==photo;})) return 237;
    map.property("switchView").callWithInstance(map,{0});
    if (!until([&]{return map.property("detail").property("id").toString()==photo &&
            map.property("detail").property("title").toString()==replacement;})) return 238;
    spin(400);
    capture("RenamedFavorite");
    map.property("step").callWithInstance(map,{-1});
    spin(650);
    if (view.property("mapOpen").toBool() || !files.property("favorites").toBool() ||
        !shelf->hasActiveFocus() || rowAt(0).property("id").toString()!=photo) return 239;
    files.property("selected").callWithInstance(files);
    for (int i=0;i<3;i++)
        if (!mutate("undo",files.property("folder").toInt(),QJSValue::NullValue)) return 240;
    if (rowAt(436).property("star").toBool() || rowAt(436).property("title").toString()!=original ||
        rowAt(436).property("id").toString()!=photo || rowAt(437).property("id").toString()!=next) return 241;
    qInfo()<<"Renamed favorite opened the original ID after title reuse";
    map.property("switchView").callWithInstance(map,{3});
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
        if (tagged) {
            auto *field=atlas->findChild<QObject *>("mapSearch");
            if (!field) return 211;
            field->setProperty("text","#vacation");
            if (!until([&]{return map.property("inTopic").toBool();})) return 212;
            map.property("turnPage").callWithInstance(map,{1});
            spin(400);
            rail->forceActiveFocus(Qt::TabFocusReason);
            rail->setProperty("currentIndex",16);
            auto list=engine.newQObject(rail);
            list.property("positionViewAtIndex").callWithInstance(list,{16,1});
            spin(450);
            const auto anchor=map.property("results").property(16).property("id").toString();
            const auto yBefore=rowY();
            if (anchor.isEmpty() || map.property("detail").property("id").toString()!=anchor ||
                map.property("paging").property("start").toInt()!=24 || yBefore<0) return 213;
            key(Qt::Key_Return);
            if (!until([&]{return view.property("headerEnabled").toBool() &&
                    nav.property("page").property("cruxId").toString()==anchor;})) return 214;
            spin(400);
            if (!backButton() || !until([&]{
                return view.property("mapOpen").toBool() && map.property("inTopic").toBool() &&
                    view.property("filesOpen").toBool() && field->property("text")=="#vacation" &&
                    map.property("paging").property("start").toInt()==24 &&
                    map.property("detail").property("id").toString()==anchor &&
                    rail->hasActiveFocus() && rail->property("currentIndex").toInt()==16 &&
                    std::abs(rowY()-yBefore)<=1;
            })) {
                qWarning()<<"Topic return"<<view.property("mapOpen").toBool()<<map.property("inTopic").toBool()
                       <<field->property("text")<<rail->property("currentIndex")<<yBefore<<rowY();
                return 215;
            }
            spin(400);
            capture("ResumeTopic");
            qInfo()<<"Restored page two of the vacation tag at"<<yBefore<<rowY();
            field->setProperty("text","");
            spin(350);
            if (map.property("currentId").toString()!=photo) return 216;
        }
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
        if (pass==0) {
            const auto conversation=map.property("currentId").toString();
            map.property("openSelection").callWithInstance(map);
            if (!until([&]{return view.property("headerEnabled").toBool() &&
                    nav.property("page").property("cruxId").toString()==conversation;})) return 217;
            spin(400);
            if (!backButton() || !until([&]{return view.property("mapOpen").toBool() &&
                    map.property("backTrail").property("length").toInt()==2 &&
                    map.property("available").toBool() && title()=="Planning the trip";})) return 218;
            spin(400);
        }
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
    // Drop the source while another authorized item is open. History
    // must not re-display the old graph, highlighted item or image.
    shelf->forceActiveFocus(Qt::TabFocusReason);
    shelf->setProperty("currentIndex",436);
    key(Qt::Key_B);
    if (!until([&]{return view.property("mapOpen").toBool() && map.property("available").toBool() &&
            map.property("currentId").toString()==photo;})) return 219;
    map.property("switchView").callWithInstance(map,{0});
    const auto neighbors=map.property("results");
    for (int i=0;i<neighbors.property("length").toInt();i++) {
        if (neighbors.property(i).property("title").toString()=="Mira")
            map.property("highlight").callWithInstance(map,{neighbors.property(i)});
    }
    if (!until([&]{return map.property("detail").property("title").toString()=="Mira";})) return 220;
    map.property("openSelection").callWithInstance(map);
    if (!until([&]{return view.property("headerEnabled").toBool() &&
            nav.property("page").property("item").property("title").toString()=="Mira";})) return 221;
    if (!mutate("trash",files.property("items").property(436).toInt(),QJSValue::NullValue)) return 222;
    if (!until([&]{return !nav.property("busy").toBool() && view.property("headerEnabled").toBool();}) ||
        !backButton()) return 223;
    if (!until([&]{return nav.property("route").toString()==route &&
            nav.property("canForward").toBool() && !map.property("loading").toBool();})) return 224;
    spin(550);
    if (view.property("mapOpen").toBool() || view.property("filesOpen").toBool() ||
        !map.property("detail").isNull() || map.property("currentId").toString()==photo) return 225;
    const auto remaining=map.property("rows");
    for (int i=0;i<remaining.property("length").toInt();i++)
        if (remaining.property(i).property("id").toString()==photo) return 226;
    if (!mutate("undo",files.property("folder").toInt(),QJSValue::NullValue)) return 227;
    qInfo()<<"Removed origin stayed closed on Back";
    // Invalidate a visible Saved sheet and Meta preview from the real
    // owner while both still refer to the selected photo. A late reply
    // from the old revision must not repopulate either surface.
    view.property("openFiles").callWithInstance(view,{QString()});
    spin(500);
    files.property("openDestination").callWithInstance(files,{camera});
    spin(450);
    if (rowAt(436).property("id").toString()!=photo || !openSaved(436,photo)) return 253;
    if (!setSaved(true)) return 254;
    const auto oldRevision=map.property("revision").toString();
    auto delayed=places.property("page");
    places.property("load").callWithInstance(places,{0});
    const int serial=places.property("requestId").toInt();
    if (!serial) return 255;
    delayed.setProperty("requestId",serial);
    if (!mutate("trash",byId(photo),QJSValue::NullValue)) return 151;
    if (!until([&]{return !places.property("visible").toBool() &&
            map.property("revision").toString()!=oldRevision && map.property("available").toBool();})) return 152;
    nav.property("savedResult").callWithInstance(nav,{delayed});
    if (!places.property("page").isNull() || !places.property("title").toString().isEmpty() ||
        map.property("previewId").toString()==photo || map.property("currentId").toString()==photo ||
        map.property("detail").property("id").toString()==photo) return 153;
    if (!click("atlasSaved") || !until([&]{return places.property("opened").toBool() &&
            places.property("ready").toBool();}) || places.property("page").property("total").toInt()!=0)
        return 154;
    if (QCoreApplication::arguments().contains("--atlas-keys")) key(Qt::Key_Back);
    else key(Qt::Key_Escape);
    if (!until([&]{return !places.property("visible").toBool();}) || !view.property("mapOpen").toBool())
    {
        qWarning()<<"Dismiss Saved failed"<<places.property("visible").toBool()<<view.property("mapOpen").toBool()
                  <<window->isActive()<<window->activeFocusItem();
        return 155;
    }
    if (!mutate("undo",files.property("folder").toInt(),QJSValue::NullValue)) return 156;
    map.property("dismissed").callWithInstance(map);
    spin(550);
    if (!openSaved(436,photo) || !places.property("page").property("current").toBool() ||
        !setSaved(false)) return 157;
    qInfo()<<"Saved and Meta dropped the removed identity and ignored a delayed reply";
    if (!click("closeSaved") || !until([&]{return !places.property("visible").toBool();})) return 158;

    // Enter submits one visit. Refining scope must requery the owner even
    // when the text stays identical. A year is an explicit alternative.
    auto *searchBox=atlas->findChild<QQuickItem *>("mapSearch");
    auto *options=atlas->findChild<QObject *>("atlasFilters");
    if (!searchBox || !options) return 159;
    auto filters=engine.newQObject(options);
    const auto countVisits=[&]{return map.property("backTrail").property("length").toInt();};
    const auto matched=[&](QString query,QString scope,int total) {
        const auto hits=map.property("hits");
        return map.property("available").toBool() && hits.property("query").toString()==query &&
            (scope.isEmpty()?hits.property("within").isUndefined():hits.property("within").toString()==scope) &&
            hits.property("total").toInt()==total;
    };
    const int beforeSearch=countVisits();
    searchBox->forceActiveFocus(Qt::TabFocusReason);
    for (const QString &part:QStringList{"1","19","198","1986"}) searchBox->setProperty("text",part);
    if (!until([&]{return matched("1986",{},1);}) || countVisits()!=beforeSearch ||
        map.property("matchReason").toString()!="Title" ||
        map.property("hits").property("matchFields").property(0).toString()!="title") return 160;
    if (!click("atlasFilters") || !until([&]{return filters.property("showing").toBool();})) return 167;
    spin(450);
    capture("YearFilters");
    filters.property("insert").callWithInstance(filters,{"@year"});
    if (!until([&]{return !filters.property("showing").toBool();})) return 168;
    if (!until([&]{return matched("year:1986",{},0);}) ||
        map.property("matchReason").toString()!="Modified") return 161;
    filters.property("insert").callWithInstance(filters,{"@title"});
    if (!until([&]{return matched("1986",{},1);}) || !click("atlasTags") ||
        !until([&]{return matched("1986",camera,1);})) return 162;
    QTest::mouseMove(window,QPoint(window->width()-4,window->height()-4));
    filters.property("insert").callWithInstance(filters,{"type:png"});
    if (!until([&]{return matched("1986 type:png",camera,1);}) || countVisits()!=beforeSearch ||
        map.property("matchReason").toString()!="Title + type") return 163;
    key(Qt::Key_Return);
    if (!until([&]{return countVisits()==beforeSearch+1 && rail->hasActiveFocus();}) ||
        map.property("currentId").toString()!=photo) return 164;
    spin(400);
    capture("ScopedSearch");
    if (!click("atlasBack") || !until([&]{return map.property("available").toBool() &&
        !map.property("finding").toBool() && countVisits()==beforeSearch;})) return 165;
    spin(400);
    if (!click("atlasForward") || !until([&]{return matched("1986 type:png",camera,1) &&
        countVisits()==beforeSearch+1;})) return 166;
    if (map.property("matchReason").toString()!="Title + type") return 166;
    qInfo()<<"1986 title, modified year, Here, kind, match fields, submit, Back and Forward passed";

    // Addresses are local identities. Reject invalid syntax and stale context
    // without adding visits or retaining the previous preview.
    spin(400);
    if (!map.property("showPreview").toBool()) map.property("switchView").callWithInstance(map,{0});
    searchBox->forceActiveFocus(Qt::ShortcutFocusReason);
    searchBox->setProperty("text","/home?garden=private/path");
    key(Qt::Key_Return);
    if (!until([&]{return map.property("addressFailed").toBool();}) ||
        !map.property("detail").isNull() || countVisits()!=beforeSearch+1) return 169;
    searchBox->setProperty("text","/garden/"+photo+"/crux/"+photo);
    key(Qt::Key_Return);
    if (!until([&]{return map.property("addressFailed").toBool() &&
        map.property("available").toBool();}) || countVisits()!=beforeSearch+1) return 170;
    const auto expectedLink="/garden/"+camera+"/crux/"+photo+"?gate="+camera;
    searchBox->setProperty("text",expectedLink);
    if (!click("atlasTags") || !until([&]{return map.property("detail").property("id").toString()==photo &&
        !map.property("finding").toBool() && countVisits()==beforeSearch+2;})) return 171;
    QTest::mouseMove(window,QPoint(window->width()-4,window->height()-4));
    spin(500);
    if (map.property("address").toString()!=expectedLink) return 171;
    capture("LocalAddress");
    const auto parents=map.property("detail").property("ancestors");
    const int last=parents.property("length").toInt()-1;
    if (last<0 || parents.property(last).property("id").toString()!=camera) return 172;
    // Never change the developer's clipboard during the macOS journey.
    if (QGuiApplication::platformName()=="offscreen" &&
        (!click("copyAtlasAddress") || QGuiApplication::clipboard()->text()!=expectedLink)) return 173;
    if (!click("atlasAncestor"+QString::number(last)) ||
        !until([&]{return map.property("currentId").toString()==camera &&
            map.property("available").toBool() && countVisits()==beforeSearch+3;})) {
        qWarning()<<"Ancestor click failed"<<map.property("currentId").toString()<<countVisits()<<beforeSearch;
        return 174;
    }
    if (!click("atlasBack") || !until([&]{return map.property("currentId").toString()==photo &&
        map.property("available").toBool() && countVisits()==beforeSearch+2;})) return 175;
    if (!click("atlasBack") || !until([&]{return matched("1986 type:png",camera,1) &&
        countVisits()==beforeSearch+1;})) return 176;
    qInfo()<<"Local address, context denial, Meta breadcrumb and scoped Back passed";
    return historyPrivacy();
}
