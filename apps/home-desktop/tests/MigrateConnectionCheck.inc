    // Use the real TV controls, owner and a generated profile. Only the
    // remote provider responses are simulated, in migrate-provider.cjs.
    struct Example { QString title, text, counter, id; };
    Example brook{"Brook.txt","Light on the water.",profile.filePath("fixture-dropbox"),{}};
    Example fern{"Fern.txt","A morning under the fern.",profile.filePath("fixture-onedrive"),{}};
    const auto restartFiles=[&]{
        QPointer<QObject> oldPane(pane),oldMap(atlas);
        if (!files.interruptTestService(profile)) return false;
        nav.retry();
        if (!wait([&]{
            QCoreApplication::sendPostedEvents(nullptr,QEvent::DeferredDelete);
            return !oldMap && !oldPane && nav.page().value("status")=="ready";
        }) || !settled(0) || !call("openFiles",{""})) return false;
        atlas=window->findChild<QObject *>("homeMap");
        pane=window->findChild<QObject *>("homeFiles");
        manager=pane?pane->findChild<QObject *>("fileManager"):nullptr;
        if (!manager || !wait(idle)) return false;
        ui=engine.newQObject(manager);
        return true;
    };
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
    // Kill the service only after eight bytes reached private staging.
    // No partial original may reach the Library, even on a later login.
    const auto job=[&]{return ui.property("job");};
    const auto focused=[&](const char *name){
        auto *item=window->activeFocusItem();
        return item && item->isVisible() && item->objectName()==QString::fromLatin1(name);
    };
    const auto pending=[&](const Example &file,const QString &partial){
        return job().property("started").toBool() && !ui.property("importing").toBool() &&
            uniqueId(file).isEmpty() && QFileInfo(file.counter).size()==1 && QFileInfo(partial).size()==8;
    };
    const auto locked=[&](const Example &file,const QString &partial){
        const auto cloud=job().property("cloud");
        return pending(file,partial) && ui.property("reviewLocked").toBool() &&
            job().property("names").property("length").toInt()==0 &&
            !cloud.property("review").isString() && !cloud.property("issue").isObject() &&
            !migrationButton("confirmMigration");
    };
    const auto interruptAndResume=[&](Example &file,auto reconnect,auto rescan){
        const auto closed=[&]{
            return watchClosed() && !ui.property("importing").toBool() && job().isNull();
        };
        const auto reviewId=job().property("cloud").property("review").toString();
        const auto partial=profile.filePath("staging/"+reviewId+"/download.partial");
        if (!reviewReady() || reviewId.isEmpty() || job().property("started").toBool() ||
            job().property("count").toInt()!=1 || job().property("names").property(0).toString()!=file.title ||
            job().property("bytes").toInt()!=file.text.toUtf8().size() || QFileInfo::exists(file.counter) ||
            !migrationButton("confirmMigration") ||
            !wait([&]{return QFileInfo(partial).size()==8 && ui.property("importing").toBool();})) return false;
        if (!restartFiles() || !wait(readyDialog) || !locked(file,partial)) return false;
        // Without the account, the owner must be able to use Home without
        // losing the paused import or approving a new download.
        key(Qt::Key_Back);
        if (!wait([&]{return focused("returnToResume");})) return false;
        key(Qt::Key_Back);
        if (!wait([&]{return readyDialog() && !focused("returnToResume") && locked(file,partial);})) return false;
        key(Qt::Key_Down);
        if (!wait([&]{return focused("resumeLater");})) return false;
        key(Qt::Key_Return);
        if (!wait([&]{return watchClosed() && view.property("headerEnabled").toBool() && !pane->property("visible").toBool();}) ||
            !locked(file,partial) || !call("openFiles",{""}) || !wait(readyDialog) || !locked(file,partial) ||
            !reconnect(partial) ||
            !wait(reviewReady) || job().property("cloud").property("review").toString()!=reviewId) return false;
        auto *resume=manager->findChild<QQuickItem *>("confirmMigration");
        if (!resume || !wait([&]{return resume->isVisible() && resume->hasActiveFocus();})) return false;
        // A held button from the preceding screen cannot authorize Resume.
        QKeyEvent held(QEvent::KeyPress,Qt::Key_Return,Qt::NoModifier,{},true);
        QCoreApplication::sendEvent(window,&held);
        if (!held.isAccepted() || !pending(file,partial) || !idle()) return false;
        key(Qt::Key_Return);
        if (!wait(closed) || QFileInfo::exists(partial) || QFileInfo(file.counter).size()!=2) return false;
        file.id=uniqueId(file);
        if (file.id.isEmpty() || !openWatch() || !wait(readyDialog) || !rescan() || !wait(reviewReady)) return false;
        return job().property("count").strictlyEquals(QJSValue(0)) &&
            job().property("incoming").property("unchanged").toInt()==1 &&
            migrationButton("confirmMigration") && wait(closed) && uniqueId(file)==file.id &&
            QFileInfo(file.counter).size()==2 && openWatch() && wait(readyDialog);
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
        const auto signInAgain=[&](const char *code){
            if (!pressDropbox("Connect Dropbox")) return false;
            auto *field=manager->findChild<QQuickItem *>("reviewDropboxCode");
            auto *image=manager->findChild<QQuickItem *>("reviewDropboxQr");
            return field && image && wait([&]{return dropboxState("waiting") && field->isVisible() && image->isVisible();}) &&
                field->property("text").toString().isEmpty() && field->setProperty("text",QString::fromLatin1(code)) &&
                migrationButton("reviewDropboxSubmit") &&
                wait([&]{return dropboxState("connected") && !ui.property("externalChange").toBool();}) &&
                !image->isVisible() && field->property("text").toString().isEmpty() && ui.property("dropboxPrompt").isNull();
        };
        const auto reconnect=[&](const QString &){
            return dropboxState("available") && signInAgain("test-auth-code");
        };
        if (!rescan() || !wait(reviewReady) || !interruptAndResume(brook,reconnect,rescan)) return 148;
        // Stop a partially committed cloud batch with no provider available.
        // Use a real progress checkpoint so the fault follows verified writes.
        QFile batch(profile.filePath("fixture-batch")),offline(profile.filePath("fixture-offline"));
        constexpr int count=40;
        if (!batch.open(QIODevice::WriteOnly|QIODevice::NewOnly)) return 173;
        batch.close();
        if (!rescan() || !wait(reviewReady) || job().property("count").toInt()!=count) return 174;
        const auto stage=profile.filePath("staging/"+job().property("cloud").property("review").toString());
        {
            QObject observer;
            bool checkpoint=false;
            QObject::connect(&files,&FileSession::progress,&observer,[&](int done,int total){
                if (total>=count && done>=8 && done<total) checkpoint=true;
            });
            if (!migrationButton("confirmMigration") || !wait([&]{return checkpoint ||
                    (!ui.property("importing").toBool() && readyDialog());}) ||
                !checkpoint || !offline.open(QIODevice::WriteOnly|QIODevice::NewOnly)) {
                qWarning()<<"Batch checkpoint missing"<<batch.size()<<job().property("total").toInt();
                return 175;
            }
            offline.close();
            if (!restartFiles() || !wait(readyDialog)) return 176;
        }
        const auto copies=[&]{
            QMap<QString,QString> ids;
            for (const auto &entry:ui.property("rows").toVariant().toList()) {
                const auto row=entry.toMap();
                const auto title=row["title"].toString(),id=row["id"].toString();
                if (!title.startsWith("Sample-")) continue;
                if (id.isEmpty() || ids.contains(title) || ids.values().contains(id)) return QMap<QString,QString>{};
                ids.insert(title,id);
            }
            return ids;
        };
        const auto initial=copies();
        const auto verified=job().property("verified").toInt();
        if (!ui.property("reviewLocked").toBool() || job().property("names").property("length").toInt() ||
            verified<4 || initial.size()<verified || initial.size()>verified+1 || initial.size()>=count ||
            batch.size()!=count || !QFileInfo::exists(stage)) {
            qWarning()<<"Unexpected locked batch"<<ui.property("reviewLocked").toBool()<<job().property("names").property("length").toInt()
                      <<verified<<initial.size()<<batch.size()<<QFileInfo::exists(stage)<<job().property("total").toInt();
            return 177;
        }
        key(Qt::Key_Back);
        if (!wait([&]{return focused("returnToResume");})) return 178;
        key(Qt::Key_Down);
        if (!wait([&]{return focused("stopMigration");})) return 179;
        key(Qt::Key_Return);
        if (!wait(watchClosed) || !job().isNull() || QFileInfo::exists(stage) || copies()!=initial) return 201;
        ui.property("showTransfer").callWithInstance(ui,{0});
        if (!wait([&]{return readyDialog() && receipt().isObject();}) ||
            !receipt().property("stopped").toBool() || receipt().property("verified").toInt()!=initial.size() ||
            receipt().property("remaining").toInt()!=count-initial.size() ||
            !ui.property("activity").property("origin").isUndefined() ||
            receipt().property("source").toString()!="Dropbox") return 202;
        // The receipt is safe to share. Its only text is the provider label.
        auto summary=receipt().toVariant().toMap();
        summary.remove("source");
        for (const auto &value:std::as_const(summary)) {
            const auto type=value.typeId();
            if (type!=QMetaType::Bool && type!=QMetaType::Int && type!=QMetaType::Double &&
                type!=QMetaType::LongLong) return 202;
        }
        // The offline check covers the entire source, including Brook from
        // the first transfer. It reads the actual stored originals.
        if (!migrationButton("checkCopies") || !wait([&]{return readyDialog() && check().isObject();}) ||
            check().property("verified").toInt()!=initial.size()+1 ||
            check().property("unreadable").toInt()!=0 || check().property("missing").toInt()!=0 ||
            !migrationButton("checkCopies") || !wait([&]{return readyDialog() && check().isNull();}) ||
            !migrationButton("dismissMigration") || !wait(watchClosed)) return 202;
        if (!offline.open(QIODevice::ReadOnly) || offline.readAll()!="R" || !offline.remove()) return 203;
        qInfo()<<"Offline Stop kept verified copies and cleared private staging";
        qr=manager->findChild<QQuickItem *>("dropboxQr");
        input=manager->findChild<QQuickItem *>("dropboxCode");
        if (!qr || !input || !openWatch() || !wait(readyDialog) || !begin("test-auth-code") ||
            !migrationButton("dropboxSubmit") || !wait([&]{return dropboxState("connected");}) ||
            !rescan() || !wait(reviewReady)) return 204;
        QFile sleepMarker(profile.filePath("fixture-sleep"));
        const auto batchReview=job().property("cloud").property("review").toString();
        if (!sleepMarker.open(QIODevice::WriteOnly|QIODevice::NewOnly)) return 209;
        sleepMarker.close();
        if (job().property("count").toInt()!=count-initial.size() ||
            job().property("incoming").property("unchanged").toInt()!=initial.size() ||
            !migrationButton("confirmMigration") || !wait([&]{return dropboxState("failed") &&
                ui.property("reviewLocked").toBool() && !ui.property("importing").toBool();})) return 205;
        const auto lockedBatch=[&]{
            const auto cloud=job().property("cloud");
            return job().property("verified").toInt()==count-initial.size() &&
                ui.property("reviewLocked").toBool() && job().property("names").property("length").toInt()==0 &&
                !cloud.property("review").isString() && !cloud.property("issue").isObject() &&
                !migrationButton("confirmMigration");
        };
        if (sleepMarker.exists() || !lockedBatch()) return 210;
        const auto restored=copies();
        if (restored.size()!=count || batch.size()!=2*count-initial.size()) return 206;
        for (auto it=initial.cbegin();it!=initial.cend();++it)
            if (restored.value(it.key())!=it.value()) return 207;
        const auto completed=[&]{return watchClosed() && job().isNull() && !ui.property("importing").toBool();};
        // Stay in this review after waking. A valid grant for another
        // account must not reveal the names or make Resume available.
        if (!signInAgain("other-account-code") || !lockedBatch() || copies()!=restored ||
            !pressDropbox("Disconnect Dropbox") || !wait([&]{return dropboxState("available");}) ||
            !lockedBatch()) return 214;
        if (!reconnect({}) || !wait([&]{return reviewReady() && focused("confirmMigration");}) ||
            !job().property("started").toBool() || job().property("cloud").property("review").toString()!=batchReview ||
            !job().property("names").property("length").toInt() || copies()!=restored ||
            batch.size()!=2*count-initial.size()) return 215;
        qInfo()<<"Dropbox reconnect on the same screen refused another account and waited for Resume";
        // Let the last local rows finish rendering before retiring the pane.
        if (!wait([&]{return !engine.incubationController() ||
                             !engine.incubationController()->incubatingObjectCount();})) return 213;
        if (!restartFiles() || !wait(readyDialog) || !lockedBatch() || copies()!=restored ||
            !reconnect({}) || !wait(reviewReady) || !migrationButton("confirmMigration") || !wait(completed)) return 211;
        if (!openWatch() || !wait(readyDialog) || !rescan() || !wait(reviewReady) ||
            job().property("count").toInt()!=0 || job().property("incoming").property("unchanged").toInt()!=count ||
            !migrationButton("confirmMigration") || !wait(completed) || copies()!=restored ||
            batch.size()!=2*count-initial.size()) return 212;
        qInfo()<<"Expired Dropbox grant locked the last checkpoint and Resume and rescan kept all 40 IDs";
        if (!openWatch() || !wait(readyDialog)) return 208;
        qInfo()<<"Fresh Dropbox review copied only the missing files and preserved the original IDs";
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
        const auto reconnect=[&](const QString &partial){
            return stateIs("available") && start(true) && wait([&]{return stateIs("connected");}) &&
                clear() && locked(fern,partial) && migrationButton("reviewOneDriveDisconnect") &&
                wait([&]{return stateIs("available");}) && start(true) && wait(reviewReady) && clear();
        };
        if (!interruptAndResume(fern,reconnect,[&]{return migrationButton("oneDriveSource") &&
                migrationButton("oneDriveReview");})) return 160;
        qInfo()<<"Interrupted downloads waited for remote Resume and OneDrive refused another account";
        if (!migrationButton("oneDriveSource") || !migrationButton("oneDriveDisconnect") ||
            !wait([&]{return stateIs("available") && clear();})) return 163;

        QFile offline(profile.filePath("fixture-offline"));
        if (!offline.open(QIODevice::WriteOnly|QIODevice::NewOnly)) return 164;
        offline.close();
        if (!restartFiles()) return 165;
        if (!stateIs("available") || ui.property("dropboxState").toString()!="available") return 168;
        for (const auto &file:{brook,fern}) {
            if (uniqueId(file)!=file.id || QFileInfo(file.counter).size()!=2) return 169;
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
