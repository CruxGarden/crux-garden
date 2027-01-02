// Drive the installed app against the same disposable owner as the rest of Home.
auto *studio=window->findChild<QObject *>("homeBuilder");
auto find=[&](auto &self,QQuickItem *item,const QString &name)->QQuickItem * {
    if (!item->isVisible()) return nullptr;
    if (item->objectName()==name) return item;
    for (auto *child:item->childItems()) if (auto *hit=self(self,child,name)) return hit;
    return nullptr;
};
const auto item=[&](QString name){ return find(find,window->contentItem(),name); };
// Only inspect visible chrome in this disposable Home. Real project titles
// must always be shown as entered, even if they match an old heading.
const auto hasWordmark=[&](auto &self,QQuickItem *node)->bool {
    if (!node->isVisible()) return false;
    const auto text=node->property("text").toString().simplified().toLower();
    if (text=="crux garden" || text=="crux garden." ||
        node->property("source").toUrl().path().endsWith("/classic/wordmark.png")) return true;
    for (auto *child:node->childItems()) if (self(self,child)) return true;
    return false;
};
const auto press=[&](QString name) {
    auto *button=item(name);
    if (!button || !button->isEnabled() || !QMetaObject::invokeMethod(button,"click")) {
        qWarning()<<"Unavailable Home control"<<name<<studio->property("message")<<studio->property("problem");
        return false;
    }
    return true;
};
const auto ready=[&] {
    return studio->property("opened").toBool() && studio->property("pending").toString().isEmpty()
        && !studio->property("revision").toString().isEmpty();
};
// Exercise the same picker and the owner-backed destinations in both directions.
const auto preference=window->property("lightChoice");
const auto weather=window->property("climateChoice");
const auto motion=engine.rootContext()->contextProperty("systemStill");
auto *mood=window->findChild<QObject *>("homeMoodPanel");
const auto opened=[&]{return mood->property("opened").toBool();};
const auto atDesk=[&]{return item("classicBuilder") && item("classicBuilder")->isEnabled();};
if (!mood || !studio || !wait([&]{return window->property("headerEnabled").toBool();},"Home controls") ||
    !call("openMood") || !wait(opened,"Mood")) return 201;
if (!press("moodShimmer") || !window->property("pearl").toBool() ||
    !press("moodShimmer") || window->property("pearl").toBool()) return 221;
if (item("moodGyro pace") && (!press("moodGyro pace") || !window->property("slowGyro").toBool() ||
    !press("moodGyro pace") || window->property("slowGyro").toBool())) return 222;
if (!press("moodInterface")) return 201;
if (!window->property("classic").toBool() || !engine.rootContext()->contextProperty("systemStill").toBool()) return 202;
capture("ClassicMood.png",20);
if (!press("moodDone") || !wait(atDesk,"Classic desktop") ||
    hasWordmark(hasWordmark,window->contentItem())) return 203;
capture("ClassicWelcome.png",25);
const auto sendKey=[&](int code) {
    for (auto type:{QEvent::KeyPress,QEvent::KeyRelease}) {
        QKeyEvent event(type,code,Qt::NoModifier);
        QCoreApplication::sendEvent(window,&event);
    }
};
item("classicBuilder")->forceActiveFocus(Qt::TabFocusReason);
sendKey(Qt::Key_Down);
if (!item("classicLibrary") || !item("classicLibrary")->hasActiveFocus()) return 214;
sendKey(Qt::Key_Up);
sendKey(Qt::Key_Return);
if (!wait(ready,"Classic Builder") || item("builderOrbit")) return 204;
capture("ClassicProjects.png",25);
if (!press("builderNew_quiz") || !item("builderName")) return 205;
item("builderName")->setProperty("text","Family quiz");
if (!press("builderSave") || !wait(ready,"Save Classic quiz") || !item("builderQuizAnswer0")) return 206;
const auto project=view.property("atlasAddress").toString();
capture("ClassicQuiz.png",25);
if (!press("builderBack") || !wait([&]{return ready() && item("builderRecent0");},"Return to Classic projects") ||
    !press("builderRecent0") || !wait(ready,"Reopen Classic quiz") || view.property("atlasAddress").toString()!=project ||
    !press("builderBack") || !wait(ready,"Project list") || !press("builderNew_app") || !item("builderName")) return 207;
item("builderName")->setProperty("text","Classic scores");
if (!press("builderSave") || !wait(ready,"Save Classic app") || !press("builderApps") ||
    !wait(ready,"Add Classic app") || !press("builderBack") || !wait(ready,"Project list") || !press("builderBack") || !wait(atDesk,"Return to Classic desktop")) return 207;
if (!press("classic_apps") || !settled(2) || !item("classicApp_builder")) return 208;
capture("ClassicApps.png",25);
if (!press("classicApp_builderApp") || !wait(ready,"Launch Classic app") || !press("appPlus_1") ||
    !view.property("atlasAddress").toString().contains("?graft=") ||
    !press("builderBack") || !wait([&]{return !studio->property("visible").toBool();},"Back to Classic Apps")) return 223;
if (!press("classic_home") || !settled(0) || !press("classicLibrary") ||
    !wait([&]{return window->property("mapOpen").toBool() && item("atlasBrowsePanel");},"Classic Library")) return 209;
capture("ClassicLibrary.png",45);
if (!item("atlasWorkspace") || !QMetaObject::invokeMethod(item("atlasWorkspace"),"dismissed")) return 210;
if (!wait(atDesk,"Leave Library") || !press("classicStart") || hasWordmark(hasWordmark,window->contentItem()) ||
    !press("classicStart_mood") ||
    !nav.busy() || !wait(opened,"Classic Mood")) return 211;
if (!press("moodInterface") || window->property("classic").toBool() ||
    engine.rootContext()->contextProperty("systemStill")!=motion || !press("moodDone") ||
    !wait([&]{return window->property("headerEnabled").toBool();},"Plasma again")) return 212;
if (window->property("lightChoice")!=preference || window->property("climateChoice")!=weather || item("classicStart")) return 213;
capture("PlasmaAgain.png",40);
const auto scenes=engine.rootContext()->contextProperty("localMoodGallery").toList();
for (int i=0;i<scenes.size();++i) {
    const QString id=scenes.at(i).toMap().value("id").toString();
    if (!wait([&]{return window->property("headerEnabled").toBool();},"Open controls") ||
        !call("openMood") || !wait(opened,"Mood") || !press("moodTemplates") ||
        !wait([&]{return item("artGallery") && item("artGallery")->hasActiveFocus();},"Gallery focus")) return 215;
    if (!i) capture("Templates.png",55);
    item("artGallery")->setProperty("currentIndex",i);
    sendKey(Qt::Key_Return);
    if (!wait([&]{return window->property("interfaceId").toString()==id &&
                !opened() && item("artHome_Library") &&
                (scenes.at(i).toMap().value("professional").toBool() ? item("workHome")!=nullptr :
                 (item("localArtwork") && item("localArtwork")->property("status").toInt()==1));},"Load artwork")) return 216;
    if (!wait([&]{return item("artHome_Library")->isEnabled();},"Enable template") ||
        hasWordmark(hasWordmark,window->contentItem())) return 221;
    item("artHome_Library")->forceActiveFocus(Qt::TabFocusReason);
    capture("Mood-"+id+".png",28);
    sendKey(Qt::Key_Right);
    if (!item("artHome_Apps") || item("artHome_Library")->hasActiveFocus()) return 217;
    if (scenes.at(i).toMap().value("professional").toBool()) {
        // The pointer and Return must refer to the same destination.
        for (const auto name:{"artHome_Apps","artHome_Library"}) {
            auto *target=item(name);
            const auto point=target->mapToScene({target->width()/2,target->height()/2});
            QMouseEvent hover(QEvent::MouseMove,point,point,window->mapToGlobal(point),
                              Qt::NoButton,Qt::NoButton,Qt::NoModifier);
            QCoreApplication::sendEvent(window,&hover);
            if (!target->hasActiveFocus()) return 222;
        }
    }
    if (!i) {
        item("artHome_Library")->forceActiveFocus(Qt::TabFocusReason);
        sendKey(Qt::Key_Return);
        if (!wait([&]{return item("atlasBrowsePanel") && item("atlasWorkspace");},"Art Library")) return 218;
        capture("ArtLibrary.png",40);
        QMetaObject::invokeMethod(item("atlasWorkspace"),"dismissed");
        if (!wait([&]{return item("artHome_Library");},"Leave art Library")) return 219;
    }
}
if (!scenes.empty() && (!press("artHome_Mood") || !wait(opened,"Art Mood") || !press("moodInterface") ||
        window->property("custom").toBool() || !press("moodDone"))) return 220;
qInfo()<<"Local template count"<<scenes.size();
qInfo()<<"Classic desktop, Builder, Library, Apps and return to Plasma verified";
return 0;
