#pragma once

#include "../navigation/GardenNavigation.h"
#ifndef HOME_DEVICE
#include "GameClients.h"
#include "LibraryServices.h"
#include <QDesktopServices>
#include <QFutureWatcher>
#include <QPromise>
#include <QThreadPool>
#endif

// Only the native shell has this object. A catalog entry can narrow the
// local allowlist but can never supply an executable, arguments or URL.
class AppHandoff final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString status READ status NOTIFY changed)
    GardenNavigation *navigation;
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

public:
    AppHandoff(GardenNavigation *nav,bool checking) : navigation(nav), isolated(checking) {}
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
    Q_INVOKABLE void loadGames(const QVariantMap &selection={}) {
#ifndef HOME_DEVICE
        if (isolated || state=="checking" || !allowed() || role!="games" ||
            (client!="heroic" && client!="steam")) return;
        if (!selection.isEmpty() && !offered.contains(selection)) return update("changed");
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
        if (isolated || (state!="ready" && state!="opened")) return;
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
