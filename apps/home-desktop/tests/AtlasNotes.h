#pragma once
// Only called by the pinned, disposable Expeditions trial.
#include <QClipboard>
#include <QNetworkAccessManager>
#include <QNetworkProxy>
#include <QNetworkReply>
#include <QSignalSpy>

template<class Wait, class Retry>
int checkAtlasNotes(QQmlApplicationEngine &engine, QQuickWindow *window, FileSession &runtime,
                    const QString &scenario, Wait until, Retry retry) {
    const bool conflict=scenario=="conflict", committed=scenario=="committed";
    const bool disconnected=scenario=="disconnected";
    if (!conflict && !committed && !disconnected && scenario!="unsent") return 151;
    QSignalSpy clipboard(QGuiApplication::clipboard(),&QClipboard::dataChanged);
    auto view=engine.newQObject(window);
    QJSValue ui;
    QObject *manager=nullptr, *title=nullptr, *body=nullptr;
    const auto idle=[&]{return !ui.property("busy").toBool();};
    const auto opened=[&]{return idle() && ui.property("dialogReady").toBool();};
    const auto files=[&]{
        view.property("openFiles").callWithInstance(view,{QString()});
        manager=window->findChild<QObject *>("fileManager");
        if (!manager) return false;
        ui=engine.newQObject(manager);
        title=manager->findChild<QObject *>("cruxTitle");
        body=manager->findChild<QObject *>("cruxNote");
        return title && body && until([&]{return idle() && !ui.property("revision").toString().isEmpty();});
    };
    auto menu=[&](QString name,int index=0){
        ui.property("menu").callWithInstance(ui,{name,index});
        return until(opened) && ui.property("dialog").toString()==name;
    };
    auto save=[&]{ui.property("save").callWithInstance(ui);};
    auto row=[&](const QString &name){
        for (const auto &value : ui.property("rows").toVariant().toList()) {
            const auto item=value.toMap();
            if (item["title"]==name) return item;
        }
        return QVariantMap{};
    };
    const QString name="Interrupted field note", copy="Recovered field note";
    const QString text="Before dawn\n<em>still here</em> 🌱", other="Saved from browser";
    if (!files() || !menu("New note")) return 152;
    title->setProperty("text",name);
    if (conflict || committed) {
        body->setProperty("text","First version");
        save();
        if (!until([&]{return idle() && !ui.property("dialogVisible").toBool() &&
                row(name)["description"].toString()=="First version";})) return 153;
        const auto id=row(name)["id"].toString();
        const auto items=ui.property("rows").toVariant().toList();
        int slot=0;
        while (slot<items.size() && items.at(slot).toMap()["id"].toString()!=id) ++slot;
        if (slot>=items.size() || !menu("Edit note",slot)) return 154;
        body->setProperty("text",text);
        if (conflict) {
            const auto local=runtime.localUrl();
            QNetworkAccessManager http;
            http.setProxy(QNetworkProxy::NoProxy);
            QNetworkRequest request(local.resolved(QUrl("/api/shelf")));
            request.setRawHeader("Authorization","Bearer "+local.fragment().toLatin1());
            request.setHeader(QNetworkRequest::ContentTypeHeader,"application/json");
            auto *write=http.post(request,QJsonDocument(QJsonObject{{"op","edit"},{"id",id},{"text",other},
                {"revision",ui.property("revision").toString()}}).toJson(QJsonDocument::Compact));
            if (!until([&]{return write->isFinished();}) || write->error()!=QNetworkReply::NoError) return 155;
            for (int attempt=0;attempt<2;++attempt) {
                save();
                if (!until(opened) || ui.property("notice").toString().isEmpty() ||
                    body->property("text").toString()!=text || row(name)["description"].toString()!=other) return 156;
            }
        } else {
            // Lose only the response to a real save, then stop its owner.
            const QSignalBlocker drop(&runtime);
            save();
            if (idle() || !runtime.trialCommandPending() || !until([&]{return !runtime.trialCommandPending();})) return 157;
        }
    } else body->setProperty("text",text);
    const auto before=runtime.trialNoteWrites();
    if (disconnected) {
        // A Save beats delivery of the owner's exit signal. The pipe
        // refuses the request synchronously, before any write is sent.
        {
            const QSignalBlocker delay(&runtime);
            if (!runtime.stopTrialOwner()) return 166;
        }
        save();
        if (!ui.property("offline").toBool() || runtime.trialNoteWrites()!=before) return 167;
        emit runtime.failed();
    } else if (!runtime.stopTrialOwner()) return 168;
    if (!until([&]{return ui.property("offline").toBool() &&
        !ui.property("dialogVisible").toBool();}) || !ui.property("notice").toString().contains("Recover note")) return 158;
    ui.property("back").callWithInstance(ui);
    if (!until([&]{return view.property("headerEnabled").toBool();})) return 159;
    if (int status=retry(nullptr,manager)) return status;
    if (!files() || !body->property("text").toString().isEmpty() || !title->property("text").toString().isEmpty() ||
        ui.property("dialogVisible").toBool() || !menu("New") || runtime.draftCount()!=1) return 160;
    const auto original=row(name);
    if (conflict || committed) {
        if (original["description"].toString()!=(committed?text:other)) return 161;
    } else if (!original.isEmpty()) return 162;
    if (!ui.property("actions").callWithInstance(ui).toVariant().toStringList().contains("Recover note")) return 163;
    ui.property("action").callWithInstance(ui,{"Recover note"});
    if (!until([&]{return opened() && ui.property("recoverySlot").toInt()==0;}) ||
        title->property("text").toString()!=name || body->property("text").toString()!=text ||
        runtime.trialNoteWrites()!=before || !clipboard.isEmpty()) return 164;
    title->setProperty("text",copy);
    save();
    if (!until([&]{return idle() && runtime.draftCount()==0 && row(copy)["description"].toString()==text;}) ||
        row(name)["description"]!=original["description"] || runtime.trialNoteWrites()!=before+1 || !clipboard.isEmpty()) return 165;
    qInfo()<<"Recovered note by explicit copy only"<<scenario;
    return 0;
}
