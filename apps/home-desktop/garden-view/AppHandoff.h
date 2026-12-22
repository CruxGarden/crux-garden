#pragma once

#include "../navigation/GardenNavigation.h"
#ifdef HOME_DEVICE
#include "TvApproval.h"
#include "TvClients.h"
#include "TvFocus.h"
#else
#include "GameClients.h"
#include "RetroLibrary.h"
#include "LibraryServices.h"
#include <QDesktopServices>
#endif
#include <QFutureWatcher>
#include <functional>
#include <QPromise>
#include <QThreadPool>

class FileSession;

// Only the native shell has this object. A catalog entry can narrow the
// local allowlist but can never supply an executable, arguments or URL.
class AppHandoff final : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool directRetro READ directRetro CONSTANT)
    Q_PROPERTY(QString status READ status NOTIFY changed)
    Q_PROPERTY(bool canResume READ canResume NOTIFY changed)
    Q_PROPERTY(bool guideAvailable READ guideAvailable NOTIFY changed)
    Q_PROPERTY(QString runningClient READ runningClient NOTIFY changed)
    Q_PROPERTY(QString resumeProblem READ resumeProblem NOTIFY changed)
    GardenNavigation *navigation;
    FileSession *files;
    bool isolated;
    QString role, client, state;
    QVariantList offered;
    quint64 generation = 0;

    bool allowed() const {
        if (!navigation || !navigation->error().isEmpty() || navigation->busy()) return false;
        const auto catalog = navigation->destinations();
        return !catalog["ids"].toMap().value(role).toString().isEmpty()
            && catalog["companions"].toMap().value(role).toList().contains(client);
    }
    void update(const QString &value) {
        state=value;
        emit changed();
    }

#ifdef HOME_DEVICE
    QProcess player;
    QString launched;
    TvFocus focus{[this] { emit changed(); }};
    TvApproval::Exchange probe;
    TvApproval::Offer approval;
    QTimer reviewDeadline;
    bool tvChoice() const {
        return !isolated && qEnvironmentVariable("CRUX_OS_SESSION")=="1" &&
            TvApproval::supported(role,client);
    }
    bool tvAvailable() const {
        return tvChoice() && TvClients::available(client);
    }
    bool canInstall() const {
#ifdef Q_OS_LINUX
        return tvChoice() && launched.isEmpty() && player.state()==QProcess::NotRunning && allowed();
#else
        return false;
#endif
    }
    void cancelReview() {
        probe.cancel();
        approval={};
        reviewDeadline.stop();
    }
    void checkOffer() {
        if (!canInstall()) return update("missing");
        if (!probe.request("STATUS\n",[this,request=generation](const QByteArray &reply) {
            if (request!=generation || state!="checking") return;
            if (!canInstall()) return update("unavailable");
            if (tvAvailable()) return update("ready");
            if (!approval.accept(role,client,generation,reply)) return update("missing");
            // The owner may withdraw the offer earlier. Only its original
            // nonce can be consumed, and the owner checks expiry again.
            reviewDeadline.start(180000);
            update("approved");
        })) return update("missing");
        update("checking");
    }
    void pollInstallation(quint64 request) {
        if (request!=generation || state!="installing") return;
        auto *watch=new QFutureWatcher<bool>(this);
        connect(watch,&QFutureWatcher<bool>::finished,this,[this,watch,request] {
            watch->deleteLater();
            if (request!=generation || state!="installing") return;
            const bool current=canInstall();
            if (!current || watch->result()) {
                reviewDeadline.stop();
                return update(current ? "ready" : "unavailable");
            }
            QTimer::singleShot(2000,this,[this,request]{ pollInstallation(request); });
        });
        QPromise<bool> job;
        watch->setFuture(job.future());
        QThreadPool::globalInstance()->start([job=std::move(job),key=client]() mutable {
            job.start();
            job.addResult(TvClients::available(key));
            job.finish();
        });
    }
    void openTv(const QString &game={}) {
        if (!allowed() || !tvAvailable()) return update("missing");
        if (player.state()!=QProcess::NotRunning) return;
        const auto args=TvClients::arguments(client,game);
        if (args.isEmpty()) return update("failed");
#ifdef Q_OS_LINUX
        // Do not pass Cage's session lifetime pipe to a client or game.
        player.setUnixProcessParameters(QProcess::UnixProcessFlag::CloseFileDescriptors);
#endif
        player.setWorkingDirectory("/");
        player.setProcessEnvironment(TvSession::environment(QProcessEnvironment::systemEnvironment()));
        // The launcher can stay alive for hours. Never buffer its output,
        // which can include account diagnostics, in the Home process.
        player.setStandardOutputFile(QProcess::nullDevice());
        player.setStandardErrorFile(QProcess::nullDevice());
        player.setStandardInputFile(QProcess::nullDevice());
        // Pin Home before the launcher maps a window. A stale attempt must
        // never launch after Back, a different selection or a revoked route.
        const auto attempt=++generation;
        update("checking");
        focus.prepare([this,attempt,args] {
            if (generation!=attempt || !allowed() || !tvAvailable()) {
                focus.stop();
                if (generation==attempt) update("unavailable");
                return;
            }
            launched=client;
            update("running");
            player.start("/usr/bin/flatpak",args);
        });
    }
#endif

#if defined(Q_OS_MACOS) && defined(HOME_SERVICE) && !defined(HOME_DEVICE)
    QString retroRevision;
    // Only the native owner can identify the authorized mount. The worker
    // may block on WebDAV, so recheck the grant when it finishes.
    void mountFor(quint64 request,std::function<void(QString,QString)> receive) {
        const QString id="retroarch-"+QUuid::createUuid().toString(QUuid::WithoutBraces);
        auto *timer=new QTimer(this);
        timer->setSingleShot(true);
        connect(timer,&QTimer::timeout,this,[this,request,timer] {
            timer->deleteLater();
            if (request==generation) { ++generation; update("unavailable"); }
        });
        connect(files,&FileSession::navigationReply,timer,[this,id,request,timer,receive](const QJsonObject &packet) {
            if (packet["id"].toString()!=id) return;
            timer->stop();
            timer->deleteLater();
            if (request!=generation) return;
            const auto value=packet["result"].toObject();
            const auto root=value["path"].toString(),revision=value["revision"].toString();
            if (!allowed() || !GameClients::available(client)) return update("unavailable");
            if (root.isEmpty() || revision.isEmpty()) {
                offered.clear();
                update("unmounted");
                emit libraryReady({});
                return;
            }
            receive(root,revision);
        });
        timer->start(files->navigate({{"v",1},{"id",id},{"op","mountedLibrary"},{"app","retroarch"}}) ? 10000 : 0);
    }
    void retro(const QVariantMap &selection,const QString &choice) {
        const auto request=++generation;
        update("checking");
        mountFor(request,[this,selection,choice,request](QString root,QString revision) {
            if (!selection.isEmpty() && revision!=retroRevision) return update("changed");
            auto *watch=new QFutureWatcher<QVariant>(this);
            connect(watch,&QFutureWatcher<QVariant>::finished,this,[this,watch,root,revision,request,selection,choice] {
                watch->deleteLater();
                if (request!=generation) return;
                const auto result=watch->result();
                if (!result.isValid()) return update("unavailable");
                mountFor(request,[this,root,revision,result,selection,choice](QString current,QString version) {
                    if (current!=root || version!=revision) return update("changed");
                    if (selection.isEmpty()) {
                        retroRevision=version;
                        offered=result.toList();
                        update("ready");
                        emit libraryReady(offered);
                        return;
                    }
                    const auto args=result.toStringList();
                    const auto checked=RetroLibrary::core(RetroLibrary::coreDirectory(),
                        selection.value("id").toString().endsWith(".nes"),choice);
                    if (args.size()!=3 || checked.isEmpty() || args[1]!=checked)
                        return update("changed");
                    update(GameClients::launchRetro(args) ? "opened" : "failed");
                });
            });
            QPromise<QVariant> job;
            watch->setFuture(job.future());
            QThreadPool::globalInstance()->start([job=std::move(job),root,selection,choice]() mutable {
                job.start();
                QVariant reply;
                if (RetroLibrary::mounted(root)) {
                    const auto cores=RetroLibrary::coreDirectory();
                    if (selection.isEmpty()) reply=RetroLibrary::read(root,cores);
                    else reply=RetroLibrary::arguments(root,cores,selection,choice);
                }
                job.addResult(reply);
                job.finish();
            });
        });
    }
#endif

public:
    bool directRetro() const {
#if defined(Q_OS_MACOS) && defined(HOME_SERVICE) && !defined(HOME_DEVICE)
        return files && !isolated;
#else
        return false;
#endif
    }
    AppHandoff(GardenNavigation *nav,bool checking,FileSession *session=nullptr)
        : navigation(nav), files(session), isolated(checking) {
#ifdef HOME_DEVICE
        reviewDeadline.setSingleShot(true);
        reviewDeadline.setTimerType(Qt::PreciseTimer);
        connect(&reviewDeadline,&QTimer::timeout,this,[this] {
            approval={};
            if (state=="approved") update("missing");
            else if (state=="installing") update("installFailed");
        });
        TvSession::watch(&player,this,[this](bool ok) {
            const auto prior=std::exchange(launched,{});
            focus.stop();
            if (client.isEmpty()) update({});
            else if (prior==client) update(ok ? "returned" : "failed");
            else select(role,client);
        });
#endif
    }
    QString status() const { return state; }
    bool canResume() const {
#ifdef HOME_DEVICE
        return !launched.isEmpty() && focus.canResume();
#else
        return false;
#endif
    }
    bool guideAvailable() const {
#ifdef HOME_DEVICE
        return !launched.isEmpty() && focus.available();
#else
        return false;
#endif
    }
    QString runningClient() const {
#ifdef HOME_DEVICE
        return launched;
#else
        return {};
#endif
    }
    QString resumeProblem() const {
#ifdef HOME_DEVICE
        return focus.notice();
#else
        return {};
#endif
    }
    Q_INVOKABLE void resume() {
#ifdef HOME_DEVICE
        if (canResume()) focus.resume();
#endif
    }
#ifdef HOME_DEVICE
    void returnToHome() {
        if (guideAvailable()) focus.home();
    }
#endif
    Q_INVOKABLE void clear() {
        ++generation;
        offered.clear();
        role.clear();
        client.clear();
#ifdef HOME_DEVICE
        cancelReview();
        if (launched.isEmpty()) focus.stop();
#endif
        update({});
    }
    Q_INVOKABLE void select(const QString &app,const QString &id) {
        ++generation;
        offered.clear();
        role=app;
        client=id;
#ifdef HOME_DEVICE
        cancelReview();
#endif
        if (!allowed()) return update("unavailable");
#ifdef HOME_DEVICE
        if (!launched.isEmpty()) return update("running");
        focus.stop();
#endif
        if (role=="games" && (client=="gog" || client=="gogLibrary")) return update("ready");
#ifndef HOME_DEVICE
        if (role=="games") return update(!isolated && GameClients::available(id) ? "ready" : "missing");
        if (!LibraryServices::destination(client).isValid()) return update("unavailable");
        if (isolated) return update("missing");
        update("checking");
        LibraryServices::probe(client,this,[this,request=generation](bool ready) {
            if (request==generation) update(ready && allowed() ? "ready" : "missing");
        });
#else
        if (tvAvailable()) return update("ready");
        checkOffer();
#endif
    }
    Q_INVOKABLE bool approvedFor(const QString &app,const QString &id) const {
#ifdef HOME_DEVICE
        return state=="approved" && app==role && id==client &&
            approval.matches(app,id,generation) && canInstall();
#else
        Q_UNUSED(app)
        Q_UNUSED(id)
        return false;
#endif
    }
    Q_INVOKABLE void installApproved() {
#ifdef HOME_DEVICE
        if (state!="approved") return;
        reviewDeadline.stop();
        if (!approvedFor(role,client)) { approval={}; return update("installFailed"); }
        const auto command=approval.take(role,client,generation);
        if (tvAvailable()) return update("ready");
        // Submit now. After confirmation keep the bounded acknowledgment
        // socket alive even if Back abandons this view. Never resubmit.
        const auto request=++generation;
        auto *install=new TvApproval::Exchange(this);
        if (command.isEmpty() || !install->request(command,[this,request,install](const QByteArray &reply) {
            install->deleteLater();
            if (request!=generation || state!="installing") return;
            if (!canInstall()) return update("unavailable");
            if (reply!="STARTED\n") return update("installFailed");
            reviewDeadline.start(600000);
            pollInstallation(request);
        })) {
            install->deleteLater();
            return update("installFailed");
        }
        update("installing");
#endif
    }
    Q_INVOKABLE void loadGames(const QVariantMap &selection={},const QString &core={}) {
        if (isolated || state=="checking" || state=="running" || state=="approved" ||
            state=="installing" || !allowed() || role!="games") return;
#if defined(Q_OS_MACOS) && defined(HOME_SERVICE) && !defined(HOME_DEVICE)
        if (client=="retroarch" && directRetro()) {
            if (selection.isEmpty()) return retro({},{});
            // Use the original native row. QML may convert its nested core
            // list to JS values, and must never be a source of file paths.
            for (const auto &item:offered) {
                const auto row=item.toMap();
                if (row.value("id")==selection.value("id") && row.value("title")==selection.value("title"))
                    return retro(row,core);
            }
            return update("changed");
        }
#endif
        if (!selection.isEmpty() && !offered.contains(selection)) return update("changed");
        if (client!="heroic" && client!="steam") return;
#ifdef HOME_DEVICE
        const auto launcher=client;
        if (!tvAvailable()) return update("missing");
#else
        const auto launcher=GameClients::Detail::find(client);
        if (launcher.isEmpty()) return update("missing");
#endif
        update("checking");
        auto *watch=new QFutureWatcher<QVariantList>(this);
        connect(watch,&QFutureWatcher<QVariantList>::finished,this,[this,watch,selection,launcher,request=++generation] {
            watch->deleteLater();
            if (request!=generation) return;
#ifdef HOME_DEVICE
            if (!allowed() || !tvAvailable() || client!=launcher) return update("unavailable");
#else
            if (!allowed() || GameClients::Detail::find(client)!=launcher) return update("unavailable");
#endif
            const auto games=watch->result();
            if (selection.isEmpty()) {
                offered=games;
                update("ready");
                emit libraryReady(games);
                return;
            }
            // A change between listing and pressing Play requires review.
            if (!games.contains(selection)) return update("changed");
#ifdef HOME_DEVICE
            if (!selection["installed"].toBool()) return update("changed");
            openTv(selection["id"].toString());
#else
            update(GameClients::launch(client,selection["id"].toString()) ? "opened" : "failed");
#endif
        });
        QPromise<QVariantList> result;
        watch->setFuture(result.future());
        QThreadPool::globalInstance()->start([promise=std::move(result),launcher,id=client]() mutable {
            promise.start();
#ifdef HOME_DEVICE
            promise.addResult(TvClients::games(id));
#else
            promise.addResult(id=="steam" ? SteamLibrary::games(launcher) : HeroicLibrary::games(launcher));
#endif
            promise.finish();
        });
    }
    Q_INVOKABLE void visitWebsite() {
#ifndef HOME_DEVICE
        if (isolated || state!="missing" || role!="games" || !allowed()) return;
        const auto url=GameClients::website(client);
        if (url.isValid() && !QDesktopServices::openUrl(url)) update("failed");
#endif
    }
    Q_INVOKABLE void openSelected() {
#ifdef HOME_DEVICE
        if (!isolated && (state=="ready" || state=="returned")) openTv();
#else
        if (isolated || (state!="ready" && state!="opened" && state!="unmounted")) return;
        if (!allowed()) return update("unavailable");
        bool accepted=false;
        if (role=="games") {
            if (client=="gog" || client=="gogLibrary")
                accepted=QDesktopServices::openUrl(QUrl(client=="gog"
                    ? "https://www.gog.com/en/" : "https://www.gog.com/account"));
            else accepted=GameClients::launch(client);
        } else {
            const auto url=LibraryServices::destination(client);
            if (url.isValid()) accepted=QDesktopServices::openUrl(url);
        }
        update(accepted ? "opened" : "failed");
#endif
    }
signals:
    void changed();
    void libraryReady(const QVariantList &games);
};
