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
        return picker && press("gyroModel") && wait([&]{return picker->property("opened").toBool();});
    };
    auto disconnect=[&] {
        return openMenu() && press("gyroDisconnect") && closed() &&
            !files.localModel() && !files.cloudModel();
    };
    auto connectProject=[&](bool retry) {
        if (!openMenu() || !press("gyroOpenAIKey") || !focused("gyroAPIKey")) return false;
        auto submit=[&](const QString &suffix) {
            auto *field=control("gyroAPIKey");
            if (!field) return false;
            field->setProperty("text","sk-proj-fixture-only-"+suffix);
            return step(Qt::Key_Down,"gyroSubmitAPIKey") && press("gyroSubmitAPIKey") &&
                field->property("text").toString().isEmpty();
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
    auto reopen=[&] {
        auto titles=view.property("topics");
        auto item=titles.property(1);
        return item.property("id").toString()==original &&
            item.property("turns").property("length").toInt()==0 &&
            invoke("openTopic",{item}) && finished() &&
            window->property("focusReply")==followUp;
    };
    auto review=[&](const QString &question,const QString &button) {
        input->setProperty("text",question);
        return call("submitTurn") && wait([&]{return focused("gyroCancelConnection");}) &&
            !chat->property("streaming").toBool() && press(button) && closed();
    };
    if (original.isEmpty() || !disconnect() || !connectProject(true) || !reopen()) return 201;
    qInfo()<<"Project discovery, rejected key retry and private history passed";
    if (!review("Never send this","gyroCancelConnection") || !finished() ||
        !review("Stop this reply","gyroShareTopic") ||
        !wait([&]{return chat->property("answer").toString()=="Unfinished";}) ||
        !press("gyroModel") || !finished() || window->property("focusReply")!=followUp) return 202;
    qInfo()<<"Project cancellation and Stop passed";
    if (!review("A separate question","gyroSendNew") || !finished() ||
        window->property("focusReply").toString()!="Separate." ||
        view.property("topic").property("id").toString()==original) return 203;
    input->setProperty("text","Unsent draft");
    if (!openMenu() || !press("gyroTrashTopic") || !press("gyroConfirmTrash") ||
        !finished() || !closed() || !blank() || !input->property("text").toString().isEmpty()) return 204;
    qInfo()<<"A separate project question and blank screen after Trash passed";
    if (!disconnect() || !connectProject(false) || !reopen() ||
        !review("What color?","gyroShareTopic") || !finished() ||
        window->property("focusReply").toString()!="Blue.") return 205;
    qInfo()<<"Project reconnect and explicitly approved history passed";
    const auto committed=view.property("topic").toVariant();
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
