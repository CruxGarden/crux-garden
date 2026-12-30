#include "../garden-view/TvClients.h"
#include "../garden-view/TvApproval.h"
#include "../garden-view/TvSession.h"
#include "../garden-view/TvCall.h"
#include <QCoreApplication>
#include <QEventLoop>
#include <QFile>
#include <QTemporaryDir>
#include <QThread>
#include <cstdio>
#ifdef Q_OS_WIN
#include <fcntl.h>
#include <io.h>
#endif

// Exercise a disposable Flatpak tree only. Never launch or probe a real app.
static bool writeFile(const QString &path,const QByteArray &contents) {
    QFile file(path);
    return QDir().mkpath(QFileInfo(path).absolutePath()) &&
           file.open(QIODevice::WriteOnly) && file.write(contents)==contents.size();
}

#ifdef Q_OS_LINUX
enum class Peer { Normal, Cancel, Stall, Delayed };
// Neither endpoint reaches the system socket. Exercise the exact framing,
// including the write-side EOF required before the owner reads a request.
static bool exchange(const QByteArray &command,const QByteArray &reply,const QByteArray &expected,
                     Peer peer=Peer::Normal) {
    int pair[2];
    if (::socketpair(AF_UNIX,SOCK_STREAM|SOCK_NONBLOCK|SOCK_CLOEXEC,0,pair)!=0) return false;
    if (TvApproval::rootPeer(pair[0])!=(::geteuid()==0)) return false;
    QEventLoop loop;
    TvApproval::Exchange transport;
    int completed=0;
    QByteArray result;
    if (!transport.begin(pair[0],command,[&](const QByteArray &message){
        ++completed;
        result=message;
        loop.quit();
    })) return false;
    char request[64];
    const auto size=::read(pair[1],request,sizeof(request));
    if (size!=command.size() || QByteArray(request,size)!=command ||
        ::read(pair[1],request,sizeof(request))!=0) return false;
    auto send=[&](const QByteArray &chunk) {
        return ::send(pair[1],chunk.constData(),chunk.size(),MSG_NOSIGNAL)==chunk.size();
    };
    if (!send(reply.left(3))) return false;
    QCoreApplication::processEvents();
    if (completed) return false;
    const auto finish=[&]{
        if (!send(reply.mid(3))) return false;
        return peer==Peer::Stall || ::shutdown(pair[1],SHUT_WR)==0;
    };
    if (peer==Peer::Delayed) {
        // Revisiting the launcher must not replace the original exchange
        // or write a second command, even before the first reply is complete.
        int duplicate[2];
        if (::socketpair(AF_UNIX,SOCK_STREAM|SOCK_NONBLOCK|SOCK_CLOEXEC,0,duplicate)!=0) return false;
        const bool submitted=transport.begin(duplicate[0],command,[](const QByteArray &){});
        const auto extra=::read(duplicate[1],request,sizeof(request));
        ::close(duplicate[1]);
        if (submitted || extra!=0) return false;
        // Deployment can outlast the short status deadline. Keep handling
        // UI events while waiting for the rest of the one final reply.
        QTimer::singleShot(TvApproval::Exchange::probeTimeout+250,Qt::PreciseTimer,&loop,[&]{
            if (!finish()) loop.quit();
        });
    } else if (!finish()) return false;
    if (peer==Peer::Cancel) {
        transport.cancel();
        QCoreApplication::processEvents();
    } else {
        QTimer::singleShot(3000,&loop,&QEventLoop::quit);
        loop.exec();
    }
    ::close(pair[1]);
    return completed==(peer==Peer::Cancel ? 0 : 1) && result==expected;
}
#endif

static bool approvals() {
    TvApproval::Offer offer;
    const QByteArray token="0123456789abcdef0123456789abcdef";
    const auto now=TvApproval::bootMilliseconds();
    const auto stamp=QByteArray::number(now+30000);
    const auto tail=" "+stamp+"\n";
    const QByteArray reply="OFFER steam "+token+tail;
    for (const auto &key:{"steam","heroic","retroarch","jellyfin","kiwix","gog","gogLibrary","unknown"}) {
        for (const auto &area:{"games","films","music","books"}) {
            const auto app=QByteArray(key),role=QByteArray(area);
            const bool valid=(role=="games" && (app=="steam" || app=="heroic" || app=="retroarch")) ||
                ((role=="films" || role=="music") && app=="jellyfin");
            if (offer.accept(area,key,7,"OFFER "+app+" "+token+tail)!=valid) return false;
        }
    }
    for (const auto &bad:QList<QByteArray>{"",reply.trimmed(),reply+"\n",reply+"STARTED\n",
            "OFFER steam "+token.toUpper()+tail,"OFFER steam "+token.left(31)+tail,
            "OFFER heroic "+token+tail,"OFFER steam "+token+"\n",
            "OFFER steam "+token+" 0"+stamp+"\n","OFFER steam "+token+" +"+stamp+"\n",
            "OFFER steam "+token+" "+stamp+"\r\n","OFFER steam "+token+" "+stamp+" extra\n",
            "OFFER steam "+token+" "+QByteArray::number(now)+"\n",
            "OFFER steam "+token+" "+QByteArray::number(now+190000)+"\n"}) {
        if (offer.accept("games","steam",7,bad) || offer.matches("games","steam",7)) return false;
    }
    if (!offer.accept("films","jellyfin",7,"OFFER jellyfin "+token+tail) ||
        !offer.take("music","jellyfin",7).isEmpty()) return false;
    if (!offer.accept("games","steam",7,reply) || offer.matches("games","heroic",7) ||
        !offer.take("games","steam",8).isEmpty() || offer.matches("games","steam",7)) return false;
    if (!offer.accept("games","steam",9,reply) || offer.remainingMs(now)!=30000 ||
        offer.remainingMs(now+29999)!=1 || offer.remainingMs(now+30000)!=0 ||
        offer.remainingMs(now+86400000)!=0 || offer.remainingMs(-1)!=0) return false;
    if (offer.confirms("games","steam",10,reply) || offer.confirms("games","heroic",9,reply) ||
        offer.confirms("films","steam",9,reply)) return false;
    for (const auto &other:QList<QByteArray>{"","DENIED\n",reply+"\n","OFFER heroic "+token+tail,
            "OFFER steam "+QByteArray(32,'0')+tail,
            "OFFER steam "+token+" "+QByteArray::number(now+60000)+"\n"}) {
        if (offer.confirms("games","steam",9,other)) return false;
    }
    if (!offer.confirms("games","steam",9,reply) || offer.remainingMs(now)!=30000) return false;
    const auto command=offer.take("games","steam",9);
    if (command!="INSTALL steam "+token+"\n" || offer.confirms("games","steam",9,reply) ||
        !offer.take("games","steam",9).isEmpty()) return false;
#ifdef Q_OS_LINUX
    if (!exchange("STATUS\n",reply,reply) || !exchange(command,"INSTALLED\n","INSTALLED\n",Peer::Delayed) ||
        !exchange(command,"FAILED\n","FAILED\n") || !exchange(command,{},{}) ||
        !exchange(command,"STARTED\n",{}) || !exchange(command,"INSTALLED\nFAILED\n",{}) ||
        !exchange(command,"INSTALLED",{}) || !exchange(command,"FAILED\r\n",{}) ||
        !exchange(command,"DENIED\n","DENIED\n") || !exchange("STATUS\n",QByteArray(65,'x'),{}) ||
        !exchange("STATUS\n",reply,{},Peer::Cancel) || !exchange("STATUS\n",reply,{},Peer::Stall)) return false;
#endif
    return true;
}

int main(int argc,char **argv) {
    QCoreApplication application(argc,argv);
    if (application.arguments().contains("--mock-withdraw")) {
        std::fputc('R',stdout);
        std::fflush(stdout);
        QThread::msleep(80);
        return 0;
    }
    if (application.arguments().contains("--mock-knock")) {
        std::fputc('R',stdout);
        std::fflush(stdout);
        if (std::getchar()!='Y') return 2;
        QThread::msleep(80);
        return 0;
    }
    if (application.arguments().contains("--mock-idle")) return std::getchar()==EOF ? 0 : 2;
    if (application.arguments().contains("--review-group")) return 42;
    if (application.arguments().contains("--review-setup")) return 43;
    if (application.arguments().contains("--child-focus")) return 25;
    if (application.arguments().contains("--child-ok")) return 0;
    if (application.arguments().contains("--child-error")) return 1;
    if (application.arguments().contains("--mock-family") || application.arguments().contains("--mock-setup")) {
#ifdef Q_OS_WIN
        // Match the OS helper's LF framing for all lines on redirected stdout.
        if (_setmode(_fileno(stdout),_O_BINARY)==-1) {
            std::perror("TV family helper could not set binary stdout");
            return 2;
        }
#endif
        if (application.arguments().contains("--mock-setup")) {
            const auto mode=application.arguments().last();
            if (mode=="late") QThread::msleep(300);
            if (mode=="long") std::puts(QByteArray(256,'a').constData());
            if (mode=="extra") std::puts("private");
            std::puts(mode=="new" ? "empty direct none" : "pair lookup ready");
            std::puts("group2 direct expired");
            return mode=="error" ? 1 : 0;
        }
        if (std::puts("family.example:9443")==EOF) return 2;
        if (application.arguments().contains("--relay") && std::puts("turns:Relay.example:5349")==EOF) return 2;
        if (application.arguments().contains("--lookup") && std::puts("stun:family.example:3478")==EOF) return 2;
        if (application.arguments().contains("--guest") &&
            std::puts(("group:"+application.arguments().last()+":"+QString(64,'a')).toLatin1().constData())==EOF) return 2;
        return std::fflush(stdout)==0 ? 0 : 2;
    }
    if (!approvals()) return 43;
    for (const auto &bad:{"family.example","family.example:9443\r\n","two\nlines\n","-test\n","test:65536\n","test:0\n",
                          "test/path\n","test..example\n","test name\n","test:12x\n","name@example\n"})
        if (!TvCall::familyName(bad).isEmpty()) return 60;
    const QString host="family.example:9443";
    const QString relay="turns:Relay.example:5349";
    const QString lookup="stun:family.example:3478";
    const QByteArray prefix=host.toLatin1()+"\n";
    for (const auto &bad:{"\n","turn:relay.example:3478\n","turns:relay:53\n",
            "stun:family.example:3478\r\n","stun:other.example:3478\n","stun:family.example:3478",
            "stun:family.example:0\n","stun:family.example:0123\n","stun:family.example:65536\n",
            "stuns:family.example:3478\n","stun:Family.example:3478\n","stun:family.example:3478\n\n",
            "stun:family.example:3478\nturns:relay.example:5349\n",
            "stun:family.example:3478\nstun:family.example:3478\n",
            "turns:relay.example:5349\nstun:wrong.example:3478\n",
            "turns:relay.example:0\n","turns:relay.example:65536\n","turns:relay.example:0123\n",
            "turns:relay.example:12\nextra\n","turns:user@relay.example:12\n","turns:relay.example:12",
            "turns:relay.example:12?transport=tcp\n","turns:relay.example:12\r\n"}) {
        const auto invalid=TvCall::destinations(prefix+bad);
        if (!invalid.family.isEmpty() || !invalid.relay.isEmpty() || !invalid.lookup.isEmpty()) return 64;
    }
    const QByteArray digest(64,'a');
    for (const QByteArray &bad:{"group:1:"+digest, "group:2:"+digest.chopped(1), "group:3:"+digest.toUpper(),
                                "group:2:"+digest+"\ngroup:3:"+digest, "group:2:"+digest+"\n"+lookup.toLatin1()}) {
        if (!TvCall::destinations(prefix+bad+"\n").family.isEmpty()) return 70;
    }
    int seat=0;
    QStringList sent;
    bool accept=true,provisioned=false,discovery=false;
    TvCall::Listener listener([]{},[&](QProcess &child,const QStringList &args) {
        sent=args;
        QStringList mock{args.first()=="--family-name" ? "--mock-family" : (accept ? "--child-ok" : "--child-error")};
        if (provisioned) mock.append("--relay");
        if (discovery) mock.append("--lookup");
        if (seat) mock << "--guest" << QString::number(seat);
        child.start(QCoreApplication::applicationFilePath(),mock);
    });
    auto waitFor=[](auto condition) {
        QElapsedTimer timer;
        timer.start();
        while (!condition() && timer.elapsed()<3000) {
            QCoreApplication::processEvents();
            QThread::msleep(3);
        }
        return condition();
    };
    {
        bool mayRing=false, invalid=false, ring=false, withdraw=false;
        QList<bool> prompts;
        int starts=0;
        TvCall::Doorbell bell([&]{return mayRing;},[&](bool show){prompts.append(show);},
            [&](QProcess &child,const QStringList &args) {
                ++starts;
                if (args!=QStringList{"--direct-standby"}) invalid=true;
                child.start(QCoreApplication::applicationFilePath(),QStringList{withdraw?"--mock-withdraw":ring?"--mock-knock":"--mock-idle"});
            });
        bell.tick();
        if (starts) return 132;
        mayRing=true;
        bell.tick();
        bell.tick();
        if (starts!=1 || !bell.stop() || !prompts.isEmpty()) return 133;
        ring=true;
        bell.changed();
        bell.tick();
        if (!waitFor([&]{return bell.active();}) || bell.stop()) return 134;
        bell.tick();
        if (!waitFor([&]{return !bell.active();}) || prompts!=QList<bool>{true,false}) return 135;
        bell.changed();
        bell.tick();
        mayRing=false;
        QElapsedTimer settle;
        settle.start();
        waitFor([&]{return settle.elapsed()>=200;});
        if (starts!=3 || invalid || prompts.size()!=2 || !bell.stop()) return 136;

        // A game or a busy panel may be in front. R is an anonymous notice,
        // never a presentation or answer until Home can safely show review.
        mayRing=true;
        prompts.clear();
        bell.changed();
        bell.tick(false);
        if (!waitFor([&]{return bell.pending();}) || bell.active() || prompts!=QList<bool>{false}) return 190;
        bell.tick(false);
        if (!bell.pending() || starts!=4 || prompts!=QList<bool>{false}) return 191;
        bell.tick(true);
        if (bell.pending() || !bell.active() || starts!=4 || prompts!=QList<bool>{false,true}) return 192;
        if (!waitFor([&]{return !bell.active();}) || prompts!=QList<bool>{false,true,false}) return 193;

        // A withdrawn call or lost policy must not be resurrected on return.
        prompts.clear();
        bell.changed();
        bell.tick(false);
        if (!waitFor([&]{return bell.pending();})) return 194;
        mayRing=false;
        bell.tick(true);
        if (bell.pending() || bell.active() || !bell.stop() || prompts!=QList<bool>{false,false}) return 195;
        mayRing=true;
        withdraw=true;
        prompts.clear();
        bell.changed();
        bell.tick(false);
        if (!waitFor([&]{return prompts.size()==2;})) return 196;
        bell.tick(true);
        if (bell.active() || bell.pending() || starts!=6 || invalid || prompts!=QList<bool>{false,false}) return 197;
    }
    auto listen=[&] {
        listener.inspect();
        return sent==QStringList{"--family-name"} && waitFor([&]{ return listener.family()==host; }) &&
            !listener.listen("other.example") && !listener.listen(host,"turns:other.example:5349") &&
            (discovery || !listener.listen(host,lookup)) &&
            listener.listen(host) && listener.waiting() &&
            !listener.listen(host) && sent==QStringList{"--listen",host};
    };
    if (!listen() || !waitFor([&]{ return listener.pending(); }) || listener.seconds()!=40 ||
        !listener.take("other.example").isEmpty() || listener.take(host)!=QStringList{"--answer-direct",host} ||
        !listener.take(host).isEmpty() || listener.pending() || listener.waiting()) return 61;
    if (!listen()) return 62;
    listener.stop(); // The stale process cannot turn a new, failed attempt into a ring.
    accept=false;
    if (!listen() || !waitFor([&]{ return !listener.waiting(); }) || listener.pending() ||
        !listener.family().isEmpty() || !listener.take(host).isEmpty()) return 63;
    accept=provisioned=true;
    if (!listen() || !waitFor([&]{ return listener.pending(); }) || !listener.relay().isEmpty() ||
        !listener.take(host,relay).isEmpty() || listener.take(host)!=QStringList{"--answer-direct",host}) return 65;
    listener.inspect();
    if (!waitFor([&]{ return listener.family()==host && listener.relay()==relay; }) ||
        listener.listen(host,relay.toLower()) || listener.listen("wrong.example",relay) ||
        !listener.listen(host,relay) || sent!=QStringList{"--listen-relay",host,relay} ||
        !waitFor([&]{ return listener.pending(); }) || !listener.take(host).isEmpty() ||
        !listener.take(host,relay.toLower()).isEmpty() || !listener.take("wrong.example",relay).isEmpty() ||
        listener.take(host,relay)!=QStringList{"--answer-relay",host,relay} ||
        !listener.take(host,relay).isEmpty() || !listener.relay().isEmpty()) return 66;
    discovery=true;
    for (const bool relayAvailable:{true,false}) {
        provisioned=relayAvailable;
        listener.inspect();
        if (!waitFor([&]{ return listener.family()==host && listener.lookup()==lookup; }) ||
            listener.relay()!=(relayAvailable ? relay : QString()) ||
            listener.listen(host,"stun:family.example:3479") || listener.listen("other.example",lookup) ||
            !listener.listen(host,lookup) || sent!=QStringList{"--listen-lookup",host,lookup} ||
            !listener.relay().isEmpty() || !waitFor([&]{ return listener.pending(); }) ||
            !listener.take(host).isEmpty() || !listener.take(host,relay).isEmpty() ||
            !listener.take(host,"stun:family.example:3479").isEmpty() ||
            listener.take(host,lookup)!=QStringList{"--answer-lookup",host,lookup} ||
            !listener.take(host,lookup).isEmpty() || !listener.lookup().isEmpty()) return 67;
    }
    if (!listen() || !waitFor([&]{ return listener.pending(); }) || !listener.lookup().isEmpty() ||
        !listener.take(host,lookup).isEmpty() || listener.take(host)!=QStringList{"--answer-direct",host}) return 68;
    provisioned=true;
    accept=false;
    listener.inspect();
    if (!waitFor([&]{ return listener.lookup()==lookup; }) || !listener.listen(host,lookup) ||
        !waitFor([&]{ return !listener.waiting(); }) || sent!=QStringList{"--listen-lookup",host,lookup} ||
        listener.pending() || !listener.family().isEmpty() || listener.listen(host,relay) || listener.listen(host)) return 69;
    // Both guests must carry the public tag and only the chosen route
    // through waiting, the incoming prompt and one foreground acceptance.
    accept=true;
    for (int guest:{2,3}) {
        seat=guest;
        const auto tag="group:"+QString::number(guest)+":"+QString::fromLatin1(digest);
        for (const auto &endpoint:{QString{},lookup,relay}) {
            const bool direct=endpoint.isEmpty(), via=endpoint==relay;
            provisioned=discovery=!direct;
            QStringList args{direct ? "--listen" : via ? "--listen-relay" : "--listen-lookup",host};
            if (!direct) args.append(endpoint);
            args.append(tag);
            listener.inspect();
            if (!waitFor([&]{return listener.family()==host && listener.groupSeat()==guest;}) ||
                !listener.listen(host,endpoint) || sent!=args || listener.groupSeat()!=guest ||
                !waitFor([&]{return listener.pending();}) || listener.groupSeat()!=guest ||
                !listener.take(host,via ? lookup : relay).isEmpty()) return 71;
            args[0]=direct ? "--answer-direct" : via ? "--answer-relay" : "--answer-lookup";
            if (listener.take(host,endpoint)!=args || listener.groupSeat()!=0 ||
                !listener.take(host,endpoint).isEmpty()) return 72;
        }
    }
    listener.inspect();
    if (!waitFor([&]{return listener.groupSeat()==3;}) || !listener.listen(host,lookup)) return 73;
    listener.stop();
    if (!waitFor([&]{
        for (auto child:listener.findChildren<QProcess *>())
            if (child->state()!=QProcess::NotRunning) return false;
        return true;
    }) || listener.groupSeat()!=0 || listener.pending() || !listener.take(host,lookup).isEmpty()) return 74;
    // Fast-forward only the local wall clock. No invitation means no
    // missed visit, even when the wait ends or the helper fails.
    {
        qint64 wall=1000000;
        int guest=0;
        bool knock=false;
        TvCall::Listener inbox([]{},[&](QProcess &child,const QStringList &args) {
            QStringList mock;
            if (args.last()=="--family-name") {
                mock << "--mock-family";
                if (guest) mock << "--guest" << QString::number(guest);
            } else mock << (knock ? "--child-ok" : "--child-error");
            child.start(QCoreApplication::applicationFilePath(),mock);
        },false,[&]{return wall;});
        const auto ring=[&] {
            inbox.inspect();
            return waitFor([&]{return !inbox.reading();}) && inbox.listen(host) &&
                waitFor([&]{return !inbox.waiting();}) && inbox.pending()==knock;
        };
        if (!ring() || !inbox.takeMissed().isEmpty()) return 103;
        knock=true;
        if (!ring()) return 104;
        inbox.stop();
        if (!ring() || inbox.take(host).isEmpty()) return 105;
        wall+=40001;
        if (!inbox.takeMissed().isEmpty()) return 106;
        for (const int seat:{0,3}) {
            guest=seat;
            if (!ring() || !inbox.takeMissed().isEmpty()) return 107;
            wall+=40001;
            if (!waitFor([&]{return !inbox.pending();}) || inbox.waiting() ||
                !inbox.family().isEmpty() || !inbox.take(host).isEmpty()) return 108;
            inbox.inspect(); // Re-reading the menu must not lose a group notice.
            if (!waitFor([&]{return !inbox.reading();}) ||
                inbox.takeMissed()!=(guest ? "group" : "private") || !inbox.takeMissed().isEmpty()) return 109;
        }
        if (!ring()) return 110;
        wall+=40001;
        if (!waitFor([&]{return !inbox.pending();})) return 111;
        wall+=15*60000;
        if (!inbox.takeMissed().isEmpty()) return 112;
    }
    // Both saved audiences can use the same meeting address. Display and
    // launch only the reviewed slot, even when a second reply arrives late.
    for (const int trioSeat:{0,1,2,3}) {
        int queries=0;
        TvCall::Audience audience([]{},[&](QProcess &child,const QStringList &args) {
            const bool trio=args.first()=="--trio";
            if (args==(trio ? QStringList{"--trio","--family-name"} : QStringList{"--family-name"})) {
                ++queries;
                QStringList mock{"--mock-family"};
                if (trio) {
                    mock << "--lookup";
                    if (trioSeat) mock << "--guest" << QString::number(trioSeat);
                } else mock << "--relay";
                child.start(QCoreApplication::applicationFilePath(),mock);
            } else {
                sent=args;
                child.start(QCoreApplication::applicationFilePath(),{"--child-ok"});
            }
        });
        audience.inspect();
        if (!waitFor([&]{ return queries==2 && audience.current().family()==host && !audience.reading(); }) ||
            audience.hasTrio()!=bool(trioSeat) || audience.trioSelected() || audience.current().relay()!=relay ||
            !audience.current().lookup().isEmpty() || audience.chooseTrio(true)!=bool(trioSeat)) return 75;
        if (!trioSeat) continue; // A private profile mistakenly in the extra slot is never selectable.
        const auto tag="group:"+QString::number(trioSeat)+":"+QString::fromLatin1(digest);
        if (!audience.trioSelected() || audience.current().groupSeat()!=trioSeat ||
            !audience.current().relay().isEmpty() || audience.current().lookup()!=lookup ||
            audience.current().listen(host,relay) ||
            audience.outgoing()!=QStringList{"--trio",tag}) return 76;
        if (trioSeat==1) {
            if (audience.current().listen(host)) return 77;
        } else {
            if (!audience.current().listen(host,lookup) || audience.chooseTrio(false) ||
                sent!=QStringList{"--trio","--listen-lookup",host,lookup,tag}) return 78;
            audience.inspect();
            if (!waitFor([&]{return audience.current().pending();}) || queries!=2 ||
                audience.chooseTrio(false) || audience.outgoing().has_value() ||
                !audience.current().take(host,relay).isEmpty() ||
                audience.current().take(host,lookup)!=QStringList{"--trio","--answer-lookup",host,lookup,tag} ||
                audience.outgoing().has_value()) return 79;
        }
        audience.stop();
        if (audience.trioSelected() || audience.hasTrio()) return 80;
        audience.inspect();
        if (!waitFor([&]{return audience.hasTrio() && !audience.reading();}) ||
            !audience.chooseTrio(true) || !audience.chooseTrio(false) ||
            audience.outgoing()!=QStringList{} || audience.current().groupSeat() ||
            !audience.current().listen(host,relay) || audience.chooseTrio(true) ||
            sent!=QStringList{"--listen-relay",host,relay} ||
            !waitFor([&]{return audience.current().pending();}) || audience.chooseTrio(true) ||
            audience.current().take(host,relay)!=QStringList{"--answer-relay",host,relay}) return 81;
    }
    for (const auto &bad:{"pair direct ready\n","pair direct none\nempty direct none",
                          "empty direct ready\nempty direct none\n","manual direct none\npair direct none\n",
                          "pair lookup none\ngroup4 lookup none\n","group1 direct ready\ngroup3 direct ready\n",
                          "invalid direct invalid\ngroup1 direct none\n","pair direct none\nempty lookup none\n",
                          "pair direct none\nempty direct none\r\n","pair direct none\nempty direct none\nextra\n"})
        if (!TvCall::setupStatus(bad).isEmpty()) return 82;
    for (const QByteArray &ok:{QByteArray("empty direct invalid\ngroup1 lookup ready\n"),
                                QByteArray("group3 direct expired\ninvalid direct invalid\n"),
                                QByteArray("manual direct none\nempty direct none\n")})
        if (TvCall::setupStatus(ok)!=QString::fromLatin1(ok.chopped(1))) return 83;
    QString mode="late";
    int launches=0;
    QStringList updates;
    // MSVC cannot capture setup by reference inside its own initializer.
    std::function<void()> recordSetup;
    TvCall::SetupCheck setup([&]{ recordSetup(); },[&](QProcess &child,const QStringList &args) {
        sent=args;
        ++launches;
        child.start(QCoreApplication::applicationFilePath(),{"--mock-setup",mode});
    });
    recordSetup=[&]{ updates.append(setup.value()); };
    if (setup.active() || !setup.check() || setup.check() || launches!=1 ||
        setup.value()!="checking" || sent!=QStringList{"--setup-status"}) return 84;
    setup.stop();
    if (setup.active()) return 85;
    mode="new";
    if (!setup.check() || !waitFor([&]{ return setup.value()!="checking"; }) ||
        updates!=QStringList{"checking","","checking","empty direct none\ngroup2 direct expired"}) return 86;
    mode="ok";
    if (!setup.check() || !waitFor([&]{ return setup.value()=="pair lookup ready\ngroup2 direct expired"; })) return 87;
    for (const auto *bad:{"extra","long","error"}) {
        mode=bad;
        if (!setup.check() || !waitFor([&]{ return setup.value()=="unavailable"; })) return 88;
    }
    setup.stop();
    if (setup.active() || updates.last()!="") return 89;
    // A real abnormal exit, without producing a core file or a crash dialog.
#ifdef Q_OS_UNIX
    for (const auto &prefix : QStringList{"", "T", "TQ", "TQA", "TQAL", "TQALW", "TQALWR", "TQALW!", "TQL"}) {
        bool done=false;
        TvCall::Window window([]{return true;},[&](bool ok){done=!ok;},
            [&](QProcess &child,const QStringList &){
                child.start("/bin/sh",{"-c",R"(printf %s "$1"; kill -KILL $$)","sh",prefix});
            });
        if (!window.open({}) || !waitFor([&]{ return done; })) return 170;
        const int expected=prefix.isEmpty() || !QString("TQALWR").startsWith(prefix) || prefix=="TQALWR"
            ? 28 : 29+prefix.size();
        if (window.startupFailure()!=expected) return 171;
    }
    // The direct window may classify a fatal browser startup failure. A
    // warning, malformed output, other launches and a running call must
    // never acquire that verdict.
    for (const auto &which : QStringList{"fatal","warning","late","invalid","contact","long","noise"}) {
        bool done=false;
        TvCall::Window window([]{return true;},[&](bool ok){done=!ok;},
            [&](QProcess &child,const QStringList &){
                TvCall::prepare(child,{},which=="contact" ? TvCall::Channels::Silent : TvCall::Channels::DirectStartup);
                child.setWorkingDirectory(QDir::tempPath());
                child.start("/bin/sh",{"-c",R"(
                    case "$1" in
                        late) printf TQALWR ;;
                        noise) printf TQALWR; printf '%80000s' ' ' >&2 ;;
                        invalid) printf TQA! ;;
                        long) printf TQAL; printf '%20000s\n' ' ' >&2 ;;
                        *) printf TQAL ;;
                    esac
                    if [ "$1" = warning ]; then printf 'WARNING:' >&2; else printf 'FATAL:' >&2; fi
                    printf 'content/browser/zygote_host/zygote_host_impl_linux.cc:224] private\n' >&2
                    kill -KILL $$
                )","sh",which});
            });
        if (!window.open(which=="contact" ? QStringList{"--contact-guest"} : QStringList{}) ||
            !waitFor([&]{ return done; })) return 172;
        const int expected=which=="fatal" ? 35 : (which=="long" || which=="warning") ? 33 : 28;
        if (window.startupFailure()!=expected) return 173;
    }
#endif
    // Only the private chooser can request setup. Never relaunch the
    // helper automatically or carry the review flag over to the next call.
    for (const auto &which:QStringList{"local","changed","cancel","incoming","trio","contact"}) {
        int finished=0;
        bool success=false;
        TvCall::Window window([&]{ return which!="changed"; },[&](bool ok) {
            ++finished;
            success=ok;
        },[&](QProcess &child,const QStringList &) {
            child.start(QCoreApplication::applicationFilePath(),{finished ? "--child-ok" : "--review-setup"});
        });
        QStringList args;
        if (which=="trio") args={"--trio","group:1:"+QString(64,'a')};
        if (which=="incoming") args={"--answer-direct"};
        if (which=="contact") args={"--contact-guest"};
        if (!window.open(args)) return 181;
        if (which=="cancel") window.stop();
        if (!waitFor([&]{ return finished==1; }) || window.active() ||
            success!=(which=="local") || window.wantsSetupReview()!=success) return 182;
        if (!window.open({}) || !waitFor([&]{ return finished==2; }) ||
            !success || window.wantsSetupReview()) return 183;
    }
    // Only an explicitly reviewed trio host may reopen the pinned review.
    // Simulate closing the old process, including cancel and permission loss.
    const QStringList organizer{"--trio","group:1:"+QString(64,'a')};
    for (const auto &which:QStringList{"review","guest","private","changed","cancel","answer","invalid","error","focus"}) {
        int finished=0;
        bool success=false;
        QList<QStringList> starts;
        TvCall::Window window([&]{ return which!="changed"; },[&](bool ok) {
            ++finished;
            success=ok;
        },[&](QProcess &child,const QStringList &args) {
            starts.append(args);
            child.start(QCoreApplication::applicationFilePath(),
                        {starts.size()>1 ? "--child-ok" : which=="error" ? "--child-error" :
                         which=="focus" ? "--child-focus" : "--review-group"});
        });
        QStringList args=organizer;
        if (which=="private") args.clear();
        if (which=="guest") args[1][6]='2';
        if (which=="answer") args.insert(1,"--answer-direct");
        if (which=="invalid") args[1].append('\n');
        if (!window.open(args) || !window.active() || window.open(args)) return 121;
        if (which=="cancel") window.stop();
        if (!waitFor([&]{ return finished>0; }) || finished!=1 || window.active()) return 122;
        if (window.startupFailure()!=(which=="focus" ? 25 : 0)) return 125;
        if (which=="review") {
            if (!success || starts!=QList<QStringList>{organizer,organizer}) return 123;
        } else if (success || starts.size()!=1) return 124;
    }
    QProcessEnvironment input;
    for (const auto *key:{"CRUX_OS_SESSION","FLATPAK_SYSTEM_DIR","QT_QPA_PLATFORM","LD_PRELOAD","WAYLAND_DISPLAY"})
        input.insert(key,"fixture");
    const auto env=TvSession::environment(input);
    if (env.keys().size()!=2 || env.value("WAYLAND_DISPLAY")!="fixture" || env.value("PATH")!="/usr/bin:/bin") return 41;
    // A call uses only the installed client. Never forward private session
    // values, arguments, user-controlled Qt flags or an executable override.
    for (const auto *key:{"QTWEBENGINE_CHROMIUM_FLAGS","QTWEBENGINE_DISABLE_SANDBOX",
                          "CRUX_API_TOKEN","HOME_RUNTIME","LD_LIBRARY_PATH","PATH","DISPLAY"})
        input.insert(key,"private");
    input.insert("QT_WAYLAND_DISABLE_WINDOWDECORATION","0");
    QProcess call;
    call.setArguments({"secret"});
    TvCall::prepare(call,input);
    const auto clean=call.processEnvironment();
    if (clean.keys().size()!=6 || clean.value("WAYLAND_DISPLAY")!="fixture" ||
        clean.value("QT_WAYLAND_DISABLE_WINDOWDECORATION")!="1" ||
        clean.value("QT_QPA_PLATFORM")!="wayland" || clean.value("XDG_SESSION_TYPE")!="wayland" ||
        clean.value("CRUX_OS_SESSION")!="1" || clean.value("PATH")!="/usr/bin:/bin" ||
        call.program()!="/usr/libexec/crux-home/crux-tv-call" ||
        !call.arguments().isEmpty() || call.workingDirectory()!="/usr/libexec/crux-home") return 45;
    for (const auto mode:{"--child-ok","--child-error","--missing"}) {
        QProcess child;
        int completions=0;
        bool success=false;
        TvSession::watch(&child,&application,[&](bool ok){++completions;success=ok;});
        child.start(QString(mode)=="--missing" ? QCoreApplication::applicationFilePath()+"/absent" :
            QCoreApplication::applicationFilePath(),QStringList{mode});
        child.waitForFinished(10000);
        if (completions!=1 || success!=(QString(mode)=="--child-ok")) return 42;
    }
    QTemporaryDir temp;
    if (!temp.isValid()) return 1;
    const auto root=QDir(temp.path()).canonicalPath();
    if (root.isEmpty()) return 2;
    const auto home=root+"/user";
    const auto apps=home+"/.var/app/";
    const auto hero=apps+"com.heroicgameslauncher.hgl";
    const auto steam=apps+"com.valvesoftware.Steam";
    using namespace TvClients;
    if (installationResult("DENIED\n",Deployment::Missing)!="installDenied" ||
        installationResult("DENIED\n",Deployment::Ready)!="installDenied" ||
        installationResult("DENIED\n",Deployment::Incomplete)!="incomplete" ||
        installationResult("DENIED",Deployment::Missing)!="installFailed" ||
        installationResult("FAILED\n",Deployment::Ready)!="installFailed" ||
        installationResult({},Deployment::Ready)!="installFailed" ||
        installationResult("INSTALLED\n",Deployment::Missing)!="installFailed" ||
        installationResult("INSTALLED\n",Deployment::Ready)!="ready") return 44;
    for (const auto invalid:{"","Steam","heroic ","gog","../../steam","/usr/bin/steam",
                             "steam://run/1","jellyfin --help","--user","org.libretro.RetroArch"}) {
        if (!appId(invalid).isEmpty() || !arguments(invalid).isEmpty() || available(invalid,root) ||
            !games(invalid,home).isEmpty()) return 3;
    }
    const QStringList base{"run","--system","--nofilesystem=host:reset","--nofilesystem=home"};
    const auto steamArgs=base+QStringList{"com.valvesoftware.Steam","-gamepadui"};
    const auto heroicArgs=base+QStringList{"com.heroicgameslauncher.hgl"};
    if (arguments("steam")!=steamArgs || arguments("heroic")!=heroicArgs ||
        arguments("steam","42")!=steamArgs+QStringList{"steam://run/42"} ||
        arguments("heroic","42")!=heroicArgs+QStringList{"heroic://launch/gog/42"} ||
        arguments("retroarch")!=base+QStringList{"org.libretro.RetroArch","--fullscreen"} ||
        arguments("jellyfin")!=base+QStringList{"org.jellyfin.JellyfinDesktop","--fullscreen","--tv"})
        return 4;
    for (const auto invalid:{"00","01","0","-1","1\n","1;ls","43?arg","1 2"," 1","abc",
                             "--filesystem=host","steam://run/1","/rom","12345678901234567890"})
        if (!arguments("steam",invalid).isEmpty() || !arguments("heroic",invalid).isEmpty()) return 5;
    if (!arguments("retroarch","42").isEmpty() || !arguments("jellyfin","42").isEmpty() ||
        !arguments("steam","4294967296").isEmpty()) return 6;
    // Neither a user install nor a native executable is a TV deployment.
    if (!writeFile(home+"/.local/share/flatpak/app/"+appId("steam")+"/current/active/metadata","user") ||
        !writeFile(root+"/usr/bin/steam","native")) return 7;
    QFile launcher(root+"/usr/bin/flatpak");
    if (!writeFile(launcher.fileName(),"fixture") || available("steam",root)) return 8;
#ifdef Q_OS_UNIX
    if (!launcher.setPermissions(QFile::ReadOwner|QFile::ExeOwner)) return 9;
    for (const auto client:{"steam","heroic","retroarch","jellyfin"}) {
        if (deployment(client,root)!=Deployment::Missing) return 10;
        const auto app=root+"/var/lib/flatpak/app/"+appId(client);
        const auto release=app+"/x86_64/stable";
        const auto metadata=release+"/commit/metadata";
        const auto files=release+"/commit/files";
        const auto manifest="[Application]\nname="+appId(client).toUtf8()+"\n";
        if (!QDir().mkpath(app) || !QFile::link(release,app+"/current") ||
            deployment(client,root)!=Deployment::Incomplete) return 28;
        if (!writeFile(metadata,manifest) ||
            !QFile::link(release+"/commit",release+"/active")) return 11;
        // A partial deployment can have a current record and metadata before
        // the application files are usable. Recheck after the owner repairs it.
        if (deployment(client,root)!=Deployment::Incomplete) return 23;
        if (!QDir().mkdir(files) || available(client,root)) return 24;
        if (!writeFile(files+"/share/fixture","app") || !available(client,root)) return 25;
        if (!writeFile(metadata,{}) || available(client,root) || !writeFile(metadata,manifest)) return 26;
        if (!QDir().rename(files,files+".other") || !QFile::link(files+".other",files) ||
            available(client,root) || !QFile::remove(files) || !QDir().rename(files+".other",files) ||
            !available(client,root)) return 27;
        const auto redirected=app+"-other/release";
        if (!writeFile(redirected+"/metadata","sibling") || !writeFile(redirected+"/files/share/fixture","other") ||
            !QFile::remove(release+"/active") ||
            !QFile::link(redirected,release+"/active") || available(client,root)) return 12;
        if (!QFile::remove(release+"/active") || !QFile::link(release+"/commit",release+"/active"))
            return 13;
    }
    if (!launcher.setPermissions(QFile::ReadOwner) || available("steam",root)) return 14;
    if (!launcher.setPermissions(QFile::ReadOwner|QFile::ExeOwner) ||
        !launcher.rename(root+"/other") || !launcher.link(root+"/usr/bin/flatpak") ||
        available("steam",root)) return 15;
#endif
    // A valid desktop cache outside the selected Flatpak must never leak in.
    const QByteArray list=R"({"games":[{"runner":"gog","app_name":"81","title":"Moss"},
        {"runner":"gog","app_name":"0?","title":"Bad"}]})";
    const QByteArray local=R"({"installed":[{"appName":"81","install_path":"/not-used"}]})";
    const QByteArray manifest=R"("AppState" { "appid" "34" "StateFlags" "4"
        "installdir" "Fern" "name" "Fern" "LaunchOptions" "ignored" })";
    const auto index=QStringLiteral("/heroic/store_cache/gog_library.json");
    const auto acf=QStringLiteral("/appmanifest_34.acf");
    const auto library=QStringLiteral("/Steam/steamapps");
    const auto old=home+"/.local/share"+library;
    const auto platform=steam+"/.local/share"+library;
    if (!writeFile(home+"/.config"+index,list) || !writeFile(old+acf,manifest) ||
        !QDir().mkpath(old+"/common/Fern") || !games("heroic",home).isEmpty() ||
        !games("steam",home).isEmpty()) return 16;
    if (!writeFile(hero+"/config"+index,list) ||
        !writeFile(hero+"/config/heroic/gog_store/installed.json",local) ||
        !writeFile(platform+acf,manifest) || !QDir().mkpath(platform+"/common/Fern")) return 17;
    const QVariantList expected{QVariantMap{{"id","34"},{"title","Fern"},{"installed",true}}};
    if (games("steam",home)!=expected ||
        games("heroic",home)!=QVariantList{QVariantMap{{"id","81"},{"title","Moss"},{"installed",true}}} ||
        !games("retroarch",home).isEmpty() || !games("jellyfin",home).isEmpty() ||
        !games("heroic",home+"/../user").isEmpty()) return 18;
#ifdef Q_OS_UNIX
    if (!QFile::remove(hero+"/config"+index) || !QFile::link(home+"/.config"+index,hero+"/config"+index) ||
        !games("heroic",home).isEmpty()) return 19;
    if (!QDir().rename(platform,platform+".saved") || !QFile::link(old,platform) ||
        !games("steam",home).isEmpty()) return 20;
    if (!QFile::remove(platform) || !QDir().mkpath(steam+"/data/Steam") ||
        !QDir().rename(platform+".saved",steam+"/data"+library) ||
        games("steam",home)!=expected) return 21;
    if (!QDir().rename(steam,steam+".saved") || !QFile::link(steam+".saved",steam) ||
        !games("steam",home).isEmpty()) return 22;
#endif
    return 0;
}
