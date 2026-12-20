#pragma once
#include <QJsonArray>
#include <QNetworkProxy>
#include "FileSession.h"
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QTemporaryDir>
#include <QTimer>

// Installed-package probe. Start through Qt with an empty private profile, long
// before a Files window exists. Read through the browser transport, write over
// it, then observe the change through the desktop pipe. Never print the grant.
static int checkHomeService(QCoreApplication &app) {
    QTemporaryDir profile;
    if (!profile.isValid()) return 40;
    FileSession session(profile.path());
    QNetworkAccessManager http;
    http.setProxy(QNetworkProxy::NoProxy);
    QTimer::singleShot(30000, &app, [] { QCoreApplication::exit(41); });
    QObject::connect(&session,&FileSession::failed,&app,[]{ QCoreApplication::exit(42); });
    QObject::connect(&session,&FileSession::browserChanged,&app,[&]{
        auto url = session.localUrl();
        if (url.isEmpty()) return;
        QNetworkRequest request(url.resolved(QUrl("/api/files")));
        request.setRawHeader("Authorization","Bearer "+url.fragment().toLatin1());
        request.setHeader(QNetworkRequest::ContentTypeHeader,"application/json");
        auto *read=http.get(request);
        QObject::connect(read,&QNetworkReply::finished,&app,[&,read,request]{
            const auto state=QJsonDocument::fromJson(read->readAll()).object();
            const auto items=state["items"].toArray();
            if (items.size()!=1 || !items[0].toObject()["garden"].toBool()) return app.exit(43);
            QJsonObject note{{"op","create"},{"garden",false},{"id",state["focus"]},
                {"revision",state["revision"]},{"title","Light"},{"text","Forest"}};
            auto *write=http.post(request,QJsonDocument(note).toJson());
            QObject::connect(write,&QNetworkReply::finished,&app,[write]{
                if (write->error()!=QNetworkReply::NoError) QCoreApplication::exit(44);
            });
        });
    });
    QObject::connect(&session,&FileSession::changed,&app,[&]{
        if (!session.start()) app.exit(45);
    });
    QObject::connect(&session,&FileSession::result,&app,[&](const QVariantMap &reply){
#ifdef HOME_DEVICE
        // Exercise the actual process arguments without starting an account grant.
#ifdef HOME_DROPBOX_APP_KEY
        constexpr bool dropbox=true;
#else
        constexpr bool dropbox=false;
#endif
#ifdef HOME_ONEDRIVE_CLIENT_ID
        constexpr bool oneDrive=true;
#else
        constexpr bool oneDrive=false;
#endif
        if (reply["dropboxState"].toString()!=(dropbox ? "available" : "") ||
            reply["dropboxDevice"].toBool()!=dropbox ||
            reply["oneDriveState"].toString()!=(oneDrive ? "available" : "") ||
            !reply["driveState"].toString().isEmpty() || reply["driveConnected"].toBool() ||
            reply["dropboxConnected"].toBool() || reply["oneDriveConnected"].toBool() ||
            reply.contains("oneDrivePrompt") || reply.contains("dropboxPrompt")) {
            qWarning("Unexpected Migrate registration or session in a fresh device profile");
            app.exit(49);
            return;
        }
#endif
        const auto rows=reply["rows"].toList();
        app.exit(rows.size()==2 && rows.at(1).toMap()["description"]=="Forest" ? 0 : 46);
    });
    if (!session.launch()) return 47;
    return app.exec();
}
