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
if (!wait([&]{return facing(4);},"wrap to music")) return 195;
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
capture("HomeGraph.png",85);
if (!browse(ids["library"].toString()) || !wait([&]{return item("atlasShape_quiz") && item("atlasShape_music");},
    "project shapes")) return 203;
capture("LibraryGraph.png",85);
const auto place=address();
const auto history=[&]{return map.property("backTrail").property("length").toInt();};
const int trail=history();
if (!press("atlasBrowse") || !wait([&]{return item("atlasListToggle");},"grid")) return 204;
capture("LibraryGrid.png",45);
if (!press("atlasListToggle") || !item("atlasBrowsePanel")->property("listView").toBool()) return 205;
capture("LibraryList.png",45);
if (!press("atlasGraph") || !wait([&]{return atlas->property("graphReveal").toReal()==1;},"graph") ||
    address()!=place || history()!=trail) return 206;
const auto before=atlas->property("zoom").toReal();
map.property("zoomAt").callWithInstance(map,{1.8});
if (atlas->property("zoom").toReal()<before*1.79) return 207;
capture("Approach.png",80);
const auto json=QJsonDocument(QJsonObject{{"builder",made}}).toJson(QJsonDocument::Compact);
std::puts(json.constData());
return 0;
