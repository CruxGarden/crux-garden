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
    const bool interrupted=scenario=="interrupted", revoked=scenario=="revoked";
    const bool stale=scenario=="stale";
    const bool existing=conflict || committed || interrupted || revoked || stale;
    if (!existing && !disconnected && scenario!="unsent") return 151;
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
    if (existing) {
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
        } else if (committed) {
            // Lose only the response to a real save, then stop its owner.
            const QSignalBlocker drop(&runtime);
            save();
            if (idle() || !runtime.trialCommandPending() || !until([&]{return !runtime.trialCommandPending();})) return 157;
        }
    } else body->setProperty("text",text);
    int expectedWrites=runtime.trialNoteWrites();
    if (disconnected) {
        // A Save beats delivery of the owner's exit signal. The pipe
        // refuses the request synchronously, before any write is sent.
        {
            const QSignalBlocker delay(&runtime);
            if (!runtime.stopTrialOwner()) return 166;
        }
        save();
        if (!ui.property("offline").toBool() || runtime.trialNoteWrites()!=expectedWrites) return 167;
        emit runtime.failed();
    } else if (!runtime.stopTrialOwner()) return 168;
    auto reconnect=[&]() -> int {
        if (!until([&]{return ui.property("offline").toBool() && !ui.property("dialogVisible").toBool();}) ||
            !ui.property("notice").toString().contains("Recover note")) return 158;
        ui.property("back").callWithInstance(ui);
        if (!until([&]{return view.property("headerEnabled").toBool();})) return 159;
        if (int status=retry(nullptr,manager)) return status;
        if (!files() || !body->property("text").toString().isEmpty() || !title->property("text").toString().isEmpty() ||
            ui.property("dialogVisible").toBool() || !menu("New") || runtime.draftCount()!=1) return 160;
        return 0;
    };
    if (int status=reconnect()) return status;
    const auto original=row(name);
    if (existing) {
        if (original["description"].toString()!=(committed?text:conflict?other:QString("First version"))) return 161;
    } else if (!original.isEmpty()) return 162;
    auto recover=[&](QString expectedTitle,QString expectedText) {
        if (!ui.property("actions").callWithInstance(ui).toVariant().toStringList().contains("Recover note")) return false;
        ui.property("action").callWithInstance(ui,{"Recover note"});
        return until([&]{return opened() && ui.property("recoverySlot").toInt()==0;}) &&
            title->property("text").toString()==expectedTitle && body->property("text").toString()==expectedText &&
            runtime.trialNoteWrites()==expectedWrites && clipboard.isEmpty();
    };
    if (!recover(name,text)) return 164;
    title->setProperty("text",copy);
    QString expected=text;
    if (interrupted || revoked || stale) {
        expected+="\nEdited while reviewing";
        body->setProperty("text",expected);
        if (interrupted) {
            if (!runtime.stopTrialOwner()) return 169;
            if (int status=reconnect()) return status;
            if (!recover(copy,expected)) return 170;
        }
        // Trash the original from the local web app while the copy is open.
        // After another Retry the draft must still be tied to the Note, not
        // to the folder selected as the destination for this copy.
        const auto local=runtime.localUrl();
        const auto parent=ui.property("rows").toVariant().toList().first().toMap()["id"].toString();
        QNetworkAccessManager http;
        http.setProxy(QNetworkProxy::NoProxy);
        auto move=[&](QString op) {
            const auto revision=ui.property("revision").toString();
            QNetworkRequest request(local.resolved(QUrl("/api/shelf")));
            request.setRawHeader("Authorization","Bearer "+local.fragment().toLatin1());
            request.setHeader(QNetworkRequest::ContentTypeHeader,"application/json");
            // Race a copy with the other editor by withholding the change
            // notification. The owner still receives the real stale revision.
            const bool race=stale && op=="trash";
            QSignalSpy changed(&runtime,&FileSession::changed);
            QSignalBlocker hold(runtime);
            if (!race) hold.unblock();
            auto *write=http.post(request,QJsonDocument(QJsonObject{{"op",op},{"id",original["id"].toString()},
                {"parent",parent},{"revision",revision}}).toJson(QJsonDocument::Compact));
            if (!until([&]{return write->isFinished();}) || write->error()!=QNetworkReply::NoError) return false;
            const auto written=QJsonDocument::fromJson(write->readAll()).object()["revision"].toString();
            if (written.isEmpty() || written==revision) return false;
            if (race) {
                hold.unblock();
                save();
                ++expectedWrites;
            }
            // The browser reply and the private pipe arrive independently.
            // Wait for both, including the refresh after restoration.
            if (until([&]{return idle() && !ui.property("dialogVisible").toBool() &&
                    !ui.property("externalChange").toBool() && (race ?
                        ui.property("revision").toString()!=revision :
                        !changed.isEmpty() && ui.property("revision").toString()==written);})) return true;
            qWarning()<<"Recovery transition"<<op<<idle()<<ui.property("dialogVisible").toBool()
                <<(ui.property("revision").toString()!=revision)<<ui.property("command").toString()
                <<ui.property("recoverySlot").toInt()<<runtime.trialCommandPending()
                <<runtime.trialNoteWrites()<<expectedWrites;
            return false;
        };
        if (!move("trash")) return 171;
        const auto protectedDraft=[&]{return runtime.draftCount()==1 && clipboard.isEmpty() &&
            runtime.trialNoteWrites()==expectedWrites && title->property("text").toString().isEmpty() &&
            body->property("text").toString().isEmpty() && ui.property("recoverySlot").toInt()<0;};
        if (!protectedDraft() || !row(copy).isEmpty() || !menu("New")) return 172;
        ui.property("action").callWithInstance(ui,{"Recover note"});
        if (!until([&]{return idle() && !ui.property("dialogVisible").toBool();}) ||
            !protectedDraft() || !ui.property("notice").toString().contains("unavailable")) {
            qWarning()<<"Draft denial"<<idle()<<ui.property("dialogVisible").toBool()<<protectedDraft()
                <<ui.property("notice").toString().contains("unavailable")<<runtime.draftCount()<<ui.property("recoverySlot").toInt()
                <<ui.property("command").toString()<<ui.property("externalChange").toBool()<<runtime.trialNoteWrites()<<expectedWrites;
            return 173;
        }
        if (!move("restore")) return 174;
        if (!menu("New")) return 175;
        if (!recover(copy,expected)) {
            qWarning()<<"Restored review"<<idle()<<ui.property("dialogVisible").toBool()
                <<ui.property("command").toString()<<ui.property("recoverySlot").toInt()
                <<(title->property("text").toString()==copy)<<(body->property("text").toString()==expected)
                <<runtime.trialNoteWrites()<<expectedWrites;
            return 176;
        }
        qInfo()<<"Access lost during review. Draft hidden until restoration"<<scenario;
    }
    save();
    if (!until([&]{return idle() && runtime.draftCount()==0 && row(copy)["description"].toString()==expected;}) ||
        row(name)["description"]!=original["description"] || runtime.trialNoteWrites()!=expectedWrites+1 || !clipboard.isEmpty()) return 165;
    qInfo()<<"Recovered note by explicit copy only"<<scenario;
    return 0;
}
