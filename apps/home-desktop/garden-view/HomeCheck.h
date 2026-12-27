#pragma once
#include <QEventLoop>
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
static int checkHomeOwner(const QString &directory, QString &noteId) {
    const bool reopening = !noteId.isEmpty();
    bool acknowledged = reopening;
    FileSession session(directory);
    QNetworkAccessManager http;
    http.setProxy(QNetworkProxy::NoProxy);
    QEventLoop loop;
    QTimer::singleShot(30000, &loop, [&] { loop.exit(41); });
    QObject::connect(&session,&FileSession::failed,&loop,[&]{ loop.exit(42); });
    QObject::connect(&session,&FileSession::browserChanged,&loop,[&]{
        auto url = session.localUrl();
        if (url.isEmpty()) return;
        if (reopening) {
            if (!session.start()) loop.exit(45);
            return;
        }
        QNetworkRequest request(url.resolved(QUrl("/api/files")));
        request.setRawHeader("Authorization","Bearer "+url.fragment().toLatin1());
        request.setHeader(QNetworkRequest::ContentTypeHeader,"application/json");
        auto *read=http.get(request);
        QObject::connect(read,&QNetworkReply::finished,&loop,[&,read,request]{
            const auto state=QJsonDocument::fromJson(read->readAll()).object();
            const auto items=state["items"].toArray();
            if (items.size()!=1 || !items[0].toObject()["garden"].toBool()) return loop.exit(43);
            QJsonObject note{{"op","create"},{"garden",false},{"id",state["focus"]},
                {"revision",state["revision"]},{"title","Light"},{"text","Forest"}};
            auto *write=http.post(request,QJsonDocument(note).toJson());
            QObject::connect(write,&QNetworkReply::finished,&loop,[&,write]{
                if (write->error()!=QNetworkReply::NoError) return loop.exit(44);
                acknowledged = true;
                if (!noteId.isEmpty()) loop.exit(0);
            });
        });
    });
    QObject::connect(&session,&FileSession::changed,&loop,[&]{
        if (!reopening && !session.start()) loop.exit(45);
    });
    QObject::connect(&session,&FileSession::result,&loop,[&](const QVariantMap &reply){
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
            loop.exit(49);
            return;
        }
#endif
        const auto rows=reply["rows"].toList();
        if (rows.size()!=2) return loop.exit(46);
        const auto note=rows.at(1).toMap();
        const auto id=note["id"].toString();
        if (id.isEmpty() || note["title"]!="Light" || note["description"]!="Forest" ||
            (reopening && noteId!=id)) return loop.exit(46);
        noteId=id;
        if (acknowledged) loop.exit(0);
    });
    if (!session.launch()) return 47;
    return loop.exec();
}

static int checkHomeService() {
    QTemporaryDir profile;
    if (!profile.isValid()) return 40;
#if defined(HOME_DEVICE) && defined(Q_OS_UNIX)
    // This probe is the only task in this process. Give its children a
    // fresh TV home with the same layout as the installed console.
    if (qEnvironmentVariableIsSet("CRUX_OS_SESSION") ||
        !qputenv("HOME",QFile::encodeName(profile.path())) ||
        !qputenv("CRUX_OS_SESSION","1")) return 40;
    const auto directory=profile.filePath(".local/share/Crux Garden Home/Home-v1");
#else
    const auto directory=profile.filePath("Home-v1");
#endif
    QString noteId;
    const auto created=checkHomeOwner(directory, noteId);
    if (created) return created;
    // The first FileSession and its child are gone. A new owner must read
    // the same note from storage, without a second write or a reused grant.
    if (noteId.isEmpty()) return 46;
#if defined(HOME_DEVICE) && defined(Q_OS_UNIX)
    // Moving the library must not let a new owner announce a healthy but
    // empty installation. Qt can recreate the directory for its lock.
    const auto saved=profile.filePath("saved");
    if (!QDir().rename(directory,saved) || checkHomeOwner(directory,noteId)!=42 ||
        !QDir(directory).isEmpty(QDir::AllEntries | QDir::Hidden | QDir::System | QDir::NoDotAndDotDot) ||
        !QDir().rmdir(directory) || !QDir().rename(saved,directory)) return 49;
#endif
    const auto reopened=checkHomeOwner(directory, noteId);
    if (!reopened) qInfo() << "Home service reopened the same note after restart";
    return reopened;
}
