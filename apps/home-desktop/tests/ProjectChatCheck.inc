// Included only in the dedicated test binary, after two local turns.
// Exercise the normal controls and the installed owner's real private pipe.
{
    const auto original=view.property("topic").property("id").toString();
    // A save can win the race with Stop. Replay its real terminal packet
    // against a stale screen, then check that the committed revision won.
    auto saved=engine.newObject();
    const int replyId=chat->property("serial").toInt()+1;
    saved.setProperty("id",replyId);
    saved.setProperty("done",true);
    saved.setProperty("topic",view.property("topic"));
    saved.setProperty("topics",view.property("topics"));
    chat->setProperty("serial",replyId);
    chat->setProperty("pending",replyId);
    chat->setProperty("operation","stopping");
    if (!call("showPartial",{engine.newArray()}) || !invoke("receive",{saved}) ||
        !finished() || window->property("focusReply")!=followUp) return 200;
    auto closed=[&] { return wait([&]{return !chat->property("choosing").toBool();}); };
    auto blank=[&] {
        return view.property("topic").property("id").isUndefined() &&
            window->property("focusReply").toString().isEmpty();
    };
    auto openMenu=[&] {
        auto *picker=window->findChild<QObject *>("gyroModelPicker");
        remoteKey(Qt::Key_Left);
        return picker && wait([&]{return picker->property("opened").toBool();});
    };
    auto reach=[&](const QString &name,int direction=Qt::Key_Down) {
        for (int i=0;i<12 && !focused(name);++i) remoteKey(direction);
        if (focused(name)) return true;
        qWarning()<<"Remote could not reach"<<name<<"from"<<window->activeFocusItem();
        return false;
    };
    auto disconnect=[&] {
        if (!openMenu() || !reach("gyroDisconnect")) return false;
        remoteKey(Qt::Key_Select);
        return closed() && !files.localModel() && !files.cloudModel();
    };
    auto openKey=[&] {
        if (!openMenu() || !reach("gyroOpenAIKey")) return false;
        remoteKey(Qt::Key_Select);
        return wait([&]{return focused("gyroAPIKey");});
    };
    auto connectProject=[&](bool retry) {
        if (!openKey()) return false;
        auto submit=[&](const QString &suffix) {
            auto *field=control("gyroAPIKey");
            if (!field) return false;
            field->setProperty("text","sk-proj-fixture-only-"+suffix);
            if (!step(Qt::Key_Down,"gyroSubmitAPIKey")) return false;
            remoteKey(Qt::Key_Select);
            return field->property("text").toString().isEmpty();
        };
        if (retry && (!submit("rejected") || !wait([&]{
            return !chat->property("busy").toBool() && focused("gyroAPIKey") &&
                !chat->property("warning").toString().isEmpty();
        }) || files.cloudModel())) return false;
        if (!submit("accepted") || !finished() ||
            !wait([&]{return focused("gyroModelChoice0");})) return false;
        remoteKey(Qt::Key_Select);
        return finished() && closed() && files.cloudModel() && !files.localModel() && blank();
    };
    auto reopen=[&](const QString &reply) {
        auto titles=view.property("topics");
        auto item=titles.property(1);
        if (item.property("id").toString()!=original ||
            item.property("turns").property("length").toInt()!=0) return false;
        remoteKey(Qt::Key_Right);
        if (!wait([&]{return view.property("historyOpen").toBool();})) return false;
        remoteKey(Qt::Key_Down);
        if (view.property("historyCursor").toInt()!=1) return false;
        remoteKey(Qt::Key_Select);
        return finished() && !view.property("historyOpen").toBool() &&
            window->property("focusReply")==reply;
    };
    auto review=[&](const QString &question,const QString &button) {
        input->setProperty("text",question);
        if (!call("submitTurn") || !wait([&]{return focused("gyroCancelConnection");}) ||
            chat->property("streaming").toBool() || !reach(button,Qt::Key_Up)) return false;
        remoteKey(button=="gyroCancelConnection" ? Qt::Key_Back : Qt::Key_Select);
        return closed();
    };
    if (original.isEmpty() || !disconnect() || !openKey()) return 209;
    auto *keyField=window->activeFocusItem();
    keyField->setProperty("text","unfinished");
    remoteKey(Qt::Key_Back);
    if (!closed() || !keyField->property("text").toString().isEmpty() ||
        chat->property("deviceSession").toBool() || files.cloudModel()) return 210;
    auto *timer=window->findChild<QObject *>("gyroDeviceIdle");
    if (!timer || !openKey() || !timer->property("running").toBool() ||
        timer->property("interval").toInt()!=300000) return 215;
    keyField->setProperty("text","unfinished");
    if (!QMetaObject::invokeMethod(timer,"triggered") || !closed() ||
        !keyField->property("text").toString().isEmpty() ||
        chat->property("deviceSession").toBool() || files.cloudModel()) return 216;
    if (!connectProject(true) || !reopen(followUp)) return 201;
    qInfo()<<"Project discovery, rejected key retry and private history passed";
    if (!review("Never send this","gyroCancelConnection") || !finished() ||
        !review("Stop this reply","gyroShareTopic") ||
        !wait([&]{return chat->property("answer").toString()=="Unfinished";})) return 202;
    remoteKey(Qt::Key_Back);
    if (!finished() || window->property("focusReply")!=followUp || !files.cloudModel()) return 211;
    qInfo()<<"Project cancellation and Stop passed";
    if (!review("A separate question","gyroSendNew") || !finished() ||
        window->property("focusReply").toString()!="Separate." ||
        view.property("topic").property("id").toString()==original) return 203;
    input->setProperty("text","Unsent draft");
    if (!openMenu() || !reach("gyroTrashTopic")) return 204;
    remoteKey(Qt::Key_Select);
    if (!focused("gyroCancelConnection") || !reach("gyroConfirmTrash",Qt::Key_Up)) return 204;
    remoteKey(Qt::Key_Select);
    if (!finished() || !closed() || !blank() || !input->property("text").toString().isEmpty()) return 204;
    qInfo()<<"A separate project question and blank screen after Trash passed";
    if (!disconnect() || !connectProject(false) || !reopen(followUp) ||
        !review("What color?","gyroShareTopic") || !finished() ||
        window->property("focusReply").toString()!="Blue.") return 205;
    qInfo()<<"Project reconnect and explicitly approved history passed";
    const auto committed=view.property("topic").toVariant();
    if (!review("Expire this reply","gyroShareTopic") ||
        !wait([&]{return window->property("focusReply").toString()=="Temporary";})) return 212;
    if (!wait([&]{return focused("gyroLocalSetup") && !chat->property("busy").toBool();}) ||
        files.cloudModel() || chat->property("deviceSession").toBool() || !blank() ||
        !chat->property("answer").toString().isEmpty() || !input->property("text").toString().isEmpty() ||
        !chat->property("question").toString().isEmpty() ||
        local.property("savedTurns").property("length").toInt()!=0 ||
        !chat->property("warning").toString().contains("Device session ended")) return 213;
    remoteKey(Qt::Key_Back);
    if (!closed() || !connectProject(false) || !reopen("Blue.") ||
        view.property("topic").toVariant()!=committed) return 214;
    qInfo()<<"Expired project cleared the partial reply and required a new connection";
    // Back closes Chat before leaving Focus. Only leaving Gyro should
    // retire the project and remove the previous conversation from view.
    remoteKey(Qt::Key_Back);
    if (view.property("reading").toBool() || !files.cloudModel() ||
        view.property("topic").toVariant()!=committed) return 217;
    remoteKey(Qt::Key_Back);
    if (view.property("engaged").toBool() || files.cloudModel() || !blank() ||
        !call("enter") || !call("changeView",{true}) || !connectProject(false) ||
        !reopen("Blue.") || view.property("topic").toVariant()!=committed) return 218;
    if (!review("Interrupt the service","gyroShareTopic") ||
        !wait([&]{return window->property("focusReply").toString()=="Transient";})) return 206;
    QElapsedTimer deadline;
    deadline.start();
    while (nav.error().isEmpty() && deadline.elapsed()<5000) {
        QCoreApplication::processEvents();
        QThread::msleep(5);
    }
    if (nav.error().isEmpty() || files.cloudModel() || chat->property("deviceSession").toBool() ||
        !window->property("focusReply").toString().isEmpty()) return 207;
    nav.retry();
    if (!wait([&]{return nav.page().value("status")=="ready";}) ||
        files.cloudModel() || files.localModel() || !connectModel() ||
        view.property("topic").toVariant()!=committed) return 208;
    qInfo()<<"Restarted Home offline and recovered the exact conversation without the incomplete turn";
    return 0;
}
