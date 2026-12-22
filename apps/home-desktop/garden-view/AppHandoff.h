#pragma once

#include "../navigation/GardenNavigation.h"
#ifndef HOME_DEVICE
#include "GameClients.h"
#include "RetroLibrary.h"
#include "LibraryServices.h"
#include <QDesktopServices>
#include <QFutureWatcher>
#include <functional>
#include <QPromise>
#include <QThreadPool>
#endif

class FileSession;

// Only the native shell has this object. A catalog entry can narrow the
// local allowlist but can never supply an executable, arguments or URL.
class AppHandoff final : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool directRetro READ directRetro CONSTANT)
    Q_PROPERTY(QString status READ status NOTIFY changed)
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
        : navigation(nav), files(session), isolated(checking) {}
    QString status() const { return state; }
    Q_INVOKABLE void clear() {
        ++generation;
        offered.clear();
        role.clear();
        client.clear();
        update({});
    }
    Q_INVOKABLE void select(const QString &app,const QString &id) {
        ++generation;
        offered.clear();
        role=app;
        client=id;
        if (!allowed()) return update("unavailable");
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
        update("unavailable");
#endif
    }
    Q_INVOKABLE void loadGames(const QVariantMap &selection={},const QString &core={}) {
#ifndef HOME_DEVICE
        if (isolated || state=="checking" || !allowed() || role!="games") return;
#if defined(Q_OS_MACOS) && defined(HOME_SERVICE)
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
        const auto launcher=GameClients::Detail::find(client);
        if (launcher.isEmpty()) return update("missing");
        update("checking");
        auto *watch=new QFutureWatcher<QVariantList>(this);
        connect(watch,&QFutureWatcher<QVariantList>::finished,this,[this,watch,selection,launcher,request=++generation] {
            watch->deleteLater();
            if (request!=generation) return;
            if (!allowed() || GameClients::Detail::find(client)!=launcher) return update("unavailable");
            const auto games=watch->result();
            if (selection.isEmpty()) {
                offered=games;
                update("ready");
                emit libraryReady(games);
                return;
            }
            // A change between listing and pressing Play requires review.
            if (!games.contains(selection)) return update("changed");
            update(GameClients::launch(client,selection["id"].toString()) ? "opened" : "failed");
        });
        QPromise<QVariantList> result;
        watch->setFuture(result.future());
        QThreadPool::globalInstance()->start([promise=std::move(result),launcher,steam=client=="steam"]() mutable {
            promise.start();
            promise.addResult(steam ? SteamLibrary::games(launcher) : HeroicLibrary::games(launcher));
            promise.finish();
        });
#endif
    }
    Q_INVOKABLE void visitWebsite() {
#ifndef HOME_DEVICE
        if (isolated || state!="missing" || role!="games" || !allowed()) return;
        const auto url=GameClients::website(client);
        if (url.isValid() && !QDesktopServices::openUrl(url)) update("failed");
#endif
    }
    Q_INVOKABLE void openSelected() {
#ifndef HOME_DEVICE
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
