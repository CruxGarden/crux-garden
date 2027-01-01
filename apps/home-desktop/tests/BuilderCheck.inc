// Drive the installed app against the same disposable owner as the rest of Home.
auto *studio=window->findChild<QObject *>("homeBuilder");
auto find=[&](auto &self,QQuickItem *item,const QString &name)->QQuickItem * {
    if (!item->isVisible()) return nullptr;
    if (item->objectName()==name) return item;
    for (auto *child:item->childItems()) if (auto *hit=self(self,child,name)) return hit;
    return nullptr;
};
const auto item=[&](QString name){ return find(find,window->contentItem(),name); };
const auto press=[&](QString name) {
    auto *button=item(name);
    if (!button || !button->isEnabled() || !QMetaObject::invokeMethod(button,"click")) {
        qWarning()<<"Unavailable Builder control"<<name<<studio->property("message")<<studio->property("problem");
        return false;
    }
    return true;
};
const auto ready=[&] {
    return studio->property("opened").toBool() && studio->property("pending").toString().isEmpty()
        && !studio->property("revision").toString().isEmpty();
};
if (!studio || !call("showSection",{2}) || !settled(2)) return 171;
const auto apps=view.property("apps");
int index=-1;
for (int i=0;i<apps.property("length").toInt();++i)
    if (apps.property(i).property("role").toString()=="builder") index=i;
if (index<0 || !call("openExample",{index+4}) || !wait(ready,"Builder in Apps")) return 172;
auto *orbit=item("builderOrbit");
auto *sky=item("builderAtmosphere");
if (!orbit || !sky || !sky->property("panorama").value<QObject *>()) return 193;
// Only Orbit softens the live forest. Sharing the backdrop must not
// leave a filtered texture active after moving to an editor or Browse.
const auto orbitGrade=[](QObject *surface,bool enabled){
    if (!surface) return false;
    const auto weight=surface->property("orbitAmount").value<QVector2D>();
    const auto *source=surface->property("panorama").value<QObject *>();
    return source && surface->property("filtering").toBool()==enabled &&
        weight==(enabled?QVector2D(1,1):QVector2D(0,0)) &&
        qFuzzyCompare(surface->property("orbitBrightness").toReal(),qreal(.74));
};
if (!orbitGrade(sky,true)) { qWarning()<<"Missing Builder Orbit lighting"; return 193; }
capture("Builder.png",45);
auto turnKey=[&](int key) {
    for (auto type:{QEvent::KeyPress,QEvent::KeyRelease}) {
        QKeyEvent event(type,key,Qt::NoModifier);
        QCoreApplication::sendEvent(window,&event);
    }
};
const auto facing=[&](int place) {
    return orbit->property("current").toInt()==place &&
        std::abs(orbit->property("turn").toReal()-orbit->property("releaseAt").toReal())<.001;
};
turnKey(Qt::Key_Left);
if (!wait([&]{return facing(0);},"turn to writing")) return 194;
turnKey(Qt::Key_Left);
if (!wait([&]{return facing(5);},"wrap to app")) return 195;
turnKey(Qt::Key_Right);
if (!wait([&]{return facing(0);},"wrap to writing")) return 196;
// Drag from the front sculpture. The button must surrender its click
// to the gesture and remain in the same place in Atlas.
auto *front=item("builderNew_file");
if (!front) return 198;
const auto from=front->mapToScene({front->width()/2,front->height()/2});
const auto drag=[&](QEvent::Type type,qreal amount) {
    const auto point=from-QPointF(amount,0);
    const bool moving=type==QEvent::MouseMove;
    QMouseEvent event(type,point,point,window->mapToGlobal(point),
        moving?Qt::NoButton:Qt::LeftButton,type==QEvent::MouseButtonRelease?Qt::NoButton:Qt::LeftButton,Qt::NoModifier);
    QCoreApplication::sendEvent(window,&event);
};
drag(QEvent::MouseButtonPress,0);
for(int d=20;d<=220;d+=20) drag(QEvent::MouseMove,d);
drag(QEvent::MouseButtonRelease,220);
if (orbit->property("current").toInt()==0 || item("builderName")) return 199;
const auto dial=engine.newQObject(orbit);
dial.property("land").callWithInstance(dial,{0});
if (!wait([&]{return facing(0);},"after dragging")) return 199;
const auto ids=nav.destinations()["ids"].toMap();
const auto address=[&]{return view.property("atlasAddress").toString();};
if (address()!=nav.addressFor(ids["builder"].toString(),ids["apps"].toString(),{})) return 173;
// A shortcut re-enters the same Crux through Apps. Local play state lasts
// across page turns, never across launches or edits to the source.
const auto shortcut=[&]{
    const auto shelf=view.property("apps");
    for (int i=0;i<shelf.property("length").toInt();++i)
        if (shelf.property(i).property("role").toString()=="builderApp") return i;
    return -1;
};
turnKey(Qt::Key_Left);
if (!wait([&]{return facing(5);},"app tool")) return 241;
turnKey(Qt::Key_Return);
if (!item("builderName") || !orbitGrade(sky,false)) return 242;
item("builderName")->setProperty("text","Family scoreboard");
capture("BuilderAppEdit.png",55);
if (!press("builderSave") || !wait(ready,"save app") || !item("builderApps")) return 243;
const auto appId=engine.newQObject(studio).property("original").property("id").toString();
if (appId.isEmpty() || shortcut()!=-1 || address()!=nav.addressFor(appId,ids["library"].toString(),{})) return 244;
capture("BuilderAppSaved.png",55);
if (!press("builderApps") || !wait([&]{return ready() && shortcut()>=0;},"add to Apps")) return 245;
if (!press("builderShelf") || !wait([&]{return !studio->property("visible").toBool() &&
    view.property("appIndex").toInt()==shortcut();},"reveal shortcut in Apps")) return 246;
// Qt can deliver a hover to the newly exposed shelf without a mouse move.
// A remote user's selected app must survive that event, then yield to the mouse.
auto *otherApp=item("shelfApp0");
if (!otherApp || shortcut()<=0) return 246;
const QPointF center(otherApp->width()/2,otherApp->height()/2);
const auto hoverPoint=otherApp->mapToScene(center);
QHoverEvent revealHover(QEvent::HoverMove,center,window->mapToGlobal(hoverPoint),center);
QCoreApplication::sendEvent(otherApp,&revealHover);
if (view.property("appIndex").toInt()!=shortcut()) {
    qWarning()<<"Stationary pointer displaced the revealed app";
    return 246;
}
const auto moveToApp=[&](int slot) {
    auto *target=item("shelfApp"+QString::number(slot));
    if (!target) return false;
    const auto point=target->mapToScene({target->width()/2+1,target->height()/2});
    QMouseEvent move(QEvent::MouseMove,point,point,window->mapToGlobal(point),
                     Qt::NoButton,Qt::NoButton,Qt::NoModifier);
    QCoreApplication::sendEvent(window,&move);
    return view.property("appIndex").toInt()==slot;
};
if (!moveToApp(0) || !moveToApp(shortcut())) {
    qWarning()<<"Apps did not follow the moving pointer";
    return 246;
}
capture("BuilderAppShelf.png",70);
if (!call("openExample",{shortcut()+4}) || !wait(ready,"launch shortcut") ||
    address()!=nav.addressFor(appId,ids["library"].toString(),{{"graftId",ids["apps"]}})) return 247;
if (!press("appPlus_1") || !press("appPlus_1") || !press("appPlus_2")) return 248;
capture("BuilderAppRun.png",55);
if (!press("appAction_3") || !press("appAction_0") || !item("appAction_0")->property("checked").toBool()) return 249;
capture("BuilderAppPage.png",55);
if (!press("appAction_2") || !item("appValue_1") || item("appValue_1")->property("text").toString()!="2") return 250;
if (!press("builderBack") || !wait([&]{return !studio->property("visible").toBool();},"return to Apps") ||
    !settled(2) || !call("openExample",{shortcut()+4}) || !wait(ready,"relaunch shortcut") ||
    !item("appValue_1") || item("appValue_1")->property("text").toString()!="0") return 251;
if (!press("builderApps") || !wait([&]{return ready() && shortcut()==-1;},"unpin") ||
    address()!=nav.addressFor(appId,ids["library"].toString(),{})) return 252;
if (!press("builderBack") || !wait([&]{return !studio->property("visible").toBool();},"return from app") ||
    !call("openExample",{index+4}) || !wait(ready,"return to Builder")) return 253;
if (!item("builderRecent0") || !press("builderRecent0") || !wait(ready,"original project") ||
    engine.newQObject(studio).property("original").property("id").toString()!=appId ||
    !press("builderApps") || !wait([&]{return ready() && shortcut()>=0;},"restore shortcut") ||
    !press("builderBack") || !wait(ready,"back to tools")) return 254;
QJsonArray made;
for (const auto &kind:QStringList{"file","website","art","music","quiz"}) {
    if (!press("builderNew_"+kind)) return 174;
    if (!item("builderName")) {
        if (!wait([&]{return facing(orbit->property("current").toInt());},"face selected tool")) return 197;
        turnKey(Qt::Key_Return);
    }
    if (!item("builderName")) return 174;
    item("builderName")->setProperty("text","Family "+kind);
    if (kind=="art" || kind=="music") {
        auto *grid=item("builderCanvas");
        if (!grid) return 175;
        auto editor=engine.newQObject(grid);
        editor.property("tap").callWithInstance(editor,{3,2});
        if (!editor.property("body").toString().contains('1')) return 176;
        if (kind=="music" && (!press("builderPlay") || !grid->property("playing").toBool() ||
            !press("builderPlay"))) return 177;
        capture(kind+".png",20);
#ifndef HOME_DEVICE
        // Exercise both halves of the desktop handoff over the real owner
        // socket and the authenticated loopback route. Never log the token.
        if (kind=="music") {
            if (!press("builderDuet") || !studio->property("sharing").toBool()) return 189;
            QNetworkAccessManager localOwner;
            localOwner.setProxy(QNetworkProxy::NoProxy);
            const auto url=files.localUrl();
            BrowserCapture browser;
            auto expected=url;
            expected.setFragment("visit:"+url.fragment());
            const auto draftAddress=address();
            if (!press("builderConnect") || !nav.busy() || browser.count ||
                !wait([&]{return browser.count==1;},"Connect via Builder") ||
                browser.url!=expected || !studio->property("sharing").toBool() ||
                address()!=draftAddress) return 189;
            QNetworkRequest endpoint(url.resolved(QUrl("/api/jam")));
            endpoint.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
            endpoint.setRawHeader("Authorization","Bearer "+url.fragment().toLatin1());
            endpoint.setRawHeader("Origin",url.adjusted(QUrl::RemovePath|QUrl::RemoveFragment|QUrl::RemoveQuery).toEncoded());
            endpoint.setHeader(QNetworkRequest::ContentTypeHeader,"application/json");
            const auto local=grid->property("body").toString();
            auto other=local;
            other.replace('1','0');
            other[1]='1';
            const auto now=QDateTime::currentMSecsSinceEpoch();
            const auto bridge=QUuid::createUuid().toString(QUuid::WithoutBraces);
            const auto exchange=[&](QString action) {
                QJsonObject frame{{"action",action},{"bridgeId",bridge}};
                if (action!="leave") {
                    frame["body"]=other;
                    frame["voice"]="bell";
                    frame["beatEpoch"]=now;
                }
                auto *reply=localOwner.post(endpoint,QJsonDocument(frame).toJson(QJsonDocument::Compact));
                if (!wait([&]{return reply->isFinished();},"desktop handoff") || reply->error()!=QNetworkReply::NoError)
                    return QJsonObject{};
                return QJsonDocument::fromJson(reply->readAll()).object();
            };
            if (exchange("join").isEmpty() || !wait([&]{
                return studio->property("linked").toBool() && grid->property("playing").toBool() &&
                    grid->property("peerBody").toString()==other && grid->property("peerVoice").toInt()==2;
            },"linked desktop instruments")) return 190;
            if (!press("builderSave") || !wait(ready,"keep local part") ||
                !studio->property("linked").toBool() || !grid->property("playing").toBool() ||
                engine.newQObject(studio).property("original").property("body").toString()!=local) return 192;
            const auto linked=exchange("poll");
            if (linked["peerBody"].toString()!=local || linked["peerVoice"].toString()!="soft" ||
                grid->property("body").toString()!=local || !exchange("leave")["ended"].toBool() ||
                !wait([&]{return !studio->property("sharing").toBool() && !grid->property("live").toBool() &&
                    grid->property("peerBody").toString().isEmpty();},"desktop disconnect")) return 191;
        }
#endif
    } else if (kind!="quiz") {
        if (!item("builderBody")) return 178;
        item("builderBody")->setProperty("text","# Hello\n\n<script>alert(1)</script>");
    }
    if (studio->property("dirty").toBool() && (!press("builderSave") || !wait(ready,"save project"))) return 179;
    const auto saved=engine.newQObject(studio).property("original");
    const auto id=saved.property("id").toString(), url=address();
    if (id.isEmpty() || saved.property("kind").toString()!=kind || url.isEmpty() ||
        url!=nav.addressFor(id,ids["library"].toString(),{})) {
        qWarning()<<"Save did not return a project"<<kind<<studio->property("message");
        return 180;
    }
    if (kind=="website") {
        const auto html=item("builderPreview")->property("html").toString();
        const auto output=profile.filePath("site.html");
        if (!html.contains("&lt;script&gt;") || html.contains("<script>") ||
            !nav.exportProject(QUrl::fromLocalFile(output),kind,html) ||
            nav.exportProject(QUrl::fromLocalFile(output+".exe"),kind,html)) return 181;
        QFile disk(output);
        if (!disk.open(QIODevice::ReadOnly) || disk.readAll()!=html.toUtf8()) return 182;
    }
    if (kind=="quiz") {
        capture("FamilyQuiz.png",35);
        if (!press("builderQuizAnswer0") || !press("builderQuizNext") || !press("builderQuizAgain")) return 183;
    }
    if (!press("builderBack") || !wait([&]{return ready() && item("builderRecent0");},"recent projects") ||
        !press("builderRecent0") || !wait(ready,"reopen") || address()!=url) return 184;
    if (kind=="file") {
        if (!press("builderMode") || !item("builderBody")) return 185;
        item("builderBody")->setProperty("text","Revised draft");
        if (!press("builderSave") || !wait(ready,"update") || address()!=url ||
            engine.newQObject(studio).property("original").property("body").toString()!="Revised draft") return 186;
    }
    made.append(kind);
    if (kind!="quiz") {
        if (!press("builderBack") || !wait(ready,"projects")) return 187;
        continue;
    }
    if (!press("builderAtlas") || !wait([&]{
        return !studio->property("visible").toBool() && view.property("mapOpen").toBool() &&
            address()==url && item("atlasBuilder") && item("atlasMeta");
    },"same project in Atlas") || !press("atlasBuilder") || !wait(ready,"open via Atlas") ||
        address()!=url || !item("builderQuizAnswer0")) return 188;
}
// The same Crux can be viewed in the graph or organized as rows and
// tiles. Presentation changes must not navigate or append history.
QMetaObject::invokeMethod(studio,"close");
if (!wait([&]{return !studio->property("visible").toBool();},"leave Builder")) return 200;
auto *atlas=item("homeMap");
if (!atlas) return 201;
auto map=engine.newQObject(atlas);
const auto browse=[&](const QString &id){
    map.property("browse").callWithInstance(map,{id});
    return wait([&]{return atlas->property("available").toBool() && atlas->property("currentId").toString()==id;},"Atlas location");
};
map.property("switchView").callWithInstance(map,{3});
if (!browse(ids["home"].toString()) || !wait([&]{
    return item("atlasShape_library") && item("atlasShape_gyro") && atlas->property("graphReveal").toReal()==1;
},"Home in 3D")) return 202;
auto *forestGrade=atlas->findChild<QObject *>("gardenAtmosphere");
if (!orbitGrade(forestGrade,false)) return 202;
capture("HomeGraph.png",85);
// Enter a folder from the carousel and keep turning with just the remote.
if (!press("atlasOrbitToggle") || !wait([&]{return item("atlasOrbit_0") &&
    item("atlasOrbit_0")->hasActiveFocus();},"Home Orbit focus")) return 236;
// A single live forest sits behind both panes. A narrow tab must take
// the foreground pane's lighting across the full window.
if (QGuiApplication::platformName()=="offscreen") {
    const auto original=window->size();
    auto *desk=item("atlasWorkspace");
    if (!desk) return 236;
    auto workspace=engine.newQObject(desk);
    window->resize(1280,720);
    if (!wait([&]{return desk->property("wide").toBool() && desk->property("controlsReady").toBool();},
              "Wide Orbit")) return 236;
    workspace.property("addPane").callWithInstance(workspace);
    auto *peer=desk->findChild<QQuickItem *>("secondaryAtlas");
    if (!peer || !wait([&]{return peer->property("available").toBool();},"Second Atlas")) return 236;
    auto right=engine.newQObject(peer);
    right.property("switchView").callWithInstance(right,{3});
    if (!wait([&]{return forestGrade->property("orbitAmount").value<QVector2D>()==QVector2D(1,0);},
              "Orbit beside Graph")) return 236;
    window->resize(800,720);
    if (!wait([&]{return orbitGrade(forestGrade,false);},"Graph tab")) return 236;
    workspace.property("activate").callWithInstance(workspace,{0,false});
    if (!wait([&]{return orbitGrade(forestGrade,true);},"Orbit tab")) return 236;
    workspace.property("closeSecond").callWithInstance(workspace);
    window->resize(original);
    map.property("focusOrbit").callWithInstance(map);
}
auto homeChoices=engine.newQObject(item("atlasOrbit")).property("choices");
int libraryCard=-1;
for (int i=0;i<homeChoices.property("length").toInt();++i)
    if (homeChoices.property(i).property("id").toString()==ids["library"].toString()) libraryCard=i;
if (libraryCard<0) return 237;
const auto frontLibrary=QString("atlasOrbit_%1").arg(libraryCard);
if (libraryCard && !press(frontLibrary)) return 237;
turnKey(Qt::Key_Return);
if (!wait([&]{return atlas->property("currentId").toString()==ids["library"].toString() &&
    item("atlasOrbit_0") && item("atlasOrbit_0")->hasActiveFocus();},"Orbit folder focus")) return 238;
turnKey(Qt::Key_Right);
if (!item("atlasOrbit_1") || !item("atlasOrbit_1")->hasActiveFocus() || !press("atlasBack") ||
    !wait([&]{return atlas->property("currentId").toString()==ids["home"].toString() &&
        item(frontLibrary) && item(frontLibrary)->hasActiveFocus();},"Orbit parent focus") ||
    !press("atlasGraph") || !wait([&]{return atlas->property("graphReveal").toReal()==1;})) return 239;
// Open a real tool above a zoomed graph. Back preserves the exact visit,
// while Up navigates to its registered parent, regardless of the launcher.
const auto jumpTo=[&](QString role) {
    const auto id=ids[role].toString();
    map.property("jump").callWithInstance(map,{id});
    return wait([&]{return atlas->property("canStep").toBool() && atlas->property("currentId").toString()==id;},role.toUtf8().constData());
};
const auto openTool=[&](QString role,QString parent) {
    map.property("openSelection").callWithInstance(map);
    const auto expected=nav.addressFor(ids[role].toString(),ids[parent].toString(),{});
    return wait([&]{
        auto *up=item(role+"Parent");
        return up && up->isEnabled() && item(role+"Graph") && address()==expected;
    },"tool location");
};
if (!jumpTo("calendar")) return 221;
map.property("zoomAt").callWithInstance(map,{1.3});
const auto zoom=atlas->property("zoom");
const auto visits=map.property("backTrail").property("length").toInt();
if (!openTool("calendar","apps")) return 222;
capture("CalendarRoute.png",40);
if (!call("choose",{5,1}) || !wait([&]{
    auto *location=item("calendarUrl");
    return location && location->property("text").toString()==address() && !item("calendarParent");
},"Calendar URL") || !call("choose",{5,0}) || !item("calendarParent")) return 227;
if (!press("householdBack") || !wait([&]{return atlas->property("canStep").toBool();},"return after Calendar") ||
    atlas->property("zoom")!=zoom || map.property("backTrail").property("length").toInt()!=visits ||
    address()!=nav.addressFor(ids["calendar"].toString(),ids["apps"].toString(),{})) return 223;
if (!openTool("calendar","apps") || !press("calendarParent") ||
    !wait([&]{return atlas->property("canStep").toBool() && atlas->property("currentId").toString()==ids["apps"].toString()
        && address()==nav.addressFor(ids["apps"].toString(),ids["home"].toString(),{});},"Calendar Up")) return 224;
capture("AppsRoute.png",60);
if (!jumpTo("gyro") || !openTool("gyro","home") || !call("leave") ||
    !wait([&]{return view.property("mapOpen").toBool() && atlas->property("canStep").toBool() &&
        address()==nav.addressFor(ids["gyro"].toString(),ids["home"].toString(),{});},"Back from Gyro")) return 230;
if (!jumpTo("settings") || !openTool("settings","home") || !press("settingsGraph") ||
    !wait([&]{return atlas->property("canStep").toBool() && atlas->property("currentId").toString()==ids["settings"].toString()
        && view.property("mapOpen").toBool();},"Settings globe")) return 225;
if (!jumpTo("mood") || !openTool("mood","home") || !press("moodParent") ||
    !wait([&]{return atlas->property("canStep").toBool() && address()=="/garden/"+ids["home"].toString();},"Mood Up")) return 226;
qInfo()<<"Atlas tool URLs, Back, Up and 3D reveal passed";
if (!browse(ids["library"].toString()) || !wait([&]{return item("atlasShape_quiz") && item("atlasShape_music");},
    "project shapes")) return 203;
capture("LibraryGraph.png",85);
const auto place=address();
const auto history=[&]{return map.property("backTrail").property("length").toInt();};
const int trail=history();
// Orbit is a Garden view. Turning and changing views never add visits.
// Enter a project, then reverse the visit to the same front sculpture.
if (!press("atlasOrbitToggle") || !wait([&]{return item("atlasOrbit_1");},"Library Orbit") ||
    address()!=place || history()!=trail || !atlas->property("showOrbit").toBool()) return 231;
if (!press("atlasOrbit_1") || item("atlasOrbit")->property("current").toInt()!=1 ||
    address()!=place || history()!=trail) return 232;
// Measure the full projected group, including the front caption. Resizing
// must leave the same project at the focus used by the detail transition.
auto *ring=item("atlasOrbit");
if (!wait([&]{return std::abs(ring->property("turn").toReal()-1)<.001;},"Orbit at rest")) return 232;
const auto centeredOrbit=[&]{
    qreal top=ring->height(), bottom=0;
    for (int i=0;i<ring->property("count").toInt();++i) {
        auto *card=item(QString("atlasOrbit_%1").arg(i));
        if (!card) return false;
        auto *caption=find(find,card,"orbitCaption");
        if (!caption) return false;
        const auto bounds=caption->mapRectToItem(ring,caption->boundingRect());
        if (bounds.left()<0 || bounds.right()>ring->width() ||
            (ring->width()>=600 && caption->property("truncated").toBool())) {
            qWarning()<<"Orbit caption does not fit"<<i<<bounds<<ring->size();
            return false;
        }
        top=qMin(top,card->y());
        bottom=qMax(bottom,card->y()+card->height());
    }
    const auto *frontCard=item("atlasOrbit_1");
    const auto focus=frontCard->y()+frontCard->property("size").toReal()/2;
    const auto below=ring->height()-bottom;
    qInfo()<<"Orbit margins"<<ring->size()<<top<<below;
    return top>=0 && below>=0 && std::abs(top-below)<2 &&
        std::abs(focus-ring->height()*ring->property("frontY").toReal())<1;
};
if (!wait([&]{return orbitGrade(forestGrade,true);},"Orbit lighting")) return 232;
capture("LibraryOrbit.png",60);
if (!centeredOrbit()) return 232;
if (QGuiApplication::platformName()=="offscreen") {
    const auto original=window->size();
    for (const auto &size:{QSize(680,720),QSize(1366,500),QSize(1440,960),original}) {
        window->resize(size);
        QCoreApplication::processEvents();
        if (!centeredOrbit()) return 232;
        capture(QString("LibraryOrbit-%1.png").arg(size.width()),5);
    }
}
if (!press("atlasOrbit_1") || !wait([&]{
    return atlas->property("canStep").toBool() && atlas->property("showPreview").toBool() &&
        item("atlasBack") && address()!=place && !item("atlasOrbitToggle");
},"Orbit into project")) return 233;
const auto orbitAddress=address();
capture("OrbitDetail.png",60);
if (!press("atlasBack") || !wait([&]{
    return atlas->property("canStep").toBool() && address()==place && history()==trail &&
        item("atlasOrbit_1") && item("atlasOrbit")->property("current").toInt()==1;
},"Back to Orbit")) return 234;
capture("OrbitReturn.png",60);
if (!press("atlasForward") || !wait([&]{
    return atlas->property("canStep").toBool() && address()==orbitAddress && atlas->property("showPreview").toBool();
},"Forward to same project") || !press("atlasBack") || !wait([&]{
    return atlas->property("canStep").toBool() && address()==place && history()==trail &&
        item("atlasOrbit_1") && item("atlasOrbit")->property("current").toInt()==1;
},"Reverse to same sculpture")) return 235;
if (!press("atlasBrowse") || !wait([&]{return item("atlasListToggle");},"grid")) return 204;
if (!wait([&]{return orbitGrade(forestGrade,false);},"Browse lighting")) return 204;
capture("LibraryGrid.png",45);
if (!press("atlasListToggle") || !item("atlasBrowsePanel")->property("listView").toBool()) return 205;
capture("LibraryList.png",45);
if (!press("atlasGraph") || !wait([&]{return atlas->property("graphReveal").toReal()==1;},"graph") ||
    address()!=place || history()!=trail) return 206;
const auto before=atlas->property("zoom").toReal();
map.property("zoomAt").callWithInstance(map,{1.8});
if (atlas->property("zoom").toReal()<before*1.79) return 207;
capture("Approach.png",80);
// Create in the current Atlas pane, then return to the saved Crux. The
// project picker only shares the saved body, never an unfinished draft.
if (!press("atlasBrowse") || !wait([&]{return item("atlasListToggle");},"create in list") ||
    !item("atlasNewCrux") || item("atlasNewCrux")->property("text").toString()!="New" ||
    !press("atlasNewCrux") || !wait(ready,"Builder from Atlas") || item("builderRecent0") ||
    studio->property("heading").toString()!="New project") return 208;
capture("NewCrux.png",45);
if (!press("builderNew_file")) return 208;
if (!item("builderName")) {
    if (!wait([&]{return facing(0);},"face file tool")) return 209;
    turnKey(Qt::Key_Return);
}
if (!item("builderName") || !item("builderBody")) return 210;
item("builderName")->setProperty("text","Our story");
item("builderBody")->setProperty("text","Opening line");
if (!press("builderSave") || !wait([&]{
    return !studio->property("visible").toBool() && item("atlasBuilder") &&
        atlas->property("available").toBool() && atlas->property("currentId").toString()!=ids["library"].toString();
},"new project in Atlas")) return 211;
const auto created=atlas->property("currentId").toString();
const auto savedRoute=nav.addressFor(created,ids["library"].toString(),{});
if (address()!=savedRoute || history()!=trail+1) return 212;
#ifndef HOME_DEVICE
{
    capture("InviteToBuild.png",65);
    BrowserCapture browser;
    const auto owner=files.localUrl();
    if (files.openProjectVisit("bad:fragment") || browser.count ||
        nav.builderCommand({{"action","invite"},{"id",created}},atlas->property("revision").toString())) return 219;
    if (!press("atlasInvite") || !wait([&]{return browser.count==1;},"invite to build")) return 213;
    const auto fragment=browser.url.fragment().split(':');
    if (browser.url.adjusted(QUrl::RemoveFragment)!=owner.adjusted(QUrl::RemoveFragment) ||
        fragment.size()!=3 || fragment[0]!="visit" || QUuid(fragment[1]).isNull() || fragment[2]!=owner.fragment()) return 214;
    QNetworkAccessManager client;
    client.setProxy(QNetworkProxy::NoProxy);
    QNetworkRequest endpoint(owner.resolved(QUrl("/api/builder-project")));
    endpoint.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
    endpoint.setRawHeader("Authorization","Bearer "+owner.fragment().toLatin1());
    endpoint.setRawHeader("Origin",owner.adjusted(QUrl::RemovePath|QUrl::RemoveFragment|QUrl::RemoveQuery).toEncoded());
    endpoint.setHeader(QNetworkRequest::ContentTypeHeader,"application/json");
    const auto exchange=[&](const QJsonObject &body) {
        auto *reply=client.post(endpoint,QJsonDocument(body).toJson(QJsonDocument::Compact));
        if (!wait([&]{return reply->isFinished();},"Builder visit") || reply->error()!=QNetworkReply::NoError)
            return QJsonObject{};
        return QJsonDocument::fromJson(reply->readAll()).object();
    };
    const auto claim=exchange({{"action","claim"},{"inviteId",fragment[1]}});
    const auto grant=claim.value("grant").toString();
    if (grant.isEmpty() || claim.value("project").toObject()["body"]!="Opening line") return 215;
    const auto revision=atlas->property("revision").toString();
    const auto reply=exchange({{"action","update"},{"grant",grant},{"body","Written together"},{"confirm",true}});
    if (!reply.value("saved").toBool() || !wait([&]{
        return atlas->property("available").toBool() && atlas->property("revision").toString()!=revision &&
            address()==savedRoute;
    },"Atlas refresh after shared save")) return 216;
    if (!exchange({{"action","release"},{"grant",grant}}).value("released").toBool()) return 218;
    if (!press("atlasBuilder") || !wait(ready,"reopen shared project") ||
        engine.newQObject(studio).property("original").property("body").toString()!="Written together") return 217;
    if (!press("builderMode") || !item("builderBody")) return 228;
    item("builderBody")->setProperty("text","After collaboration");
    if (!item("builderGraph") || item("builderGraph")->isEnabled() ||
        !press("builderSave") || !wait(ready,"edit in place") || !press("builderGraph") ||
        !wait([&]{return atlas->property("canStep").toBool() && address()==savedRoute &&
            !atlas->property("showPreview").toBool() && !atlas->property("showBrowse").toBool() &&
            atlas->property("dimensions").toInt()==3;},"same Crux after save in 3D") || history()!=trail+1) return 229;
    capture("ProjectRoute.png",60);
}
#endif
// Browse treats an Apps Graft as a launch point. Back retains Atlas' place.
if (!browse(ids["apps"].toString())) return 255;
map.property("switchView").callWithInstance(map,{1});
const auto pinnedResult=[&] {
    const auto contents=map.property("contents");
    for (int i=0;i<contents.property("length").toInt();++i) {
        auto row=contents.property(i);
        if (row.property("id").toString()==appId) return row;
    }
    return QJSValue();
};
if (!wait([&]{return pinnedResult().isObject();},"Graft in Apps contents")) return 232;
const auto graftUrl=nav.addressFor(appId,ids["library"].toString(),{{"graftId",ids["apps"]}});
map.property("selectResult").callWithInstance(map,{pinnedResult()});
if (!wait([&]{return atlas->property("canStep").toBool() && address()==graftUrl;},"Atlas Graft address")) return 233;
map.property("switchView").callWithInstance(map,{3});
map.property("openSelection").callWithInstance(map);
if (!wait(ready,"run from Atlas") || !item("builderPlayer") || address()!=graftUrl ||
    !press("builderBack") || !wait([&]{return !studio->property("visible").toBool() &&
        atlas->property("canStep").toBool() && address()==graftUrl;},"Back to Graft")) return 234;
capture("BuilderAppGraph.png",65);
// The globe in the player reveals the same App, including its origin.
map.property("openSelection").callWithInstance(map);
if (!wait(ready,"return to player") || !press("builderGraph") ||
    !wait([&]{return !studio->property("visible").toBool() &&
        atlas->property("canStep").toBool() && address()==graftUrl;},"reveal player Graft")) return 235;
// Follow the same edge in reverse. The app is related to Apps, not its
// containing Garden. Back must retain the original Apps shortcut context.
const auto reverseUrl=nav.addressFor(ids["apps"].toString(),ids["home"].toString(),{{"graftId",appId}});
map.property("followNeighbor").callWithInstance(map,{ids["apps"].toString()});
if (!wait([&]{return atlas->property("canStep").toBool() && address()==reverseUrl &&
        map.property("containerRow").property("id").toString()==ids["home"].toString();},"reverse Graft") ||
    !press("atlasBack") || !wait([&]{return atlas->property("canStep").toBool() &&
        address()==graftUrl && map.property("containerRow").property("id").toString()==ids["library"].toString();},
        "Back to shortcut")) return 235;
qInfo()<<"Builder app, Graft, shelf, player and Atlas return passed";
const auto json=QJsonDocument(QJsonObject{{"builder",made},{"app-graft",true}}).toJson(QJsonDocument::Compact);
std::puts(json.constData());
return 0;
