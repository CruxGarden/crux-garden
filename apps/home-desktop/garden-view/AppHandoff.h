#pragma once

#include "../navigation/GardenNavigation.h"
#ifdef HOME_DEVICE
#include "TvApproval.h"
#include "TvClients.h"
#include "TvFocus.h"
#include <QHash>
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
    Q_PROPERTY(int approvalSeconds READ approvalSeconds NOTIFY changed)
    Q_PROPERTY(bool reviewReady READ reviewReady NOTIFY changed)
    Q_PROPERTY(QString installingClient READ installingClient NOTIFY changed)
    Q_PROPERTY(bool canResume READ canResume NOTIFY changed)
    Q_PROPERTY(bool clientActive READ clientActive NOTIFY changed)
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
    bool reviewVerified=false;
    QTimer reviewDeadline;
    // Back retires the selection and any unconfirmed offer. A confirmed
    // installation belongs to its launcher until the owner finishes.
    TvApproval::Exchange installation;
    QString pendingInstall;
    QHash<QString,QString> unseenFailures;
    bool tvChoice() const {
        return !isolated && qEnvironmentVariable("CRUX_OS_SESSION")=="1" &&
            TvApproval::supported(role,client);
    }
    // Only a missing system record can proceed to fresh owner setup.
    bool detectDeployment() {
        if (!tvChoice()) return false;
        const auto result=TvClients::deployment(client);
        if (result==TvClients::Deployment::Missing) return false;
        probe.cancel();
        update(result==TvClients::Deployment::Ready ? "ready" : "incomplete");
        return true;
    }
    bool canInstall() const {
#ifdef Q_OS_LINUX
        return tvChoice() && pendingInstall.isEmpty() && launched.isEmpty() &&
            player.state()==QProcess::NotRunning && allowed();
#else
        return false;
#endif
    }
    void cancelReview() {
        probe.cancel();
        approval={};
        reviewVerified=false;
        reviewDeadline.stop();
    }
    void tickApproval() {
        // Recompute at the next displayed second, including after suspend.
        // The owner can still withdraw or reject this exact offer earlier.
        const int left=approval.remainingMs();
        if (!left) {
            cancelReview();
            return update("approvalExpired");
        }
        reviewDeadline.start(1+(left-1)%1000);
        update("approved");
    }
    void checkOffer() {
        if (!canInstall()) return update("missing");
        if (!probe.request("STATUS\n",[this,request=generation](const QByteArray &reply) {
            if (request!=generation || state!="checking") return;
            if (!canInstall()) return update("unavailable");
            if (detectDeployment()) return;
            if (!approval.accept(role,client,generation,reply)) return update("missing");
            tickApproval();
        })) return update("missing");
        update("checking");
    }
    // An app may disappear between installation, the library recheck and
    // Guide preparation. Offer owner setup only on a still-authorized route.
    bool verifyTvClient() {
        if (!allowed() || !tvChoice()) update("unavailable");
        else {
            const auto result=TvClients::deployment(client);
            if (result==TvClients::Deployment::Ready) return true;
            update(result==TvClients::Deployment::Missing ? "missing" : "incomplete");
        }
        return false;
    }
    void openTv(const QString &game={}) {
        if (!verifyTvClient()) return;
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
        update("starting");
        focus.prepare([this,attempt,args] {
            if (generation!=attempt || !verifyTvClient()) {
                focus.stop();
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
            if (state=="approved") tickApproval();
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
    bool reviewReady() const {
#ifdef HOME_DEVICE
        return state=="approved" && reviewVerified;
#else
        return false;
#endif
    }
    int approvalSeconds() const {
#ifdef HOME_DEVICE
        if (state=="approved") return (approval.remainingMs()+999)/1000;
#endif
        return 0;
    }
    QString installingClient() const {
#ifdef HOME_DEVICE
        return pendingInstall;
#else
        return {};
#endif
    }
    bool canResume() const {
#ifdef HOME_DEVICE
        return !launched.isEmpty() && focus.canResume();
#else
        return false;
#endif
    }
    bool clientActive() const {
#ifdef HOME_DEVICE
        return !launched.isEmpty() && focus.clientActive();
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
    Q_INVOKABLE void returnToHome() {
#ifdef HOME_DEVICE
        if (guideAvailable() && clientActive()) focus.home();
#endif
    }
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
        if (tvChoice() && client==pendingInstall) return update("installing");
        if (tvChoice() && unseenFailures.contains(client)) {
            // A lost reply still needs a manual recheck. Avoid sending the
            // owner back to fresh setup over a damaged system record.
            const auto failure=unseenFailures.take(client);
            return update(TvClients::deployment(client)==TvClients::Deployment::Incomplete ?
                          QStringLiteral("incomplete") : failure);
        }
        if (!detectDeployment()) checkOffer();
#endif
    }
    Q_INVOKABLE void checkSetupOffer(bool active) {
#ifdef HOME_DEVICE
        // Only the focused owner guide polls. Leave the guide and its focus
        // alone on absent or unrelated offers, including during a VT switch.
        if (state!="missing" && state!="installFailed" && state!="installDenied" &&
            state!="approvalExpired" && state!="approvalLost") return;
        if (!active) return probe.cancel();
        if (!canInstall()) return;
        // The owner may have completed the system installation directly,
        // without leaving an approval listener. Inspect the deployment first.
        if (detectDeployment()) return;
        probe.request("STATUS\n",[this,request=generation,prior=state](const QByteArray &reply) {
            if (request!=generation || state!=prior || !canInstall()) return;
            if (detectDeployment()) return;
            if (approval.accept(role,client,generation,reply)) tickApproval();
        });
#else
        Q_UNUSED(active)
#endif
    }
    Q_INVOKABLE void checkHeldOffer(bool active,bool opening=false) {
#ifdef HOME_DEVICE
        if (state!="approved") return;
        probe.cancel();
        if ((!active || opening) && std::exchange(reviewVerified,false)) emit changed();
        if (!active || !canInstall()) return;
        // The owner can withdraw the offer or start another review while
        // this panel is open. Require a fresh selection for any replacement.
        const auto checked=[this,request=generation,opening](const QByteArray &reply) {
            if (request!=generation || state!="approved") return;
            if (approval.confirms(role,client,request,reply)) {
                // A periodic status reply alone cannot enable confirmation.
                if (opening) {
                    reviewVerified=true;
                    emit changed();
                }
                return;
            }
            const bool expired=!approval.remainingMs();
            cancelReview();
            update(expired ? "approvalExpired" : "approvalLost");
        };
        if (!probe.request("STATUS\n",checked)) checked({});
#else
        Q_UNUSED(active)
        Q_UNUSED(opening)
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
        if (!reviewReady()) return;
        reviewVerified=false;
        probe.cancel();
        reviewDeadline.stop();
        if (!approvedFor(role,client)) { approval={}; return update("installFailed"); }
        const auto command=approval.take(role,client,generation);
        if (detectDeployment()) return;
        // The owner replies once, after deployment. Never infer success
        // from an early metadata file or apply this reply to another view.
        ++generation;
        if (command.isEmpty() || !installation.request(command,[this,key=client](const QByteArray &reply) {
            if (pendingInstall!=key) return;
            pendingInstall.clear();
            const auto result=TvClients::installationResult(reply,TvClients::deployment(key));
            if (client!=key || state!="installing" || !tvChoice()) {
                // Recheck damage on return. Keep an explicit refusal distinct
                // from an unconfirmed installation across shelf changes.
                if (result!="ready") unseenFailures.insert(key,result=="installDenied" ?
                    result : QStringLiteral("installFailed"));
                // Unlock setup on another panel without changing its selection.
                emit changed();
                return;
            }
            if (result!="ready") return update(result);
            update(canInstall() ? "ready" : "unavailable");
        })) return update("installFailed");
        pendingInstall=client;
        update("installing");
#endif
    }
    Q_INVOKABLE void loadGames(const QVariantMap &selection={},const QString &core={}) {
        if (isolated || state=="checking" || state=="starting" || state=="running" || state=="approved" ||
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
        if (!verifyTvClient()) return;
        // Back can cancel a title from the start of its cache recheck
        // through Guide preparation. A plain library refresh never launches.
        update(selection.isEmpty() ? "checking" : "starting");
#else
        const auto launcher=GameClients::Detail::find(client);
        if (launcher.isEmpty()) return update("missing");
        update("checking");
#endif
        auto *watch=new QFutureWatcher<QVariantList>(this);
        connect(watch,&QFutureWatcher<QVariantList>::finished,this,[this,watch,selection,launcher,request=++generation] {
            watch->deleteLater();
            if (request!=generation) return;
#ifdef HOME_DEVICE
            if (client!=launcher) return update("unavailable");
            if (!verifyTvClient()) return;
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
