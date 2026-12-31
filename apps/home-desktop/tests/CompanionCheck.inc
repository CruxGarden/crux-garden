// Installed-scene check with the real private catalog and a disposable Home.
// AppHandoff disables browser, network and game launches for this profile.
#if defined(HOME_DEVICE) && defined(Q_OS_LINUX)
// Exercise the same gamepad-to-window path as the console. No hardware,
// device scan or input permissions are needed in the installed scene test.
HomePad::Input gamepad;
input_absinfo range{};
range.minimum=-32768; range.maximum=32767;
gamepad.stick.configure(range,range);
window->requestActivate();
if (!wait([&]{return QGuiApplication::focusWindow()==window && window->isActive();})) return 97;
const auto key=[&](int code) {
    const auto send=[&](int type,int control,int value) {
        input_event event{};
        event.type=type; event.code=control; event.value=value;
        gamepad.dispatch(window,event);
    };
    if (code==Qt::Key_Down) {
        send(EV_ABS,ABS_Y,30000);
        send(EV_SYN,SYN_REPORT,0);
        send(EV_ABS,ABS_Y,0);
    } else {
        int button;
        switch (code) {
        case Qt::Key_Up: button=BTN_DPAD_UP; break;
        case Qt::Key_Right: button=BTN_DPAD_RIGHT; break;
        case Qt::Key_Left: button=BTN_DPAD_LEFT; break;
        case Qt::Key_Return: button=BTN_SOUTH; break;
        case Qt::Key_Escape: button=BTN_EAST; break;
        case Qt::Key_HomePage: button=BTN_START; break;
        default: qFatal("Unmapped controller action");
        }
        send(EV_KEY,button,1);
        send(EV_KEY,button,0);
    }
    send(EV_SYN,SYN_REPORT,0);
};
#else
const auto key=[&](int code) {
    for (auto type:{QEvent::KeyPress,QEvent::KeyRelease}) {
        QKeyEvent event(type,code,Qt::NoModifier);
        QCoreApplication::sendEvent(window,&event);
    }
};
#endif
{
    auto *guide=window->findChild<QObject *>("quickStart");
    auto visible=[&]{return guide && guide->property("opened").toBool();};
    if (!guide || !wait(visible)) return 115;
    capture("Welcome.png");
    if (!window->activeFocusItem() || window->activeFocusItem()->objectName()!="quickStart_home")
        return 116;
    key(Qt::Key_Down);
    if (!window->activeFocusItem() || window->activeFocusItem()->objectName()!="quickStart_migrate")
        return 117;
    key(Qt::Key_Escape);
    if (!wait([&]{return !view.property("menuOpen").toBool();})) return 118;
    if (!call("visitView",{"settings"}) || !wait([&]{return view.property("customizing").toBool();}))
        return 119;
#ifdef HOME_DEVICE
    const int start=view.property("settingCount").toInt();
#else
    const int start=view.property("settingsRows").property("length").toInt();
#endif
    for (int i=0;i<start;++i) key(Qt::Key_Down);
    if (start<=0 || view.property("choiceRow").toInt()!=start) return 119;
    key(Qt::Key_Return);
    if (!wait(visible)) return 119;
    key(Qt::Key_Down);
    key(Qt::Key_Return);
    if (!wait([&]{
        auto *sheet=window->findChild<QObject *>("migrateSheet");
        return !view.property("menuOpen").toBool() && view.property("filesOpen").toBool()
            && sheet && sheet->property("opened").toBool();
    })) return 120;
    key(Qt::Key_Escape);
    if (!wait([&]{
        auto *sheet=window->findChild<QObject *>("migrateSheet");
        return !sheet || !sheet->property("visible").toBool();
    })) return 121;
    key(Qt::Key_Escape);
    if (!wait([&]{return !view.property("filesOpen").toBool();})) return 122;
    qInfo()<<"Getting started, remote navigation, dismissal and reopening passed";
}
{
    auto *moodPanel=window->findChild<QObject *>("homeMoodPanel");
    if (!moodPanel || !wait([&]{return view.property("headerEnabled").toBool();}) ||
        !call("openMood") || !nav.busy() || moodPanel->property("visible").toBool() ||
        !wait([&]{return moodPanel->property("opened").toBool();},"open Mood")) return 154;
    const auto ids=nav.destinations().value("ids").toMap();
    const auto address=nav.addressFor(ids["mood"].toString(),ids["home"].toString(),{});
    if (address.isEmpty() || view.property("atlasAddress").toString()!=address) return 154;
    const auto light=window->property("lightChoice");
    key(Qt::Key_Right);
    if (light==window->property("lightChoice")) return 155;
    key(Qt::Key_Left);
    if (light!=window->property("lightChoice")) return 155;
    capture("Mood.png");
    key(Qt::Key_Escape);
    if (!wait([&]{return !view.property("menuOpen").toBool();},"leave Mood")) return 156;
    qInfo()<<"Mood changed and restored Home lighting with remote input";
}
auto *household=window->findChild<QObject *>("household");
const auto houseReady=[&] {
    return household && household->property("opened").toBool() && !household->property("busy").toBool();
};
const auto dismissHouse=[&] {
    key(Qt::Key_Escape);
    return wait([&]{return !household->property("visible").toBool();});
};
if (!call("visitView",{"calendar"}) || !wait(houseReady) ||
    !household->property("calendar").toBool() || !household->property("notice").toString().isEmpty())
    return 123;
capture("Calendar.png");
key(Qt::Key_Down);
key(Qt::Key_Down);
key(Qt::Key_Return);
if (!wait([&]{return houseReady() && household->property("month").toBool();})) return 123;
capture("CalendarMonth.png");
if (!dismissHouse() || !call("visitView",{"smartHome"}) || !wait(houseReady) ||
    household->property("calendar").toBool() || !household->property("notice").toString().isEmpty())
    return 124;
capture("SmartHome.png");
if (!dismissHouse()) return 125;
auto *panel=window->findChild<QObject *>("companionPanel");
const auto opened=[&]{return panel && panel->property("opened").toBool();};
const auto closed=[&]{return !view.property("inCompanions").toBool();};
if (!panel) {qWarning()<<"Missing companion panel";return 70;}
if (!call("showSection",{2}) || !settled(2)) return 71;
{
    BrowserCapture browser;
    const auto apps=view.property("apps");
    const int count=apps.property("length").toInt();
#ifdef HOME_DEVICE
    for (int i=0;i<count;++i) if (apps.property(i).property("role").toString()=="visit") return 128;
    if (files.openVisit() || browser.count) return 128;
#else
    if (count<2 || apps.property(count-1).property("role").toString()!="visit") return 128;
    // Down to the second row, then across to the rightmost tile.
    view.setProperty("appIndex",-1);
    key(Qt::Key_Down);
    key(Qt::Key_Down);
    const int columns=view.property("appColumns").toInt();
    if (view.property("appIndex").toInt()!=columns) return 129;
    for (int i=columns;i<count-1;++i) key(Qt::Key_Right);
    if (view.property("appIndex").toInt()!=count-1 || browser.count) return 129;
    capture("VisitFamily.png");
    key(Qt::Key_Return);
    auto expected=files.localUrl();
    if (expected.host()!="127.0.0.1" || expected.hasQuery() || expected.fragment().size()!=64) return 130;
    expected.setFragment("visit:"+expected.fragment());
    if (!wait([&]{return browser.count==1;},"Connect via Apps") || browser.url!=expected || view.property("appIndex").toInt()!=count-1 ||
        view.property("preview").toInt()!=-1) return 130;
    qInfo()<<"Visit family keyboard navigation and local browser handoff passed";
#ifdef HOME_VISIT_PAIR_CHECK
#include "VisitPairCheck.inc"
#else

    // Exercise the actual personal Home child and the rendered Apps panel.
    // Hold the first outbound request on loopback, without any real peer.
    QTcpServer meeting;
    meeting.setProxy(QNetworkProxy::NoProxy);
    if (!meeting.listen(QHostAddress::LocalHost,0)) return 131;
    QNetworkAccessManager localOwner;
    localOwner.setProxy(QNetworkProxy::NoProxy);
    const auto url=files.localUrl();
    QNetworkRequest endpoint(url.resolved(QUrl("/api/visit-contacts")));
    endpoint.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
    endpoint.setRawHeader("Authorization","Bearer "+url.fragment().toLatin1());
    endpoint.setHeader(QNetworkRequest::ContentTypeHeader,"application/json");
    const auto post=[&](const QJsonObject &packet) {
        return localOwner.post(endpoint,QJsonDocument(packet).toJson(QJsonDocument::Compact));
    };
    const auto owner=[&](const QJsonObject &packet) {
        auto *reply=post(packet);
        if (!wait([&]{return reply->isFinished();},"visit owner") || reply->error()!=QNetworkReply::NoError)
            return QJsonObject{};
        return QJsonDocument::fromJson(reply->readAll()).object();
    };
    const auto first=owner({{"op","offer"},{"name","Private caller"}});
    const auto other=owner({{"op","offer"},{"name","Private peer"}});
    const auto id=first.value("id").toString();
    if (id.isEmpty() || !owner({{"op","save"},{"id",id},{"card",other.value("card")}}).value("ok").toBool())
        return 132;
    const auto setup=owner({{"op","attachMeeting"},{"id",id},{"token",QString(48,'t')},
        {"origin",QString("http://127.0.0.1:%1").arg(meeting.serverPort())}}).value("setup").toString();
    if (setup.isEmpty()) return 133;
    const auto waitId=QUuid::createUuid().toString(QUuid::Id128);
    auto *held=post({{"op","ring"},{"action","ask"},{"id",id},{"setup",setup},{"waitId",waitId}});
    const auto displayOp=[&](const QString &action) {
        return owner({{"op","display"},{"action",action},{"waitId",waitId}});
    };
    // The two HTTP connections can arrive in either order.
    if (!wait([&]{return held->isFinished() || displayOp("home").value("state").toString()=="linked";},"visit in Home")
        || held->isFinished()) return 134;
    auto *controls=files.visitControls();
    const auto stage=[&]{return controls->property("stage").toString();};
    if (!wait([&]{return stage()=="prepared";},"visit prepared") || !closed()) return 135;
    window->requestActivate();
    key(Qt::Key_Return);
    auto *remote=window->findChild<QObject *>("visitDisplay");
    if (!remote || !wait([&]{return remote->property("opened").toBool();},"visit panel")) return 136;
    key(Qt::Key_Return); // no selection yet
    if (browser.count!=1 || meeting.hasPendingConnections() || stage()!="prepared") return 137;
    key(Qt::Key_Down);
    if (!window->activeFocusItem() || window->activeFocusItem()->objectName()!="visitRing") return 138;
    key(Qt::Key_Return);
    if (!wait([&]{return stage()=="asking" && meeting.hasPendingConnections();},"visit ring")) return 139;
    key(Qt::Key_Escape);
    if (!wait([&]{return closed() && held->isFinished() && stage()=="closed";},"visit cancel") ||
        held->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt()!=502 ||
        view.property("appIndex").toInt()!=count-1 || browser.count!=1) return 140;
    qInfo()<<"Personal Home remote request and cancellation passed";

    // Simulate the private browser's side of one already approved call.
    // Real synthetic media is exercised separately between two web clients.
    const auto callId=QUuid::createUuid().toString(QUuid::Id128);
    bool videoCall=true;
    const auto callState=[&](const QString &action,bool muted) {
        return owner({{"op","callDisplay"},{"action",action},{"id",callId},{"muted",muted},{"video",videoCall}})
            .value("state").toString();
    };
    if (callState("start",false)!="linked" || !wait([&]{return stage()=="liveVideo";},"visit live")) return 141;
    key(Qt::Key_Return);
    if (!wait([&]{return remote->property("opened").toBool();},"call controls")) return 142;
    key(Qt::Key_Return);
    if (callState("sync",false)!="linked") return 143;
    key(Qt::Key_Down);
    if (!window->activeFocusItem() || window->activeFocusItem()->objectName()!="visitMute") return 144;
    key(Qt::Key_Return);
    if (!wait([&]{return stage()=="mutingVideo";},"call mute") || callState("sync",false)!="mute" ||
        callState("sync",true)!="linked" || !wait([&]{return stage()=="mutedVideo";},"call muted")) return 145;
    key(Qt::Key_Down);
    if (!window->activeFocusItem() || window->activeFocusItem()->objectName()!="visitAudio") return 149;
    key(Qt::Key_Return);
    if (!wait([&]{return stage()=="switching";},"call audio") || callState("sync",true)!="audio") return 150;
    videoCall=false;
    if (callState("sync",true)!="linked" || !wait([&]{return stage()=="muted";},"audio muted")) return 151;
    key(Qt::Key_Down);
    if (!window->activeFocusItem() || window->activeFocusItem()->objectName()!="visitEnd") return 146;
    key(Qt::Key_Return);
    if (!wait([&]{return stage()=="ending";},"call ending") || callState("sync",true)!="end" ||
        callState("stop",true)!="closed" || !wait([&]{return stage()=="closed";},"call ended")) return 147;
    key(Qt::Key_Escape);
    if (!wait(closed,"leave call controls") || view.property("appIndex").toInt()!=count-1 ||
        browser.count!=1) return 148;
    qInfo()<<"Personal Home mute, switch to audio, owner acknowledgement, hang-up and return passed";
#endif
#endif
}
if (!call("visitView",{"games"}) || !wait(opened) || panel->property("client").toString()!="gog") return 71;
const auto games=view.property("appIndex").toInt();
capture("Games.png");
if (!wait([&]{return serviceReady("gog");})) return 81;
key(Qt::Key_Down);
if (panel->property("client").toString()!="gogLibrary") return 72;
auto *backup=window->findChild<QQuickItem *>("backupInstallers");
if (!backup || !backup->isVisible() || !backup->isEnabled()) return 85;
capture("GOG.png");
key(Qt::Key_Right);
#ifndef HOME_DEVICE
key(Qt::Key_Down);
#endif
if (!backup->hasActiveFocus()) return 85;
key(Qt::Key_Left);
#ifdef HOME_DEVICE
auto *qr=window->findChild<QQuickItem *>("gogCode");
if (!qr || !qr->isVisible() || qr->width()<100 ||
    panel->property("choices").toList().size()!=5) return 73;
for (const auto id:{"heroic","steam","retroarch"}) {
    key(Qt::Key_Down);
    if (panel->property("client").toString()!=id || !wait([&]{return serviceReady(id);}) ||
        panel->property("status").toString()!="missing" || qr->isVisible()) return 74;
    if (QString(id)=="heroic") capture("Heroic.png");
    key(Qt::Key_Right);
    if (!window->activeFocusItem() || window->activeFocusItem()->objectName()!="companionOpen") return 84;
    key(Qt::Key_Return);
    if (panel->property("status").toString()!="missing") return 84;
    key(Qt::Key_Down);
    key(Qt::Key_Return);
    if (!panel->property("showingSetup").toBool() || !window->activeFocusItem() ||
        window->activeFocusItem()->objectName()!="companionCheckApproval") return 84;
    if (QString(id)=="heroic") capture("OwnerSetup.png");
    key(Qt::Key_Escape);
    if (panel->property("showingSetup").toBool() || !panel->property("opened").toBool()) return 84;
    key(Qt::Key_Left);
}
#else
auto *website=window->findChild<QQuickItem *>("companionWebsite");
if (!website || website->isVisible()) return 83;
for (const auto id:{"heroic","steam","retroarch"}) {
    key(Qt::Key_Down);
    if (panel->property("client").toString()!=id || !wait([&]{return serviceReady(id);}) ||
        panel->property("status").toString()!="missing" || !website->isVisible()) return 74;
    if (QString(id)=="heroic") {
        capture("Heroic.png");
        key(Qt::Key_Right);
        key(Qt::Key_Down);
        if (!website->hasActiveFocus()) return 84;
        key(Qt::Key_Left);
    }
}
#endif
key(Qt::Key_Escape);
if (!wait(closed) || view.property("appIndex").toInt()!=games || !settled(2)) return 75;
for (const auto role:{"films","music","books"}) {
    if (!call("visitView",{role})) return 76;
    if (!wait([&]{return view.property("filesOpen").toBool();})) return 82;
    capture(QString(role)+"-shelf.png");
    auto *link=window->findChild<QQuickItem *>("collectionPlayer");
    if (!wait([&]{
        link=window->findChild<QQuickItem *>("collectionPlayer");
        return link && link->isEnabled() && link->isVisible() && link->property("role").toString()==role;
    })) return 77;
    const auto client=QString(role)=="books" ? "kiwix" : "jellyfin";
#ifdef HOME_DEVICE
    key(Qt::Key_Up);
    if (!wait([&]{return link->hasActiveFocus();})) return 77;
    key(Qt::Key_Return);
#else
    if (!QMetaObject::invokeMethod(link,"click")) return 78;
#endif
#ifdef HOME_DEVICE
    if (QString(role)=="books") {
        auto *field=window->findChild<QQuickItem *>("wikiQuery");
        if (!field || !wait([&]{return field->hasActiveFocus();})) return 86;
        key(Qt::Key_Return);
        key(Qt::Key_Right);
        key(Qt::Key_Return);
        if (!wait([&]{return field->property("text").toString()=="b";})) return 87;
        capture("TV-Books.png");
        key(Qt::Key_Escape);
        if (!wait([&]{return field->hasActiveFocus();})) return 88;
    } else
#endif
    {
        if (!wait(opened) ||
            panel->property("client").toString()!=client || !wait([&]{return serviceReady(client);})) return 78;
        capture(QString(role)+".png");
    }
    key(Qt::Key_Escape);
    if (!wait(closed) || !view.property("filesOpen").toBool() ||
        link->property("role").toString()!=role) return 79;
#ifdef HOME_DEVICE
    if (!wait([&]{return link->hasActiveFocus();})) return 79;
    key(Qt::Key_Down);
    if (link->hasActiveFocus()) return 79;
#endif
    key(Qt::Key_Escape);
    if (!wait([&]{return !view.property("filesOpen").toBool();})) return 80;
}
if (!call("visitView",{"games"}) || !wait(opened)) return 92;
key(Qt::Key_HomePage);
if (!wait(closed) || !settled(0)) return 93;
if (!call("enter") || !wait([&]{return view.property("engaged").toBool();})) return 94;
auto *chat=window->findChild<QObject *>("gyroChat");
auto *wiki=window->findChild<QObject *>("gyroWikipedia");
auto *query=window->findChild<QObject *>("wikiQuery");
QVariant matched;
// Native dictation and input methods commit the transcript to the real composer.
auto *composer=window->findChild<QQuickItem *>("composer");
if (!composer) return 126;
const QString command="Gyro, set the temperature to 70 degrees";
composer->forceActiveFocus();
QInputMethodEvent transcription;
transcription.setCommitString(command);
QCoreApplication::sendEvent(composer,&transcription);
if (composer->property("text").toString()!=command || !call("submitTurn") ||
    !composer->property("text").toString().isEmpty() || !wait(houseReady) || household->property("calendar").toBool() ||
    engine.newQObject(household).property("proposal").property("target").toInt()!=70) return 126;
capture("GyroTemperature.png");
if (!dismissHouse()) return 127;
// Exercise the actual composer and native owner without microphone access.
composer->setProperty("text","Gyro, set a one-hour timer");
auto *timerDialog=window->findChild<QObject *>("gyroSpeech");
auto *confirmTimer=window->findChild<QObject *>("speechReview");
if (!call("submitTurn") || !timerDialog || !confirmTimer ||
    !wait([&]{return timerDialog->property("opened").toBool();}) ||
    household->property("timerAt").toDouble()!=0 ||
    !confirmTimer->property("text").toString().contains("1 hour")) return 128;
const auto startedTimer=QDateTime::currentMSecsSinceEpoch();
if (!QMetaObject::invokeMethod(confirmTimer,"click") || !wait(houseReady)) return 129;
const auto endTimer=household->property("timerAt").toLongLong();
if (endTimer<startedTimer+3600000 || endTimer>QDateTime::currentMSecsSinceEpoch()+3600000)
    return 130;
capture("GyroTimer.png");
if (!dismissHouse()) return 131;
qInfo()<<"Calendar, confirmed one-hour timer, Smart Home and local temperature review passed";
if (!chat || !wiki || !query || !QMetaObject::invokeMethod(chat,"offerWikipedia",Q_RETURN_ARG(QVariant,matched),
    Q_ARG(QVariant,QVariant("Gyro, search Wikipedia for bioluminescence"))) || !matched.toBool() ||
    !wait([&]{return wiki->property("opened").toBool();}) ||
    query->property("text").toString()!="bioluminescence") return 95;
key(Qt::Key_Escape);
if (!wait([&]{return !wiki->property("visible").toBool();}) || !call("leave") ||
    !wait([&]{return view.property("headerEnabled").toBool();})) return 96;
#include "GogCheck.inc"
qInfo()<<"Companion navigation, service marks and Back passed with AI off";
return 0;
