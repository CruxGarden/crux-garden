    // Use the real TV controls, owner and a generated profile. Only the
    // remote provider responses are simulated, in migrate-provider.cjs.
    struct Example { QString title, text, counter, id; };
    Example brook{"Brook.txt","Light on the water.",profile.filePath("fixture-dropbox"),{}};
    Example fern{"Fern.txt","A morning under the fern.",profile.filePath("fixture-onedrive"),{}};
    const auto uniqueId=[&](const Example &file){
        QString id;
        for (const auto &entry:ui.property("rows").toVariant().toList()) {
            const auto row=entry.toMap();
            if (row["title"].toString()!=file.title) continue;
            if (!id.isEmpty()) return QString();
            id=row["id"].toString();
        }
        return id;
    };
    const auto reviewReady=[&]{return readyDialog() && ui.property("reviewConnected").toBool();};
    // Exercise the same approval button and byte budget a person uses.
    // A second review must find the original without downloading it again.
    const auto copyAndRescan=[&](Example &file,auto rescan){
        const auto approve=[&]{
            return migrationButton("confirmMigration") && wait([&]{
                return watchClosed() && !ui.property("importing").toBool() && ui.property("job").isNull();
            });
        };
        const auto review=ui.property("job");
        const auto once=[&]{return QFileInfo(file.counter).size()==1;};
        if (!reviewReady() || review.property("count").toInt()!=1 ||
            review.property("names").property(0).toString()!=file.title ||
            review.property("bytes").toInt()!=file.text.toUtf8().size() ||
            QFileInfo::exists(file.counter) || !approve() || !once()) return false;
        file.id=uniqueId(file);
        if (file.id.isEmpty() || !openWatch() || !wait(readyDialog) || !rescan() || !wait(reviewReady)) return false;
        const auto repeat=ui.property("job");
        return repeat.property("count").strictlyEquals(QJSValue(0)) && repeat.property("incoming").property("unchanged").toInt()==1 &&
            approve() && uniqueId(file)==file.id && once() && openWatch() && wait(readyDialog);
    };
    {
        if (!openWatch() || !wait(readyDialog)) return 141;
        const auto dropboxState=[&](const char *state){
            return idle() && ui.property("dropboxState").toString()==state;
        };
        auto *qr=manager->findChild<QQuickItem *>("dropboxQr");
        auto *input=manager->findChild<QQuickItem *>("dropboxCode");
        const auto blank=[&]{return !qr->isVisible() && input->property("text").toString().isEmpty() &&
            ui.property("dropboxPrompt").isNull();};
        // Repeater delegates belong to the popup's visual tree.
        const auto pressDropbox=[&](const QString &label){
            auto find=[&](auto &self,QQuickItem *item)->QQuickItem *{
                if (!item->isVisible() || !item->isEnabled()) return nullptr;
                if (item->metaObject()->indexOfMethod("click()")>=0 &&
                    item->property("text").toString()==label) return item;
                for (auto *child:item->childItems()) if (auto *found=self(self,child)) return found;
                return nullptr;
            };
            QQuickItem *button=nullptr;
            return wait([&]{return (button=find(find,window->contentItem()))!=nullptr;}) &&
                QMetaObject::invokeMethod(button,"click");
        };
        const auto begin=[&](const char *code){
            return pressDropbox("Connect Dropbox") &&
                wait([&]{return dropboxState("waiting") && qr->isVisible() && input->isVisible();}) &&
                input->property("text").toString().isEmpty() && input->setProperty("text",QString::fromLatin1(code));
        };
        if (!qr || !input || !dropboxState("available") || !begin("unfinished")) return 142;
        const auto attempt=ui.property("dropboxPrompt").property("attempt").toString();
        ui.setProperty("revision","stale");
        pane->setProperty("visible",false);
        if (attempt.isEmpty() || !blank() || !wait([&]{return dropboxState("available");})) return 143;
        pane->setProperty("visible",true);
        if (!begin("late-code") || ui.property("dropboxPrompt").property("attempt").toString()==attempt ||
            !migrationButton("dropboxSubmit") || !blank()) return 144;
        pane->setProperty("visible",false);
        if (ui.property("offline").toBool() || !wait([&]{return dropboxState("available");}) || !blank()) return 145;
        pane->setProperty("visible",true);
        if (!begin("test-auth-code") || !migrationButton("dropboxSubmit") ||
            !wait([&]{return dropboxState("connected");}) || !blank()) return 146;
        const auto rescan=[&]{return pressDropbox("Review Dropbox");};
        if (!rescan() || !wait(reviewReady) || !copyAndRescan(brook,rescan)) return 148;
        if (!pressDropbox("Disconnect Dropbox") || !wait([&]{return dropboxState("available");})) return 147;
        qInfo()<<"Dropbox QR exit, abandoned approval and fresh sign-in passed with simulated Dropbox replies";
    }
    {
        const auto stateIs=[&](const char *state){
            return idle() && ui.property("oneDriveState").toString()==state;
        };
        const auto code=[&](const char *name){
            auto *field=manager->findChild<QQuickItem *>(QString::fromLatin1(name));
            return field ? field->property("text").toString() : QString("missing");
        };
        const auto start=[&](bool review=false){
            if (!migrationButton(review?"reviewOneDriveConnect":"oneDriveConnect")) return false;
            return wait([&]{return stateIs("waiting") &&
                code(review?"reviewOneDriveCode":"oneDriveCode")=="TEST-1234";});
        };
        const auto clear=[&]{return ui.property("oneDrivePrompt").isNull() &&
            code("oneDriveCode").isEmpty() && code("reviewOneDriveCode").isEmpty();};
        const auto leave=[&]{
            // Leave during a real shelf request. A late read must not put
            // the code back or let a phone approve the abandoned request.
            ui.property("apply").callWithInstance(ui,{"read",0,QJSValue::NullValue});
            if (!manager->property("busy").toBool()) return false;
            pane->setProperty("visible",false);
            if (!code("oneDriveCode").isEmpty() || !code("reviewOneDriveCode").isEmpty()) return false;
            if (!wait([&]{return stateIs("available") || stateIs("connected");}) ||
                !stateIs("available") || !clear()) return false;
            pane->setProperty("visible",true);
            return wait(readyDialog) && clear() && !ui.property("oneDriveConnected").toBool();
        };
        if (!wait(readyDialog) || !stateIs("available") ||
            !migrationButton("oneDriveSource") || !start()) return 151;
        if (!leave()) return 152;
        if (!start() || !wait([&]{return stateIs("failed");}) || !clear()) return 153;
        if (!start() || !wait([&]{return stateIs("connected");}) || !clear()) return 154;
        pane->setProperty("visible",false);
        pane->setProperty("visible",true);
        if (!stateIs("connected") || !migrationButton("oneDriveReview") ||
            !wait([&]{return readyDialog() && ui.property("reviewConnected").toBool();})) return 155;
        ui.property("apply").callWithInstance(ui,{"disconnectOneDrive",0,QJSValue::NullValue});
        if (!wait([&]{return stateIs("available") && ui.property("reviewLocked").toBool();}) ||
            !start(true) || !wait([&]{return stateIs("waiting") && clear();}) ||
            !leave() || !ui.property("reviewLocked").toBool()) return 156;
        if (!start(true) || !wait([&]{return stateIs("connected");}) ||
            !ui.property("reviewLocked").toBool() || !clear() ||
            ui.property("job").property("names").property("length").toInt()!=0 ||
            migrationButton("confirmMigration")) return 157;
        if (!migrationButton("reviewOneDriveDisconnect") ||
            !wait([&]{return stateIs("available");}) || !start(true)) return 158;
        ui.setProperty("revision","stale");
        key(Qt::Key_Back);
        if (!wait([&]{return stateIs("available");}) || !clear() ||
            !ui.property("reviewLocked").toBool() || !start(true) ||
            !wait([&]{return stateIs("connected") && ui.property("reviewConnected").toBool();}) ||
            !clear() || ui.property("job").property("names").property(0).toString()!="Fern.txt") return 159;
        qInfo()<<"OneDrive sign-in exit, expiry and original account review passed with simulated Microsoft replies";
        if (!copyAndRescan(fern,[&]{return migrationButton("oneDriveSource") &&
                migrationButton("oneDriveReview");})) return 160;
        if (!migrationButton("oneDriveSource") || !migrationButton("oneDriveDisconnect") ||
            !wait([&]{return stateIs("available") && clear();})) return 163;

        QFile offline(profile.filePath("fixture-offline"));
        if (!offline.open(QIODevice::WriteOnly|QIODevice::NewOnly)) return 164;
        offline.close();
        QPointer<QObject> oldPane(pane),oldMap(atlas);
        if (!files.interruptTestService(profile)) return 165;
        nav.retry();
        if (!wait([&]{
            QCoreApplication::sendPostedEvents(nullptr,QEvent::DeferredDelete);
            return !oldMap && !oldPane && nav.page().value("status")=="ready";
        }) || !settled(0) || !call("openFiles",{""})) return 166;
        pane=window->findChild<QObject *>("homeFiles");
        manager=pane?pane->findChild<QObject *>("fileManager"):nullptr;
        if (!manager || !wait(idle)) return 167;
        ui=engine.newQObject(manager);
        if (!stateIs("available") || ui.property("dropboxState").toString()!="available") return 168;
        for (const auto &file:{brook,fern}) {
            if (uniqueId(file)!=file.id || QFileInfo(file.counter).size()!=1) return 169;
            ui.property("openDestination").callWithInstance(ui,{file.id});
            auto *body=pane->findChild<QQuickItem *>("fileReaderText");
            if (!body || !wait([&]{return body->isVisible() && body->property("text").toString()==file.text &&
                    pane->property("currentId").toString()==file.id;})) return 170;
            key(Qt::Key_Back);
            if (!ui.property("previewText").isNull() || !body->property("text").toString().isEmpty() ||
                !wait([&]{return !pane->property("expanded").toBool() && idle();})) return 171;
        }
        if (!offline.open(QIODevice::ReadOnly) || offline.readAll()!="R") return 172;
        qInfo()<<"Dropbox and OneDrive each copied once, kept the same file on rescan and opened offline after restart";
        return 0;
    }
