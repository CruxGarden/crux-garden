#pragma once
#include <QElapsedTimer>
#include <QQmlExpression>
#include <QImage>
#include <QRandomGenerator>
#include <QTemporaryDir>
#include <QThread>

// This probe runs against a new directory only. Drive the same picker and
// service as a regular launch, including the private pipe and profile ticket.
static bool chooseTestProfile(ProfileGate &profiles, const QTemporaryDir &scratch,
                              const QString &name, int role=-1) {
    QTimer::singleShot(0,&profiles,[name,role] {
        for (auto *window:QGuiApplication::topLevelWindows()) {
            auto *field=window->findChild<QObject *>("profileName");
            if (!field) continue;
            auto *pin=window->findChild<QObject *>("profilePin");
            auto *repeat=window->findChild<QObject *>("profileRepeat");
            if (pin && repeat) {
                if (name.isEmpty()) {
                    auto *picker=window->findChild<QObject *>("profilePicker");
                    if (!picker) { window->close(); return; }
                    picker->setProperty("currentIndex",0);
                } else if (role>=0) {
                    window->setProperty("creating",true);
                    auto *choice=window->findChild<QObject *>("profileRole");
                    auto *admin=window->findChild<QObject *>("profileCurrent");
                    if (!choice || !admin) { window->close(); return; }
                    admin->setProperty("text","265107");
                    choice->setProperty("currentIndex",role);
                }
                field->setProperty("text",name);
                pin->setProperty("text","265107");
                repeat->setProperty("text",pin->property("text"));
                QMetaObject::invokeMethod(window,"submit");
            }
            if (!window->property("warning").toString().isEmpty()) window->close();
        }
    });
    QTimer timeout;
    QObject::connect(&timeout,&QTimer::timeout,&profiles,[]{
        for (auto *window:QGuiApplication::topLevelWindows()) window->close();
    });
    timeout.start(15000);
    if (!profiles.unlock(scratch.path())) {
        qWarning("Temporary profile creation failed");
        return false;
    }
    return true;
}
static bool exercisePicker(ProfileGate &profiles, const QTemporaryDir &scratch) {
    if (!scratch.isValid() || !QDir(scratch.path()).isEmpty()) return false;
    {
        ProfileGate first;
        if (!chooseTestProfile(first,scratch,"River") || first.profile().value("role")!="admin") return false;
        const QVariantMap mood{{"weather","snow"},{"light","dawn"}};
        const auto reply=first.transact({{"op","preferences"},{"homeName","Brook"},{"mood",mood}});
        if (reply.size()!=1 || !reply.contains("profile") || first.profile().value("mood").toMap()!=mood ||
            !first.transact({{"op","list"}}).contains("error")) return false;
    }
    QString childId,childSuffix;
    {
        ProfileGate child;
        if (!chooseTestProfile(child,scratch,"Robin",1)) return false;
        const auto p=child.profile();
        childSuffix=child.settingsSuffix();
        childId=p.value("id").toString();
        if (childSuffix.isEmpty() || childId.isEmpty() || p.value("role")!="child" ||
            p.value("homeName")=="Brook" || !p.value("mood").toMap().isEmpty() ||
            p.value("ai").toBool() || p.value("external").toBool() ||
            p.value("homeChat").toBool() || p.value("shared").toBool() ||
            !child.transact({{"op","manage"},{"pin","265107"}}).contains("error")) return false;
    }
    {
        // The most recent profile is a child. Creation must use an admin.
        ProfileGate member;
        if (!chooseTestProfile(member,scratch,"Birch",0) || member.profile().value("role")!="member" ||
            member.settingsSuffix().isEmpty() || member.settingsSuffix()==childSuffix) return false;
    }
    if (!chooseTestProfile(profiles,scratch,QString()) || profiles.profile().value("homeName")!="Brook" ||
        profiles.profile().value("mood").toMap().value("weather")!="snow") return false;
    const auto updated=profiles.transact({{"op","manage"},{"pin","265107"},{"target",childId},
                                          {"role","child"},{"shared",true}});
    if (updated.value("profiles").toList().size()!=3 || updated.size()!=1) return false;
    if (profiles.name()!="River" || !profiles.settingsSuffix().isEmpty() ||
        QDir::fromNativeSeparators(profiles.directory())!=scratch.filePath("Home-v1")) {
        qWarning("First profile did not retain its original Library and settings");
        return false;
    }
    qInfo("Role creation, admin approval and independent profile preferences passed");
    return true;
}

static int checkProfileJourney(QQuickWindow *window, QQmlContext *context) {
    const auto evaluate=[&](const QString &script) {
        QQmlExpression expression(context,window,script);
        const auto result=expression.evaluate();
        if (expression.hasError()) qWarning()<<expression.error();
        return result.toBool();
    };
    const auto wait=[&](const QString &script) {
        QElapsedTimer limit;
        limit.start();
        do {
            QCoreApplication::processEvents(QEventLoop::AllEvents,25);
            if (evaluate(script)) return true;
            QThread::msleep(12);
        } while (limit.elapsed()<6500);
        qWarning()<<"Profile check timed out"<<script<<window->size()
                  <<window->property("mapOpen")<<window->property("linked");
        evaluate("console.log('Workspace',workspace.width,conversations.width,conversations.expanded,conversations.active);true");
        return false;
    };
    const auto capture=[&](const QString &name) {
        if (!QCoreApplication::arguments().contains("--screenshots")) return;
        QElapsedTimer elapsed;
        elapsed.start();
        while (elapsed.elapsed()<1100) { QCoreApplication::processEvents(QEventLoop::AllEvents,20); QThread::msleep(12); }
        window->grabWindow().save(name);
    };
    window->resize(1360,810);
    window->show();
    if (!wait("welcomeReady && conversations.active && Number.isFinite(homeY) && Number.isFinite(homeScale) && Number.isFinite(side)")) return 151;
    // Drive real guide controls in this disposable profile. Only the test
    // supplies note text and explicitly confirms the save.
    const auto step=[&](const QString &key) {
        return wait("setupGuide.opened && setupGuide.lesson?.page.key==='"+key+"'");
    };
    const auto clickGuide=[&](const char *name) {
        // A Loader can leave the previous lesson pending deferred deletion
        // when a popup reopens. Only the current lesson owns usable actions.
        auto *guide=window->property("setupGuide").value<QObject *>();
        auto *lesson=guide ? guide->property("lesson").value<QObject *>() : nullptr;
        auto *button=lesson ? lesson->findChild<QQuickItem *>(name) : nullptr;
        if (!button || !button->isVisible() || !button->isEnabled()) {
            qWarning()<<"Unavailable guide action"<<name<<"lesson"<<bool(lesson)
                      <<"visible"<<(button && button->isVisible())
                      <<"enabled"<<(button && button->isEnabled());
            return false;
        }
        return QMetaObject::invokeMethod(button,"click");
    };
    if (!evaluate("setupGuide.open(); true") || !step("welcome")) return 180;
    capture("Guide-Welcome.png");
    if (!clickGuide("guideMore") || !wait("setupGuide.lesson.details") ||
        !clickGuide("guideNext") || !step("personalize") ||
        !clickGuide("guideNext") || !step("mood") ||
        !evaluate("setupGuide.close(); true") || !wait("!setupGuide.visible") ||
        !evaluate("setupGuide.open(); true") || !step("mood") ||
        !clickGuide("guideBack") || !step("personalize") ||
        !clickGuide("guideSkip") || !step("mood") || !clickGuide("guideSkip")) return 180;
    if (evaluate("setupGuide.lesson.network") && !clickGuide("guideNext")) return 181;
    if (!step("note") || !clickGuide("guideNext") || !wait("filesOpen")) return 182;
    auto *manager=window->findChild<QObject *>("fileManager");
    if (!manager) return 183;
    QElapsedTimer editor;
    editor.start();
    while (!manager->property("dialogReady").toBool() && editor.elapsed()<6500) {
        QCoreApplication::processEvents(QEventLoop::AllEvents,25);
        QThread::msleep(12);
    }
    auto *title=manager->findChild<QObject *>("cruxTitle");
    auto *body=manager->findChild<QObject *>("cruxNote");
    if (!manager->property("dialogReady").toBool()) {
        for (const auto *prop:{"guideRequested","guideReady","guideWriting","busy","offline","visible",
                                "editing","externalChange","searching","folder","command"})
            qWarning()<<prop<<manager->property(prop);
        return 184;
    }
    if (manager->property("dialog")!="New note" ||
        !title || !body || !title->setProperty("text","First note") || !body->setProperty("text","A seed") ||
        !QMetaObject::invokeMethod(manager,"save") || !step("find") || !evaluate("!!guideNote")) return 184;
    if (!clickGuide("guideNext") || !wait("mapOpen && conversations.location===guideNote")) return 185;
    auto *firstMap=window->findChild<QObject *>("atlasWorkspace");
    if (!firstMap || !QMetaObject::invokeMethod(firstMap,"dismissed") || !step("talk") ||
        !clickGuide("guideNext") || !wait("conversations.expanded && conversations.mode==='inbox' && !conversations.pending") ||
        !evaluate("conversations.close(); true") || !step("finish") ||
        !clickGuide("guideNext") || !wait("!setupGuide.visible && profiles.profile.desktopGuide==='done'")) return 186;
    if (!evaluate("setupGuide.open(); true") || !step("welcome") ||
        !clickGuide("guideSkip") || !wait("!setupGuide.visible")) return 187;
    qInfo("Guide, resume, private note, Atlas return and replay passed with AI off");
    if (!evaluate("conversations.open(); true") ||
        !wait("conversations.roster.me?.name==='River' && workspace.width<1050")) return 152;
    auto *trail=window->findChild<QObject *>("gardenTrail");
    auto *account=window->findChild<QObject *>("profileAction");
    if (!trail || trail->property("currentTitle").toString()!="Brook" ||
        !account || !account->property("text").toString().contains("Brook")) {
        qWarning("The unlocked profile's Home label is missing");
        return 171;
    }
    // Cover the entire working area at rest, including non-TV aspect ratios.
    auto *stage=window->findChild<QQuickItem *>("homeStage");
    auto *work=window->findChild<QQuickItem *>("workspace");
    const auto fillsWorkspace=[&] {
        if (!stage || !work) return false;
        const auto bounds=stage->mapRectToItem(work,stage->boundingRect());
        return qAbs(bounds.left())<0.5 && qAbs(bounds.top())<0.5 &&
            qAbs(bounds.right()-work->width())<0.5 && qAbs(bounds.bottom()-work->height())<0.5;
    };
    // A resize can land between the window and its anchored children. Sample
    // the mapped stage and the workspace together after the pane has settled.
    const auto checkBounds=[&](const QString &size) {
        QElapsedTimer limit;
        limit.start();
        do {
            QCoreApplication::processEvents(QEventLoop::AllEvents,25);
            if (evaluate("conversations.settled && "+size) && fillsWorkspace()) return true;
            QThread::msleep(12);
        } while (limit.elapsed()<6500);
        qWarning()<<"Profile layout"<<window->size()<<(work ? work->size() : QSizeF())
                  <<(stage && work ? stage->mapRectToItem(work,stage->boundingRect()) : QRectF());
        return false;
    };
    if (!checkBounds("workspace.width<1050 && workspace.height===810")) return 163;
    capture("Home-Conversations.png");
    window->resize(1680,640);
    if (!checkBounds("workspace.width>1200 && workspace.height===640")) return 164;
    capture("Wide-Conversations.png");
    window->resize(960,840);
    if (!checkBounds("workspace.width<700 && workspace.height===840")) return 165;
    capture("Tall-Conversations.png");
    window->resize(1360,810);
    if (!checkBounds("workspace.width>900 && workspace.height===810")) return 166;
    if (!evaluate("conversations.go('chat','home','Home'); true") ||
        !wait("!conversations.pending && !conversations.warning")) return 153;
    auto *input=window->findChild<QObject *>("conversationInput");
    if (!input || !input->setProperty("text","Set a timer")) return 154;
    if (!evaluate("conversations.send(); true") ||
        !wait("conversations.messages[0]?.text==='Set a timer' && !conversations.sending")) return 155;
    if (!evaluate("openLibrary(); true") ||
        !wait("mapOpen && conversations.expanded && conversations.messages.length===1")) return 156;
    if (!wait("workspace.fitsAtlas && conversations.place==='Library'")) return 159;
    capture("Library-Conversations.png");
    auto *map=window->findChild<QQuickItem *>("homeMap");
    auto *tab=map ? map->findChild<QQuickItem *>("atlasConversations") : nullptr;
    if (!tab || !tab->isVisible() || !QMetaObject::invokeMethod(tab,"click") ||
        !wait("conversations.scopeTitle==='Library' && conversations.mode==='inbox' && !conversations.pending"))
        { qWarning()<<"Atlas conversation control unavailable"<<map<<tab; return 160; }
    if (!evaluate("conversations.start('home','Home'); true") ||
        !wait("!conversations.pending && !conversations.warning && conversations.messages.length===0"))
        return 161;
    if (!input->setProperty("text","Which book should we read next?") ||
        !evaluate("conversations.send(); true") ||
        !wait("conversations.messages.length===1 && conversations.messages[0].text==='Which book should we read next?'"))
        return 162;
    capture("Atlas-Scoped.png");
    window->resize(390,760);
    if (!wait("conversations.covering && workspace.width===390")) return 157;
    capture("Compact-Conversations.png");
    // Exercise the installed app, private pipe and owner with a synthetic
    // multi-block photo. Never open a system picker on the user's files.
    QTemporaryDir photos;
    if (!photos.isValid()) return 167;
    QImage sample(160,160,QImage::Format_RGB32);
    QRandomGenerator random(87);
    for (int y=0; y<sample.height(); ++y)
        for (int x=0; x<sample.width(); ++x) sample.setPixel(x,y,random.generate()|0xff000000u);
    const auto photo=photos.filePath("sample.png");
    auto *dock=window->property("conversations").value<QObject *>();
    if (!dock || !sample.save(photo) || QFileInfo(photo).size()<=48*1024 ||
        !evaluate("conversations.pickerKey=conversations.key; true") ||
        !QMetaObject::invokeMethod(dock,"chooseFile",Q_ARG(QVariant,QVariant(QUrl::fromLocalFile(photo))))) return 168;
#ifdef HOME_DEVICE
    // A TV cannot choose personal files, even if its hidden action is invoked.
    auto *attach=dock->findChild<QQuickItem *>("attachMessageMedia");
    if (!attach || attach->isVisible() ||
        !evaluate("!conversations.attachment && !conversations.media && !conversations.pickerKey"
                  " && !conversations.sending && conversations.messages.length===1")) return 168;
#else
    if (!evaluate("!!conversations.attachment && !conversations.media")) return 168;
    if (!evaluate("conversations.send(); true") ||
        !wait("!conversations.sending && conversations.messages.length===2 && conversations.messages[1].attachment?.mime==='image/png' && !conversations.media")) return 169;
    if (!evaluate("conversations.openFile(conversations.messages[1]); true") ||
        !wait("conversations.media?.kind==='image' && !conversations.sending")) return 170;
    // The transfer finishes before the asynchronous Image decoder. Wait for
    // the actual viewer before pressing Back and removing the temporary file.
    QElapsedTimer decoding;
    decoding.start();
    const auto pictureReady=[&] {
        auto *image=dock->findChild<QQuickItem *>("mediaPhoto");
        if (!image || !image->isVisible() || image->property("paintedWidth").toReal()<=0) return false;
        const auto *meta=image->metaObject();
        const int index=meta->indexOfProperty("status");
        return index>=0 && image->property("status").toInt()==meta->property(index).enumerator().keyToValue("Ready");
    };
    while (!pictureReady() && decoding.elapsed()<6500) {
        QCoreApplication::processEvents(QEventLoop::AllEvents,25);
        QThread::msleep(12);
    }
    if (!pictureReady()) return 173;
    const auto opened=dock->property("media").toMap().value("source").toUrl().toLocalFile();
    if (opened.isEmpty() || QImage(opened).convertToFormat(sample.format())!=sample) return 171;
    if (!evaluate("conversations.back(); true") ||
        !wait("!conversations.media && conversations.expanded && conversations.messages.length===2") ||
        QFileInfo::exists(opened)) return 172;
#endif
    if (!evaluate("conversations.close(); true") ||
        !wait("mapOpen && workspace.enabled && !conversations.expanded")) return 158;
    // Open a different panel over Library. Neither the old Atlas title nor
    // its scoped thread may survive, even during a pending panel read.
    window->resize(1360,810);
    auto *shared=window->findChild<QObject *>("sharedFolder");
    auto *scopeAction=dock->findChild<QObject *>("locationConversation");
    if (!shared || !scopeAction || !evaluate("conversations.showShared(); true") ||
        !wait("panelArea==='shared' && !!atlasAddress && atlasAddress===gardenNav.destinations.locations.shared"
              " && conversations.location===gardenNav.locationId(atlasAddress) && conversations.place==='Shared'"
              " && !conversations.scope && !conversations.room && !conversations.messages.length")) return 174;
    if (!evaluate("conversations.open(); true") ||
        !wait("conversations.expanded && !conversations.pending && !conversations.warning") ||
        !QMetaObject::invokeMethod(scopeAction,"click") ||
        !wait("!!conversations.scope && conversations.scope===conversations.location"
              " && conversations.scopeTitle==='Shared' && !conversations.pending && !conversations.warning"))
        return 175;
    if (!QMetaObject::invokeMethod(shared,"dismissed") ||
        !wait("!panelArea && !conversations.scope && conversations.place==='Library' && !conversations.pending") ||
        !evaluate("conversations.go('lock'); true") ||
        !wait("panelArea==='people' && !!atlasAddress && atlasAddress===gardenNav.destinations.locations.people"
              " && conversations.location===gardenNav.locationId(atlasAddress)")) return 176;
    if (!evaluate("conversations.back(); conversations.close(); visitView('calendar'); true") ||
        !wait("panelArea==='agenda' && !!atlasAddress && atlasAddress===gardenNav.destinations.locations.agenda"
              " && conversations.location===gardenNav.destinations.ids.calendar && conversations.place==='Calendar'"))
        return 177;
    qInfo("Profile creation, Home chat, private panel locations and Library return passed with AI off");
#ifdef HOME_DEVICE
    std::puts("{\"guided-first-use\":true,\"profile-conversations\":true,\"tv-file-picker-denied\":true}");
#else
    std::puts("{\"guided-first-use\":true,\"profile-conversations\":true,\"profile-media\":true}");
#endif
    return 0;
}
