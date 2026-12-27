#include "../garden-view/VisitDisplaySession.h"
#include "../garden-view/VisitLinkSession.h"
#include <QCoreApplication>
#include <QThread>
#include <iostream>

#define CHECK(test) do { if (!(test)) { \
    std::cerr << "Visit display check failed on line " << __LINE__ << ": " #test << std::endl; \
    return 1; \
} } while (false)

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    // A shortcut belongs to this child only and consumes one new attempt,
    // without exposing the previous address or carrying forward controls.
    const auto entry=[](const char *ip, int bits=24) {
        QNetworkAddressEntry value;
        value.setIp(QHostAddress(QString::fromLatin1(ip)));
        value.setPrefixLength(bits);
        return value;
    };
    const auto local=entry("192.168.1.20");
    CHECK(VisitLinkSession::commonPrefix({local,entry("192.168.1.60")})=="192.168.1.");
    CHECK(VisitLinkSession::commonPrefix({local,entry("10.0.0.1")}).isEmpty());
    CHECK(VisitLinkSession::commonPrefix({entry("10.0.0.1",16)}).isEmpty());
    CHECK(VisitLinkSession::commonPrefix({entry("10.0.0.2")})=="10.0.0.");
    CHECK(VisitLinkSession::commonPrefix({entry("172.31.254.30")})=="172.31.254.");
    CHECK(VisitLinkSession::commonPrefix({entry("127.0.0.1"),entry("169.254.1.5"),
        entry("192.0.2.1"),entry("172.32.0.2"),entry("fd00::123",64)}).isEmpty());
    TvCall::Audience audience([]{});
    audience.savedMissed();
    CHECK(audience.takeMissed()=="saved");
    CHECK(audience.takeMissed().isEmpty());
    audience.savedMissed();
    audience.stop();
    CHECK(audience.takeMissed().isEmpty());
    VisitLinkSession recent;
    CHECK(!recent.canCallFromTV() && !recent.callFromTV() && !recent.tvCalling());
    CHECK(!recent.checkCallSetup() && recent.callSetup().isEmpty());
    recent.closeCallSetup();
    const auto expires=QDateTime::currentMSecsSinceEpoch()+300000;
    QJsonObject invite{{"state","trioInvite"},{"code","00112233"},{"codeKind","save"},{"codeUntil",expires}};
    recent.receiveGardens({{"view",invite}});
    CHECK(recent.gardens().value("codeUntil").toLongLong()==expires);
    CHECK(recent.gardens().value("codeKind")=="save");
    invite.insert("state","trioVerify");
    recent.receiveGardens({{"view",invite}});
    CHECK(!recent.gardens().contains("codeUntil") && !recent.gardens().contains("codeKind"));
    // The QML menu must only see display fields, even on a malformed pipe response.
    QJsonObject command;
    recent.postGardens=[&](QJsonObject request) {command=request;return true;};
    recent.receiveGardens({{"view",QJsonObject{{"state","idle"},{"ticket","private"},{"serviceCheck","direct"},
        {"contacts",QJsonArray{QJsonObject{{"id","known"},{"name","Family"},{"silenced",true},{"signingKey","private"}}}}}}});
    CHECK(recent.gardens().value("state")=="idle");
    CHECK(!recent.gardens().contains("ticket"));
    CHECK(recent.gardens().value("serviceCheck")=="direct");
    CHECK(!recent.gardens().value("contacts").toList().first().toMap().contains("signingKey"));
    CHECK(recent.gardens().value("contacts").toList().first().toMap().value("silenced").toBool());
    recent.gardenAction({{"action","call"},{"id","known"}});
    CHECK(command.isEmpty());
    recent.receiveGardens({{"launch",QJsonObject{{"host",true},{"profile",QJsonObject{{"token","private"}}}}}});
    // Unsolicited packets cannot close a different owner's active room.
    CHECK(!recent.tvCalling() && command.isEmpty());
    recent.reset();
    CHECK(recent.gardens().isEmpty());
    CHECK(!recent.listening() && !recent.invited());
    // A saved ring can arrive while a local call covers Home. Neither a
    // queued answer nor a missed-call hint can survive revoking that caller.
    for (bool group:{false,true}) {
        for (const QString change:{"silence","remove","pause","disable","rename","none"}) {
            VisitLinkSession saved;
            saved.permitTV=[] { return true; };
            QList<QJsonObject> requests;
            saved.postGardens=[&](QJsonObject cmd){ requests.append(cmd);return true; };
            QJsonObject contact{{"id","saved"},{"name","Family"},{"group",group}};
            QJsonObject view{{"state","incoming"},{"enabled",true},{"available",true},
                {"contactId","saved"},{"inviteId","ring"},{"contacts",QJsonArray{contact}}};
            saved.receiveGardens({{"view",view}});
            if (change=="silence") contact.insert("silenced",true);
            if (change=="rename") contact.insert("name","Another name");
            if (change=="pause") view.insert("available",false);
            if (change=="disable") view.insert("enabled",false);
            view.insert("contacts",change=="remove" ? QJsonArray{} : QJsonArray{contact});
            saved.receiveGardens({{"view",view}});
            if (change!="none" && change!="rename") {
                saved.gardenAction({{"action",group ? "answer-group" : "answer-direct"},
                                    {"id","saved"},{"inviteId","ring"}});
                CHECK(requests.isEmpty());
            }
            view.insert("state","idle");
            view.insert("missed",true);
            view.remove("contactId");
            view.remove("inviteId");
            saved.receiveGardens({{"view",view}});
            CHECK(saved.takeMissedInvitation()==(change=="none" ? "saved" : ""));
            CHECK(saved.takeMissedInvitation().isEmpty());
        }
    }
    // The owner can replace an outgoing call with the other household's
    // signed invitation. Exercise the actual remote-to-owner command gate.
    // Keep the helper closed. No device or media permission is involved.
    for (const bool group:{false,true}) {
        VisitLinkSession crossed;
        crossed.permitTV=[] { return true; };
        QList<QJsonObject> requests;
        crossed.postGardens=[&](QJsonObject cmd){ requests.append(cmd);return true; };
        QJsonObject view{{"state","idle"},{"enabled",true},{"available",true},
            {"contacts",QJsonArray{QJsonObject{{"id","saved"},{"group",group}}}}};
        crossed.receiveGardens({{"view",view}});
        const auto dial=group ? "call-group-relay" : "call-fallback";
        crossed.gardenAction({{"action",dial},{"id","saved"}});
        CHECK(requests.size()==1 && requests.last().value("action")==dial);
        view.insert("contactId","saved");
        view.insert("state","calling");
        crossed.receiveGardens({{"view",view}});
        view.insert("state","incoming");
        view.insert("inviteId","incoming-id");
        view.insert("relayOffered",false);
        view.insert("groupRelay",false);
        crossed.receiveGardens({{"view",view}});
        CHECK(requests.size()==1);
        const auto answer=group ? "answer-group" : "answer-direct";
        crossed.gardenAction({{"action",answer},{"id","saved"},{"inviteId","old"}});
        crossed.gardenAction({{"action",group ? "answer-group-relay" : "answer-fallback"},
                              {"id","saved"},{"inviteId","incoming-id"}});
        CHECK(requests.size()==1);
        crossed.gardenAction({{"action",answer},{"id","saved"},{"inviteId","incoming-id"}});
        CHECK(requests.size()==2 && requests.last().value("action")==answer);
        CHECK(requests.last().value("inviteId")=="incoming-id");
        crossed.receiveGardens({{"view",view}});
        crossed.gardenAction({{"action",answer},{"id","saved"},{"inviteId","incoming-id"}});
        CHECK(requests.size()==2 && !crossed.tvCalling());
        view.remove("inviteId");
        crossed.receiveGardens({{"view",view}});
        crossed.gardenAction({{"action",answer},{"id","saved"}});
        CHECK(requests.size()==2);
        view.insert("inviteId","new");
        crossed.receiveGardens({{"view",view}});
        crossed.gardenAction({{"action",answer},{"id","saved"},{"inviteId","incoming-id"}});
        CHECK(requests.size()==2);
        crossed.gardenAction({{"action",answer},{"id","saved"},{"inviteId","new"}});
        CHECK(requests.size()==3 && requests.last().value("inviteId")=="new");
    }
    // A cancelled dial and its retry can target the same saved group on
    // the same route. A delayed launch must not consume the new decision.
    for (bool group:{false,true}) {
        VisitLinkSession session;
        session.permitTV=[] { return true; };
        QList<QJsonObject> requests;
        session.postGardens=[&](QJsonObject cmd){ requests.append(cmd);return true; };
        QJsonObject view{{"state","idle"},{"enabled",true},{"available",true},
            {"contacts",QJsonArray{QJsonObject{{"id","family"},{"group",group}}}}};
        session.receiveGardens({{"view",view}});
        const QVariantMap dial{{"action",group ? "call-group" : "call-direct"},{"id","family"}};
        session.gardenAction(dial);
        CHECK(requests.size()==1);
        const auto old=requests.last().value("attempt").toString();
        session.gardenAction({{"action","cancel"}});
        session.receiveGardens({{"view",view}});
        session.gardenAction(dial);
        CHECK(requests.size()==3);
        // A previous connection check can complete after the button press
        // but before the owner acknowledges the new dial.
        view.insert("serviceCheck","direct");
        session.receiveGardens({{"view",view}});
        session.gardenAction(dial);
        CHECK(requests.size()==3);
        const auto current=requests.last().value("attempt").toString();
        view.insert("state","active");
        view.insert("contactId","family");
        session.receiveGardens({{"view",view}});
        // Withhold helper permission so even a regression cannot open a window.
        int checks=0;
        session.permitTV=[&] { ++checks;return false; };
        QJsonObject launch{{"attempt",old},{"until",QDateTime::currentMSecsSinceEpoch()+30000},
                           {"profile",QJsonObject{{"token","fixture"}}}};
        if (group) {
            launch.insert("trio",true);
            launch.insert("profile",QJsonObject{{"groupKeys",QJsonArray{}}});
        } else launch.insert("host",true);
        session.receiveGardens({{"launch",launch}});
        CHECK(requests.size()==3 && !session.tvCalling());
        CHECK(old.size()==32 && current.size()==32 && old!=current);
        CHECK(requests[1].value("attempt")==old);
        CHECK(!session.gardens().contains("attempt"));
        launch.insert("attempt",current);
        launch.insert("until",QDateTime::currentMSecsSinceEpoch()-1);
        session.receiveGardens({{"launch",launch}});
        CHECK(requests.size()==4 && requests.last().value("action")=="finished");
        CHECK(requests.last().value("attempt")==current && requests.last().value("ok")==false);
        session.receiveGardens({{"launch",launch}});
        CHECK(requests.size()==4 && checks==0);
        // A fresh profile must still be refused if TV permission was lost.
        view.insert("state","idle");
        session.receiveGardens({{"view",view}});
        session.permitTV=[] { return true; };
        session.gardenAction(dial);
        CHECK(requests.size()==5);
        view.insert("state","active");
        session.receiveGardens({{"view",view}});
        const auto last=requests.last().value("attempt");
        launch.insert("attempt",last);
        launch.insert("until",QDateTime::currentMSecsSinceEpoch()+30000);
        session.permitTV=[&] { ++checks;return false; };
        session.receiveGardens({{"launch",launch}});
        CHECK(requests.size()==6 && checks==1 && requests.last().value("attempt")==last);
        CHECK(requests.last().value("action")=="finished" && requests.last().value("ok")==false);
    }
    QJsonObject sentLink;
    int writes=0;
    recent.post=[&](QJsonObject packet) { ++writes; sentLink=packet; return true; };
    const QString address="192.168.1.20:45678";
    const auto save=[&](VisitLinkSession &link) {
        link.pair(address);
        const auto id=sentLink.value("id");
        link.receive({{"id",id},{"state","compare"},{"code","01234567"}},false);
        link.receive({{"id",id},{"state","remembered"}},false);
        return id;
    };
    recent.resume();
    CHECK(!recent.remembered() && writes==0);
    const auto saved=save(recent);
    CHECK(sentLink.value("action")=="pair" && sentLink.value("address")==address);
    CHECK(recent.remembered() && recent.awaitingApproval() && !recent.linked() && recent.code().isEmpty());
    recent.receive({{"id",saved},{"state","ready"}},true,"live");
    CHECK(recent.linked());
    recent.cancel();
    CHECK(recent.remembered());
    recent.start(address);
    const auto manual=sentLink.value("id");
    CHECK(sentLink.value("action")=="start" && manual!=saved);
    recent.receive({{"id",manual},{"state","compare"},{"code","00112233"}},false);
    recent.receive({{"id",manual},{"state","ready"}},true,"live");
    recent.receive({{"id",manual},{"state","idle"}},false);
    CHECK(recent.remembered());
    recent.resume();
    const auto returned=sentLink.value("id");
    CHECK(sentLink.size()==2 && sentLink.value("action")=="resume" && returned!=saved && returned!=manual);
    CHECK(!recent.remembered() && !recent.awaitingApproval());
    recent.receive({{"id",saved},{"state","ready"}},true);
    recent.receive({{"id",returned},{"state","returning"}},false);
    recent.watch();
    CHECK(recent.awaitingApproval() && recent.code().isEmpty() && !recent.linked() && !recent.requested());
    recent.receive({{"id",returned},{"state","ready"}},true,"groupMuted");
    CHECK(recent.linked() && !recent.requested());
    recent.cancel();
    CHECK(!recent.remembered());
    save(recent);
    recent.cancel();
    recent.resume();
    recent.receive({{"id",sentLink.value("id")},{"state","failed"}},false);
    CHECK(!recent.remembered() && recent.state()=="failed");
    save(recent);
    recent.cancel();
    const auto beforeForget=sentLink.value("id");
    recent.forget();
    CHECK(sentLink.size()==2 && sentLink.value("action")=="forget" && sentLink.value("id")!=beforeForget);
    CHECK(!recent.remembered());
    save(recent);
    recent.reset();
    CHECK(!recent.remembered() && !recent.awaitingApproval());
    VisitLinkSession brief(std::make_unique<VisitMicrophone>(),std::make_unique<VisitCamera>(),nullptr,30);
    brief.post=recent.post;
    save(brief);
    brief.cancel();
    CHECK(brief.remembered());
    const int beforeExpiry=writes;
    QThread::msleep(40); // Simulate wake before Qt processes the timeout.
    brief.resume();
    CHECK(!brief.remembered() && writes==beforeExpiry);

    VisitLinkSession screen;
    QJsonObject last;
    screen.post=[&](QJsonObject msg) { last=msg; return true; };
    screen.start("192.168.1.20:45678");
    const auto attempt=last.value("id");
    CHECK(attempt.toString().size()==32 && screen.state()=="connecting");
    screen.receive({{"id",attempt},{"state","compare"},{"code","00012345"}},false);
    CHECK(screen.code()=="00012345" && screen.state()=="compare");
    screen.cancel();
    CHECK(screen.code().isEmpty() && last.value("action")=="cancel");
    screen.start("192.168.1.20:45678");
    const auto second=last.value("id");
    CHECK(second!=attempt);
    screen.receive({{"id",attempt},{"state","ready"}},true);
    CHECK(screen.state()=="connecting");
    screen.receive({{"id",second},{"state","compare"},{"code","99999999"}},false);
    screen.receive({{"id",second},{"state","ready"}},false);
    CHECK(!screen.linked() && screen.code().isEmpty() && last.value("action")=="cancel");
    screen.start("192.168.1.20:45678");
    const auto third=last.value("id");
    screen.receive({{"id",third},{"state","compare"},{"code","12345678"}},false);
    screen.receive({{"id",third},{"state","ready"}},true,"live");
    CHECK(screen.linked() && screen.code().isEmpty());
    screen.watch();
    CHECK(screen.requested() && !screen.receiving() && last.value("action")=="watch");
    const QJsonObject frame{{"id",third},{"state","media"},{"clear",true},{"received",QDateTime::currentMSecsSinceEpoch()}};
    auto old=frame;
    old.insert("id",second);
    screen.receive(old,true);
    CHECK(!screen.receiving());
    screen.receive(frame,true);
    CHECK(screen.receiving());
    old=frame;
    old.insert("received",QDateTime::currentMSecsSinceEpoch()-2000);
    screen.receive(old,true);
    CHECK(!screen.requested() && !screen.receiving() && !screen.linked());
    screen.receive(frame,true);
    CHECK(!screen.receiving());
    screen.receive({{"id",third},{"state","idle"}},false);
    CHECK(!screen.linked());
    // Neither group input is available before playback starts.
    screen.start("192.168.1.20:45678");
    const auto groupLink=last.value("id");
    screen.receive({{"id",groupLink},{"state","compare"},{"code","12345678"}},false);
    screen.receive({{"id",groupLink},{"state","ready"}},true,"groupLiveVideo");
    CHECK(screen.linked() && !screen.requested());
    screen.watch();
    CHECK(screen.requested() && !screen.receiving() && last.value("action")=="watch");
    screen.requestMic();
    screen.requestCamera();
    CHECK(screen.micState().isEmpty() && screen.cameraState().isEmpty() && last.value("action")=="watch");
    auto groupFrame=frame;
    groupFrame.insert("id",groupLink);
    groupFrame.insert("received",QDateTime::currentMSecsSinceEpoch());
    screen.receive(groupFrame,true,"groupLiveVideo");
    screen.displayChanged("groupSwitching");
    screen.displayChanged("groupLive");
    screen.displayChanged("groupLiveVideo"); // A late stage cannot restore camera access.
    screen.requestCamera();
    CHECK(screen.receiving() && screen.micState().isEmpty() && screen.cameraState().isEmpty());
    CHECK(last.value("action")=="watch");
    screen.displayChanged("liveVideo");
    CHECK(!screen.linked() && !screen.receiving() && last.value("action")=="cancel");
    screen.start("192.168.1.20:45678");
    const auto personal=last.value("id");
    screen.receive({{"id",personal},{"state","compare"},{"code","12345678"}},false);
    screen.receive({{"id",personal},{"state","ready"}},true,"liveVideo");
    screen.displayChanged("groupMuted");
    CHECK(!screen.linked() && last.value("action")=="cancel");
    VisitDisplaySession session;
    auto *controls=session.controls();
    const auto *meta=controls->metaObject();
    CHECK(!controls->parent() && meta->indexOfProperty("key")==-1);
    CHECK(meta->indexOfSignal("command(QJsonObject)")==-1);
    CHECK(meta->indexOfMethod("receive(QJsonObject)")==-1 && meta->indexOfMethod("reset()")==-1);
    int updates=0;
    QObject::connect(qobject_cast<VisitDisplayControls *>(controls),&VisitDisplayControls::changed,[&] { ++updates; });
    QList<QJsonObject> sent;
    QObject::connect(&session,&VisitDisplaySession::command,[&](const QJsonObject &packet) { sent.append(packet); });
    const auto state=[&](const QString &stage,bool busy=false) {
        return controls->property("stage").toString()==stage && controls->property("busy").toBool()==busy
            && controls->property("available").toBool()==(stage!="closed");
    };
    const auto take=[&](const QString &key,const QString &action,int waitMs=0) {
        QElapsedTimer elapsed;
        elapsed.start();
        while (sent.isEmpty() && elapsed.elapsed()<waitMs) {
            QCoreApplication::processEvents();
            QThread::msleep(5);
        }
        return sent.size()==1 && sent.takeFirst()==QJsonObject{{"key",key},{"action",action}};
    };
    const auto offer=[&](const QString &key,const QString &stage) {
        session.receive({{"key",key},{"stage",stage},{"offer",true}});
    };
    const auto reply=[&](const QString &key,const QString &stage) {
        session.receive({{"key",key},{"stage",stage}});
    };
    const QString a(32,'a'),b(32,'b'),c(32,'c'),d(32,'d'),e(32,'e'),f(32,'f');
    CHECK(state("closed"));
    offer(a.toUpper(),"waiting");
    offer(a+"\n","prepared");
    offer(a,"request");
    offer(a,"waitingCall");
    reply(a,"prepared");
    session.receive({{"key",a},{"stage","waiting"},{"offer","true"}});
    session.receive({{"key",a},{"stage","waiting"},{"offer",true},{"contact","private"}});
    session.act("ring");
    session.leave();
    CHECK(updates==0 && state("closed") && sent.isEmpty());

    offer(a,"prepared");
    offer(a,"waiting");
    CHECK(updates==1 && state("prepared") && sent.isEmpty());
    const QString competing(32,'0');
    offer(competing,"waiting");
    CHECK(take(competing,"leave") && state("prepared"));
    session.act("poll");
    session.act("ask");
    session.act("decline");
    CHECK(sent.isEmpty());
    CHECK(QMetaObject::invokeMethod(controls,"act",Q_ARG(QString,QString("ring"))));
    CHECK(take(a,"ring") && state("prepared",true));
    session.act("ring");
    reply(b,"closed");
    reply(a,"prepared");
    reply(a,"review");
    session.receive({{"key",a},{"stage","asking"},{"offer",false}});
    CHECK(sent.isEmpty() && state("prepared",true));
    reply(a,"asking");
    session.act("ring");
    CHECK(state("asking") && sent.isEmpty());
    CHECK(take(a,"poll",2500));
    reply(a,"waitingCall");
    CHECK(state("waitingCall") && take(a,"poll",2500));
    CHECK(QMetaObject::invokeMethod(controls,"leave"));
    reply(a,"chooseCall");
    session.leave();
    CHECK(take(a,"leave") && state("closed"));

    // A visit stays private until the owner separately permits one call
    // request. Neither the visit action nor the first poll can skip ahead.
    for (const bool outgoing:{false,true}) {
        const QString id=a.left(31)+(outgoing ? "3" : "4");
        const QString action=outgoing ? "ring" : "ask";
        const QString pending=outgoing ? "asking" : "review";
        offer(id,outgoing ? "prepared" : "waiting");
        if (!outgoing) {
            CHECK(take(id,"poll",2500));
            reply(id,"waitingCall");
            CHECK(state("waiting"));
            reply(id,"request");
        }
        session.act(action);
        CHECK(take(id,action));
        reply(id,"waitingCall");
        reply(id,"chooseCall");
        CHECK(state(outgoing ? "prepared" : "request",true));
        reply(id,pending);
        reply(id,"waitingCall");
        CHECK(state(pending) && take(id,"poll",2500));
        reply(id,"chooseCall");
        reply(id,"waitingControls");
        reply(id,"live");
        CHECK(state(pending));
        reply(id,"waitingCall");
        reply(id,"chooseCall");
        CHECK(state("waitingCall") && take(id,"poll",2500));
        reply(id,"waitingCall");
        CHECK(take(id,"poll",2500));
        for (const auto *invalid:{"ring","ask","decline","requestAudio","requestVideo","mute","end"})
            session.act(invalid);
        offer(id,"chooseCall");
        reply(b,"chooseCall");
        session.receive({{"key",id},{"stage","chooseCall"},{"contact","private"}});
        for (const auto *invalid:{"asking","review","request","incomingBoth","reviewVideo","waitingControls","liveVideo"})
            reply(id,invalid);
        CHECK(state("waitingCall") && sent.isEmpty());
        reply(id,"chooseCall");
        CHECK(state("chooseCall") && sent.isEmpty());
        session.act("requestAudio");
        CHECK(take(id,"requestAudio"));
        reply(id,"reviewAudio");
        CHECK(state("reviewAudio"));
        reply(id,"closed");
        CHECK(state("closed") && sent.isEmpty());
    }

    // A selected group needs a private review before a call request.
    {
        const QString id=a.left(30)+"d9";
        offer(id,"waitingGroupCall");
        CHECK(state("closed"));
        offer(id,"groupReady");
        session.act("requestAudio");
        CHECK(sent.isEmpty());
        session.act("ring");
        CHECK(take(id,"ring"));
        reply(id,"asking");
        CHECK(state("groupReady",true));
        reply(id,"groupAsked");
        CHECK(state("groupAsked") && take(id,"poll",2500));
        reply(id,"chooseCall");
        reply(id,"waitingCall");
        CHECK(state("groupAsked"));
        reply(id,"waitingGroupCall");
        CHECK(state("waitingGroupCall") && take(id,"poll",2500));
        reply(id,"groupLiveVideo");
        CHECK(state("waitingGroupCall"));
        reply(id,"chooseCall");
        CHECK(state("chooseCall"));
        reply(id,"closed");
        CHECK(state("closed"));
    }

    // A group request is separate from a personal call. Waiting never
    // grants control and a microphone vote cannot become a camera vote.
    for (const bool video:{false,true}) {
        const QString id=a.left(30)+(video ? "e5" : "e6");
        offer(id,"waitingGroup");
        CHECK(state("closed"));
        offer(id,"chooseCall");
        session.act(video ? "requestVideo" : "requestAudio");
        CHECK(take(id,video ? "requestVideo" : "requestAudio"));
        reply(id,video ? "reviewVideo" : "reviewAudio");
        CHECK(take(id,"poll",2500));
        reply(id,"waitingGroup");
        CHECK(state("waitingGroup") && take(id,"poll",2500));
        reply(id,"waitingGroup");
        session.act("mute");
        session.act("end");
        CHECK(sent.isEmpty() && take(id,"poll",2500));
        reply(id,"waitingControls");
        reply(id,"live");
        if (!video) reply(id,"groupLiveVideo");
        CHECK(state("waitingGroup"));
        const QString stage=video ? "groupLiveVideo" : "groupLive";
        reply(id,stage);
        CHECK(state(stage));
        session.act("end");
        CHECK(sent.isEmpty());
        reply(id,"closed");
    }

    // A reviewed request must wait for a separate control approval, on
    // two distinct polls. The TV keeps the same private pipe key.
    for (const bool video:{false,true}) {
        const QString id=video ? a.left(31)+"1" : a.left(31)+"2";
        const QString action=video ? "requestVideo" : "requestAudio";
        const QString review=video ? "reviewVideo" : "reviewAudio";
        offer(id,review);
        offer(id,"waitingControls");
        CHECK(state("closed"));
        offer(id,"chooseCall");
        CHECK(state("chooseCall"));
        for (const auto *invalid:{"ring","ask","audio","video","mute","end","accept","declineCall"}) session.act(invalid);
        CHECK(sent.isEmpty() && take(id,"poll",2500));
        session.act(action);
        session.act(video ? "requestAudio" : "requestVideo");
        reply(id,"waitingCall");
        reply(id,review);
        reply(id,"liveVideo");
        CHECK(sent.isEmpty() && state("chooseCall",true));
        reply(id,"chooseCall");
        CHECK(take(id,action));
        reply(id,video ? "reviewAudio" : "reviewVideo");
        reply(id,"live");
        reply(id,"waitingControls");
        CHECK(state("chooseCall",true));
        reply(id,review);
        reply(id,"waitingControls");
        CHECK(state(review));
        session.act(action);
        session.act("end");
        CHECK(sent.isEmpty() && take(id,"poll",2500));
        reply(id,"liveVideo");
        reply(id,"live");
        reply(id,"muted");
        reply(id,"mutedVideo");
        reply(id,"chooseCall");
        offer(id,"live");
        CHECK(state(review));
        reply(id,review);
        CHECK(take(id,"poll",2500));
        reply(b,"waitingControls");
        session.receive({{"key",id},{"stage","waitingControls"},{"offer",false}});
        CHECK(state(review));
        reply(id,"waitingControls");
        reply(id,"live");
        CHECK(state("waitingControls"));
        CHECK(take(id,"poll",2500));
        reply(id,"waitingControls");
        CHECK(take(id,"poll",2500));
        for (const auto *invalid:{"requestAudio","requestVideo","mute","audio","end","watch","poll"})
            session.act(invalid);
        offer(id,"live");
        reply(b,"live");
        for (const auto *invalid:{"reviewAudio","reviewVideo","incomingBoth","muting","ending"})
            reply(id,invalid);
        if (!video) {
            reply(id,"liveVideo");
            reply(id,"mutedVideo");
        }
        CHECK(state("waitingControls") && sent.isEmpty());
        const QString approved=video ? "mutedVideo" : "live";
        reply(id,approved);
        CHECK(state(approved) && sent.isEmpty());
        CHECK(take(id,"poll",2500));
        reply(id,"waitingControls");
        reply(id,review);
        CHECK(state(approved));
        reply(id,approved);
        if (video) reply(id,"closed");
        else {
            session.leave();
            CHECK(take(id,"leave"));
        }
        offer(id,"liveVideo");
        CHECK(state("closed") && sent.isEmpty());
    }

    // A private invitation controls the exact offered media. Only an
    // explicit decline can refuse the call. Leaving releases the display.
    int incomingId=0;
    for (const QString stage:{"incomingAudio","incomingVideo","incomingBoth"}) {
        for (const QString action:{"requestAudio","requestVideo","declineCall"}) {
            const auto id=QString::number(++incomingId,16).rightJustified(32,'0');
            offer(id,"decliningCall");
            CHECK(state("closed"));
            offer(id,stage);
            CHECK(state(stage));
            session.act("accept");
            session.act("decline");
            session.act(action);
            if ((stage=="incomingVideo" && action=="requestAudio") ||
                (stage=="incomingAudio" && action=="requestVideo")) {
                CHECK(state(stage) && sent.isEmpty());
                session.leave();
                CHECK(take(id,"leave"));
                continue;
            }
            CHECK(take(id,action) && state(stage,true));
            const QString next=action=="requestAudio" ? "reviewAudio" :
                               action=="requestVideo" ? "reviewVideo" : "decliningCall";
            reply(id,action=="declineCall" ? "reviewAudio" : "decliningCall");
            CHECK(state(stage,true));
            reply(id,next);
            session.act("declineCall");
            session.act("requestVideo");
            CHECK(state(next) && sent.isEmpty());
            if (stage=="incomingBoth" && action!="declineCall") {
                CHECK(take(id,"poll",2500));
                reply(id,"waitingControls");
                CHECK(state("waitingControls") && take(id,"poll",2500));
                if (action=="requestAudio") {
                    reply(id,"liveVideo");
                    CHECK(state("waitingControls"));
                    session.leave();
                    CHECK(take(id,"leave"));
                } else session.reset();
                reply(id,"live");
                CHECK(state("closed") && sent.isEmpty());
            } else if (stage=="incomingBoth") {
                CHECK(take(id,"poll",2500));
                reply(id,"live");
                reply(id,"waitingControls");
                reply(id,"incomingBoth");
                CHECK(state("decliningCall"));
                reply(id,"decliningCall");
            }
            reply(id,"closed");
            CHECK(state("closed") && sent.isEmpty());
        }
    }

    offer(b,"waiting");
    session.act("ask");
    session.act("ring");
    CHECK(state("waiting") && sent.isEmpty());
    CHECK(take(b,"poll",2500) && state("waiting"));
    reply(b,"request");
    CHECK(state("request"));
    CHECK(take(b,"poll",2500) && state("request"));
    session.act("ask");
    session.act("decline");
    reply(a,"request");
    reply(b,"review");
    CHECK(sent.isEmpty() && state("request",true));
    reply(b,"request");
    CHECK(take(b,"ask") && state("request",true));
    session.act("ask");
    reply(b,"request");
    CHECK(sent.isEmpty() && state("request",true));
    reply(b,"review");
    session.act("ask");
    session.act("decline");
    CHECK(state("review") && sent.isEmpty());
    session.reset();
    CHECK(state("closed") && sent.isEmpty());

    offer(c,"waiting");
    CHECK(take(c,"poll",2500));
    reply(c,"request");
    session.act("decline");
    CHECK(take(c,"decline") && state("request",true));
    reply(c,"closed");
    CHECK(state("closed") && sent.isEmpty());

    offer(d,"prepared");
    CHECK(take(d,"poll",2500));
    session.act("ring");
    reply(d,"closed");
    CHECK(state("closed") && sent.isEmpty());

    // A lost poll must release the grant, discard any queued press and
    // never re-arm on a late response. Service loss sends nothing.
    offer(e,"prepared");
    CHECK(take(e,"poll",2500));
    session.act("ring");
    CHECK(take(e,"leave",6500));
    reply(e,"prepared");
    CHECK(state("closed") && sent.isEmpty());
    offer(f,"prepared");
    session.act("ring");
    CHECK(take(f,"ring"));
    session.reset();
    reply(f,"asking");
    CHECK(state("closed") && sent.isEmpty());
    // Leaving during a background poll cancels the press immediately.
    const QString g(32,'1');
    offer(g,"prepared");
    CHECK(take(g,"poll",2500));
    session.act("ring");
    session.leave();
    CHECK(take(g,"leave") && state("closed"));
    reply(g,"prepared");
    CHECK(state("closed") && sent.isEmpty());

    // A live call is a separate owner grant. Audio controls can only silence
    // the microphone or end the call. No grant can start capture or unmute.
    const QString live(32,'3'),quiet(32,'4'),direct(32,'5'),other(32,'6');
    offer(live,"muting");
    offer(live,"ending");
    reply(live,"live");
    CHECK(state("closed") && sent.isEmpty());
    offer(live,"live");
    CHECK(state("live"));
    offer(live,"muted");
    offer(other,"live");
    CHECK(take(other,"leave") && state("live"));
    for (const auto *action:{"ring","ask","decline","camera","unmute","capture","audio"}) session.act(action);
    CHECK(sent.isEmpty());
    CHECK(QMetaObject::invokeMethod(controls,"act",Q_ARG(QString,QString("mute"))));
    CHECK(take(live,"mute") && state("live",true));
    session.act("mute");
    reply(other,"muted");
    reply(live,"ending");
    reply(live,"live");
    CHECK(state("live",true) && sent.isEmpty());
    reply(live,"muting");
    session.act("mute");
    session.act("end");
    CHECK(state("muting") && sent.isEmpty());
    CHECK(take(live,"poll",2500));
    // The owner muted and unmuted again between two polls. Never leave
    // the remote stuck showing a pending mute or imply the mic is off.
    reply(live,"live");
    CHECK(state("live") && take(live,"poll",2500));
    reply(live,"muted");
    CHECK(state("muted"));
    session.act("mute");
    session.act("unmute");
    CHECK(sent.isEmpty());
    session.act("end");
    CHECK(take(live,"end") && state("muted",true));
    reply(live,"ending");
    session.act("end");
    CHECK(state("ending") && sent.isEmpty());
    CHECK(take(live,"poll",2500));
    reply(live,"muted");
    CHECK(state("ending"));
    reply(live,"closed");
    offer(live,"live");
    offer(other,"muted");
    CHECK(state("closed") && sent.isEmpty());

    // Recheck a queued press after a poll. The owner may already have
    // muted, or unmuted while End was queued.
    offer(quiet,"muted");
    CHECK(state("muted") && take(quiet,"poll",2500));
    reply(quiet,"live");
    CHECK(state("live") && take(quiet,"poll",2500));
    session.act("mute");
    CHECK(state("live",true) && sent.isEmpty());
    const int previous=updates;
    reply(quiet,"muted");
    CHECK(state("muted") && updates>previous && sent.isEmpty());
    CHECK(take(quiet,"poll",2500));
    reply(quiet,"groupLive");
    reply(quiet,"groupMutedVideo");
    CHECK(state("muted"));
    session.act("end");
    CHECK(state("muted",true) && sent.isEmpty());
    reply(quiet,"live");
    CHECK(state("live",true) && take(quiet,"end"));
    reply(quiet,"closed");
    CHECK(state("closed") && sent.isEmpty());

    offer(direct,"live");
    session.act("mute");
    CHECK(take(direct,"mute"));
    reply(direct,"muted");
    CHECK(state("muted"));
    session.leave();
    reply(direct,"live");
    CHECK(state("closed") && take(direct,"leave"));

    // A video grant permits one-way downgrade. Preserve Switch to audio
    // across a mute change, but drop it when the owner already switched.
    const QString video(32,'7'),silent(32,'8'),race(32,'9');
    offer(video,"mutingVideo");
    offer(video,"switching");
    CHECK(state("closed"));
    offer(video,"liveVideo");
    CHECK(state("liveVideo") && take(video,"poll",2500));
    session.act("audio");
    CHECK(state("liveVideo",true) && sent.isEmpty());
    reply(video,"mutedVideo");
    CHECK(state("mutedVideo",true) && take(video,"audio"));
    reply(video,"liveVideo");
    CHECK(state("mutedVideo",true));
    reply(video,"switching");
    session.act("audio");
    session.act("video");
    CHECK(state("switching") && sent.isEmpty() && take(video,"poll",2500));
    reply(video,"mutedVideo");
    CHECK(state("switching"));
    reply(video,"live");
    CHECK(state("live") && take(video,"poll",2500));
    reply(video,"liveVideo");
    reply(video,"mutedVideo");
    CHECK(state("live"));
    reply(video,"muted");
    session.act("audio");
    session.act("video");
    CHECK(state("muted") && sent.isEmpty());
    reply(video,"closed");

    offer(silent,"mutedVideo");
    session.act("mute");
    session.act("unmute");
    CHECK(state("mutedVideo") && sent.isEmpty() && take(silent,"poll",2500));
    session.act("audio");
    reply(silent,"live");
    CHECK(state("live") && sent.isEmpty());
    reply(silent,"closed");

    // A local mute can finish after the owner switches to audio.
    offer(race,"liveVideo");
    session.act("mute");
    CHECK(take(race,"mute"));
    reply(race,"mutingVideo");
    CHECK(state("mutingVideo") && take(race,"poll",2500));
    reply(race,"muting");
    CHECK(state("muting") && take(race,"poll",2500));
    reply(race,"mutedVideo");
    CHECK(state("muting"));
    reply(race,"muted");
    CHECK(state("muted"));
    reply(race,"closed");

    const QString ack=video.left(31)+"a", end=video.left(31)+"b";
    offer(ack,"liveVideo");
    session.act("mute");
    CHECK(take(ack,"mute"));
    reply(ack,"mutedVideo");
    CHECK(state("mutedVideo"));
    session.act("audio");
    CHECK(take(ack,"audio"));
    reply(ack,"muted");
    CHECK(state("muted"));
    reply(ack,"closed");
    offer(end,"liveVideo");
    session.act("end");
    CHECK(take(end,"end"));
    reply(end,"ending");
    CHECK(state("ending"));
    reply(end,"closed");
    const QString pending=video.left(31)+"c", alreadyAudio=video.left(31)+"d";
    offer(pending,"liveVideo");
    session.act("mute");
    CHECK(take(pending,"mute"));
    reply(pending,"mutingVideo");
    CHECK(take(pending,"poll",2500));
    reply(pending,"mutedVideo");
    CHECK(state("mutedVideo"));
    session.act("end");
    CHECK(take(pending,"end"));
    reply(pending,"closed");
    offer(alreadyAudio,"liveVideo");
    session.act("mute");
    CHECK(take(alreadyAudio,"mute"));
    reply(alreadyAudio,"muted");
    CHECK(state("muted"));
    reply(alreadyAudio,"closed");

    // A group remote can reduce this participant's inputs only. It cannot
    // turn into a personal remote, even when a mute races a camera stop.
    const QString group=a.left(30)+"10",cameraOff=a.left(30)+"11",micOff=a.left(30)+"12",bothOff=a.left(30)+"13";
    for (const auto *stage:{"groupMuting","groupMutingVideo","groupSwitching","groupEnding"})
        offer(group,stage);
    CHECK(state("closed"));
    offer(group,"groupLiveVideo");
    CHECK(state("groupLiveVideo"));
    for (const auto *action:{"end","watch","requestMic","requestCamera","join","unmute","requestVideo","ring"})
        session.act(action);
    CHECK(sent.isEmpty());
    session.act("mute");
    CHECK(take(group,"mute"));
    reply(group,"mutedVideo");
    reply(group,"groupSwitching");
    CHECK(state("groupLiveVideo",true));
    reply(group,"groupMutingVideo");
    CHECK(state("groupMutingVideo") && take(group,"poll",2500));
    reply(group,"groupMuting");
    CHECK(state("groupMuting") && take(group,"poll",2500));
    reply(group,"groupMutedVideo");
    reply(group,"muted");
    CHECK(state("groupMuting"));
    reply(group,"groupMuted");
    CHECK(state("groupMuted"));
    session.leave();
    CHECK(take(group,"leave") && state("closed"));
    offer(group,"live");
    CHECK(state("closed"));

    offer(micOff,"groupMutedVideo");
    session.act("mute");
    session.act("end");
    CHECK(sent.isEmpty() && take(micOff,"poll",2500));
    session.act("audio");
    reply(micOff,"groupLiveVideo");
    CHECK(take(micOff,"audio"));
    reply(micOff,"switching");
    reply(micOff,"groupLiveVideo");
    CHECK(state("groupLiveVideo",true));
    reply(micOff,"groupSwitching");
    CHECK(state("groupSwitching") && take(micOff,"poll",2500));
    reply(micOff,"groupMutedVideo");
    reply(micOff,"live");
    CHECK(state("groupSwitching"));
    reply(micOff,"groupLive");
    CHECK(state("groupLive"));
    reply(micOff,"closed");

    offer(cameraOff,"groupLive");
    session.act("audio");
    session.act("end");
    CHECK(sent.isEmpty());
    session.act("mute");
    CHECK(take(cameraOff,"mute"));
    reply(cameraOff,"groupMutingVideo");
    CHECK(state("groupLive",true));
    reply(cameraOff,"groupMuted");
    CHECK(state("groupMuted"));
    reply(cameraOff,"closed");

    offer(bothOff,"groupMuted");
    session.act("mute");
    session.act("unmute");
    session.act("end");
    CHECK(sent.isEmpty() && take(bothOff,"poll",2500));
    reply(bothOff,"groupLiveVideo");
    reply(bothOff,"groupMutedVideo");
    reply(bothOff,"live");
    CHECK(state("groupMuted"));
    reply(bothOff,"groupLive");
    CHECK(state("groupLive") && take(bothOff,"poll",2500));
    session.act("mute");
    reply(bothOff,"groupMuted");
    CHECK(state("groupMuted") && sent.isEmpty());
    reply(bothOff,"closed");

    // A synchronous write failure in the native adapter resets the session
    // inside command(). No pending action or timer may be restored on return.
    QObject::connect(&session,&VisitDisplaySession::command,[&](const QJsonObject &) { session.reset(); });
    const QString h(32,'2');
    offer(h,"prepared");
    session.act("ring");
    CHECK(take(h,"ring") && state("closed"));
    return 0;
}
