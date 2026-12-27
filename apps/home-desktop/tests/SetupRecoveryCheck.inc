{
        // No live model, account or network. The test owner records only
        // D (request), R (restart), S (verified worker start), T (turn).
        auto *chat=window->findChild<QQuickItem *>("gyroChat");
        auto *picker=window->findChild<QObject *>("gyroModelPicker");
        auto *input=window->findChild<QObject *>("composer");
        if (!chat || !picker || !input || files.cloudAvailable() || !files.deviceLocal()) return 201;
        const QDir storage(profile.filePath("gyro-models"));
        const auto parts=[&]{return storage.entryInfoList({"*.part"},QDir::Files|QDir::Hidden);};
        const auto events=[&]{
            QFile log(profile.filePath("setup-events"));
            return log.open(QIODevice::ReadOnly) ? log.readAll() : QByteArray();
        };
        const auto press=[&](int code,bool held=false){
            for (auto type : {QEvent::KeyPress,QEvent::KeyRelease}) {
                QKeyEvent event(type,code,Qt::NoModifier,{},held);
                QCoreApplication::sendEvent(window,&event);
            }
        };
        const auto focused=[&](const QString &name){
            auto *item=window->activeFocusItem();
            return item && item->isVisible() && item->objectName()==name;
        };
        const auto idle=[&]{return !chat->property("busy").toBool();};
        const auto open=[&]{
            if (!call("enter") || !wait([&]{return chat->isVisible() && chat->isEnabled();})) return false;
            press(Qt::Key_Left);
            return wait([&]{return picker->property("opened").toBool() && focused("gyroLocalSetup");});
        };
        const auto select=[&](const QString &label){
            press(Qt::Key_Select);
            if (!wait([&]{return idle() && focused("gyroLocalBack");})) return false;
            for (int i=0; i<6 && !focused("gyroPrepareLocal0"); ++i) press(Qt::Key_Down);
            if (!focused("gyroPrepareLocal0") || window->activeFocusItem()->property("text")!=label) return false;
            press(Qt::Key_Select,true);
            return idle() && focused("gyroPrepareLocal0") && !files.localModel();
        };
        const auto closed=[&]{return !picker->property("visible").toBool() && idle();};
        const auto downloading=[&](int size){
            const auto files=parts();
            return !idle() && focused("gyroCancelConnection") && files.size()==1 && files.first().size()==size;
        };
        const auto loseOwner=[&]{
            if (!files.interruptTestService(profile)) return false;
            // The ordinary wait rejects a disconnected owner. Give the UI
            // time to dismiss the modal and expose the normal Retry action.
            QElapsedTimer clock;
            clock.start();
            while (clock.elapsed()<6000) {
                QCoreApplication::processEvents();
                if (!call("tick",{1.0/30})) return false;
                if (!nav.error().isEmpty() && closed() && view.property("headerEnabled").toBool()) {
                    if (files.localModel() || files.cloudModel()) return false;
                    press(Qt::Key_Return);
                    return wait([&]{return nav.page().value("status")=="ready";}) && settled(0);
                }
                QThread::msleep(5);
            }
            return false;
        };
        if (!open()) return 202;
        press(Qt::Key_Back);
        if (!wait(closed) || !call("changeView",{true}) || !open() ||
            !select("Download and use") || !events().isEmpty()) return 203;
        press(Qt::Key_Select);
        if (!wait([&]{return downloading(4);})) return 204;
        press(Qt::Key_Back);
        if (!wait([&]{return closed() && parts().isEmpty();}) || events()!="D" || files.localModel()) return 205;
        // The isolated owner reports a full disk while a generated model
        // exists. A size match alone cannot authorize its removal.
        QFile broken(storage.filePath("qwen2.5-0.5b-instruct-q4_k_m.gguf"));
        if (!broken.open(QIODevice::NewOnly|QIODevice::WriteOnly) ||
            !broken.setPermissions(QFile::ReadOwner|QFile::WriteOwner) ||
            broken.write(QByteArray(15,'?'))!=15) return 221;
        broken.close();
        if (!open() || !select("Use installed model")) return 222;
        press(Qt::Key_Select);
        if (!wait([&]{return idle() && focused("gyroLocalBack") &&
                 !chat->property("warning").toString().isEmpty();}) || !broken.exists()) return 223;
        press(Qt::Key_Down);
        if (!focused("gyroLocalRetry") || !select("Remove damaged copy…")) return 224;
        for (int key:{Qt::Key_Back,Qt::Key_Select,Qt::Key_Return}) {
            press(Qt::Key_Select);
            if (!wait([&]{return focused("gyroLocalBack") &&
                    window->activeFocusItem()->property("text")=="Keep copy";})) return 225;
            if (key!=Qt::Key_Return) {
                press(key);
                if (!wait([&]{return focused("gyroPrepareLocal0");}) || !broken.exists() ||
                    !idle() || events()!="D") return 226;
                continue;
            }
            for (int i=0; i<6 && !focused("gyroConfirmRemoveDamaged"); ++i) press(Qt::Key_Down);
            if (!focused("gyroConfirmRemoveDamaged")) return 227;
            press(key,true);
            if (!idle() || !broken.exists()) return 228;
            press(key);
        }
        if (!wait([&]{return idle() && focused("gyroLocalBack") && !broken.exists();}) ||
            !chat->property("warning").toString().isEmpty() || files.localModel() || events()!="D")
            return 229;
        press(Qt::Key_Back);
        press(Qt::Key_Back);
        if (!wait(closed)) return 230;
        std::puts("local-setup-repair-v1");
        // Size alone may offer a recovery, but a failed check must leave
        // the worker stopped and wait for another review before a request.
        QFile damaged(storage.filePath(".12345678-1234-4123-8123-123456789abc.part"));
        if (!damaged.open(QIODevice::NewOnly|QIODevice::WriteOnly) ||
            !damaged.setPermissions(QFile::ReadOwner|QFile::WriteOwner) ||
            damaged.write(QByteArray(15,'x'))!=15) return 215;
        damaged.close();
        if (!open() || !select("Verify saved download")) return 216;
        press(Qt::Key_Select);
        if (!wait([&]{return idle() && focused("gyroLocalBack") &&
                !chat->property("warning").toString().isEmpty();}) || files.localModel() ||
            !parts().isEmpty() || events()!="D") return 217;
        press(Qt::Key_Down);
        if (!focused("gyroLocalRetry") || !select("Download and use") || events()!="D") return 206;
        press(Qt::Key_Return);
        if (!wait([&]{return downloading(15);}) || events()!="DD") return 207;
        if (!loseOwner()) return 208;
        if (!open() || !select("Verify saved download") || events()!="DDR") return 209;
        const auto connected=[&]{
            return closed() && files.localModel() && !files.cloudModel() &&
                chat->property("active").toBool() && chat->property("provider")=="managed";
        };
        press(Qt::Key_Select);
        if (!wait(connected) || !parts().isEmpty() || events()!="DDRS") return 210;
        const QString title="First bloom";
        input->setProperty("text",title);
        if (!call("submitTurn") || !wait([&]{return idle() && window->property("focusReply")=="Iris";})) return 211;
        const auto topic=view.property("topic");
        const auto id=topic.property("id").toString();
        if (id.isEmpty() || topic.property("name").toString()!=title || events()!="DDRST") return 212;
        if (!call("leave") || !loseOwner() || !open() || !select("Use installed model") ||
            events()!="DDRSTR") return 213;
        press(Qt::Key_Return);
        if (!wait(connected) || events()!="DDRSTRS" || view.property("topic").property("id").toString()!=id ||
            view.property("topic").property("name").toString()!=title || window->property("focusReply")!="Iris") return 214;
        std::puts("local-setup-recovery-v1");
        return 0;
    }
