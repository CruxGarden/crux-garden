// Two disconnected folders contain Work/Brief.txt. Resolve by the displayed
// folder, never by a presumed order. Use the remote through the real popup.
auto *searchPopup = window->findChild<QObject *>("gyroFileSearch");
const auto backToChat = [&] {
    return wait([&]{return !chat->property("choosing").toBool();}) &&
        local.property("reader").isNull() && window->property("engaged").toBool() &&
        chat->property("topicKey")==conversation && window->property("focusReply")==followUp;
};
const auto search = [&](const QString &title) {
    if (!searchPopup || !submit("Open my file " + title) ||
        !wait([&]{return searchPopup->property("opened").toBool() && focused("gyroFileQuery");})) return false;
    remoteKey(Qt::Key_Select);
    return finished();
};
QSet<QString> openedLabels;
for (int i=0; i<2; ++i) {
    if (!search("Brief") || !wait([&]{return focused("gyroFileOpen0");}) ||
        local.property("matches").property("length").toInt()!=2 ||
        !step(Qt::Key_Down,"gyroFileOpen1") || !step(Qt::Key_Down,"gyroFileBack") ||
        !step(Qt::Key_Up,"gyroFileOpen1") || (!i && !step(Qt::Key_Up,"gyroFileOpen0"))) return 237;
    const auto label=window->activeFocusItem()->property("text").toString();
    const auto branch=label.section('\n',1).section(" › ",0,0);
    if ((branch!="Harbor" && branch!="Hill") || label!="Brief.txt\n"+branch+" › Work" ||
        openedLabels.contains(branch)) return 238;
    openedLabels.insert(branch);
    if (i) capture("GyroFileCopies.png",24);
    remoteKey(Qt::Key_Select);
    if (!finished() || local.property("reader").property("text").toString()!=branch+" original") return 239;
    remoteKey(Qt::Key_Back);
    if (!backToChat()) return 239;
}
// The extra Shared/Work pair has identical labels even with two levels.
if (!search("Minutes") || local.property("matches").property("length").toInt()!=0 ||
    !chat->property("searchNotice").toString().contains("Choose one in Library") ||
    control("gyroFileOpen0")) return 240;
remoteKey(Qt::Key_Back);
if (!backToChat()) return 240;
qInfo()<<"Remote opened both imported copies and refused indistinguishable results after restart";

// Inspect the actual shelf before and after the edit. The command may
// only touch the chosen ID even when the two bodies have identical names.
QMap<QString,QString> copies;
QVariant revision;
QString libraryId;
const auto changeAccess=[&](const QString &level) {
    QVariantMap result;
    const auto listener=QObject::connect(&files,&FileSession::result,window,
        [&](QVariantMap packet){result=packet;});
    const bool sent=files.send({{"op","gyroAccess"},{"id",libraryId},{"revision",revision},{"value",level}});
    const bool retired=level=="drafts" || (local.property("actionChoice").isNull() &&
                                            local.property("proposal").isNull());
    const bool read=sent && wait([&]{return !result.isEmpty();});
    QObject::disconnect(listener);
    revision=result["revision"];
    return retired && read && !result.contains("error") && result["gyroAccess"]==level;
};
const auto verifyCopies = [&](bool tagged) {
    QVariantMap result;
    const auto listener=QObject::connect(&files,&FileSession::result,window,
        [&](QVariantMap packet){result=packet;});
    const bool read=files.send({{"op","read"}}) && wait([&]{return !result.isEmpty();});
    QObject::disconnect(listener);
    if (!read || result.contains("error")) return false;
    const auto rows=result["rows"].toList();
    revision=result["revision"];
    libraryId=rows.value(0).toMap()["id"].toString();
    if (libraryId.isEmpty() || !revision.isValid()) return false;
    QMap<QString,QString> current;
    for (const auto &entry:rows) {
        const auto row=entry.toMap();
        if (row["title"]!="Brief.txt") continue;
        const auto work=rows.value(row["parent"].toInt()).toMap();
        const auto branch=rows.value(work["parent"].toInt()).toMap()["title"].toString();
        const auto id=row["id"].toString();
        if (work["title"]!="Work" || !openedLabels.contains(branch) || current.contains(branch) ||
            id.isEmpty() || current.values().contains(id) ||
            row["tags"].toList().contains("review")!=(tagged && branch=="Hill")) return false;
        current.insert(branch,id);
    }
    if (copies.isEmpty()) copies=current;
    return current.size()==2 && current==copies;
};
#if defined(Q_OS_MACOS) || defined(Q_OS_LINUX)
{
    // Revoke between sending the second page request and processing its
    // reply. A new reader on the same worker must only see its own pages.
    if (!verifyCopies(false) || !search("Understory") || !focused("gyroFileOpen0")) return 230;
    remoteKey(Qt::Key_Select);
    if (!finished() || !wait([&]{return focused("documentBack");})) return 230;
    auto *document=window->findChild<QQuickItem *>("homeDocument");
    if (!document || !wait([&]{return document->property("pages").toInt()==2;}) ||
        !changeAccess("search") || !focused("documentBack")) return 230;
    const auto retired=document->property("token").toString();
    bool leaked=false;
    QObject observer;
    QObject::connect(&files,&FileSession::documentReady,&observer,
        [&](const QString &token,int,const QVariantMap &){ if (token==retired) leaked=true; });
    remoteKey(Qt::Key_Right);
    if (retired.isEmpty() || !document->property("busy").toBool() ||
        document->property("page").toInt()!=2 || !changeAccess("off") ||
        !backToChat() || files.documentPage(retired,1,1200) || !changeAccess("drafts")) return 231;
    if (!search("Understory") || !focused("gyroFileOpen0")) return 232;
    remoteKey(Qt::Key_Select);
    QString reopened;
    if (!finished() || !DocumentCheck::read(window,wait,remoteKey,capture,reopened) ||
        !backToChat() || files.documentPage(reopened,1,1200) || retired==reopened || leaked) {
        qWarning()<<"PDF remote check failed in Gyro";
        return 232;
    }
    qInfo()<<"Gyro blocked a revoked PDF page and reopened the original after restart";
    std::puts("gyro-offline-pdf-v1");
}
#endif
const auto showChoices = [&](const QString &command) {
    return submit(command) && wait([&]{
        return dialog->property("opened").toBool() && focused("gyroActionChoice0") &&
            control("gyroActionChoice1") && !control("gyroActionConfirm");
    });
};
const auto selectHill = [&] {
    const auto target=QStringLiteral("Brief.txt\nFile in “Hill › Work”");
    if (window->activeFocusItem()->property("text")!=target &&
        !step(Qt::Key_Down,"gyroActionChoice1")) return false;
    if (window->activeFocusItem()->property("text")!=target) return false;
    remoteKey(Qt::Key_Select);
    return finished();
};
const auto tagRequest=QStringLiteral("Tag Brief.txt with #review");
if (!verifyCopies(false) || !showChoices(tagRequest)) return 241;
// A revoked choice must disappear immediately, including during the fade.
if (!changeAccess("off") || !backToChat() || !changeAccess("drafts")) return 242;
if (!showChoices(tagRequest) || !selectHill() ||
    local.property("proposal").property("folder").toString()!="Hill › Work" ||
    !focused("gyroActionCancel") || !verifyCopies(false)) return 243;
if (!changeAccess("search") || !backToChat() || !changeAccess("drafts") || !verifyCopies(false)) return 244;
if (!showChoices(tagRequest) || !selectHill() || !focused("gyroActionCancel")) return 245;
remoteKey(Qt::Key_Back);
if (!backToChat() || !verifyCopies(false)) return 245;
if (!showChoices(tagRequest) || !selectHill() ||
    !step(Qt::Key_Right,"gyroActionConfirm")) return 245;
remoteKey(Qt::Key_Select);
if (!finished() || !verifyCopies(true) || !press("gyroActionCancel") || !backToChat() ||
    !change("Undo") || !verifyCopies(false)) return 246;
qInfo()<<"Gyro cleared revoked choices and tagged and undid only the selected copy";

const auto originalRoute=nav.route();
if (!showChoices("Show Brief.txt in Atlas") || !selectHill() ||
    !wait([&]{
        auto *atlas=window->findChild<QObject *>("homeMap");
        return atlas && nav.privateAtlas() && atlas->property("available").toBool() &&
            atlas->property("routeProgress").toReal()==1 && atlas->property("currentId")==copies["Hill"];
    })) return 247;
auto *atlas=window->findChild<QObject *>("homeMap");
QPointer<QObject> privatePane=atlas;
auto *field=atlas->findChild<QQuickItem *>("mapSearch");
auto *rail=atlas->findChild<QQuickItem *>("mapNeighbors");
if (!field || !rail) return 248;
field->forceActiveFocus(Qt::TabFocusReason);
field->setProperty("text","Brief");
remoteKey(Qt::Key_Return);
const auto labels=[&](auto &self,QQuickItem *item,QSet<QString> &found)->void {
    if (!item->isVisible()) return;
    if (item->objectName()=="atlasResultGroup")
        found.insert(item->property("text").toString().section(" · ",-1));
    for (auto *child:item->childItems()) self(self,child,found);
};
if (!wait([&]{
        QSet<QString> found;
        labels(labels,rail,found);
        return rail->hasActiveFocus() && rail->property("count").toInt()==2 &&
            found==QSet<QString>{"Harbor › Work","Hill › Work"};
    })) return 249;
const auto results=engine.newQObject(atlas).property("results");
if (results.property(0).property("group").toString()=="Harbor › Work") {
    remoteKey(Qt::Key_Down);
    remoteKey(Qt::Key_Up);
} else remoteKey(Qt::Key_Down);
const auto index=rail->property("currentIndex").toInt();
if (results.property(index).property("group").toString()!="Harbor › Work") return 250;
remoteKey(Qt::Key_Select);
if (!wait([&]{return atlas->property("currentId")==copies["Harbor"];}) ||
    !press("atlasMeta") || !wait([&]{
        const auto detail=engine.newQObject(atlas).property("detail");
        return detail.property("id").toString()==copies["Harbor"] &&
            detail.property("text").toString()=="Harbor original";
    }) || !press("atlasClose") ||
    !wait([&]{
        // The probe pumps events outside exec(). Let the loader destroy
        // this private pane before the next request for Atlas.
        QCoreApplication::sendPostedEvents(nullptr,QEvent::DeferredDelete);
        return !privatePane && !nav.privateAtlas() && !window->property("mapOpen").toBool() &&
            view.property("headerEnabled").toBool();
    }) || nav.route()!=originalRoute ||
    !call("enter") || !call("changeView",{true}) || !wait([&]{return control("gyroModel");}) ||
    !backToChat()) return 251;
qInfo()<<"Private Atlas matched both folder labels and opened the selected original by ID";
std::puts("gyro-offline-copies-v1");
