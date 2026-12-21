    // Use the real TV controls, owner and a generated profile. Only the
    // remote provider responses are simulated, in migrate-provider.cjs.
    {
        if (!openWatch() || !wait(readyDialog)) return 141;
        const auto dropboxState=[&](const char *state){
            return idle() && ui.property("dropboxState").toString()==state;
        };
        auto *qr=manager->findChild<QQuickItem *>("dropboxQr");
        auto *input=manager->findChild<QQuickItem *>("dropboxCode");
        const auto blank=[&]{return !qr->isVisible() && input->property("text").toString().isEmpty() &&
            ui.property("dropboxPrompt").isNull();};
        const auto begin=[&](const char *code){
            ui.property("action").callWithInstance(ui,{"Connect Dropbox"});
            return wait([&]{return dropboxState("waiting") && qr->isVisible() && input->isVisible();}) &&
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
        ui.property("action").callWithInstance(ui,{"Disconnect Dropbox"});
        if (!wait([&]{return dropboxState("available");})) return 147;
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
        return 0;
    }
