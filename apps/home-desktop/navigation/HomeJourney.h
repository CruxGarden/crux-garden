#pragma once

#include <cstdio>
#ifdef HOME_VISIT_PAIR_CHECK
#include <cerrno>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#endif
#include <QColor>
#include <QElapsedTimer>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QKeyEvent>
#include <QTemporaryDir>
#include <QUrl>
#include <QNativeGestureEvent>
#include <QPointingDevice>
#include <QNetworkAccessManager>
#include <QNetworkProxy>
#include <QNetworkReply>
#include <QTcpServer>
#include <QPointer>
#include <QQmlIncubator>
#include <QQuickItem>
#include <QThread>
#include <QWheelEvent>
#include <QVector4D>
#include "GardenNavigation.h"
#include "../tests/BrowserCapture.h"
#include "MediaCheck.h"
#include "DocumentCheck.h"
#ifdef HOME_DEVICE
#include "OsControls.h"
#include "../tests/ExportVolumesCheck.h"
#include "../tests/ImportRecoveryCheck.h"
#endif

// Exercise the installed scene and its real child with a temporary profile.
// Advance the same transition clock even on headless builders without vsync.
static int checkHomeNavigation(QQmlApplicationEngine &engine, QQuickWindow *window,
                               GardenNavigation &nav, FileSession &files, const QTemporaryDir &profile) {
    // Device checks run before the normal fullscreen launch. Expose a window
    // for captures too, so Retina grabs use the actual backing scale.
    if (!window->isVisible() && (QGuiApplication::platformName()=="offscreen" ||
        QCoreApplication::arguments().contains("--screenshots"))) window->show();
    auto view = engine.newQObject(window);
    auto call = [&](const char *name, QJSValueList args = {}) {
        auto value = view.property(name).callWithInstance(view, args);
        if (value.isError()) qWarning() << value.toString();
        return !value.isError();
    };
    const auto wait = [&](auto ready, const char *stage="navigation", const int *progress=nullptr) {
        QElapsedTimer deadline;
        deadline.start();
        qint64 limit=30000;
        int last=progress ? *progress : 0;
        while (deadline.elapsed() < limit) {
            QCoreApplication::processEvents();
            // The initial copy and its replay both report real progress under emulation.
            // Repeated progress or a stalled owner cannot keep this alive.
            if (progress && *progress>last) {
                last=*progress;
                limit=qMin<qint64>(90000,deadline.elapsed()+30000);
            }
            // Cold starts under emulation can outlast the opening notice.
            // Only the original hello may finish within this wait's deadline.
            if (nav.openingDelayed()) {
                QThread::msleep(5);
                continue;
            }
            if (!nav.error().isEmpty() || !call("tick", {1.0/30})) break;
            if (!nav.busy() && ready()) return true;
            QThread::msleep(5);
        }
        qWarning() << "Navigation check failed" << stage << deadline.elapsed() << "ms" << "progress" << last
                   << nav.error() << nav.route()
                   << "busy" << nav.busy() << "shown" << window->property("shownTab")
                   << "target" << window->property("activeTab") << "visibility" << window->property("tabVisibility")
                   << "flight" << window->property("flight") << "staged" << window->property("stagedTab");
        return false;
    };
    const auto capture=[&](const QString &name, int frames=60) {
        if (!QCoreApplication::arguments().contains("--screenshots")) return;
        for(int i=0;i<frames;i++) { QCoreApplication::processEvents(); QThread::msleep(10); }
        window->grabWindow().save(name);
    };
    // A packaged build can still show text if its SVG image plugin is
    // missing. Check the actual visible glyphs in the popup as well.
    const auto serviceReady = [&](const QString &service) {
        const auto ready = [&](auto &self, QQuickItem *item)->bool {
            if (!item->isVisible()) return false;
            if (item->objectName()=="serviceMark_"+service)
                return item->property("status").toInt()==1 && item->property("paintedWidth").toReal()>0;
            for (auto *child:item->childItems()) if (self(self,child)) return true;
            return false;
        };
        return ready(ready,window->contentItem());
    };
    const auto settled = [&](int tab) {
        return wait([&] {
            return view.property("shownTab").toInt()==tab &&
                   view.property("tabVisibility").toNumber()==1;
        });
    };
    if (!settled(0)) return 51;
    if (QCoreApplication::arguments().contains("--check-classic")) {
#include "../tests/ClassicCheck.inc"
    }
    if (QCoreApplication::arguments().contains("--check-builder")) {
#include "../tests/BuilderCheck.inc"
    }
    if (QCoreApplication::arguments().contains("--check-companions")) {
#include "../tests/CompanionCheck.inc"
    }
#ifdef HOME_SETUP_CHECK
#include "../tests/SetupRecoveryCheck.inc"
#endif
#ifdef HOME_DEVICE
    // Exercise both entry points with the installed-session bridge disabled.
    if (QCoreApplication::arguments().contains("--check-wifi")) {
        if (qEnvironmentVariableIsSet("CRUX_OS_SESSION")) return 220;
        const auto pressButton=[&](int code) {
            for (auto type : {QEvent::KeyPress,QEvent::KeyRelease}) {
                QKeyEvent event(type,code,Qt::NoModifier);
                QCoreApplication::sendEvent(window,&event);
            }
        };
        auto *panel=window->findChild<QQuickItem *>("devicePanel");
        auto *wifi=window->findChild<QQuickItem *>("wifiPanel");
        auto *settings=window->findChild<QQuickItem *>("settingsRoute");
        if (!panel || !wifi || !settings || !window->setProperty("customizing", true) ||
            !wait([&]{return settings->opacity()==1 && settings->height()>0;})) return 221;
        const int wifiRow=view.property("wifiRow").toInt();
        if (wifiRow!=6) return 222;
        for (int i=0; i<wifiRow; ++i) if (!call("vertical", {1})) return 223;
        if (view.property("choiceRow").toInt()!=wifiRow) return 223;
        capture("DeviceSettings.png");
        if (!call("activateHome") || !wait([&]{return wifi->isVisible() &&
            !wifi->property("busy").toBool() && wifi->property("operation").toString()=="scan" &&
            settings->opacity()==0;})) return 224;
        capture("DeviceWifi.png",20);
        if (!call("backHome") || wifi->isVisible() || panel->property("opened").toBool() ||
            !call("quitOrMenu") || !panel->property("opened").toBool()) return 225;
        capture("DeviceSystem.png",20);
        if (!QMetaObject::invokeMethod(panel, "select", Q_ARG(QVariant, QVariant(4))) ||
            !wait([&]{return wifi->isVisible() && !wifi->property("busy").toBool();})) return 226;
        // An OK press must not activate both the focused button and the
        // window-level shortcut, which would reopen or close the menu.
        pressButton(Qt::Key_Return);
        if (wifi->isVisible() || !panel->property("opened").toBool() || !call("backHome") ||
            panel->property("opened").toBool()) return 226;
        auto *bluetooth=window->findChild<QQuickItem *>("bluetoothPanel");
        const int bluetoothRow=view.property("bluetoothRow").toInt();
        if (!bluetooth || bluetoothRow!=wifiRow+1 || !window->setProperty("customizing", true) ||
            !wait([&]{return settings->opacity()==1 && settings->height()>0;})) return 227;
        for (int i=view.property("choiceRow").toInt(); i<bluetoothRow; ++i)
            if (!call("vertical", {1})) return 228;
        if (view.property("choiceRow").toInt()!=bluetoothRow) return 229;
        capture("ControllerSettings.png");
        if (!call("activateHome") || !wait([&]{return bluetooth->isVisible() &&
            !bluetooth->property("busy").toBool() && bluetooth->property("operation").toString()=="list" &&
            settings->opacity()==0;})) return 230;
        capture("DeviceBluetooth.png",20);
        // Use the ordinary remote path to enter. Simulate only the decoded
        // controller presses so this probe never opens an input device.
        auto *controls=qobject_cast<OsControls *>(engine.rootContext()->contextProperty("osControls").value<QObject *>());
        if (!controls || controls->testPadButton(1,Qt::Key_Return,false,false)) return 232;
        pressButton(Qt::Key_Down);
        pressButton(Qt::Key_Return);
        if (!controls->testingPad() || !bluetooth->property("testing").toBool()) return 233;
        const auto checkInput=[&](int key, const QString &action, bool stick=false, bool guide=false) {
            return controls->testPadButton(1,key,stick,guide) &&
                bluetooth->property("lastInput").toString()==action && bluetooth->isVisible();
        };
        if (!checkInput(Qt::Key_Up,"stickUp",true) ||
            !checkInput(Qt::Key_HomePage,"start") || !checkInput(Qt::Key_HomePage,"guide",false,true) ||
            !checkInput(Qt::Key_Up,"up") || !checkInput(Qt::Key_Down,"down") ||
            !checkInput(Qt::Key_Left,"left") || !checkInput(Qt::Key_Right,"right") ||
            !checkInput(Qt::Key_PageUp,"leftShoulder") || !checkInput(Qt::Key_PageDown,"rightShoulder") ||
            !checkInput(Qt::Key_Return,"ok") || !checkInput(Qt::Key_Escape,"back")) return 234;
        capture("ControllerTest.png",20);
        if (!controls->testPadButton(1,Qt::Key_Escape,false,false) || controls->testingPad() ||
            !bluetooth->isVisible() || controls->testPadButton(1,Qt::Key_HomePage,false,true)) return 235;
        if (!call("backHome") || bluetooth->isVisible() || panel->property("opened").toBool() ||
            !call("quitOrMenu") || !panel->property("opened").toBool() ||
            !QMetaObject::invokeMethod(panel, "select", Q_ARG(QVariant, QVariant(5))) ||
            !wait([&]{return bluetooth->isVisible() && !bluetooth->property("busy").toBool();}) ||
            !call("backHome") || bluetooth->isVisible() || !panel->property("opened").toBool() ||
            !call("backHome") || panel->property("opened").toBool()) return 231;
        qInfo() << "Wi-Fi, Bluetooth, controller test, system menu and Back verified without radio access";
        std::puts("device-controls-v2");
        return 0;
    }
#endif
    // This check only reads local capacity and the fixed model catalogue.
    // Never click a download or contact an already running model server.
    if (QCoreApplication::arguments().contains("--check-local-setup")) {
        if (files.cloudAvailable()) return 231;
        auto *chat=window->findChild<QQuickItem *>("gyroChat");
        auto *picker=window->findChild<QObject *>("gyroModelPicker");
        const auto press=[&](int code) {
            for (auto type : {QEvent::KeyPress,QEvent::KeyRelease}) {
                QKeyEvent event(type,code,Qt::NoModifier);
                QCoreApplication::sendEvent(window,&event);
            }
        };
        const auto focused=[&](const QString &name){
            auto *item=window->activeFocusItem();
            return item && item->isVisible() && item->objectName()==name;
        };
        if (!chat || !picker || !call("enter") || !call("changeView",{true})) return 231;
        if (!wait([&]{return chat->isVisible() && chat->isEnabled();})) return 231;
        press(Qt::Key_Left);
        if (!files.deviceLocal()) {
            if (chat->property("deviceLocal").toBool() || picker->property("visible").toBool() ||
                files.chat({{"id",1},{"op","localSetup"}}) ||
                files.chat({{"id",2},{"op","removeDamaged"}})) return 232;
#ifdef HOME_DEVICE
            press(Qt::Key_Back);
            if (view.property("reading").toBool() || !view.property("engaged").toBool()) return 237;
            press(Qt::Key_Back);
            if (view.property("engaged").toBool() || files.localModel() || files.cloudModel()) return 238;
#endif
            std::puts("local-setup-disabled-v1");
            return 0;
        }
        if (!wait([&]{return picker->property("opened").toBool() && focused("gyroLocalSetup");})) return 233;
        capture("DeviceAI.png",20);
        press(Qt::Key_Select);
        if (!wait([&]{return !chat->property("busy").toBool() && focused("gyroLocalBack");})) return 234;
        const auto info=engine.newQObject(chat).property("localInventory").toVariant().toMap();
        if (info.value("models").toList().size()!=2 || info.value("ramBytes").toDouble()<=0 ||
            chat->property("active").toBool() || !chat->property("warning").toString().isEmpty()) {
            qWarning() << "Local setup failed" << chat->property("warning").toString();
            return 235;
        }
        capture("LocalSetup.png",20);
        press(Qt::Key_Back);
        if (chat->property("settingUpLocal").toBool() || !focused("gyroLocalSetup")) return 236;
        press(Qt::Key_Back);
        if (!wait([&]{return !picker->property("visible").toBool();}) ||
            files.localModel() || files.cloudModel()) return 236;
        std::puts("local-setup-ready-v1");
        return 0;
    }
    if (QCoreApplication::arguments().contains("--check-local-chat") ||
        QCoreApplication::arguments().contains("--check-topic-reopen")) {
        // tests/local-chat.py starts the loopback fixture first. A real model
        // requires an explicit matching local ID and synthetic prompts. This check
        // always uses the disposable navigation profile, never personal data.
        auto *chat=window->findChild<QObject *>("gyroChat");
        auto *input=window->findChild<QObject *>("composer");
        if (!chat || !input || !call("enter") || !call("changeView",{true})) return 221;
        auto local=engine.newQObject(chat);
        auto invoke=[&](const char *name,QJSValueList args={}) {
            const auto value=local.property(name).callWithInstance(local,args);
            if (value.isError()) qWarning() << value.toString();
            return !value.isError();
        };
        auto finished=[&] {
            return wait([&]{return !chat->property("busy").toBool();}) &&
                   chat->property("warning").toString().isEmpty();
        };
        const auto options=QCoreApplication::arguments();
        const auto prefix=QStringLiteral("--check-local-model=");
        const auto explicitModel=options.filter(prefix);
        const bool synthetic=explicitModel.isEmpty();
        const auto model=synthetic ? QStringLiteral("crux-local-fixture:1") :
            explicitModel.first().mid(prefix.size());
        const auto provider=options.contains("--check-lmstudio") ?
            QStringLiteral("lmstudio") : QStringLiteral("ollama");
#ifdef HOME_DEVICE
        auto focused=[&](const QString &name) {
            auto *item=window->activeFocusItem();
            return item && item->isVisible() && item->objectName()==name;
        };
        auto remoteKey=[&](int direction) {
            for (auto type:{QEvent::KeyPress,QEvent::KeyRelease}) {
                QKeyEvent event(type,direction,Qt::NoModifier);
                QCoreApplication::sendEvent(window,&event);
            }
        };
        auto step=[&](int direction,const QString &name) {
            remoteKey(direction);
            if (focused(name)) return true;
            qWarning()<<"Expected remote focus on"<<name<<"but reached"<<window->activeFocusItem();
            return false;
        };
        if (options.contains("--check-topic-reopen")) {
            QFile proof(profile.filePath("topic-proof.json"));
            if (!proof.open(QIODevice::ReadOnly)) return 201;
            const auto identity=QJsonDocument::fromJson(proof.readAll()).object();
            const auto matches=[&](const QJSValue &item) {
                return item.property("name").toString()=="Iris journal" &&
                    item.property("id").toString()==identity.value("id").toString() &&
                    item.property("revision").toString()==identity.value("revision").toString();
            };
            auto *reader=window->findChild<QObject *>("gyroSavedReader");
            auto *body=window->findChild<QQuickItem *>("gyroSavedText");
            auto *list=window->findChild<QQuickItem *>("gyroSavedTitles");
            const auto disconnected=[&] {
                return !files.localModel() && !files.cloudModel() && !local.property("active").toBool() &&
                    !local.property("busy").toBool() && local.property("topicKey").toString()=="/";
            };
            if (!reader || !body || !list || !wait([&]{return local.property("remoteConversation").toBool();}) ||
                !disconnected() || reader->property("visible").toBool()) return 202;
            auto saved=engine.newQObject(reader);
            const auto blank=[&] {
                return saved.property("selected").isNull() && body->property("text").toString().isEmpty();
            };
            if (!blank() || saved.property("titles").property("length").toInt()!=0) return 203;
            remoteKey(Qt::Key_Right);
            if (!wait([&]{return reader->property("opened").toBool() && list->hasActiveFocus() &&
                                  !local.property("busy").toBool();})) {
                qWarning()<<"Saved chat list did not open" << reader->property("opened") << list->hasActiveFocus()
                          << list->property("count") << view.property("editingText").toBool();
                return 204;
            }
            const auto titles=saved.property("titles");
            if (!blank() || titles.property("length").toInt()!=1 || !matches(titles.property(0)) ||
                !titles.property(0).property("turns").isUndefined()) return 205;
            remoteKey(Qt::Key_Select);
            if (!wait([&]{return body->isVisible() && disconnected();}) || !matches(saved.property("selected")) ||
                body->property("text").toString()!=QStringLiteral(
                    "You\nWhich flower?\n\nGyro\nA blue iris.\n\nYou\nWhere?\n\nGyro\nBy the pond.")) return 206;
            remoteKey(Qt::Key_Back);
            if (!wait([&]{return list->hasActiveFocus();}) || !blank()) return 207;
            remoteKey(Qt::Key_Back);
            if (!wait([&]{return !reader->property("visible").toBool();}) ||
                !disconnected() || !blank() || saved.property("titles").property("length").toInt()!=0)
                return 208;
            std::puts("gyro-offline-topic-v1");
            return 0;
        }
#endif
        // Inspect the account disclosure and back out before any network
        // operation. Neither supported path should arm itself on entry.
        const bool personal=chat->property("cloudAvailable").toBool();
        if (personal==options.contains("--ai-local-only")) return 229;
        if (personal && synthetic) {
            auto *picker=window->findChild<QObject *>("gyroModelPicker");
#ifdef HOME_DEVICE
            // Enter animates the conversation into view. Wait for the same
            // shortcut a person can use, even with reduced motion enabled.
            if (!picker || !wait([&]{return chat->property("remoteConversation").toBool();})) return 229;
            remoteKey(Qt::Key_Left);
            if (!wait([&]{return picker->property("opened").toBool() && focused("gyroLocalSetup");}) ||
                !chat->property("deviceCloud").toBool() ||
                !wait([&]{return serviceReady("openai");}) ||
                !invoke("reviewCloud",{"chatgpt"}) || chat->property("settingUp").toBool()) return 229;
            for (int i=0;i<8 && !focused("gyroOpenAIKey");++i) remoteKey(Qt::Key_Down);
            if (!focused("gyroOpenAIKey")) return 229;
            remoteKey(Qt::Key_Select);
            if (!chat->property("settingUp").toBool()) return 229;
            capture("DeviceProject.png",20);
            // Visit both actions with a remote. Never submit a credential.
            if (!wait([&]{return focused("gyroAPIKey");})) return 229;
            auto *field=window->activeFocusItem();
            field->setProperty("text","invalid");
            if (!step(Qt::Key_Down,"gyroSubmitAPIKey") ||
                !step(Qt::Key_Down,"gyroCancelConnection") ||
                !step(Qt::Key_Up,"gyroSubmitAPIKey") || !step(Qt::Key_Up,"gyroAPIKey")) {
                qWarning()<<"Remote cannot reach project controls";
                return 229;
            }
            field->setProperty("text","");
            // Exercise an expired owner reply without entering credentials.
            // A stale reply cannot disconnect a newer request.
            const int requestId=chat->property("serial").toInt()+1;
            chat->setProperty("serial",requestId);
            chat->setProperty("pending",requestId);
            chat->setProperty("operation","history");
            auto expired=engine.newObject();
            expired.setProperty("done",true);
            expired.setProperty("deviceSessionEnded",true);
            expired.setProperty("error","Device session ended. Reconnect to use cloud AI.");
            expired.setProperty("id",requestId+1);
            if (!invoke("receive",{expired}) || !chat->property("busy").toBool()) return 229;
            expired.setProperty("id",requestId);
            if (!invoke("receive",{expired}) || chat->property("busy").toBool() ||
                chat->property("deviceSession").toBool() || files.cloudModel() ||
                chat->property("warning").toString()!=expired.property("error").toString() ||
                !invoke("reviewCloud",{"openai"}) || !chat->property("settingUp").toBool()) return 229;
            field->setProperty("text","unfinished");
            remoteKey(Qt::Key_Back);
            if (!wait([&]{return !chat->property("choosing").toBool();}) ||
                !field->property("text").toString().isEmpty() ||
                chat->property("deviceSession").toBool() || files.cloudModel()) return 229;
            std::puts("gyro-project-controls-v1");
#else
            auto *button=window->findChild<QObject *>("gyroModel");
            if (!button || !picker || !QMetaObject::invokeMethod(button,"click") ||
                !wait([&]{return picker->property("opened").toBool();})) return 229;
            if (!wait([&]{return serviceReady("ollama") && serviceReady("lmstudio")
                && serviceReady("chatgpt") && serviceReady("openai");})) return 229;
            capture("ConnectAI.png",20);
            if (!invoke("reviewCloud",{"chatgpt"}) || !finished() ||
                !chat->property("settingUp").toBool() || chat->property("active").toBool() ||
                !local.property("accounts").toVariant().toList().isEmpty()) return 229;
            capture("ChatGPTPlan.png",20);
            if (!invoke("disconnectModel") || !wait([&]{return !chat->property("choosing").toBool();})) return 229;
#endif
        }
        auto connectModel=[&] {
            auto *button=window->findChild<QObject *>("gyroModel");
            auto *picker=window->findChild<QObject *>("gyroModelPicker");
            if (!button || !picker || !QMetaObject::invokeMethod(button,"click") ||
                !wait([&]{return picker->property("opened").toBool();}) ||
                !invoke("discover",{provider}) || !finished() || model.isEmpty() ||
                !local.property("choices").toVariant().toStringList().contains(model)) return false;
            capture("LocalModels.png",20);
#ifdef HOME_DEVICE
            if (synthetic) {
                const auto ids=local.property("choices").toVariant().toStringList();
                if (ids.size()<6 || ids.last()!=model || !wait([&]{return focused("gyroModelChoice0");})) {
                    qWarning()<<"No initial model focus";
                    return false;
                }
                for (int i=1;i<ids.size();++i)
                    if (!step(Qt::Key_Down,"gyroModelChoice"+QString::number(i))) return false;
                if (!step(Qt::Key_Down,"gyroCancelConnection") ||
                    !step(Qt::Key_Up,"gyroModelChoice"+QString::number(ids.size()-1))) return false;
                remoteKey(Qt::Key_Select);
                const bool connected=finished() && chat->property("active").toBool() &&
                    chat->property("modelId").toString()==model &&
                    wait([&]{return !chat->property("choosing").toBool();});
                if (!connected) qWarning()<<"Remote model selection failed";
                return connected;
            }
#endif
            return invoke("choose",{model}) && finished() && chat->property("active").toBool()
                && wait([&]{return !chat->property("choosing").toBool();});
        };
        if (!connectModel()) return 222;
        auto control=[&](const QString &name){
            auto find=[&](auto &self,QQuickItem *node)->QQuickItem *{
                if (node->objectName()==name && node->isVisible() && node->isEnabled()) return node;
                for (auto *child:node->childItems())
                    if (auto *target=self(self,child)) return target;
                return nullptr;
            };
            return find(find,window->contentItem());
        };
        auto press=[&](const QString &name){
            auto *button=control(name);
            return button && QMetaObject::invokeMethod(button,"click");
        };
        if (synthetic) {
            // Stop can race a queued chunk and an already completed reply.
            // Reproduce that ordering without making a third model request.
            const int turnId=chat->property("serial").toInt()+1;
            chat->setProperty("serial",turnId);
            chat->setProperty("pending",turnId);
            chat->setProperty("operation","send");
            chat->setProperty("question","Synthetic question");
            chat->setProperty("answer","Partial");
            if (!invoke("render") || !press("gyroModel") || chat->property("streaming").toBool() ||
                !chat->property("answer").toString().isEmpty()) return 221;
            auto late=engine.newObject();
            late.setProperty("id",turnId);
            late.setProperty("delta","Late");
            if (!invoke("receive",{late}) || !chat->property("answer").toString().isEmpty()) return 221;
            auto completed=engine.newObject();
            completed.setProperty("id",turnId);
            completed.setProperty("done",true);
            completed.setProperty("error","Stale result");
            if (!invoke("receive",{completed}) || !finished() || !chat->property("active").toBool() ||
                !window->property("focusReply").toString().isEmpty()) return 221;
        }
#ifdef HOME_DEVICE
        if (personal && synthetic) {
            // Use the local fixture to navigate the consent sheet. No send
            // action or cloud connection is needed to check remote focus.
            auto draft=engine.newObject();
            draft.setProperty("id","test-topic");
            draft.setProperty("name","Iris");
            draft.setProperty("text","A private question");
            local.setProperty("sharing",draft);
            if (!press("gyroModel") || !wait([&]{return focused("gyroCancelConnection");}) ||
                !step(Qt::Key_Up,"gyroShareTopic") || !step(Qt::Key_Up,"gyroSendNew") ||
                !step(Qt::Key_Down,"gyroShareTopic") || !step(Qt::Key_Down,"gyroCancelConnection") ||
                !press("gyroCancelConnection") || !wait([&]{return !chat->property("choosing").toBool();}) ||
                !chat->property("active").toBool()) return 229;
        }
#endif
        if (synthetic && options.contains("--check-reply-files")) {
            // Export through the real Files owner, never directly from the
            // renderer. Existing output files cannot be overwritten.
            input->setProperty("text","Crux Garden");
            if (!call("submitTurn") || !finished()) return 221;
            auto *picker=window->findChild<QObject *>("gyroModelPicker");
            if (!picker) return 222;
            const auto command=[&](QVariantMap fields, QVariantMap &out) {
                out.clear();
                const auto listener=QObject::connect(&files,&FileSession::result,window,
                    [&](QVariantMap value){out=value;});
                const bool done=files.send(fields) && wait([&]{return !out.isEmpty();});
                QObject::disconnect(listener);
                return done && !out.contains("error");
            };
            for (const auto &suffix : {QStringLiteral("pdf"), QStringLiteral("pptx")}) {
                if (!press("gyroModel") || !wait([&]{return picker->property("opened").toBool();})) return 223;
                if (suffix=="pdf") capture("SaveOptions.png",20);
                if (!press(suffix=="pdf" ? "gyroSavePdf" : "gyroSaveDeck") ||
                    !wait([&]{return control("gyroExportName");})) return 224;
                control("gyroExportName")->setProperty("text","Crux Garden");
                if (suffix=="pptx") capture("SaveDeck.png",20);
                if (!press("gyroExportConfirm") || !finished() ||
                    !wait([&]{return control("gyroExportDone");})) {
                    qWarning() << "Export" << suffix << chat->property("warning").toString();
                    return 225;
                }
                if (!press("gyroCancelConnection") || !wait([&]{return !chat->property("choosing").toBool();})) return 226;
                const QString name="Crux Garden."+suffix;
                QVariantMap state;
                if (!command({{"op","read"}},state)) return 227;
                QString id;
                for (const auto &entry:state["rows"].toList()) {
                    const auto row=entry.toMap();
                    if (row["file"]=="original" && row["title"]==name) id=row["id"].toString();
                }
                const auto path=QDir::current().absoluteFilePath(name);
                QVariantMap result;
                if (id.isEmpty() || !command({{"op","export"},{"id",id},{"revision",state["revision"]},
                     {"value",QUrl::fromLocalFile(path).toString()}},result)) return 228;
                QFile saved(path);
                if (!saved.open(QIODevice::ReadOnly) ||
                    !saved.read(5).startsWith(suffix=="pdf" ? "%PDF-" : "PK")) return 229;
                qInfo() << "Exported Library original" << name << saved.size();
            }
            const auto answer=local.property("lastAnswer").toString();
            auto *studio=window->findChild<QObject *>("homeBuilder");
            if (!studio || answer.isEmpty() || !press("gyroModel") ||
                !wait([&]{return picker->property("opened").toBool();}) || !press("gyroBuildAnswer") ||
                !wait([&]{
                    auto *body=studio->findChild<QObject *>("builderBody");
                    return studio->property("opened").toBool() && studio->property("dirty").toBool() &&
                        body && body->property("text").toString()==answer;
                },"Gyro to unsaved Builder draft")) return 230;
            return 0;
        }
        input->setProperty("text",synthetic ? "Which flower?" :
            "A blue iris grows beside my pond. What color is the iris? One word, please.");
        if (!call("submitTurn") || !finished()) return 223;
        const auto answer=window->property("focusReply").toString();
        if (synthetic ? answer!="A blue iris." : !answer.contains("blue",Qt::CaseInsensitive)) return 223;
#ifdef HOME_DEVICE
        if (personal && synthetic) {
            // Rehearse project entry against a local topic. Even an incoming
            // transcript must stay off screen until the user requests it.
            const auto topic=view.property("topic");
            if (!invoke("showProjectHistory",{view.property("topics")}) ||
                !window->property("focusReply").toString().isEmpty() ||
                !view.property("topic").property("id").isUndefined()) return 229;
            const auto saved=view.property("topics").property(1);
            if (saved.property("id").toString()!=topic.property("id").toString() ||
                saved.property("turns").property("length").toInt()!=0 ||
                !invoke("openTopic",{saved}) || !finished() ||
                window->property("focusReply")!=answer) return 229;
        }
#endif
        if (!invoke("disconnectModel") || !window->property("focusReply").toString().isEmpty()
            || !connectModel() || window->property("focusReply")!=answer) return 224;
        input->setProperty("text",synthetic ? "Where?" : "Where does it grow? A short sentence, please.");
        if (!call("submitTurn") || !finished()) return 225;
        const auto followUp=window->property("focusReply").toString();
        if (synthetic ? followUp!="By the pond." : !followUp.contains("pond",Qt::CaseInsensitive)) return 225;
        capture("LocalChat.png");
#ifdef HOME_PROJECT_CHECK
#include "../tests/ProjectChatCheck.inc"
#endif
        if (synthetic && options.contains("--check-gyro-actions")) {
            auto *dialog=window->findChild<QObject *>("gyroActionReview");
            if (!dialog) return 240;
            const auto conversation=chat->property("topicKey").toString();
            if (conversation.isEmpty() || conversation=="/") return 240;
            const auto submit=[&](const QString &command) {
                input->setProperty("text",command);
                return call("submitTurn") && finished();
            };
            const auto change=[&](const QString &command,bool cancel=false,bool group=false) {
                if (!submit(command) || !wait([&]{return dialog->property("opened").toBool() &&
                    control("gyroActionConfirm") && control("gyroActionCancel");})) {
                    qWarning()<<"Missing confirmation"<<command<<chat->property("actionStatus").toString();
                    return false;
                }
                if (group) {
                    const auto *names=control("gyroBatchNames");
                    const auto details=names ? names->property("text").toString() : QString();
                    if (!details.contains("Iris") || !details.contains("Rose") || !details.contains("Library")) return false;
                    if (command.startsWith("Copy")) capture("GyroBatch.png",24);
                    if (command=="Undo" && details.contains("Iris copy")) capture("GyroBatchUndo.png",24);
                } else if (cancel) capture(command.startsWith("Restore") ? "GyroRestore.png" : "GyroAction.png",24);
                else if (command=="Undo") capture("GyroUndo.png",24);
                if (!cancel && (!press("gyroActionConfirm") || !finished() ||
                    !chat->property("actionStatus").toString().startsWith(command=="Undo" ? "Change undone" : "Change saved"))) return false;
                if (!cancel && !chat->property("actionStatus").toString().contains(
                        group ? "Atlas verified 2 items" : "Atlas verified 1 item")) {
                    qWarning()<<"Unverified result"<<command<<chat->property("actionStatus").toString();
                    return false;
                }
                return press("gyroActionCancel") && wait([&]{return !chat->property("choosing").toBool();}) &&
                    chat->property("topicKey")==conversation && window->property("focusReply")==followUp;
            };
            const auto planned=[&] {
                auto *picker=window->findChild<QObject *>("gyroModelPicker");
                if (!picker || !press("gyroModel") || !wait([&]{return picker->property("opened").toBool();}) ||
                    !press("gyroPlanChange") || !wait([&]{return dialog->property("opened").toBool() &&
                        control("gyroPlanInput");})) return false;
                control("gyroPlanInput")->setProperty("text","Could you put Iris inside Pond for me?");
                if (!press("gyroPlanSubmit") || !finished() || !wait([&]{return control("gyroActionConfirm") &&
                    local.property("proposal").property("assisted").toBool();})) return false;
                capture("GyroPlan.png",24);
                return press("gyroActionConfirm") && finished() &&
                    chat->property("actionStatus").toString().contains("Atlas verified 1 item") &&
                    press("gyroActionCancel") && wait([&]{return !chat->property("choosing").toBool();});
            };
            // Declining a Restore must leave the note outside the live Atlas.
            // The refusal belongs in Gyro, with no fallback to a model or Home.
            const auto stillTrashed=[&] {
                if (!submit("Locate Water lily in Atlas") || !wait([&]{
                    return dialog->property("opened").toBool() && control("gyroActionStatus");
                })) return false;
                return control("gyroActionStatus")->property("text").toString().startsWith("No exact match") &&
                    !control("gyroActionConfirm") && !control("gyroActionChoice0") &&
                    !window->property("mapOpen").toBool() && !nav.privateAtlas() &&
                    press("gyroActionCancel") && wait([&]{return !chat->property("choosing").toBool();}) &&
                    window->property("engaged").toBool() && chat->property("topicKey")==conversation;
            };
#ifdef HOME_DEVICE
            if (options.contains("--check-lmstudio")) {
#include "../tests/DuplicateReaderCheck.inc"
            }
#endif
            if (!change("Create a folder called Pond") ||
                !change("New note Iris: Look for the first flowers.") ||
                !change("Move Iris to Pond",true) || !planned() || !change("Undo") ||
                !change("New note Rose: A second flower.") ||
                !change(R"(Trash "Iris", "Rose")",true,true) ||
                !change(R"(Copy "Iris", "Rose" to "Pond")",false,true) || !change("Undo",false,true) ||
                !change(R"(Trash "Iris", "Rose")",false,true) || !change("Undo",false,true) ||
                !change(R"(Move "Iris", "Rose" to "Pond")",false,true) || !change("Undo",false,true) ||
                !change("Move Iris to Pond") ||
                !change("Tag Iris with #spring") ||
                !change("Remove tag #spring from Iris") ||
                !change("Edit note Iris: Look for two flowers.") ||
                !change("Star Iris") || !change("Unstar Iris") ||
                !change("Rename Iris to Water lily") ||
                !change("Trash Water lily") || !stillTrashed() ||
                !change("Restore Water lily",true) || !stillTrashed() ||
                !change("Restore Water lily") ||
                !change("New folder Archive") || !change("Copy Water lily to Archive") ||
                !change("Rename 'Water lily copy' to Water lily")) return 241;
            // Same title in Pond and Archive. Choosing a parent is separate
            // from approving an edit, and must never require a chat turn.
            const auto chooseMatch=[&](const QString &command, const QString &folder, bool nested=false) {
                if (!submit(command) || !wait([&]{return dialog->property("opened").toBool() &&
                    control("gyroActionChoice0") && control("gyroActionChoice1");}) ||
                    control("gyroActionConfirm") || control("gyroActionChoice2")) return false;
                // Use the labels on screen, independent of index ordering.
                const auto label=[&](int i) {
                    return control(QStringLiteral("gyroActionChoice%1").arg(i))->property("text").toString();
                };
                const auto pond=nested ? QStringLiteral("Water lily\nFile in “East › Pond”") :
                    QStringLiteral("Water lily\nFile in “Pond”");
                const auto archive=nested ? QStringLiteral("Water lily\nFile in “West › Pond”") :
                    QStringLiteral("Water lily\nFile in “Archive”");
                const int original=label(0)==pond ? 0 : 1;
                if (label(original)!=pond || label(1-original)!=archive) return false;
                if (folder=="Archive") capture("GyroMatches.png",24);
                if (folder=="West › Pond") capture("GyroNestedMatches.png",24);
                const auto target=QStringLiteral("Water lily\nFile in “%1”").arg(folder);
                if (target!=pond && target!=archive) return false;
                return press(QStringLiteral("gyroActionChoice%1").arg(target==pond ? original : 1-original)) && finished();
            };
            if (!chooseMatch("Rename Water lily to Tulip","Archive") ||
                !wait([&]{return control("gyroActionConfirm") && !control("gyroActionChoice0");}) ||
                local.property("proposal").property("name").toString()!="Water lily" ||
                local.property("proposal").property("folder").toString()!="Archive" ||
                !press("gyroActionCancel") || !wait([&]{return !chat->property("choosing").toBool();})) return 243;
            // Reproduce two exports with the same filename and same last folder.
            if (!change("New folder East") || !change("New folder West") ||
                !change("Move Pond to East") || !change("Move Archive to West") ||
                !change("Rename Archive to Pond") ||
                !chooseMatch("Rename Water lily to Tulip","West › Pond",true) ||
                !wait([&]{return control("gyroActionConfirm") && !control("gyroActionChoice0");}) ||
                local.property("proposal").property("folder").toString()!="West › Pond" ||
                !press("gyroActionCancel") || !wait([&]{return !chat->property("choosing").toBool();})) return 243;
            const auto route=nav.route();
            if (!chooseMatch("Show Water lily in Atlas","East › Pond",true) || !wait([&] {
                auto *map=window->findChild<QObject *>("homeMap");
                return map && window->property("mapOpen").toBool() && !window->property("engaged").toBool() &&
                    nav.privateAtlas() && map->property("available").toBool() &&
                    map->property("routeProgress").toReal()==1 &&
                    engine.newQObject(map).property("selected").property("title").toString()=="Water lily";
            })) return 242;
            capture("GyroAtlas.png",55);
            // Follow the restored note's Up result, then use Atlas Back. A
            // title alone cannot distinguish this return from the other copy.
            auto map=engine.newQObject(window->findChild<QObject *>("homeMap"));
            const auto noteId=map.property("currentId").toString();
            const auto pondId=map.property("selected").property("parentId").toString();
            const auto up=map.property("results").property(0);
            if (noteId.isEmpty() || pondId.isEmpty() || up.property("group").toString()!="Up" ||
                up.property("title").toString()!="Pond" || map.property("selectResult").callWithInstance(map,{up}).isError() ||
                !wait([&]{return map.property("available").toBool() && map.property("currentId").toString()==pondId &&
                    control("atlasBack");}) || !press("atlasBack") ||
                !wait([&]{return map.property("available").toBool() && map.property("currentId").toString()==noteId &&
                    control("atlasMeta");})) return 248;
            if (!press("atlasMeta") || !wait([&]{return map.property("detail").property("id").toString()==noteId;}) ||
                map.property("detail").property("location").toString()!="Pond" ||
                map.property("detail").property("text").toString()!="Look for two flowers." ||
                !nav.privateAtlas() || nav.route()!=route) return 249;
            capture("GyroRestoredNote.png",24);
            if (!press("atlasClose") || !wait([&]{return !nav.privateAtlas() &&
                !window->property("mapOpen").toBool() && view.property("headerEnabled").toBool();}) ||
                nav.route()!=route || chat->property("topicKey")!=conversation) return 250;
            // Atlas Back leaves Home in the foreground. Return to Gyro.
            if (!call("enter") || !call("changeView",{true}) ||
                !wait([&]{return control("gyroModel");})) return 251;
            // Do not issue another model turn or grant access to Files.
            // Try cancelling first, then restore the same ID after reconnect.
            auto *picker=window->findChild<QObject *>("gyroModelPicker");
            const auto menu=[&] {
                return picker && press("gyroModel") && wait([&]{return picker->property("opened").toBool();});
            };
            const auto closed=[&] {return wait([&]{return !chat->property("choosing").toBool();});};
            if (!menu() || !press("gyroTrashTopic") || !press("gyroCancelConnection") ||
                !closed() || chat->property("topicKey")!=conversation) return 251;
            if (!menu() || !press("gyroTrashTopic") || !press("gyroConfirmTrash") ||
                !finished() || !closed() || !window->property("focusReply").toString().isEmpty()) return 252;
            if (!invoke("disconnectModel") || !connectModel() ||
                !window->property("focusReply").toString().isEmpty() || !menu() ||
                !press("gyroConversationTrash") || !finished() ||
                !wait([&]{return control("gyroRestoreTopic0");})) return 253;
            capture("ConversationTrash.png",24);
            if (!press("gyroRestoreTopic0") || !finished() || !closed()) return 254;
            const auto restored=chat->property("topicKey").toString();
            if (restored==conversation || restored.section('/',0,0)!=conversation.section('/',0,0) ||
                window->property("focusReply")!=followUp) return 255;
#ifdef HOME_DEVICE
            if (options.contains("--check-topic-seed")) {
                if (!invoke("rename",{view.property("topic"),QStringLiteral("Iris journal")}) ||
                    !finished()) return 209;
                const auto topic=view.property("topic");
                const auto id=topic.property("id").toString(), revision=topic.property("revision").toString();
                if (topic.property("name").toString()!="Iris journal" || id.isEmpty() ||
                    id!=restored.section('/',0,0) || revision.isEmpty() || revision==restored.section('/',1,1) ||
                    topic.property("turns").property("length").toInt()!=4) return 210;
                QFile proof(profile.filePath("topic-proof.json"));
                const auto bytes=QJsonDocument(QJsonObject{{"id",id},{"revision",revision}}).toJson(QJsonDocument::Compact);
                if (!proof.open(QIODevice::WriteOnly | QIODevice::NewOnly) ||
                    proof.write(bytes)!=bytes.size() || !proof.flush()) return 211;
            }
#endif
            qInfo()<<"Gyro private conversation Trash, reconnect and restore passed";
            qInfo()<<"Gyro review, cancellation, local planning, verified groups, Undo, creation, move, tag, untag, edit, favorites, rename, Trash, restore, copy, duplicate selection and private Atlas Back passed";
            return 0;
        }
        // Complete the local handoff without putting search strings or
        // file bodies in the provider conversation. The fixture requires
        // exactly the original two requests.
        const auto library=nav.destinations()["ids"].toMap()["library"].toString();
        QVariantMap reply;
        const auto connection=QObject::connect(&files,&FileSession::result,window,[&](QVariantMap value){reply=value;});
        const bool created=!library.isEmpty() &&
            files.send({{"op","create"},{"id",library},{"revision",nav.page()["revision"]},
                        {"value",QVariantMap{{"garden",false},{"title","Orchid observations"},
                                              {"description","The first buds opened before dawn."}}}}) &&
            wait([&]{return !reply.isEmpty();});
        QObject::disconnect(connection);
        if (!created || reply.contains("error")) return 226;
        auto *panel=window->findChild<QObject *>("gyroFileSearch");
        input->setProperty("text","Could you open my note called Orchid?");
        if (!panel || !call("submitTurn") || !wait([&]{return panel->property("opened").toBool();}) ||
            chat->property("busy").toBool() || local.property("matches").property("length").toInt()!=0) return 227;
        if (!press("gyroFileConfirm") || !finished() ||
            local.property("matches").property("length").toInt()!=1 ||
            !local.property("reader").isNull()) return 228;
        capture("GyroResults.png",25);
        if (!press("gyroFileOpen0") || !finished() ||
            local.property("reader").property("text").toString()!="The first buds opened before dawn.") return 229;
        capture("GyroReader.png",65);
#ifdef HOME_DEVICE
        if (options.contains("--check-stopped-import")) emit files.changed();
        else remoteKey(Qt::Key_Back);
#else
        if (!press("gyroReaderBack")) return 230;
#endif
        if (!local.property("reader").isNull() || !wait([&]{return !chat->property("choosing").toBool();}) ||
            !window->property("engaged").toBool() ||
            window->property("focusReply")!=followUp || window->property("filesOpen").toBool()) return 230;
        qInfo() << "Local Files search, selected note, Back to the same Gyro conversation passed";
        QTemporaryDir photos;
        const auto imagePath=photos.filePath("Moonrise.png");
        if (!photos.isValid()) return 231;
        QImage image(96,64,QImage::Format_RGB32);
        image.fill(QColor(42,112,92));
        if (!image.save(imagePath)) return 231;
        const bool reviewPages=synthetic && options.contains("--check-import-pages");
        QStringList originals;
        if (reviewPages) {
            for (int i=1;i<=8;++i) {
                const auto entry=photos.filePath(QString("Fern-%1.png").arg(i));
                if (!image.save(entry)) return 231;
                originals.append(QUrl::fromLocalFile(entry).toString());
            }
        }
        originals.append(QUrl::fromLocalFile(imagePath).toString());
        const bool stopReview=synthetic && options.contains("--check-stopped-import");
        const auto absent=photos.filePath("Zenith-unverified.png");
        QStringList operations{"inspect","migrate"};
        if (stopReview) {
            if (!image.save(absent)) return 231;
            originals.append(QUrl::fromLocalFile(absent).toString());
            operations.append("cancel");
        }
        for (const auto &op:operations) {
            const auto revision=reply["revision"];
            reply.clear();
            const auto listening=QObject::connect(&files,&FileSession::result,window,
                [&](QVariantMap value){reply=value;});
            const bool completed=files.send({{"op",op},{"id",library},{"revision",revision},
                {"value",QVariantMap{{"urls",originals},{"folder",false}}}}) &&
                wait([&]{return !reply.isEmpty();});
            QObject::disconnect(listening);
            if (!completed) return 232;
            if (stopReview && op=="migrate") {
                const auto paused=reply["migration"].toMap();
                if (!reply.contains("error") || paused["verified"].toInt()!=originals.size()-1 ||
                    paused["sourceHint"].toString()!="Zenith-unverified.png") return 232;
                continue;
            }
            if (reply.contains("error")) return 232;
            if (stopReview && op=="inspect" && !QFile::remove(absent)) return 232;
        }
        if (stopReview && !photos.remove()) return 232;
        input->setProperty("text","Please open my photo Moonrise");
        if (!call("submitTurn") || !wait([&]{return panel->property("opened").toBool();}) ||
            !press("gyroFileConfirm") || !finished() || !press("gyroFileOpen0") || !finished()) return 233;
        const auto media=local.property("reader").property("media");
        const auto temp=media.property("source").toVariant().toUrl();
        // The file can exist before Qt finishes decoding it. Don't dismiss
        // the preview and delete the only offline copy under the decoder.
        const auto photoReady=[&](const QUrl &source) {
            return wait([&] {
                auto *photo=control("mediaPhoto");
                return photo && photo->property("source").toUrl()==source &&
                       photo->property("status").toInt()==1 &&
                       photo->property("paintedWidth").toReal()>0 &&
                       photo->property("paintedHeight").toReal()>0;
            });
        };
        if (media.property("kind").toString()!="image" || !temp.isLocalFile() ||
            !QFile::exists(temp.toLocalFile()) || temp.toLocalFile()==imagePath || !photoReady(temp)) {
            qWarning() << "Photo check" << media.property("kind").toString() << temp.isLocalFile()
                       << chat->property("searchNotice").toString();
            capture("PhotoError.png");
            return 234;
        }
        if (!press("mediaBack") || !wait([&]{return !chat->property("choosing").toBool();}) ||
            QFile::exists(temp.toLocalFile()) || QFile::exists(imagePath)==stopReview ||
            window->property("focusReply")!=followUp) return 235;
        if (stopReview) qInfo() << "Gyro opened a verified photo offline after Stop and cleared the temporary copy";
        else qInfo() << "Gyro opened an imported photo, disposed the temporary copy and kept the original";
        if (synthetic && !options.contains("--check-import-tags")) {
            // Revoke a displayed copy, then race the next open with another
            // revocation. Neither may leave a preview behind on the TV.
            auto grant=[&](const QString &level) {
                const auto revision=reply.value("revision");
                reply.clear();
                const auto listener=QObject::connect(&files,&FileSession::result,window,
                    [&](QVariantMap value){reply=value;});
                const bool ok=files.send({{"op","gyroAccess"},{"id",library},
                    {"revision",revision},{"value",level}}) && wait([&]{return !reply.isEmpty();});
                QObject::disconnect(listener);
                return ok && !reply.contains("error") && reply.value("gyroAccess")==level;
            };
            for (bool pending:{false,true}) {
                if (pending && !grant("search")) return 236;
                input->setProperty("text","Open my photo Moonrise");
                if (!call("submitTurn") || !wait([&]{return panel->property("opened").toBool();}) ||
                    !press("gyroFileConfirm") || !finished() || !press("gyroFileOpen0")) return 236;
                QString copy;
                if (!pending) {
                    if (!finished()) return 236;
                    copy=local.property("reader").property("media").property("source").toVariant().toUrl().toLocalFile();
                    if (copy.isEmpty() || !photoReady(QUrl::fromLocalFile(copy)) ||
                        !grant("search") || !QFile::exists(copy)) return 236;
                }
                if (!grant("off") || !wait([&]{return !chat->property("choosing").toBool();}) ||
                    chat->property("busy").toBool() || !local.property("reader").isNull() ||
                    (!copy.isEmpty() && QFile::exists(copy)) || !QFile::exists(imagePath) ||
                    !chat->property("active").toBool() || window->property("focusReply")!=followUp) return 237;
            }
            qInfo() << "Gyro revoked the visible and pending previews without closing the topic";
        }
        qInfo() << "Local Gyro chat, saved history and follow-up passed";
        if (synthetic && options.contains("--check-import-tags")) {
            if (reviewPages) {
                auto *picker=window->findChild<QObject *>("gyroModelPicker");
                if (!picker || !press("gyroModel") ||
                    !wait([&]{return picker->property("opened").toBool();}) ||
                    !press("gyroSaveNote") || !wait([&]{return control("cruxNote") && control("cruxTitle");}) ||
                    control("cruxNote")->property("text")!=followUp) return 240;
                control("cruxTitle")->setProperty("text","Garden journal");
                capture("ReplyNote.png",25);
                reply.clear();
                const auto saved=QObject::connect(&files,&FileSession::result,window,[&](QVariantMap value){reply=value;});
                const bool ok=press("saveFileForm") && wait([&]{return !control("saveFileForm") && !reply.isEmpty();});
                QObject::disconnect(saved);
                if (!ok || reply.contains("error")) return 240;
                qInfo() << "Gyro answer became an editable Note and saved through Files";
            }
            const auto select=[&](const QString &name) {
                if (!wait([&] {return control(name) && control(name)->hasActiveFocus();})) {
                    qWarning() << "Expected remote focus on" << name << "found"
                               << (window->activeFocusItem()?window->activeFocusItem()->objectName():"none");
                    return false;
                }
                for (auto type:{QEvent::KeyPress,QEvent::KeyRelease}) {
                    QKeyEvent key(type,Qt::Key_Select,Qt::NoModifier);
                    QCoreApplication::sendEvent(window,&key);
                }
                return true;
            };
            const auto moveFocus=[&](const QString &button, Qt::Key direction=Qt::Key_Up) {
                if (!wait([&]{return control(button) && control(button)->hasActiveFocus();})) return false;
                for (auto type:{QEvent::KeyPress,QEvent::KeyRelease}) {
                    QKeyEvent key(type,direction,Qt::NoModifier);
                    QCoreApplication::sendEvent(window,&key);
                }
                return true;
            };
            // A configured device starts on Personal OneDrive. Reach history
            // using the remote without initiating provider authorization.
            if (!call("leave") || !call("visitView",{"migrate"}) ||
                !wait([&]{return control("transferHistory") &&
                    (control("transferHistory")->hasActiveFocus() ||
                     (control("oneDriveSource") && control("oneDriveSource")->hasActiveFocus()));}) ||
                (control("oneDriveSource") && !moveFocus("oneDriveSource")) ||
                !select("transferHistory") || !select("organizeImport") ||
                !wait([&] {return control("nextImportTitle");})) return 236;
            if (reviewPages) {
                const auto onPage=[&](const QString &position) {
                    return wait([&]{return control("importPagePosition") && control("nextImportTitle") &&
                        control("importPagePosition")->property("text")==position;});
                };
                if (!onPage("1 of 2") || !moveFocus("suggestImportTags") || !select("nextImportPage") ||
                    !onPage("2 of 2") || !moveFocus("suggestImportTags") || !select("previousImportPage") ||
                    !onPage("1 of 2") || !moveFocus("suggestImportTags",Qt::Key_Down) ||
                    !select("reviewImportPage") || !wait([&] {return control("confirmImportPage");})) return 236;
                capture("PageConsent.png",25);
                if (!moveFocus("singleImportReview",Qt::Key_Down) || !select("confirmImportPage") ||
                    !wait([&] {return control("importTagTitle");}) ||
                    control("importTagTitle")->property("text")!="Fern-1.png" ||
                    !select("applyImportTags") || !wait([&] {return control("importTagTitle") &&
                        control("importTagTitle")->property("text")=="Fern-2.png";})) return 236;
                capture("PageReview.png",25);
                if (!moveFocus("applyImportTags",Qt::Key_Down) || !select("skipImportTags") ||
                    !wait([&] {return control("importTagTitle") &&
                        control("importTagTitle")->property("text")=="Fern-3.png";}) ||
                    !select("applyImportTags") || !wait([&] {return control("importTagTitle") &&
                        control("importTagTitle")->property("text")=="Fern-4.png";}) ||
                    !moveFocus("applyImportTags",Qt::Key_Down) || !moveFocus("skipImportTags",Qt::Key_Down) ||
                    !select("discardImportPreview") || !onPage("1 of 2") || !control("undoImportTags")) return 236;
                const auto reviewUndo=[&] {
                    return moveFocus("suggestImportTags",Qt::Key_Down) &&
                        moveFocus("reviewImportPage",Qt::Key_Down) &&
                        moveFocus("skipImportTags",Qt::Key_Down) &&
                        moveFocus("undoImportTags",Qt::Key_Down) && select("reviewUndoPage") &&
                        wait([&]{return control("confirmUndoPage") &&
                            control("confirmUndoPage")->property("text")=="Undo on 2 files";});
                };
                if (!reviewUndo() || !select("singleImportReview") || !onPage("1 of 2") ||
                    !reviewUndo()) return 236;
                capture("UndoPage.png",25);
                if (!moveFocus("singleImportReview",Qt::Key_Down) || !select("confirmUndoPage") ||
                    !onPage("1 of 2") || control("reviewUndoPage") || control("undoImportTags") ||
                    !moveFocus("suggestImportTags") || !select("nextImportPage") || !onPage("2 of 2")) return 236;
                qInfo() << "Page consent, local preview, individual apply, skip and discard passed";
                qInfo() << "Kept tags, then confirmed atomic page undo with remote input";
            }
            if (control("nextImportTitle")->property("text")!="Moonrise.png") return 236;
            capture("Organize.png",25);
            if (!select("suggestImportTags") || !wait([&] {return control("importTagLabels");}) ||
                !control("importTagTitle") || control("importTagTitle")->property("text")!="Moonrise.png" ||
                !control("importTagLabels")->property("text").toString().contains("#moon")) return 237;
            capture("TagReview.png",25);
            if (!select("applyImportTags") || !wait([&] {return control("undoImportTags");})) return 238;
            capture("TagApplied.png",25);
            if (!moveFocus("organizeBack")) return 239;
            if (!select("undoImportTags") || !wait([&]{return control("organizeBack");}) ||
                control("undoImportTags") || control("suggestImportTags") || !select("organizeBack") ||
                !wait([&]{return control("organizeImport");})) return 239;
            qInfo() << "Verified import, filename consent, proposed tags, apply and undo passed";
        }
        return 0;
    }
    auto *trail=window->findChild<QQuickItem *>("gardenTrail");
    auto *locations=window->findChild<QObject *>("gardenLocations");
    auto *globe=window->findChild<QQuickItem *>("atlasButton");
    const auto at=[&](QString owner,QString title) {
        return trail && trail->isVisible() && globe && globe->isVisible() &&
            trail->property("currentTitle").toString()==title &&
            trail->property("parentTitle").toString()==owner;
    };
    const auto sideClick=[&](Qt::MouseButton button, bool doubleClick=false,
                             Qt::KeyboardModifiers modifiers=Qt::NoModifier,
                             Qt::MouseButtons held=Qt::NoButton) {
        const QPointF point(window->width()/2,window->height()/2);
        for (auto kind:{QEvent::MouseButtonPress,QEvent::MouseButtonDblClick,QEvent::MouseButtonRelease}) {
            if (!doubleClick && kind==QEvent::MouseButtonDblClick) continue;
            QMouseEvent event(kind,point,point,window->mapToGlobal(point),button,
                kind==QEvent::MouseButtonRelease ? held : held|button,modifiers);
            QCoreApplication::sendEvent(window,&event);
        }
    };
    if (!locations || !at({},"Home")) return 137;
    capture("TrailHome.png");
    // Start both reads in one event turn, then redeliver the first real
    // response after the second route has taken focus. Only Library may
    // enter the trail, even if the delayed packet contains a valid page.
    {
        QJsonObject earlier;
        QObject observer;
        QObject::connect(&files,&FileSession::navigationReply,&observer,[&](const QJsonObject &packet) {
            const auto result=packet["result"].toObject();
            if (result["status"]=="ready" && result["role"]=="apps") earlier=packet;
        });
        nav.header(2);
        nav.header(1);
        if (!settled(1) || !at("Home","Library") || !nav.canBack() || nav.canForward() ||
            !wait([&]{return !earlier.isEmpty();})) return 211;
        const auto page=nav.page();
        const auto route=nav.route();
        const QPointer<QQuickItem> focus=window->activeFocusItem();
        files.navigationReply(earlier);
        if (!settled(1) || !at("Home","Library") || nav.page()!=page || nav.route()!=route ||
            window->activeFocusItem()!=focus || !nav.canBack() || nav.canForward()) return 212;
        nav.back();
        if (!settled(0) || !at({},"Home") || nav.canBack() || !nav.canForward()) return 213;
        qInfo()<<"Delayed Apps reply preserved Library and one Back to Home";
        // A side button must wake without stepping into the next visit.
        window->setProperty("exploring",true);
        window->setProperty("quiet",true);
        sideClick(Qt::ForwardButton);
        if (window->property("exploring").toBool() || nav.busy() ||
            !wait([&]{return !window->property("returning").toBool() &&
                view.property("headerEnabled").toBool();}) || !at({},"Home")) return 241;
        sideClick(Qt::ForwardButton);
        if (!settled(1) || !at("Home","Library") || nav.canForward()) return 242;
        sideClick(Qt::BackButton);
        if (!settled(0) || !at({},"Home") || nav.canBack()) return 243;
    }
    auto *settings=window->findChild<QQuickItem *>("settingsRoute");
    if (!settings || !window->setProperty("customizing",true) ||
        !wait([&]{return settings->opacity()==1 && settings->height()>0;})) return 105;
    const auto settingsHeight=settings->height();
    if (!call("openSetting",{0}) || !wait([&]{return settings->height()<settingsHeight;})) return 106;
    capture("Settings.png");
    if (!call("backHome") || !call("backHome") ||
        !wait([&]{return settings->opacity()==0 && !settings->isEnabled();})) return 107;
    // Send pointer events through the actual header and its hit layers.
    // Qt suppresses clicks with the same timestamp as a native trackpad
    // gesture. Keep simulated pointer events after the zero-time gestures.
    ulong pointerTime=1000;
    const auto click=[&](QQuickItem *control) {
        if (!control || !control->isEnabled() || !control->isVisible()) return false;
        const auto point=control->mapToScene(control->boundingRect().center());
        for (const auto kind:{QEvent::MouseButtonPress,QEvent::MouseButtonRelease}) {
            QMouseEvent event(kind,point,point,window->mapToGlobal(point),Qt::LeftButton,
                kind==QEvent::MouseButtonPress ? Qt::LeftButton : Qt::NoButton,Qt::NoModifier);
            event.setTimestamp(++pointerTime);
            QCoreApplication::sendEvent(window,&event);
        }
        return true;
    };
    if (!click(trail->findChild<QQuickItem *>("trailCurrent"))) return 144;
    if (!wait([&]{return locations->property("opened").toBool();})) return 138;
    capture("TrailMenu.png");
    auto chooser=engine.newQObject(trail);
    const auto entries=chooser.property("locations");
    const QStringList expectedEntries{"Home","Library","Apps","Gyro","Mood","Settings","Browse privately"};
    for (int i=0;i<expectedEntries.size();++i)
        if (entries.property(i).property("title").toString()!=expectedEntries[i]) return 151;
    chooser.property("visit").callWithInstance(chooser,{4});
    auto *moodPanel=window->findChild<QObject *>("homeMoodPanel");
    if (!moodPanel || !wait([&]{return moodPanel->property("opened").toBool();},"Mood from Home") ||
        !call("backHome") || !wait([&]{return trail->property("actionable").toBool();}) ||
        !click(trail->findChild<QQuickItem *>("trailCurrent")) ||
        !wait([&]{return locations->property("opened").toBool();})) return 152;
    // The pane can finish animating before the owner has opened the folder.
    // Files ignores Back during a pending reveal. Check the requested address
    // and the same readiness conditions before sending the single Back action.
    const auto libraryReady=[&](QObject *pane,const QString &id) {
        auto *manager=pane->findChild<QObject *>("fileManager");
        return manager && view.property("filesOpen").toBool() && !view.property("mapOpen").toBool() &&
            pane->property("routeProgress").toReal()==1 && pane->property("currentId").toString()==id &&
            manager->property("paneShown").toBool() && !manager->property("offline").toBool() &&
            !manager->property("busy").toBool() && manager->property("pendingReveal").toString().isEmpty();
    };
    chooser.property("visit").callWithInstance(chooser,{1});
    {
        const auto names=nav.destinations()["ids"].toMap();
        const auto homeId=names["home"].toString(), libraryId=names["library"].toString();
        const auto rootPath="/garden/"+homeId;
        const auto path=rootPath+"/crux/"+libraryId;
        if (nav.route()!=rootPath || nav.parseAddress(rootPath)["gardenId"]!=homeId ||
            nav.parseAddress(path+"?gate="+homeId)["gateId"]!=homeId) return 151;
        for (const auto &bad : QStringList{"/garden/"+libraryId, rootPath+"?gate="+libraryId,
                 path+"/",path+"?gate=",path+"?gate="+homeId+"&gate="+homeId,"/c/"+libraryId})
            if (!nav.parseAddress(bad)["invalid"].toBool()) return 151;
        const auto origin=names["apps"].toString(), version=names["gyro"].toString();
        const auto options=nav.parseAddress(path+"?growth="+version+"&gate="+homeId+"&graft="+origin);
        const auto mixed="/garden/"+homeId.toUpper()+"/crux/"+libraryId+
            "?graft="+origin.toUpper()+"&growth="+version.toUpper()+"&gate="+homeId;
        if (nav.parseAddress(mixed)!=options || !nav.parseAddress(mixed+"&gate="+homeId)["invalid"].toBool())
            return 151;
        if (options.size()!=5 || nav.addressFor(libraryId,homeId,options)!=
            path+"?gate="+homeId+"&graft="+origin+"&growth="+version) return 151;
        auto *rootMap=window->findChild<QQuickItem *>("homeMap");
        const auto ready=[&]{
            return rootMap && view.property("mapOpen").toBool() && rootMap->property("canStep").toBool() &&
                rootMap->property("routeProgress").toReal()==1 && rootMap->property("address").toString()==path;
        };
        if (!wait(ready,"opening Library inside Atlas") || !rootMap->property("showBrowse").toBool()) return 153;
        const auto addressBar=rootMap->findChild<QQuickItem *>("atlasUrl");
        const auto parentCrumb=rootMap->findChild<QQuickItem *>("atlasParent");
        if (!addressBar || !parentCrumb || addressBar->isVisible() || !parentCrumb->isVisible()) return 153;
        capture("LibraryRoot.png");
        auto activePane=engine.newQObject(rootMap);
        const auto visits=activePane.property("backTrail").property("length").toInt();
        if (!call("choose",{5,1}) || !wait([&]{
            return ready() && addressBar->isVisible() && !parentCrumb->isVisible() &&
                addressBar->property("text").toString()==path;
        },"URL only")) return 153;
        capture("LibraryUrl.png");
        if (!call("choose",{5,0}) || !wait([&]{
            return ready() && !addressBar->isVisible() && parentCrumb->isVisible() &&
                activePane.property("backTrail").property("length").toInt()==visits;
        },"friendly names")) return 153;
        for (auto name:{"atlasGraph","atlasMeta","atlasBrowse"}) {
            if (!click(rootMap->findChild<QQuickItem *>(name)) || !wait([&]{
                return ready() && rootMap->property("showBrowse").toBool()==(QString(name)=="atlasBrowse") &&
                    rootMap->property("showPreview").toBool()==(QString(name)=="atlasMeta");
            },"switching Library views")) return 154;
        }
        if (!click(rootMap->findChild<QQuickItem *>("atlasOpen")) ||
            !wait([&]{return view.property("filesOpen").toBool() && !view.property("mapOpen").toBool();},
                "organizing Library")) return 155;
        auto *organizer=window->findChild<QObject *>("homeFiles");
        if (!organizer || !wait([&]{return libraryReady(organizer,libraryId);},"Library folder ready") ||
            !QMetaObject::invokeMethod(organizer,"goBack") || !wait(ready,"return to Library") ||
            !rootMap->property("showBrowse").toBool()) return 155;
        auto *backButton=rootMap->findChild<QQuickItem *>("atlasBack");
        if (!backButton || !click(parentCrumb) || !wait([&]{
            // The history row gains its first button on this visit. Wait for
            // the positioner to lay it out before sending the mouse event.
            return rootMap->property("address").toString()==rootPath && backButton->isVisible() &&
                backButton->isEnabled() && backButton->parentItem()->width()>=backButton->width()*2;

        },"Library up to Home")) return 51;
        if (!rootMap->property("showBrowse").toBool() && !click(rootMap->findChild<QQuickItem *>("atlasBrowse"))) return 154;
        auto *orbitToggle=rootMap->findChild<QQuickItem *>("atlasOrbitToggle");
        auto *orbit=rootMap->findChild<QQuickItem *>("atlasOrbit");
        if (!orbitToggle || !orbit || !wait([&]{ return orbitToggle->isVisible(); },"Home presentation") ||
            !click(orbitToggle) || !wait([&]{return orbit->isVisible() && orbit->property("count").toInt()==5;},"Home Orbit") ||
            !rootMap->property("showOrbit").toBool() || rootMap->property("showBrowse").toBool() ||
            !click(rootMap->findChild<QQuickItem *>("atlasBrowse")) ||
            !wait([&]{return !orbit->isVisible();},"Home grid")) return 154;
        if (rootMap->property("address").toString()!=rootPath || !click(backButton) ||
            !wait(ready,"Back to Library") || !QMetaObject::invokeMethod(rootMap,"dismissed") ||
            !wait([&]{return !view.property("mapOpen").toBool() && !view.property("filesOpen").toBool();}) ||
            !settled(0)) return 51;
    }
    // Arrow navigation can cross the preview without launching the organizer.
    if (!call("horizontal",{1}) || !settled(1) || nav.count() ||
        !at("Home","Library") || view.property("filesOpen").toBool()) return 51;
    nav.change(false,"Observatory");
    if (!settled(1) || !nav.page()["breadcrumb"].toString().endsWith("Observatory")) return 52;
    const auto garden = nav.page()["garden"].toMap()["id"].toString();
    // The page clock advances in tick(), but the locations popup exits on
    // Qt's animation clock. While it is visible activateHome() ignores input,
    // and settled(1) alone cannot distinguish the shelf from its detail.
    bool closingAtRefresh=false;
    if (!files.send({{"op","create"},{"id",garden},{"revision",nav.page()["revision"]},
                     {"value",QVariantMap{{"garden",false},{"title","First light"},
                                          {"description","Morning in the Garden"}}}}) ||
        !wait([&] {
            if (nav.count()!=1) return false;
            if (trail->property("menuVisible").toBool()) {
                closingAtRefresh=true;
                return false;
            }
            return trail->property("actionable").toBool();
        })) {
        qWarning()<<"First light shelf unavailable"<<nav.route()<<"rows"<<nav.count()
                  <<"menu visible"<<trail->property("menuVisible")<<"actionable"<<trail->property("actionable");
        return 53;
    }
    if (closingAtRefresh) qInfo()<<"First light shelf refreshed before the locations popup closed";
    if (!at("Library","Observatory")) return 139;
    const auto note=nav.data(nav.index(0,0),Qt::UserRole).toMap().value("id").toString();
    if (!call("activateHome") || !settled(1) || note.isEmpty() ||
        nav.page()["cruxId"].toString()!=note || nav.page()["teaser"].toString()!="Morning in the Garden") {
        qWarning()<<"First light activation failed"<<nav.route()<<"expected"<<note
                  <<"detail"<<nav.page()["cruxId"]<<"teaser length"<<nav.page()["teaser"].toString().size()
                  <<"menu visible"<<trail->property("menuVisible")<<"actionable"<<trail->property("actionable")
                  <<"selection"<<window->property("libraryIndex")<<"rows"<<nav.count();
        return 54;
    }
    if (!at("Observatory","First light")) return 140;
    capture("TrailCrux.png");
    if (!click(trail->findChild<QQuickItem *>("trailParent"))) return 145;
    if (!settled(1) || !at("Library","Observatory")) return 141;
    nav.back();
    if (!settled(1) || !at("Observatory","First light")) return 142;
    if (!call("backHome") || !settled(1) || nav.count()!=1 || !nav.canForward()) return 55;
    capture("Library.png",0);
    // A separate read-only Atlas can inspect private results in both panes
    // without replacing the existing library route or its Forward target.
    {
        const auto route=nav.route();
        const auto page=nav.page();
        const auto revision=page["revision"].toString();
        if (!click(trail->findChild<QQuickItem *>("trailCurrent")) ||
            !wait([&]{return locations->property("opened").toBool();})) return 221;
        const auto list=chooser.property("locations");
        int privateIndex=-1;
        for (int i=0;i<list.property("length").toInt();++i)
            if (list.property(i).property("privateView").toBool()) privateIndex=i;
        if (privateIndex<0) return 222;
        QPointer<QQuickItem> ordinary=window->findChild<QQuickItem *>("atlasWorkspace");
        auto enter=chooser.property("visit").callWithInstance(chooser,{privateIndex});
        // The ordinary workspace visited from Library is retired on entry.
        // Wait for Loader's deferred deletion before finding private controls.
        if (!wait([&]{
            QCoreApplication::sendPostedEvents(nullptr,QEvent::DeferredDelete);
            return !ordinary;
        },"retire regular Atlas")) return 222;
        if (enter.isError()) qWarning()<<enter.toString();
        QPointer<QQuickItem> desk=window->findChild<QQuickItem *>("atlasWorkspace");
        QPointer<QQuickItem> left=window->findChild<QQuickItem *>("homeMap");
        if (!desk || !left || !nav.privateAtlas()) qWarning()<<"Private entry"<<bool(desk)<<bool(left)<<nav.privateAtlas()
            <<view.property("headerEnabled").toBool()<<view.property("mapOpen").toBool()<<nav.busy()<<nav.error();
        if (!desk || !left || !nav.privateAtlas() ||
            !wait([&]{return left->property("available").toBool() && left->property("routeProgress").toReal()==1;})) return 223;
        auto browser=engine.newQObject(left);
        browser.property("jump").callWithInstance(browser,{note});
        browser.property("openSelection").callWithInstance(browser);
        if (!wait([&]{return browser.property("detail").property("id").toString()==note;}) ||
            !browser.property("backTrail").property("length").toInt()) return 224;
        for (auto name:{"showInFolder","copyAtlasAddress","atlasSaved"}) {
            auto *action=left->findChild<QQuickItem *>(name);
            if (!action || action->isVisible()) return 225;
        }
        if (nav.savedPlaces({{"saved",true},{"cruxId",note},{"revision",revision}},0) ||
            nav.mapCommand({{"op","mark"},{"cruxId",note},{"revision",revision}},0)) return 226;
        auto workspace=engine.newQObject(desk);
        workspace.property("addPane").callWithInstance(workspace);
        QPointer<QQuickItem> right=desk->findChild<QQuickItem *>("secondaryAtlas");
        if (!right || !wait([&]{return right->property("available").toBool();})) return 227;
        auto *query=right->findChild<QQuickItem *>("mapSearch");
        if (!query || !query->setProperty("text","First light")) return 228;
        auto peer=engine.newQObject(right);
        if (!wait([&]{return peer.property("results").property("length").toInt()==1;})) return 229;
        auto *end=right->findChild<QQuickItem *>("atlasClose");
        if (!end || end->property("text").toString()!="End private") return 230;
        bool cleared=false;
        QObject observer;
        QObject::connect(&files,&FileSession::navigationReply,&observer,[&](const QJsonObject &packet) {
            if (packet["result"].toObject()["cleared"].toBool()) cleared=true;
        });
        const int first=nav.inspectCrux(note,revision,0),second=nav.inspectCrux(note,revision,1);
        if (!first || !second || !QMetaObject::invokeMethod(end,"click") || nav.privateAtlas()) return 231;
        int leaked=0;
        QObject::connect(&nav,&GardenNavigation::previewResult,&observer,[&](const QJsonObject &){++leaked;});
        for (const int serial:{first,second})
            files.navigationReply({{"v",1},{"id",serial},{"result",QJsonObject{{"revision",revision}}}});
        if (!wait([&]{
            QCoreApplication::sendPostedEvents(nullptr,QEvent::DeferredDelete);
            return cleared && !left && !right && !desk && view.property("headerEnabled").toBool() &&
                view.property("cover").toNumber()==0;
        }) || leaked || nav.route()!=route || nav.page()!=page || !nav.canForward()) return 232;
        qInfo()<<"Private Atlas ended both panes, retired late replies and preserved the ordinary Forward target";
    }
    nav.forward();
    if (!settled(1) || nav.page()["cruxId"].toString()!=note || !click(globe)) return 56;
    auto *atlas=window->findChild<QObject *>("homeMap");
    if (!atlas || !wait([&]{return atlas->property("currentId").toString()==note;})) return 58;
    const bool immediate=atlas->property("immediate").toBool();
    const auto revealed=[&](QObject *scene) {return scene->property("routeProgress").toReal();};
    if (!wait([&]{return revealed(atlas)==1;})) return 96;
    auto map=engine.newQObject(atlas);
    if (nav.privateAtlas() || window->findChild<QQuickItem *>("secondaryAtlas") ||
        map.property("finding").toBool() || map.property("backTrail").property("length").toInt() ||
        map.property("forwardTrail").property("length").toInt()) return 233;
    const auto choose=[&](const QString &id) {
        map.property("browse").callWithInstance(map,{id});
        return wait([&]{return atlas->property("available").toBool() && atlas->property("currentId").toString()==id;});
    };
    const auto ids=nav.destinations()["ids"].toMap();
    if (!choose(ids["home"].toString())) return 59;
    // Check placement directly against the API model. An ancestor, sibling
    // or cross-link must stay in the background until explicitly inspected.
    const auto focusCheck=[&](QJSValue graph) {
        const auto rows=graph.property("rows").toVariant().toList();
        const auto current=graph.property("current").toInt();
        const auto hover=graph.property("hot");
        graph.setProperty("hot",-1);
        auto lit=[&](int i) {
            return graph.property("illuminated").callWithInstance(graph,{i}).toBool();
        };
        int children=0, distant=-1;
        for (int i=0;i<rows.size();++i) {
            const bool child=rows[i].toMap()["parent"].toInt()==current;
            if (lit(i)!=(child || i==current)) return -1;
            if (child) ++children;
            else if (i!=current) distant=i;
        }
        if (distant<0) return -1;
        graph.setProperty("hot",distant);
        const bool preview=lit(distant) && lit(current) && graph.property("current").toInt()==current;
        graph.setProperty("hot",-1);
        const bool cleared=!lit(distant);
        graph.setProperty("hot",hover);
        return preview && cleared ? children : -1;
    };
    const int homeChildren=focusCheck(map);
    if (homeChildren<1) return 111;
    // Send real Qt trackpad events through the window, including its scene scale.
    QPointingDevice pad("Test trackpad", 9001, QInputDevice::DeviceType::TouchPad,
        QPointingDevice::PointerType::Finger, QInputDevice::Capability::Position | QInputDevice::Capability::PixelScroll, 2, 0);
    QPointingDevice mouse("Test wheel", 9002, QInputDevice::DeviceType::Mouse,
        QPointingDevice::PointerType::Generic, QInputDevice::Capability::Position, 1, 3);
    QJsonArray checks, panning;
    const auto checkScroll=[&](QObject *graph, const QString &name) {
        auto *list=graph->findChild<QQuickItem *>(name);
        if (!list || !wait([&]{return list->isVisible() && list->property("contentHeight").toReal()>60
                                      && list->opacity()==1;})) return false;
        // Constrain the disposable viewport so the fixture scrolls even on a large TV.
        const auto height=list->height();
        const auto clipped=qMin(height,list->property("contentHeight").toReal()-32);
        if (clipped<height) list->setHeight(clipped);
        QCoreApplication::processEvents();
        const auto origin=list->property("originY").toReal();
        list->setProperty("contentY",origin);
        const auto point=list->mapToScene(list->boundingRect().center());
        const auto send=[&](int dy, Qt::ScrollPhase phase) {
            QWheelEvent event(point,window->mapToGlobal(point),{0,dy},{0,dy*2},
                Qt::NoButton,Qt::NoModifier,phase,false,Qt::MouseEventNotSynthesized,&pad);
            QCoreApplication::sendEvent(window,&event);
        };
        send(0,Qt::ScrollBegin);
        send(-13,Qt::ScrollUpdate);
        send(-6,Qt::ScrollMomentum);
        send(0,Qt::ScrollEnd);
        const auto distance=list->property("contentY").toReal()-origin;
        if (clipped<height) list->setHeight(height);
        list->setProperty("contentY",origin);
        if (qAbs(distance-19)>.1 || !qFuzzyIsNull(graph->property("panY").toReal())) {
            qWarning()<<"Panel scroll failed"<<name<<distance<<point;
            return false;
        }
        return true;
    };
    const auto checkMap=[&](QObject *graph) {
        auto *forest=graph->findChild<QObject *>("gardenForest");
        auto *grade=graph->findChild<QObject *>("gardenAtmosphere");
        if (!forest || !grade) return false;
        // A live shader can still be hidden behind the Files fallback.
        // Only the shared Atlas layer belongs behind its host panes.
        auto *surface=qobject_cast<QQuickItem *>(grade);
        auto *layer=surface ? surface->parentItem() : nullptr;
        if (!layer || !layer->isVisible() ||
            (layer->parentItem()==graph && layer->z()<0)) return false;
        const auto climate=window->property("climateChoice");
        const auto time=window->property("fieldTime").toReal();
        for (int i=1;i<=4;++i) {
            if (!call("choose",{4,i}) || !call("tick",{.125})) return false;
            const auto light=grade->property("weatherLight").value<QVector4D>();
            if (forest->property("weather")!=window->property("weather") ||
                forest->property("snowfall")!=window->property("snowfall") ||
                forest->property("windLeft")!=window->property("windLeft") ||
                light!=view.property("finishColors").property("light").toVariant().value<QVector4D>() ||
                (i==1)!=qFuzzyIsNull(light.w()) ||
                qAbs(forest->property("clockTime").toReal()-window->property("cycle").toReal())>.001) return false;
        }
        window->setProperty("climateChoice",climate);
        if (window->property("frozen").toBool() != (window->property("fieldTime").toReal()==time)) return false;
        auto *panel=graph->property("sidePanel").value<QQuickItem *>();
        if (!panel) return false;
        const auto original=window->property("lightChoice");
        QSet<QRgb> seen;
        for (int light=1; light<=6; ++light) {
            window->setProperty("lightChoice",light);
            auto color=panel->property("color").value<QColor>();
            if (!color.isValid() || color!=window->property("fieldTint").value<QColor>()) return false;
            seen.insert(color.rgb());
        }
        window->setProperty("lightChoice",original);
        if (seen.size()!=6) return false;
        auto *area=qobject_cast<QQuickItem *>(graph);
        // A closing modal reader can still own wheel events during the fade.
        if (!area || !wait([&]{return area->isVisible() && area->isEnabled() &&
               area->parentItem()->opacity()==1 && !graph->property("modalVisible").toBool();})) return false;
        const auto zoom=[&]{return graph->property("zoom").toReal();};
        const auto offset=[&]{return QPointF(graph->property("panX").toReal(),graph->property("panY").toReal());};
        const QPointF center(graph->property("centerX").toReal(),graph->property("centerY").toReal());
        const auto before=zoom();
        const QPointF anchor(area->width()*.8,area->height()*.4);
        const auto gesture=[&](QPointF local, qreal delta, Qt::NativeGestureType action=Qt::ZoomNativeGesture) {
            const auto point=area->mapToScene(local);
            for(auto type:{Qt::BeginNativeGesture,action,Qt::EndNativeGesture}) {
                QNativeGestureEvent event(type,&pad,2,point,point,window->mapToGlobal(point),
                    type==action ? delta : 0,QPointF());
                QCoreApplication::sendEvent(window,&event);
            }
        };
        gesture(panel->mapToItem(area,panel->boundingRect().center()),.25);
        if (!qFuzzyCompare(zoom(),before)) return false;
        gesture(anchor,.25);
        if (qAbs(zoom()-before*1.25)>.001 ||
            (offset()-(center-anchor)*.25).manhattanLength()>1) {
            qWarning()<<"Pinch failed"<<graph->objectName()<<before<<zoom()<<offset()<<anchor<<center;
            return false;
        }
        const auto enlarged=qRound(100*zoom()/before);
        if (graph->objectName()=="homeMap") capture("Zoom.png",10);
        gesture(anchor,-.2);
        checks.append(QJsonArray{int(seen.size()),enlarged,qRound(100*zoom()/before)});
        if (qAbs(zoom()-before)>.001 || offset().manhattanLength()>=1) return false;
        // Cocoa can provide pixel deltas for a conventional wheel too.
        const auto scroll=[&](QPointF local, QPoint pixels, QPoint angles, Qt::ScrollPhase phase) {
            const auto point=area->mapToScene(local);
            QWheelEvent wheel(point,window->mapToGlobal(point),pixels,angles,
                Qt::NoButton,Qt::NoModifier,phase,false,Qt::MouseEventNotSynthesized,
                phase==Qt::NoScrollPhase ? &mouse : &pad);
            QCoreApplication::sendEvent(window,&wheel);
        };
        const auto pan=[&](QPointF local) {
            scroll(local,{},{},Qt::ScrollBegin);
            scroll(local,{36,-22},{72,-44},Qt::ScrollUpdate);
            scroll(local,{6,0},{12,0},Qt::ScrollMomentum);
            scroll(local,{},{},Qt::ScrollEnd);
        };
        pan(panel->mapToItem(area,panel->boundingRect().center()));
        if (offset().manhattanLength()>=1 || qAbs(zoom()-before)>.001) return false;
        const auto identity=graph->property("currentId");
        const auto yaw=graph->property("yaw").toReal();
        pan(anchor);
        const auto expected=area->mapFromScene({42,-22})-area->mapFromScene({0,0});
        if ((offset()-expected).manhattanLength()>1 || qAbs(zoom()-before)>.001) {
            qWarning()<<"Trackpad pan failed"<<graph->objectName()<<offset()<<expected<<zoom();
            return false;
        }
        const auto moved=area->mapToScene(offset())-area->mapToScene({0,0});
        panning.append(QJsonArray{qRound(moved.x()),qRound(moved.y()),qRound(100*zoom()/before)});
        gesture(anchor,.25);
        if ((offset()-(center-anchor)*.25-expected*1.25).manhattanLength()>1) return false;
        gesture(anchor,-.2);
        gesture(anchor,18,Qt::RotateNativeGesture);
        if (qAbs(graph->property("yaw").toReal()-yaw)<.1 || qAbs(zoom()-before)>.001) return false;
        scroll(anchor,{0,20},{0,120},Qt::NoScrollPhase);
        if (zoom()<=before) return false;
        auto target=engine.newQObject(graph);
        target.property("resetCamera").callWithInstance(target);
        // Exercise the same graph on both routes. Pull the selected pearl
        // in graph coordinates, then check that the selection is intact.
        const auto drag=[&](int dims) {
            const auto change=target.property("switchView").callWithInstance(target,{dims});
            if (change.isError() || target.property("dimensions").toInt()!=dims) return false;
            if (!wait([&]{return !target.property("movingView").toBool();})) return false;
            const int current=target.property("current").toInt();
            const auto xy=[&] {
                const auto point=target.property("screenPoints").property(current);
                return QPointF(point.property("x").toNumber(),point.property("y").toNumber());
            };

            const QPointF delta(48,27);
            if (dims==2) {
                const auto points=target.property("screenPoints");
                for (const auto &id:target.property("mapIds").toVariant().toList())
                    if (qAbs(points.property(id.toInt()).property("z").toNumber())>.01) return false;
                capture(graph==atlas ? "Map2D.png" : "Files2D.png",35);
            }
            const auto start=xy();
            target.property("dragNode").callWithInstance(target,{current,delta.x(),delta.y()});
            call("tick",{1.0/60});
            const auto actual=xy()-start;
            const auto held=target.property("grabbed").toInt();
            target.property("releaseNode").callWithInstance(target);
            if (held!=current || (actual-delta).manhattanLength()>2 ||
                target.property("grabbed").toInt()!=-1 || graph->property("currentId")!=identity) {
                qWarning()<<"Pearl drag failed"<<graph->objectName()<<dims<<held<<current<<start<<actual;
                return false;
            }
            return true;
        };
        if (!drag(2) || !drag(3)) return false;
        target.property("resetCamera").callWithInstance(target);
        return graph->property("currentId")==identity && qAbs(zoom()-before)<.001 &&
               offset().manhattanLength()<1;
    };
    capture("Map.png",80);
    if (!checkMap(atlas)) return 94;
    QStringList members;
    for (const auto &entry : map.property("neighbors").toVariant().toList()) {
        const auto row=entry.toMap();
        if (row["group"]=="Contents") members << row["title"].toString();
    }
    members.sort();
    // Small libraries resolve synchronously. Three detours must preserve the
    // selected sibling and the original camera, even after changing dimension.
    auto *rail=atlas->findChild<QQuickItem *>("mapNeighbors");
    if (!rail) return 206;
    const auto results=map.property("results");
    int appsRow=-1;
    for (int i=0;i<results.property("length").toInt();++i)
        if (results.property(i).property("title").toString()=="Apps") appsRow=i;
    if (appsRow<=0) return 207;
    map.property("moveCamera").callWithInstance(map,{23,-8});
    const int originalMode=map.property("dimensions").toInt();
    map.property("selectResult").callWithInstance(map,{results.property(appsRow)});
    map.property("switchView").callWithInstance(map,{originalMode==2 ? 3 : 2});
    map.property("jump").callWithInstance(map,{ids["home"].toString()});
    map.property("jump").callWithInstance(map,{ids["library"].toString()});
    // Neither a modified click nor a press mid-drag should change branches.
    sideClick(Qt::BackButton,false,Qt::ShiftModifier);
    sideClick(Qt::BackButton,false,Qt::NoModifier,Qt::LeftButton);
    if (map.property("currentId").toString()!=ids["library"].toString()) return 246;
    int presses=0;
    for (const auto &expected : {"home","apps","home"}) {
        // Qt also delivers a double-click event following a second press.
        sideClick(Qt::BackButton,++presses==2);
        if (map.property("currentId").toString()!=ids[expected].toString()) return 208;
    }
    if (!rail->hasActiveFocus() || rail->property("currentIndex").toInt()!=appsRow ||
        map.property("dimensions").toInt()!=originalMode ||
        qAbs(map.property("panX").toNumber()-23)>.01 || qAbs(map.property("panY").toNumber()+8)>.01)
        return 209;
    capture("AtlasBack.png",40);
    sideClick(Qt::ForwardButton);
    if (map.property("currentId").toString()!=ids["apps"].toString() ||
        map.property("dimensions").toInt()==originalMode) return 210;
    map.property("step").callWithInstance(map,{-1});
    if (!choose(ids["apps"].toString())) return 60;
    const auto parent=map.property("neighbors").property(0);
    if (parent.property("group").toString()!="Up" || parent.property("title").toString()!="Home" ||
        !members.contains("Library") || !members.contains("Apps")) return 146;
    const int appChildren=focusCheck(map);
    if (appChildren<1) return 112;
    capture("AppsFocus.png");
    auto *filters=atlas->findChild<QObject *>("atlasFilters");
    if (!filters || !QMetaObject::invokeMethod(filters,"click") ||
        !wait([&]{return filters->property("showing").toBool();})) return 154;
    capture("Filters.png");
    auto filter=engine.newQObject(filters);
    filter.property("insert").callWithInstance(filter,{""});
    if (!wait([&]{return !filters->property("showing").toBool();})) return 155;
    const auto inspect=[&](QString id) {
        return wait([&]{return map.property("detail").property("id").toString()==id;});
    };
    const auto beforeRoute=nav.route();
    const auto beforePan=atlas->property("panX");
    auto *graphTab=atlas->findChild<QQuickItem *>("atlasGraph");
    auto *metaTab=atlas->findChild<QQuickItem *>("atlasMeta");
    auto *dimension=atlas->findChild<QQuickItem *>("atlasDimension");
    if (!dimension || !dimension->isVisible()) return 150;
    auto *flatMode=dimension->findChild<QQuickItem *>("graph2D");
    auto *spaceMode=dimension->findChild<QQuickItem *>("graph3D");
    if (!click(metaTab)) return 151;
    if (!flatMode || !spaceMode || !atlas->property("showPreview").toBool() ||
        !wait([&]{return !flatMode->isVisible() && !spaceMode->isVisible();})) return 147;
    if (!inspect(ids["apps"].toString()) || !map.property("detail").property("children").toInt()) return 133;
    const bool atlasMatches = map.property("detail").property("id").toString()==atlas->property("currentId").toString();
    capture("PreviewGarden.png");
    const auto options=map.property("results");
    for(int i=0;i<options.property("length").toInt();++i)
        if(options.property(i).property("title").toString()=="Calendar")
            map.property("highlight").callWithInstance(map,{options.property(i)});
    if (!inspect(ids["calendar"].toString()) || nav.route()!=beforeRoute) return 134;
    capture("PreviewApp.png");
    // Inspect only on demand, with no visit and no change to the owner.
    // A grant can disappear while both panes have independent reads pending.
    {
        auto *meta=atlas->findChild<QObject *>("atlasMetaPanel");
        auto *devices=atlas->findChild<QQuickItem *>("atlasPairedDevices");
        if (!meta || !devices || devices->isVisible()) return 214;
        auto panel=engine.newQObject(meta);
        const auto revision=nav.page()["revision"];
        const auto highlight=[&](QString role) {
            auto item=engine.newObject();
            item.setProperty("id",ids[role].toString());
            map.property("highlight").callWithInstance(map,{item});
            return inspect(ids[role].toString());
        };
        if (!highlight("settings") || !wait([&]{
                if (!devices->isVisible() || devices->height()<=0) return false;
                for (auto *parent=devices->parentItem(); parent; parent=parent->parentItem())
                    if (parent->opacity()<1 || parent->height()<=0) return false;
                return true;
            }) ||
            !panel.property("devicePage").isNull()) return 215;
        if (!click(devices) || !panel.property("deviceRequest").toInt()) {
            qWarning()<<"No device inspection at"<<devices->mapToScene(devices->boundingRect().center());
            return 216;
        }
        if (!wait([&]{return !panel.property("deviceRequest").toInt();}) ||
            !panel.property("devicePage").isObject() ||
            panel.property("devicePage").property("devices").property("length").toInt()!=0 ||
            panel.property("devicePage").property("sharing").toBool()) return 216;
        if (!click(devices) || !panel.property("devicePage").isNull() || !click(devices)) return 217;
        const int first=panel.property("deviceRequest").toInt();
        const int second=nav.inspectDevices(ids["settings"].toString(),revision.toString(),1);
        if (!first || !second || first==second) return 218;
        int delivered=0;
        QObject observer;
        QObject::connect(&nav,&GardenNavigation::deviceResult,&observer,[&](const QJsonObject &){++delivered;});
        files.navigationReply({{"v",1},{"event","devicesChanged"}});
        for (const int serial : {first,second}) {
            QJsonObject result{{"revision",revision.toString()},{"devices",QJsonArray{QJsonObject{{"name","Removed"}}}}};
            files.navigationReply({{"v",1},{"id",serial},{"result",result}});
        }
        if (delivered || !panel.property("devicePage").isNull() || panel.property("deviceRequest").toInt()) return 219;
        if (!click(devices) || !wait([&]{return panel.property("devicePage").isObject();}) ||
            !highlight("calendar") || devices->isVisible() || !panel.property("devicePage").isNull() ||
            nav.route()!=beforeRoute || nav.page()["revision"]!=revision || delivered!=1) return 220;
        qInfo()<<"Read-only device inspection and late grant replies in both panes passed";
    }
    if (!click(graphTab) || !wait([&]{return atlas->property("graphReveal").toReal()==1;}) ||
        atlas->property("panX")!=beforePan || atlas->property("currentId").toString()!=ids["apps"].toString()) return 135;
    const bool returnedToGraph = atlas->property("currentId").toString()==ids["apps"].toString();
    if (!click(flatMode) || !map.property("flat").toBool()) return 148;
    capture("Apps2D.png",85);
    if (!click(metaTab) || !inspect(ids["apps"].toString()) || !click(graphTab) ||
        !wait([&]{return atlas->property("graphReveal").toReal()==1;}) ||
        !map.property("flat").toBool() || !click(spaceMode) || map.property("flat").toBool()) return 149;
    if (!checkScroll(atlas,"mapNeighbors")) return 114;
    map.property("openSelection").callWithInstance(map);
    if (!settled(2) || !wait([&]{return revealed(atlas)==0;})) return 62;
    const auto section=nav.page()["role"].toString();
    if (!at("Home","Apps")) return 143;
    capture("TrailApps.png");
    // The globe changes the presentation at Apps. Opening the same Apps
    // node again must not add another Back stop or reset its camera.
    const auto appAddress=nav.route();
    if (!call("openMap") || !wait([&]{
        return view.property("mapOpen").toBool() && revealed(atlas)==1 &&
            map.property("currentId").toString()==ids["apps"].toString() &&
            view.property("atlasAddress").toString()==appAddress;
    },"Apps globe") || atlas->property("panX")!=beforePan) return 140;
    map.property("openSelection").callWithInstance(map);
    if (!settled(2) || !wait([&]{return revealed(atlas)==0;}) || nav.route()!=appAddress) return 140;
    if (!call("backHome") || !wait([&] {
        return view.property("mapOpen").toBool() && revealed(atlas)==1 &&
               map.property("currentId").toString()==ids["apps"].toString() && nav.canForward();
    })) return 211;
    // Reuse the same Atlas and shelf, and keep the caller's route.
    const auto libraryId=ids["library"].toString();
    if (!choose(libraryId)) return 157;
    auto *organizer=window->findChild<QObject *>("homeFiles");
    if (!organizer) return 158;
    map.property("openSelection").callWithInstance(map);
    if (!wait([&]{return view.property("mapOpen").toBool() && map.property("showBrowse").toBool() &&
            map.property("currentId").toString()==libraryId;},"Library opens in Browse")) return 158;
    map.property("openSelection").callWithInstance(map);
    if (!wait([&]{return libraryReady(organizer,libraryId);},"Atlas to Library")) return 158;
    if (!QMetaObject::invokeMethod(organizer,"goBack") || !wait([&]{
            return view.property("mapOpen").toBool() && !view.property("filesOpen").toBool()
                && revealed(atlas)==1 && atlas->property("currentId").toString()==libraryId;
        },"Library back to Atlas")) return 159;
    qInfo()<<"Atlas opened Library and Back restored the selected node";
    map.property("dismissed").callWithInstance(map);
    if (!wait([&]{return revealed(atlas)==0;}) || !settled(1) ||
        nav.page()["cruxId"].toString()!=note || !call("openDestination")) return 61;
    if (!wait([&]{
        auto pane=window->findChild<QObject *>("homeFiles");
        return pane && pane->property("expanded").toBool() &&
               pane->property("currentId").toString()==note;
    })) return 57;
    QJsonObject observed{{"map",QJsonArray::fromStringList(members)},
        {"return",QJsonArray{section,nav.page()["item"].toMap()["title"].toString(),
        window->findChild<QObject *>("homeFiles")->property("currentId").toString()==note}}};
    observed.insert("atlas",QJsonArray{atlasMatches,returnedToGraph});
    QJsonArray homeActions;
    for (int i=0;i<entries.property("length").toInt();++i)
        homeActions.append(entries.property(i).property("title").toString());
    observed.insert("home-actions",homeActions);
    auto *pane=window->findChild<QObject *>("homeFiles");
    if(!pane) return 63;
    auto *manager=pane->findChild<QObject *>("fileManager");
    auto *search=pane->findChild<QObject *>("filesSearch");
    auto *query=atlas->findChild<QObject *>("mapSearch");
    if(!manager || !search || !query) return 63;
    auto ui=engine.newQObject(manager), filesView=engine.newQObject(pane);
    auto idle=[&]{return !manager->property("busy").toBool() && !manager->property("externalChange").toBool();};
    if(!wait(idle)) return 64;
    filesView.property("showCrux").callWithInstance(filesView,{false});
    // A modal consumes Back ahead of Files, Atlas and the shell.
    auto *fileFilters=manager->findChild<QObject *>("filesFilters");
    const auto beforeFilter=pane->property("currentId");
    if (!fileFilters || !QMetaObject::invokeMethod(fileFilters,"click") ||
        !wait([&]{return fileFilters->property("showing").toBool();})) return 244;
    sideClick(Qt::BackButton);
    if (!wait([&]{return !fileFilters->property("showing").toBool() && idle();}) ||
        !view.property("filesOpen").toBool() || pane->property("currentId")!=beforeFilter) return 245;
    qInfo()<<"Mouse history buttons passed wake, shell, Atlas and Files filter checks";
    search->setProperty("text","MORNING");
    const auto found=ui.property("items");
    const int index=found.property(0).toInt();
    if (found.property("length").toInt()!=1 || ui.property("rows").property(index).property("id").toString()!=note) return 65;
    ui.property("visit").callWithInstance(ui,{index});
    auto mutate=[&](const char *op, QJSValue value) {
        const auto before=ui.property("revision").toString();
        ui.property("apply").callWithInstance(ui,{op,index,value,-1});
        return wait([&]{return idle() && ui.property("revision").toString()!=before;}) &&
               ui.property("notice").toString().isEmpty();
    };
    // Use the real tag editor. Identity and labels must survive moves and Trash.
    const auto beforeTags=ui.property("revision").toString();
    ui.property("menu").callWithInstance(ui,{"Crux",index});
    if (!ui.property("actions").callWithInstance(ui).toVariant().toStringList().contains("Tags")) return 125;
    ui.property("action").callWithInstance(ui,{"Tags"});
    auto *tagInput=manager->findChild<QObject *>("cruxTitle");
    if (!tagInput) return 126;
    tagInput->setProperty("text","#Dawn, field-notes");
    ui.property("save").callWithInstance(ui);
    if (!wait([&]{return idle() && ui.property("revision").toString()!=beforeTags;})) return 127;
    search->setProperty("text","#dawn");
    observed.insert("tags",ui.property("items").property("length").toInt());
    if (ui.property("items").property("length").toInt()!=1) return 128;
    search->setProperty("text","");
    ui.property("menu").callWithInstance(ui,{"Move",index});
    if(!wait([&]{return idle() && ui.property("directory").property("id").toString()==ids["library"].toString();})) return 153;
    capture("MoveFolder.png");
    const auto beforeMove=ui.property("revision").toString();
    ui.property("placeHere").callWithInstance(ui);
    if(!wait([&]{return idle() && ui.property("revision").toString()!=beforeMove && ui.property("canUndo").toBool();})) return 66;
    const auto parentId=[&]{
        const auto rows=ui.property("rows");
        return rows.property(rows.property(index).property("parent").toInt()).property("id").toString();
    };
    const bool moved=parentId()==ids["library"].toString();
    if(!moved || !mutate("undo",QJSValue::NullValue) || parentId()!=garden) return 67;
    const bool returned=parentId()==garden;
    if(!mutate("trash",QJSValue::NullValue)) return 68;
    search->setProperty("text","morning");
    const bool hidden=ui.property("items").property("length").toInt()==0;
    if(!hidden || !mutate("undo",QJSValue::NullValue)) return 69;
    ui.property("visit").callWithInstance(ui,{index});
    filesView.property("revealInGarden").callWithInstance(filesView);
    if(!settled(1) || view.property("filesOpen").toBool() || nav.page()["cruxId"].toString()!=note) return 70;
    if(!call("openMap",{true}) || !wait([&]{return atlas->property("available").toBool();})) return 71;
    const auto topicOrigin=view.property("atlasAddress").toString();
    query->setProperty("text","#");
    const auto topics=map.property("results");
    if (topics.property("length").toInt()!=2 || topics.property(0).property("uses").toInt()!=1) return 129;
    map.property("selectResult").callWithInstance(map,{topics.property(0)});
    if (query->property("text").toString()!="#dawn" || map.property("results").property("length").toInt()!=1) return 130;
    if (topicOrigin.isEmpty() || view.property("atlasAddress").toString()!=topicOrigin ||
        !map.property("inTopic").toBool() || map.property("currentId").toString()!="#dawn" ||
        map.property("rows").property("length").toInt()!=2 ||
        map.property("rows").property(1).property("id").toString()!=note) return 131;
    map.property("choose").callWithInstance(map,{1});
    if (map.property("inTopic").toBool() || map.property("currentId").toString()!=note) return 132;
    query->setProperty("text","type:note #dawn text:morning");
    if (!wait([&]{return map.property("hits").property("items").property(0).property("id").toString()==note;})) return 152;
    capture("AtlasFilters.png");
    query->setProperty("text","FIRST LIGHT");
    const auto matches=map.property("results");
    if(matches.property("length").toInt()!=1 ||
       !map.property("illuminated").callWithInstance(map,{matches.property(0).property("index")}).toBool()) return 72;
    map.property("inspect").callWithInstance(map,{matches.property(0).property("index")});
    if(atlas->property("currentId").toString()!=note) return 73;
    capture("Found.png",50);
    map.property("switchView").callWithInstance(map,{0});
    if (!inspect(note) || map.property("detail").property("text").toString()!="Morning in the Garden") return 136;
    capture("PreviewNote.png");
    map.property("switchView").callWithInstance(map,{3});
    // Mark in the real map, change the same note in Files, then review and
    // restore through the same dialog on desktop and in the device shell.
    map.property("markVersion").callWithInstance(map);
    auto *title=window->findChild<QObject *>("growthTitle");
    if (!title || !atlas->property("marking").toBool()) return 76;
    title->setProperty("text","Before sunrise");
    map.property("saveVersion").callWithInstance(map);
    if (!wait([&]{return atlas->property("available").toBool() &&
        map.property("selected").property("version").toBool();})) return 77;
    const auto versionId=atlas->property("currentId").toString();
    const auto versionRoute=nav.parseAddress(atlas->property("address").toString());
    if (versionRoute["cruxId"]!=note || versionRoute["growthId"]!=versionId ||
        versionRoute["gardenId"].toString().isEmpty()) return 77;
    map.property("dismissed").callWithInstance(map);
    if (!mutate("edit","Afternoon in the Garden") || !call("openDestination") ||
        !wait([&]{return idle() && pane->property("currentId").toString()==note;})) return 78;
    filesView.property("showCrux").callWithInstance(filesView,{false});
    ui.property("menu").callWithInstance(ui,{"Crux",index});
    if (!ui.property("actions").callWithInstance(ui).toVariant().toStringList().contains("Versions")) return 90;
    ui.property("action").callWithInstance(ui,{"Versions"});
    if (!wait([&]{return view.property("mapOpen").toBool() && atlas->property("available").toBool()
        && atlas->property("currentId").toString()==note;})) return 79;
    const auto links=map.property("neighbors").toVariant().toList();
    int growthIndex=-1;
    for(const auto &entry:links) {
        const auto link=entry.toMap();
        if(link["group"]=="Growth" && link["title"]=="Before sunrise")
            growthIndex=link["index"].toInt();
    }
    if(growthIndex<0) return 87;
    capture("Versions.png",70);
    map.property("inspect").callWithInstance(map,{growthIndex});
    if(atlas->property("currentId").toString()!=versionId) return 88;
    map.property("openSelection").callWithInstance(map);
    if (!wait([&]{return atlas->property("reviewing").toBool();})) return 80;
    const auto review=map.property("review");
    const auto saved=review.property("text").toString(), latest=review.property("current").toString();
    auto *restore=window->findChild<QObject *>("restoreGrowth");
    const auto key=[&](int code) {
        for(auto type:{QEvent::KeyPress,QEvent::KeyRelease}) {
            QKeyEvent event(type,code,Qt::NoModifier);
            QCoreApplication::sendEvent(window,&event);
        }
    };
    if (!restore || !wait([&]{return window->activeFocusItem() &&
        window->activeFocusItem()->property("text").toString()=="Close";})) return 81;
    key(Qt::Key_Right);
    key(Qt::Key_Return);
    if (!window->activeFocusItem() || window->activeFocusItem()->property("text").toString()!="View saved") return 89;
    key(Qt::Key_Return);
    key(Qt::Key_Right);
    if (window->activeFocusItem()!=restore) return 84;
    key(Qt::Key_Return);
    if (restore->property("text").toString()!="Restore note" ||
        !window->activeFocusItem() || window->activeFocusItem()->property("text").toString()!="Cancel") return 85;
    capture("Growth.png",45);
    const auto noteText=[&]{return ui.property("rows").property(index).property("description").toString();};
    if (noteText()!=latest) return 86;
    key(Qt::Key_Right);
    if (window->activeFocusItem()!=restore) return 91;
    key(Qt::Key_Return);
    if (!wait([&]{return idle() && !atlas->property("reviewing").toBool() &&
            atlas->property("currentId").toString()==note && noteText()==saved;})) return 82;
    map.property("dismissed").callWithInstance(map);
    const auto recovered=noteText();
    if (!mutate("undo",QJSValue::NullValue) || noteText()!=latest) return 83;
    observed.insert("growth",QJsonArray{recovered,noteText(),parentId()==garden});
    // Go through the same + menu and note form a first-time user sees.
    ui.property("visit").callWithInstance(ui,{index});
    ui.property("menu").callWithInstance(ui,{"New",ui.property("folder")});
    ui.property("action").callWithInstance(ui,{"New note"});
    auto *nameInput=manager->findChild<QObject *>("cruxTitle");
    auto *noteInput=manager->findChild<QObject *>("cruxNote");
    if (!nameInput || !noteInput || ui.property("dialog").toString()!="New note") return 92;
    nameInput->setProperty("text","Watching the sky");
    noteInput->setProperty("text","Bring the telescope up before sunrise.");
    // Route lookup goes through the actual owner. The editor shows a labelled
    // control, saves the address, and removes it without changing the prose.
    auto *linkField=manager->findChild<QObject *>("noteLinkSearch");
    auto *addLink=manager->findChild<QObject *>("addNoteLink");
    auto *findLink=manager->findChild<QObject *>("findNoteLink");
    if (!linkField || !addLink || !findLink || !wait([&]{return manager->property("dialogReady").toBool();}) ||
        !QMetaObject::invokeMethod(addLink,"click")) return 92;
    linkField->setProperty("text","Settings");
    if (!QMetaObject::invokeMethod(findLink,"click") || !wait([&]{return idle() &&
        ui.property("targets").property("length").toInt()>0;},"find a note link")) return 92;
    auto buttonIn=[&](auto &self,QQuickItem *node)->QQuickItem *{
        if (node->isVisible() && node->objectName()=="noteLink0") return node;
        for (auto *child:node->childItems()) if (auto *match=self(self,child)) return match;
        return nullptr;
    };
    auto linkButton=[&]{return buttonIn(buttonIn,window->contentItem());};
    if (!linkButton() || linkButton()->property("text")!="Settings" ||
        !QMetaObject::invokeMethod(linkButton(),"click")) return 92;
    const auto linkedText=ui.property("noteValue").callWithInstance(ui).toString();
    if (!linkedText.contains("[[/garden/") || !linkedText.contains(ids["settings"].toString())) return 92;
    ui.property("loadNote").callWithInstance(ui,{linkedText});
    if (!wait([&]{return idle() && linkButton() && linkButton()->property("text")=="Settings";},"reopen note link")) return 92;
    capture("NoteLink.png");
    if (!QMetaObject::invokeMethod(linkButton(),"click") ||
        ui.property("noteValue").callWithInstance(ui).toString()!="Bring the telescope up before sunrise.") return 92;
    qInfo()<<"Note link lookup, insertion, reopening and removal passed";
    capture("NewCrux.png");
    ui.property("save").callWithInstance(ui);
    if (!wait([&]{
        if (!idle()) return false;
        for (const auto &entry:ui.property("rows").toVariant().toList()) {
            const auto row=entry.toMap();
            if (row["title"]=="Watching the sky" && row["file"]=="note.txt" &&
                row["description"]=="Bring the telescope up before sunrise." &&
                ui.property("rows").property(row["parent"].toInt()).property("id").toString()==garden)
                return true;
        }
        return false;
    })) return 93;
    // A paired browser updates the same field while the form is open.
    // Even pressing Save twice must never silently replace the other edit.
    const auto fresh=ui.property("chosen").toInt();
    const auto freshId=ui.property("rows").property(fresh).property("id").toString();
    const auto local=files.localUrl();
    if (local.isEmpty() || freshId==note) return 161;
    ui.property("menu").callWithInstance(ui,{"Tags",fresh});
    tagInput->setProperty("text","morning");
    QNetworkAccessManager http;
    http.setProxy(QNetworkProxy::NoProxy);
    QNetworkRequest request(local.resolved(QUrl("/api/shelf")));
    request.setRawHeader("Authorization","Bearer "+local.fragment().toLatin1());
    request.setHeader(QNetworkRequest::ContentTypeHeader,"application/json");
    auto *write=http.post(request,QJsonDocument(QJsonObject{
        {"op","syncTags"},{"id",freshId},{"parent",garden},{"text","dusk"},
        {"revision",ui.property("revision").toString()}
    }).toJson(QJsonDocument::Compact));
    if (!wait([&]{return write->isFinished();}) || write->error()!=QNetworkReply::NoError) return 162;
    for (int attempt=0; attempt<2; ++attempt) {
        ui.property("save").callWithInstance(ui);
        if (!wait([&]{return !manager->property("busy").toBool();}) ||
            ui.property("notice").toString().isEmpty() ||
            !ui.property("hasDraft").callWithInstance(ui,{"morning"}).toBool() ||
            ui.property("rows").property(fresh).property("tags").property(0).toString()!="dusk") return 163+attempt;
    }
    ui.property("closeDraft").callWithInstance(ui);
    if (!wait(idle)) return 165;
    capture("Files.png");
    ui.property("setMode").callWithInstance(ui,{1});
    if (!wait([&]{return pane->property("graphReveal").toReal()==1;}) || !checkMap(pane)) return 95;
    const int noteChildren=focusCheck(filesView);
    if (noteChildren!=0) return 113;
    observed.insert("map-focus",QJsonArray{homeChildren,appChildren,noteChildren});
    // Use actual folder thumbnails across the two- and four-column grids.
    ui.property("visit").callWithInstance(ui,{0});
    for (const auto &name : {"Archive","Studio","Works","Drawings","Recordings"}) {
        auto folder=engine.newObject();
        folder.setProperty("garden",true);
        folder.setProperty("title",name);
        const auto before=ui.property("revision").toString();
        ui.property("apply").callWithInstance(ui,{"create",0,folder,0});
        if (!wait([&]{return idle() && ui.property("revision").toString()!=before;})) return 116;
    }
    auto *shelf=manager->findChild<QQuickItem *>("filesShelf");
    if (!shelf || !wait([&]{return shelf->opacity()==1 && !manager->property("busy").toBool();})) return 117;
    if (shelf->property("count").toInt()<6) {
        qWarning()<<"Folder fixture"<<shelf->property("count")<<manager->property("notice")
                  <<manager->property("folder")<<shelf->height();
        return 117;
    }
    if (!checkScroll(pane,"filesShelf")) return 115;
    capture("Folders.png",15);
    // Exercise both ends of the layout transition and interrupt a live
    // expansion. Direct manipulation must never reset the selected Crux.
    const auto mode=[&](int index) {
        ui.property("setMode").callWithInstance(ui,{index});
    };
    const auto layout=[&](int index) {
        return pane->property("layoutMode").toInt()==index &&
               pane->property("graphReveal").toReal()==(index==0 ? 0 : 1) &&
               pane->property("paneReveal").toReal()==(index==2 ? 0 : 1);
    };
    const auto complete=[&](int index) {
        mode(index);
        if (immediate) return layout(index);
        return wait([&]{return layout(index);});
    };
    const auto selection=pane->property("currentId");
    auto *browser=pane->property("sidePanel").value<QQuickItem *>();
    if (!browser || !complete(1)) return 97;
    const auto splitWidth=browser->width();
    const auto firstTile=[&] {return shelf->property("currentItem").value<QQuickItem *>();};
    QPointer<QQuickItem> folderTile=firstTile();
    if (!folderTile) return 118;
    const auto initialWidth=folderTile->width();
    mode(0);
    if (!immediate) {
        if (!wait([&]{return browser->width()>splitWidth;})) return 98;
        const auto partial=browser->width();
        if (partial>=browser->property("fullWidth").toReal()) return 108;
        if (!folderTile || firstTile()!=folderTile || !shelf->property("reflow").toBool()) return 119;
        capture("Expanding.png",0);
        mode(1);
        if (browser->width()!=partial || !wait([&]{return layout(1);})) return 99;
    }
    if (!complete(0) || browser->width()<=splitWidth) return 100;
    capture("Expanded.png",0);
    if (!complete(1) || browser->width()!=splitWidth || !folderTile || firstTile()!=folderTile ||
        !qFuzzyCompare(initialWidth,folderTile->width())) return 101;
    pane->setProperty("reversed",true);
    if (!wait([&]{return pane->property("paneSide").toReal()==1 && browser->x()>splitWidth;})) return 102;
    capture("Swapped.png",0);
    pane->setProperty("reversed",false);
    if (!complete(2) || browser->isEnabled() || browser->isVisible()) return 103;
    capture("MapOnly.png");
    if (!complete(1) || !browser->isEnabled() || !browser->isVisible() ||
        pane->property("currentId")!=selection) return 104;
    if (window->visibility()!=QWindow::FullScreen && window->minimumWidth()<800) {
        const auto original=window->size();
        window->resize(680,original.height());
        if (!wait([&]{return layout(0);}) || !complete(2) || browser->isVisible() || !complete(0)) return 109;
        window->resize(original);
        if (!wait([&]{return layout(1);})) return 110;
    }
    observed.insert("route-motion",QJsonArray{revealed(atlas),revealed(pane),browser->width()==splitWidth});
    observed.insert("map-controls",checks);
    observed.insert("map-pan",panning);
    filesView.property("dismissed").callWithInstance(filesView);
    if(!call("showSection",{2}) || !settled(2) || !call("visitView",{"photos"}) ||
        !wait([&]{return view.property("filesOpen").toBool() && idle();})) return 74;
    const auto collection=ui.property("collection").property("role").toString();
    if(collection!="photos" || view.property("atlasAddress").toString()!=
        nav.addressFor(ids["photos"].toString(),ids["apps"].toString(),{})) return 75;
    observed.insert("find",found.property("length").toInt());
    observed.insert("placement",QJsonArray{moved,returned});
    observed.insert("recovery",QJsonArray{hidden,ui.property("rows").property(index).property("id").toString()==note && parentId()==garden});
    observed.insert("collection",QJsonArray{nav.page()["role"].toString(),collection});
    filesView.property("dismissed").callWithInstance(filesView);
    const auto migration=ids["migrate"].toString();
    if(migration.isEmpty() || !call("showSection",{2}) || !settled(2)) return 160;
    const auto shelfApps=view.property("apps");
    int last=0;
    while(last<shelfApps.property("length").toInt() &&
          shelfApps.property(last).property("id").toString()!=migration) ++last;
    if(last==shelfApps.property("length").toInt()) return 161;
    view.setProperty("appIndex",0);
    if(!call("vertical",{1})) return 162;
    const int steps=last-view.property("appIndex").toInt();
    for(int i=0;i<steps;++i) if(!call("horizontal",{1})) return 163;
    if(view.property("appIndex").toInt()!=last || !call("activateHome") ||
       !wait([&]{return view.property("filesOpen").toBool() && idle() &&
                  manager->property("dialogVisible").toBool() &&
                  manager->property("dialog").toString()=="Migrate";})) return 164;
    if (view.property("atlasAddress").toString()!=nav.addressFor(migration,ids["apps"].toString(),{})) return 164;
    const auto migrationTitle=manager->property("dialog").toString();
    if (!wait([&]{return serviceReady("photos") && serviceReady("apple") &&
        serviceReady("dropbox") && serviceReady("onedrive");})) return 164;
    capture("Migrate.png");
    ui.property("closeDraft").callWithInstance(ui);
    if(!wait([&]{return !manager->property("dialogVisible").toBool();})) return 165;
    // Exercise the native folder picker's continuation with a synthetic export.
    QTemporaryDir source;
    if (!source.isValid()) return 166;
    QFile original(source.filePath("River.txt"));
    if (!original.open(QIODevice::WriteOnly) || original.write("water")!=5) return 167;
    original.close();
    const auto reviewExport=[&](bool previous) {
        ui.property("reviewSource").callWithInstance(ui,{QUrl::fromLocalFile(source.path()).toString(),"export"});
        return wait([&]{
            const auto job=ui.property("job");
            return manager->property("dialogVisible").toBool() && job.property("count").toInt()==1 &&
                   job.property("previous").isBool() && job.property("previous").toBool()==previous;
        });
    };
    if (!reviewExport(false)) return 168;
    capture("MigrateReview.png");
    ui.property("apply").callWithInstance(ui,{"migrate",0,QJSValue::NullValue});
    if (!wait([&]{return idle() && !manager->property("importing").toBool() &&
                        ui.property("job").isNull() && !manager->property("dialogVisible").toBool();})) return 169;
    if (!reviewExport(true)) return 170;
    const auto repeated=ui.property("job");
    observed.insert("migrate",QJsonArray{migrationTitle,repeated.property("names").property(0).toString(),
                                         repeated.property("previous").toBool()});
    capture("MigrateRepeat.png");
    ui.property("apply").callWithInstance(ui,{"cancel",0,QJSValue::NullValue});
    if (!wait([&]{return idle() && !manager->property("dialogVisible").toBool();})) return 171;
    if (!original.open(QIODevice::ReadOnly) || original.readAll()!="water") return 172;
    QTemporaryDir split;
    if (!split.isValid()) return 173;
    for (const auto &part:QStringList{"01","02"}) {
        if (!QDir(split.path()).mkdir(part)) return 174;
        QFile file(split.filePath(part+"/River.txt"));
        if (!file.open(QIODevice::WriteOnly) || file.write(part.toUtf8())!=2) return 175;
    }
    ui.property("reviewSource").callWithInstance(ui,{QUrl::fromLocalFile(split.path()).toString(),"parts"});
    if (!wait([&]{return manager->property("dialogVisible").toBool() &&
                         ui.property("job").property("parts").property("collisions").toInt()==1;})) return 176;
    capture("MigrateParts.png");
    const auto parts=ui.property("job").property("parts");
    observed.insert("export-parts",QJsonArray{parts.property("count").toInt(),parts.property("collisions").toInt(),
                                             parts.property("repeats").toInt()});
    ui.property("apply").callWithInstance(ui,{"migrate",0,QJSValue::NullValue});
    if (!wait([&]{return idle() && !manager->property("importing").toBool() &&
                        ui.property("job").isNull() && !manager->property("dialogVisible").toBool();})) return 177;
    original.close();
    const auto checkFolder=[&](int added,int changed) {
        ui.property("reviewSource").callWithInstance(ui,{QUrl::fromLocalFile(source.path()).toString(),"incoming"});
        return wait([&]{
            const auto status=ui.property("job").property("incoming");
            return manager->property("dialogVisible").toBool() && status.isObject() &&
                   status.property("added").toInt()==added && status.property("changed").toInt()==changed;
        });
    };
    const auto finishCopy=[&]{
        ui.property("apply").callWithInstance(ui,{"migrate",0,QJSValue::NullValue});
        return wait([&]{return idle() && !manager->property("importing").toBool() &&
                          ui.property("job").isNull() && !manager->property("dialogVisible").toBool();});
    };
    if (!checkFolder(1,0) || !finishCopy()) return 178;
    if (!original.open(QIODevice::WriteOnly) || original.write("new water")!=9) return 179;
    original.close();
    if (!checkFolder(0,1)) return 180;
    const auto change=ui.property("reviewIssue"), priorCopy=change.property("local");
    observed.insert("change-review",change.property("path").toString()=="River.txt" &&
        priorCopy.property("title").toString()=="River.txt" && priorCopy.property("bytes").toInt()==5 &&
        priorCopy.property("edited").isBool() && !priorCopy.property("edited").toBool());
    capture("MigrateChanges.png");
    if (!finishCopy() || !checkFolder(0,0)) return 181;
    const auto known=ui.property("job").property("incoming").property("unchanged").toInt();
    observed.insert("check-folder",QJsonArray{known,ui.property("job").property("count").toInt()});
    capture("MigrateCurrent.png");
    ui.property("copyAndWatch").callWithInstance(ui);
    const auto watched=[&]{return ui.property("watchedFolder");};
    if(!wait([&]{return idle() && !manager->property("dialogVisible").toBool() &&
                        watched().property("state").toString()=="current";})) return 182;
    const bool linked=watched().property("name").toString()==QFileInfo(source.path()).fileName();
    const auto openWatch=[&]{
        ui.property("openMigration").callWithInstance(ui);
        return wait([&]{return manager->property("dialogVisible").toBool() &&
                               manager->property("dialog").toString()=="Migrate";});
    };
    // Wait for pointer ownership to pass between the animated dialogs.
    // Screenshot capture must never be the synchronization mechanism.
    const auto readyDialog=[&]{return idle() && manager->property("dialogReady").toBool();};
    // Returning from a local check restores the receipt rows and resizes
    // the centered popup. Resolve pending layout before mapping pointer hits.
    const auto receiptClick=[&](const char *name){
        auto *control=manager->findChild<QQuickItem *>(QString::fromLatin1(name));
        for(auto *item=control;item;item=item->parentItem()) item->ensurePolished();
        return click(control);
    };
    if(!openWatch() || !wait(readyDialog)) return 183;
    capture("MigrateWatch.png");
    // The normal owner timer is left alone. This checks the actual consent
    // panel and revocation without ever using a real source or provider.
    const auto migrationButton=[&](const char *name){
        auto *item=manager->findChild<QQuickItem *>(QString::fromLatin1(name));
        return item && item->isVisible() && item->isEnabled() && QMetaObject::invokeMethod(item,"click");
    };
    const auto automatic=[&]{return watched().property("automatic").toBool();};
    const auto consent=[&]{
        auto *back=manager->findChild<QQuickItem *>("watchAutoBack");
        return back && back->isVisible() && back->hasActiveFocus();
    };
    const auto watchClosed=[&]{return idle() && !manager->property("dialogVisible").toBool();};
    if(automatic() || !migrationButton("watchAutoOffer") || !wait(consent)) return 208;
    capture("AutomaticCopies.png",35);
    if(!migrationButton("watchAutoBack") || automatic() || !migrationButton("watchAutoOffer") ||
       !wait(consent) || !migrationButton("watchAutoConfirm") ||
       !wait([&]{return watchClosed() && automatic();})) return 209;
    if(!openWatch() || !wait(readyDialog) || !migrationButton("watchAutoDisable") ||
       !wait([&]{return watchClosed() && !automatic();}) || !openWatch() || !wait(readyDialog)) return 210;
    qInfo() << "Watched folder consent, Back and revocation passed";
    // Temporarily detach the generated source. Failure must remain visible
    // alongside the previous successful review, even without a new receipt.
    const auto sourceStatus=[&]{return ui.property("sourceReviews").property(0);};
    const auto previousSuccess=sourceStatus().property("success").toNumber();
    QTemporaryDir offline;
    if(!offline.isValid() || !(previousSuccess>0)) return 201;
    const auto parked=offline.filePath("parked");
    if(!QDir().rename(source.path(),parked)) return 202;
    ui.property("action").callWithInstance(ui,{"Review changes"});
    const bool missed=wait([&]{return idle() && !manager->property("importing").toBool() &&
        !manager->property("dialogVisible").toBool() && sourceStatus().property("outcome").toString()=="failed";});
    if(!QDir().rename(parked,source.path()) || !missed) return 203;
    if(!openWatch() || !wait(readyDialog) || !receiptClick("sourceChecks") ||
       !manager->property("sourceChecksVisible").toBool() ||
       sourceStatus().property("success").toNumber()!=previousSuccess ||
       !manager->property("reviewWarning").toBool()) return 204;
    capture("MigrateSourceChecks.png",25);
    if(!receiptClick("sourceChecksBack") || manager->property("sourceChecksVisible").toBool()) return 205;
    if(!original.open(QIODevice::WriteOnly) || original.write("river again")!=11) return 184;
    original.close();
    ui.property("action").callWithInstance(ui,{"Review changes"});
    if(!wait([&]{return idle() && manager->property("dialogVisible").toBool() &&
                        ui.property("job").property("incoming").property("changed").toInt()==1;})) return 185;
    observed.insert("source-review",sourceStatus().property("outcome").toString()=="complete" &&
        !manager->property("reviewWarning").toBool());
    const auto changes=ui.property("job").property("count").toInt();
    if(!finishCopy() || !openWatch()) return 186;
    ui.property("action").callWithInstance(ui,{"Stop watching"});
    if(!wait([&]{return idle() && !manager->property("dialogVisible").toBool() &&
                        watched().isNull();})) return 187;
    if(!openWatch() || !wait(readyDialog)) return 188;
    capture("MigrateActivity.png",25);
    const auto receipt=[&]{return ui.property("activity").property("receipt");};
    if(!receiptClick("transferHistory")) return 189;
    if(!wait([&]{return readyDialog() && receipt().property("verifiedBytes").toInt()==11 &&
                        receipt().property("verified").toInt()==1;})) return 190;
    capture("MigrateReceipt.png",30);
    const auto check=[&]{return ui.property("copyCheck");};
    if(!receiptClick("checkCopies") ||
       !wait([&]{return readyDialog() && check().isObject();})) return 194;
    observed.insert("source-check",QJsonArray{check().property("objects").toInt(),
        check().property("verified").toInt(),check().property("verifiedBytes").toInt()});
    capture("MigrateLocalCopies.png",25);
    if(!receiptClick("checkCopies") ||
       !wait([&]{return readyDialog() && check().isNull();})) return 195;
    if(!receiptClick("olderTransfer") ||
       !wait([&]{return readyDialog() && receipt().property("unchanged").toInt()==1 &&
                        receipt().property("verified").toInt()==0;})) return 191;
    if(!receiptClick("newerTransfer") ||
       !wait([&]{return readyDialog() && receipt().property("verifiedBytes").toInt()==11;})) return 192;
    if(!receiptClick("dismissMigration") ||
       !wait([&]{return idle() && !manager->property("dialogVisible").toBool();}))return 193;
    observed.insert("transfer-history",true);
    if(!openWatch() || !wait(readyDialog) || !receiptClick("transferHistory") ||
       !wait([&]{return readyDialog() && receipt().property("verified").toInt()==1;}) ||
       !receiptClick("checkCopies") || !wait([&]{return readyDialog() && check().isObject();})) return 196;
    const auto detail=[&]{return ui.property("copyDetail");};
    if(!receiptClick("reviewCopies") ||
       !wait([&]{return readyDialog() && detail().property("state").toString()=="verified" &&
                        detail().property("total").toInt()==3;})) return 197;
    const auto firstCopy=detail().property("id").toString();
    if(!receiptClick("nextCheckedCopy") ||
       !wait([&]{return readyDialog() && detail().property("index").toInt()==1;})) return 198;
    const auto secondCopy=detail().property("id").toString();
    if(secondCopy==firstCopy || detail().property("title").toString()!="River.txt" ||
       detail().property("folder").toString().isEmpty()) return 199;
    capture("MigrateCopyItem.png",25);
    if(!receiptClick("showInLibrary") ||
       !wait([&]{return idle() && !manager->property("dialogVisible").toBool() &&
                        pane->property("currentId").toString()==secondCopy;})) return 200;
    capture("MigrateCopyLocation.png",25);
    observed.insert("checked-copy",true);
    observed.insert("watch-folder",QJsonArray{linked,changes,watched().isNull()});
#ifdef HOME_MIGRATE_CHECK
#include "../tests/MigrateConnectionCheck.inc"
#endif
    struct ExportPhoto { QString id; QString name; QByteArray bytes; };
    QList<ExportPhoto> exports;
    QJsonObject splitReceipt;
    if (QCoreApplication::arguments().contains("--check-transfer-resume")) {
#ifdef HOME_DEVICE
        if (!checkExportVolumes()) return 247;
        observed.insert("mounted-sources",true);
#endif
        // Use a new local source. Pause during copy, then again during replay.
        // The second pause must preserve the same durable checkpoint.
        QTemporaryDir resumeSource;
        if (!resumeSource.isValid()) return 234;
        for (int i=0;i<256;++i) {
            QFile f(resumeSource.filePath(QString::number(i)+".txt"));
            if (!f.open(QIODevice::WriteOnly) || f.write("sample")!=6) return 235;
        }
        ui.property("reviewSource").callWithInstance(ui,{QUrl::fromLocalFile(resumeSource.path()).toString(),"incoming"});
        const auto paused=[&]{return readyDialog() && !ui.property("importing").toBool() && ui.property("job").isObject();};
        if (!wait(paused) || ui.property("job").property("count").toInt()!=256) return 236;
        {
            // On emulated ARM the first 128 files can take over 30 seconds.
            // Only new, valid counts up to the requested pause may extend
            // that deadline. Keep the same 90-second ceiling as resume.
            int copied=0;
            QObject copying;
            QObject::connect(&files,&FileSession::progress,&copying,[&](int done,int total){
                if (done<=copied || done>total || done>128) return;
                copied=done;
                if (done==128) ui.property("pauseMigration").callWithInstance(ui);
            });
            ui.property("apply").callWithInstance(ui,{"migrate",0,QJSValue::NullValue});
            if (!wait(paused,"pause 256-file import at 128",&copied)) return 237;
        }
        const auto checkpoint=ui.property("job").property("completed").toInt();
        if (checkpoint<128 || checkpoint>=256) return 238;
        bool visible=false;
        QObject observer;
        QObject::connect(&files,&FileSession::rechecking,&observer,[&](int percent){
            if (visible || percent<20 || percent>=100) return;
            visible=manager->property("importing").toBool() &&
                manager->property("importStatus").toString()==QString("Rechecking copies  %1%").arg(percent);
            if (visible) ui.property("pauseMigration").callWithInstance(ui);
        });
        ui.property("apply").callWithInstance(ui,{"migrate",0,QJSValue::NullValue});
        if (!wait(paused,"pause copy verification") || !visible ||
            ui.property("job").property("completed").toInt()!=checkpoint) return 239;
        // Disconnect the reviewed directory after a real pause. A failed
        // retry and backing out of Stop must retain the very same checkpoint.
        const auto focused=[&](const char *name){
            auto *item=window->activeFocusItem();
            return item && item->objectName()==QString::fromLatin1(name) && item->isVisible();
        };
        const int verified=ui.property("job").property("verified").toInt();
        const auto unchanged=[&]{
            const auto job=ui.property("job");
            return paused() && job.property("started").toBool() &&
                job.property("completed").toInt()==checkpoint && job.property("verified").toInt()==verified;
        };
        const auto resumeFocus=[&]{return unchanged() && focused("confirmMigration");};
        const auto detached=offline.filePath("detached");
        if (verified<1 || !wait(resumeFocus) || !QDir().rename(resumeSource.path(),detached)) return 241;
        key(Qt::Key_Return);
        const bool missing=wait([&]{return resumeFocus() && !manager->property("notice").toString().isEmpty();});
        if (!missing) return 242;
        capture("MigrateMissing.png",25);
        // Read only the reviewed inventory, with the physical folder still
        // absent. Back and paging must preserve the failed attempt and Resume.
        const auto notice=manager->property("notice").toString();
        const auto showsRange=[&](int first){
            auto *label=manager->findChild<QQuickItem *>("remainingRange");
            return unchanged() && label && label->isVisible() &&
                label->property("text").toString().startsWith(QString::number(first)+"–") &&
                manager->property("notice").toString()==notice;
        };
        key(Qt::Key_Down);
        if (!wait([&]{return focused("showRemainingFiles");})) return 242;
        key(Qt::Key_Return);
        if (!wait([&]{return showsRange(1) && focused("laterFiles");})) return 242;
        capture("MigrateRemaining.png",25);
        key(Qt::Key_Return);
        if (!wait([&]{return showsRange(6);}) || !migrationButton("earlierFiles") ||
            !wait([&]{return showsRange(1);})) return 242;
        key(Qt::Key_Escape);
        if (!wait([&]{return unchanged() && focused("showRemainingFiles");}) ||
            !QDir().rename(detached,resumeSource.path())) return 242;
        observed.insert("remaining-files",true);
        key(Qt::Key_Escape);
        if (!wait([&]{return unchanged() && focused("returnToResume");})) return 243;
        capture("MigrateStop.png",25);
        key(Qt::Key_Escape);
        if (!wait(resumeFocus)) return 244;
        const auto transferClosed=[&]{
            return watchClosed() && !ui.property("importing").toBool() && ui.property("job").isNull();
        };
        const auto checkReceipt=[&](int copied,int remaining){
            ui.property("showTransfer").callWithInstance(ui,{0});
            if (!wait([&]{return readyDialog() && receipt().isObject();},"transfer receipt")) return false;
            if (receipt().property("verified").toInt()!=copied ||
                receipt().property("remaining").toInt()!=remaining ||
                receipt().property("stopped").toBool()!=(remaining>0)) return false;
            return migrationButton("dismissMigration") && wait(transferClosed,"close transfer receipt");
        };
        {
            // Rechecking 1..100 precedes the remaining verified file count.
            // Scope these signals to this one transfer, never a later import.
            int progress=0;
            QObject resumed;
            QObject::connect(&files,&FileSession::rechecking,&resumed,[&](int percent){
                if (percent>progress && percent<=100) progress=percent;
            });
            QObject::connect(&files,&FileSession::progress,&resumed,[&](int done,int total){
                // The inventory also includes folders. Compare against the
                // owner's total, not the number of files on the receipt.
                if (done>checkpoint && done<=total) progress=qMax(progress,100+done);
            });
            key(Qt::Key_Return);
            if (!wait(transferClosed,"resume 256 files",&progress)) return 240;
        }
        if (!checkReceipt(256,0)) return 240;
        observed.insert("resume-check",true);

        // A local storage failure should offer Resume on the remote without
        // prompting a connected owner to disconnect. No real provider calls.
        auto *reviewPopup=manager->findChild<QObject *>("migrationReview");
        if (!reviewPopup) return 240;
        const auto priorConnection=ui.property("oneDriveConnected");
        ui.setProperty("oneDriveConnected",true);
        ui.setProperty("notice","Free up space on this device, then choose Resume.");
        ui.setProperty("job",engine.toScriptValue(QVariantMap{
            {"started",true},{"needsSpace",true},{"count",2},{"bytes",1024},{"names",QStringList{}},
            {"incoming",QVariantMap{{"added",2},{"changed",0},{"unchanged",0},{"held",0}}},
            {"cloud",QVariantMap{{"provider","OneDrive"},{"review","fixture"}}},
            {"space",QVariantMap{{"available",100},{"required",2048}}}}));
        ui.property("openMigration").callWithInstance(ui);
        if (!wait([&]{return paused() && focused("confirmMigration") &&
            window->activeFocusItem()->property("text").toString()=="Resume";},"storage recovery focus")) return 240;
        ui.setProperty("job",QJSValue::NullValue);
        ui.setProperty("notice","");
        ui.setProperty("oneDriveConnected",priorConnection);
        if (!QMetaObject::invokeMethod(reviewPopup,"close") || !wait(transferClosed,"close storage recovery")) return 240;
        observed.insert("cloud-space-resume",true);

        // Inject only a disposable report and owner signals. Expiry does
        // not change the Files revision and may race a second page reply.
        const QVariantMap report{{"revision",manager->property("revision")},{"total",2},
            {"issue",QVariantMap{{"kind","pending"},{"path","Pending.txt"},{"index",0},{"total",2}}}};
        manager->setProperty("command","oneDriveExports");
        files.result(report);
        if (!wait([&]{return readyDialog() && ui.property("reviewIssue").property("path").toString()=="Pending.txt";}))
            return 252;
        manager->setProperty("busy",true);
        files.changed();
        if (!ui.property("exportReport").isNull() || !ui.property("reviewIssue").isNull()) return 252;
        const auto stale=engine.toScriptValue(QVariantMap{
            {"names",QStringList{"Pending.txt"}},{"cloud",QVariantMap{{"review","old"},{"issue",report["issue"]}}}});
        const auto locked=ui.property("incomingReview").callWithInstance(ui,{stale});
        if (locked.property("names").property("length").toInt()!=0 ||
            !locked.property("cloud").property("review").isNull() ||
            !locked.property("cloud").property("issue").isNull()) return 252;
        files.result(report);
        if (!ui.property("exportReport").isNull() || !wait(transferClosed)) return 252;
        observed.insert("pending-export-expiry",true);

        // Make the second downloaded original disappear after review. The
        // first file is deterministic, with no dependency on pause timing.
        QTemporaryDir partial;
        if (!partial.isValid()) return 245;
        for (const auto &name:QStringList{"A.txt","B.txt"}) {
            QFile file(partial.filePath(name));
            if (!file.open(QIODevice::WriteOnly) || file.write("sample")!=6) return 245;
        }
        ui.property("reviewSource").callWithInstance(ui,{QUrl::fromLocalFile(partial.path()).toString(),"icloud-drive"});
        if (!wait([&]{return paused() && ui.property("job").property("count").toInt()==2;}) ||
            !QFile::remove(partial.filePath("B.txt")) || !migrationButton("confirmMigration")) return 246;
        if (!wait([&]{return paused() && ui.property("job").property("verified").toInt()==1 &&
            focused("confirmMigration") && !manager->property("notice").toString().isEmpty();})) return 248;
        if (!migrationButton("showRemainingFiles") ||
            !wait([&]{return focused("remainingBack");}) || !migrationButton("remainingBack") ||
            !wait([&]{return focused("showRemainingFiles") &&
                ui.property("job").property("sourceHint").toString()=="B.txt";})) return 248;
        if (!migrationButton("dismissMigration") || !wait([&]{return focused("returnToResume");}) ||
            !migrationButton("stopMigration") || !wait(transferClosed) || !checkReceipt(1,1)) return 249;
        observed.insert("keep-completed",true);

        // The downloaded-folder path must work with AI off and without
        // account registrations, even when a connector is compiled in.
        struct LocalExport { const char *mode; const char *label; };
        const LocalExport downloads[]={
            {"drive-export","Google Drive export"}, {"takeout","Google Photos Takeout"},
            {"icloud-drive","iCloud Drive folder"}, {"icloud-photos","iCloud Photos folder"},
            {"dropbox-export","Dropbox folder"}, {"onedrive-export","OneDrive folder"}
        };
        const auto generatePhoto=[&](const QString &path) {
            QImage photo(96,64,QImage::Format_RGB32);
            photo.fill(QColor(42+20*exports.size(),112,92));
            return QDir().mkpath(QFileInfo(path).absolutePath()) && photo.save(path);
        };
        const auto rememberCopy=[&](const QString &path) {
            QFile original(path);
            if (!original.open(QIODevice::ReadOnly)) return false;
            ExportPhoto copy{{},QFileInfo(path).fileName(),original.readAll()};
            for (const auto &item : ui.property("rows").toVariant().toList()) {
                const auto row=item.toMap();
                if (row["title"].toString()!=copy.name) continue;
                if (!copy.id.isEmpty()) return false;
                copy.id=row["id"].toString();
            }
            if (copy.id.isEmpty() || copy.bytes.isEmpty()) return false;
            exports.append(copy);
            return true;
        };
        for (const auto &entry:downloads) {
            QTemporaryDir download;
            if (!download.isValid()) return 250;
            const auto mode=QString::fromLatin1(entry.mode);
            const auto path=download.filePath(mode+".png");
            if (!generatePhoto(path)) return 250;
            const auto scan=[&] {
                ui.property("reviewSource").callWithInstance(ui,{QUrl::fromLocalFile(download.path()).toString(),mode});
            };
            scan();
            if (!wait([&]{return paused() && ui.property("job").property("count").toInt()==1;}) ||
                ui.property("job").property("cloud").isObject() || !migrationButton("confirmMigration") ||
                !wait(transferClosed) || !rememberCopy(path)) return 250;
            scan();
            auto *confirm=manager->findChild<QQuickItem *>("confirmMigration");
            if (!confirm || !wait([&]{return paused() && focused("dismissMigration");}) ||
                !ui.property("job").property("previous").toBool() ||
                confirm->isVisible() ||
                !migrationButton("dismissMigration") || !wait(transferClosed) || !download.remove()) {
                qWarning()<<"Repeat scan failed"<<mode;
                return 250;
            }
            ui.property("showTransfer").callWithInstance(ui,{0});
            if (!wait([&]{return readyDialog() && receipt().isObject();}) ||
                receipt().property("source").toString()!=QString::fromLatin1(entry.label) ||
                receipt().property("verifiedBytes").toInt()!=exports.last().bytes.size() ||
                !migrationButton("dismissMigration") || !wait(transferClosed)) return 250;
        }
        observed.insert("offline-cloud-folders",true);
        // Missing photos and ambiguous metadata need different guidance.
        // Check the rendered review before and after adding the last part.
        QTemporaryDir partsDir;
        const auto addPartFile=[&](const QString &name,const QByteArray &bytes) {
            QFile file(partsDir.filePath(name));
            return QDir().mkpath(QFileInfo(file).absolutePath()) &&
                file.open(QIODevice::WriteOnly) && file.write(bytes)==bytes.size();
        };
        if (!partsDir.isValid() ||
            !addPartFile("01/river.jpg.json",R"({"title":"river.jpg","photoTakenTime":{"timestamp":"993600000"}})") ||
            !addPartFile("01/sky.jpg.json",R"({"title":"sky.jpg","photoTakenTime":{"timestamp":"123"}})") ||
            !addPartFile("01/pond.jpg.json",R"({"title":"pond.jpg","photoTakenTime":{"timestamp":["123"]}})") ||
            !addPartFile("01/sky.jpg","first") || !addPartFile("02/sky.jpg","second") ||
            !addPartFile("02/list.m3u","missing.flac\n")) return 250;
        const auto photoReview=[&](bool complete) {
            ui.property("reviewSource").callWithInstance(ui,{QUrl::fromLocalFile(partsDir.path()).toString(),"parts"});
            if (!wait([&]{return paused() && focused("confirmMigration");})) return false;
            auto *warning=manager->findChild<QQuickItem *>("photoMatchReview");
            auto *summary=manager->findChild<QQuickItem *>("importDetails");
            if (!warning || !warning->isVisible() || !summary || !summary->isVisible()) return false;
            const auto text=warning->property("text").toString();
            const auto details=summary->property("text").toString();
            if (!text.contains("1 metadata file has conflicting matches") || text.contains("river.jpg") ||
                !details.contains("1 unreadable metadata file kept") ||
                text.contains("no matching photo")==complete || text.contains("select the parent folder again")==complete ||
                details.contains("1 capture date")!=complete || !details.contains("1 unmatched playlist entry")) return false;
            if (complete) return migrationButton("confirmMigration") && wait(transferClosed);
            // On short displays the first control is below several warnings.
            auto *popup=manager->findChild<QObject *>("migrationReview");
            auto *scroll=popup ? popup->property("contentItem").value<QQuickItem *>() : nullptr;
            if (!scroll) return false;
            const auto height=scroll->height();
            scroll->setHeight(150);
            if (!QMetaObject::invokeMethod(popup,"focusReview")) return false;
            const auto offset=[&]{return scroll->property("contentY").toReal();};
            if (offset()<=0) return false;
            for (int step=0;step<12 && offset()>0;++step) {
                const auto prior=offset();
                key(Qt::Key_Up);
                if (offset()>=prior || prior-offset()>scroll->height() || focused("confirmMigration")) {
                    qWarning()<<"Cannot read the full import review by remote";
                    return false;
                }
            }
            if (offset()!=0) return false;
            key(Qt::Key_Return);
            if (!paused() || ui.property("job").property("started").toBool()) return false;
            for (int step=0;step<12 && !focused("confirmMigration");++step) key(Qt::Key_Down);
            if (!focused("confirmMigration") || !paused()) return false;
            scroll->setHeight(height);
            key(Qt::Key_Escape);
            return wait(transferClosed);
        };
        const auto river=partsDir.filePath("03/river.jpg");
        if (!photoReview(false) || !generatePhoto(river) || !photoReview(true) || !rememberCopy(river)) return 250;
        observed.insert("photo-review-retry",true);
        if (!partsDir.remove()) return 250;
        ui.property("showTransfer").callWithInstance(ui,{0});
        const auto receiptSummary=[&](bool expected) {
            auto *summary=manager->findChild<QQuickItem *>("transferSummary");
            if (!readyDialog() || !summary || !summary->isVisible() ||
                summary->property("text").toString().contains("skipped dates or links")!=expected) return false;
            const auto issues=receipt().property("metadataIssues");
            if (!expected) return receipt().property("source").toString()=="OneDrive folder" && issues.isUndefined();
            return receipt().property("source").toString()=="Split export" &&
                receipt().property("verified").toInt()==7 && issues.isObject() &&
                issues.property("missingPhotos").toInt()==0 && issues.property("ambiguousPhotos").toInt()==1 &&
                issues.property("unmatchedTracks").toInt()==1 && issues.property("unread").toInt()==1;
        };
        if (!wait([&]{return receiptSummary(true);})) return 250;
        splitReceipt=QJsonObject::fromVariantMap(receipt().toVariant().toMap());
        if (!migrationButton("olderTransfer") || !wait([&]{return receiptSummary(false);}) ||
            !migrationButton("newerTransfer") || !wait([&]{return receiptSummary(true);}) ||
            !migrationButton("dismissMigration") || !wait(transferClosed)) return 250;
        observed.insert("photo-receipt",true);
    }
#if defined(Q_OS_MACOS) || defined(Q_OS_LINUX)
    if (QCoreApplication::arguments().contains("--check-document-reader")) {
        // Go through Migrate and Files. Remove the source before opening
        // either page, then retire the reader and try its old token again.
        QTemporaryDir sourceFolder;
        const auto path=sourceFolder.filePath("Understory.pdf");
        if (!sourceFolder.isValid()) return 251;
        if (!DocumentCheck::write(path)) return 251;
        auto urls=engine.newArray(1);
        urls.setProperty(0,QUrl::fromLocalFile(path).toString());
        auto request=engine.newObject();
        request.setProperty("urls",urls);
        request.setProperty("folder",false);
        ui.property("apply").callWithInstance(ui,{"inspect",0,request});
        if (!wait([&]{return readyDialog() && ui.property("job").property("count").toInt()==1;}) ||
            !finishCopy() || !QFile::remove(path)) return 252;
        QString fileId;
        for (const auto &entry:ui.property("rows").toVariant().toList()) {
            auto row=entry.toMap();
            if (row["title"].toString()=="Understory.pdf") fileId=row["id"].toString();
        }
        if (fileId.isEmpty()) {qWarning()<<"Missing PDF in Files";return 252;}
        ui.property("openDestination").callWithInstance(ui,{fileId});
        QString token;
        if (!DocumentCheck::read(window,wait,key,capture,token)) {
            qWarning()<<"PDF remote check failed in Files";
            capture("DocumentError.png",1);
            return 253;
        }
        if (!wait([&]{return !pane->property("expanded").toBool();}) ||
            pane->property("currentId").toString()!=fileId || files.documentPage(token,1,1200)) return 255;
        observed.insert("document-remote",true);
        observed.insert("document-reader",true);
#include "../tests/TextReaderCheck.inc"
    }
    if (QCoreApplication::arguments().contains("--check-media-reader")) {
        QTemporaryDir sources;
        QStringList names;
        if (!MediaCheck::prepare(sources, names)) return 240;
        auto urls = engine.newArray(names.size());
        for (int i = 0; i < names.size(); ++i)
            urls.setProperty(i, QUrl::fromLocalFile(sources.filePath(names[i])).toString());
        auto request = engine.newObject();
        request.setProperty("urls", urls);
        request.setProperty("folder", false);
        ui.property("apply").callWithInstance(ui, {"inspect", 0, request});
        if (!wait([&] { return readyDialog() && ui.property("job").property("count").toInt() == names.size(); }) ||
            !finishCopy() || !sources.remove()) return 241;
        for (const auto &name : names) {
            QString id;
            for (const auto &item : ui.property("rows").toVariant().toList()) {
                const auto row = item.toMap();
                if (row["title"].toString() == name) id = row["id"].toString();
            }
            if (id.isEmpty()) return 242;
            ui.property("openDestination").callWithInstance(ui, {id});
            if (!MediaCheck::verify(window, name, wait) ||
                !wait([&] { return !pane->property("expanded").toBool() && idle(); }) ||
                pane->property("currentId").toString() != id) {
                qWarning() << "Offline Files reader failed for" << name;
                return 243;
            }
        }
        observed.insert("media-reader", QJsonArray::fromStringList(names));
#ifdef HOME_DEVICE
        // All source folders are gone. Discard the API process and both
        // pane models before looking up the imported originals by name.
        if (QCoreApplication::arguments().contains("--check-transfer-resume")) {
            QPointer<QObject> oldMap(atlas), oldPane(pane);
            QElapsedTimer restart;
            restart.start();
            const auto restartFailed=[&](const char *stage) {
                qWarning()<<"Reader restart failed at"<<stage<<restart.elapsed()<<"ms"
                          <<"originals"<<exports.size()<<"old map"<<bool(oldMap)<<"old pane"<<bool(oldPane)
                          <<"error"<<nav.error()<<"busy"<<nav.busy()<<"status"<<nav.page().value("status")
                          <<"shown"<<window->property("shownTab")<<"visibility"<<window->property("tabVisibility");
                return 244;
            };
            if (exports.size()!=7) return restartFailed("sample inventory");
            if (!files.interruptTestService(profile)) return restartFailed("interrupt");
            // waitForFinished delivers the disconnect synchronously. Retry
            // must start a new owner, never refresh the previous route.
            if (nav.error().isEmpty() || nav.busy()) return restartFailed("disconnect");
            nav.retry();
            // The ordinary wait calls its predicate only once navigation
            // is idle. Drain the retired loaders before pumping the new
            // owner's replies, even when its first hello takes a while.
            QCoreApplication::sendPostedEvents(nullptr,QEvent::DeferredDelete);
            if (!wait([&]{
                QCoreApplication::sendPostedEvents(nullptr,QEvent::DeferredDelete);
                return !oldMap && !oldPane && nav.page().value("status")=="ready";
            })) return restartFailed(nav.route().isEmpty() ? "owner handshake" :
                                     oldMap || oldPane ? "pane teardown" : "Home page");
            if (!settled(0)) return restartFailed("Home transition");
            qInfo()<<"Reader restart restored Home after"<<restart.elapsed()<<"ms";
            // Only the split export has a capture date in 2001. Find that
            // original without carrying the query into ordinary navigation.
            {
                const auto route=nav.route();
                const auto history=nav.count();
                if (!call("openMap",{true,"",true})) return 245;
                QPointer<QQuickItem> browser=window->findChild<QQuickItem *>("homeMap");
                if (!browser || !nav.privateAtlas() ||
                    !wait([&]{return revealed(browser)==1 && browser->property("available").toBool();})) return 245;
                auto *field=browser->findChild<QQuickItem *>("mapSearch");
                auto *filters=browser->findChild<QQuickItem *>("atlasFilters");
                auto *close=browser->findChild<QQuickItem *>("atlasClose");
                if (!field || !filters || !close || !filters->isVisible()) return 245;
                field->setProperty("text","2001");
                filters->forceActiveFocus(Qt::TabFocusReason);
                key(Qt::Key_Return);
                const auto choice=[&] {
                    auto *item=window->activeFocusItem();
                    return item && item->property("modelData").isValid();
                };
                if (!wait(choice)) return 245;
                for (int step=0;step<4 && choice() &&
                     window->activeFocusItem()->objectName()!="captureYearChoice";++step)
                    key(Qt::Key_Down);
                if (!choice() || window->activeFocusItem()->objectName()!="captureYearChoice") return 245;
                key(Qt::Key_Select);
                auto recovered=engine.newQObject(browser);
                if (!wait([&]{
                    const auto hits=recovered.property("hits");
                    return !filters->property("showing").toBool() &&
                        hits.property("query").toString()=="captured:2001" &&
                        hits.property("total").toInt()==1 &&
                        hits.property("items").property(0).property("id").toString()==exports.last().id &&
                        recovered.property("matchReason").toString()=="Captured";
                })) return 245;
                bool cleared=false;
                QObject observer;
                QObject::connect(&files,&FileSession::navigationReply,&observer,[&](const QJsonObject &packet) {
                    if (packet["result"].toObject()["cleared"].toBool()) cleared=true;
                });
                if (!QMetaObject::invokeMethod(close,"click") || !wait([&]{
                    QCoreApplication::sendPostedEvents(nullptr,QEvent::DeferredDelete);
                    return cleared && !browser && !nav.privateAtlas() && view.property("headerEnabled").toBool();
                }) || nav.route()!=route || nav.count()!=history) return 245;
                observed.insert("offline-capture-year",true);
            }
            for (const auto &copy : exports) {
                if (!call("openMap",{true})) return 245;
                auto *browser=window->findChild<QObject *>("homeMap");
                auto *field=browser?browser->findChild<QObject *>("mapSearch"):nullptr;
                if (!field || !wait([&]{return revealed(browser)==1 && browser->property("available").toBool();})) return 245;
                auto recovered=engine.newQObject(browser);
                field->setProperty("text",copy.name);
                // Search can also return OneDrive for Drive or a photo's sidecar.
                if (!wait([&]{return recovered.property("results").property("length").toInt()>0;})) return 245;
                const auto results=recovered.property("results");
                QJSValue match;
                for (int i=0;i<results.property("length").toInt();++i) {
                    const auto row=results.property(i);
                    if (row.property("title").toString()!=copy.name) continue;
                    if (match.isObject()) return 245;
                    match=row;
                }
                if (!match.isObject()) return 245;
                recovered.property("selectResult").callWithInstance(recovered,{match});
                if (!wait([&]{return browser->property("available").toBool() &&
                    browser->property("currentId").toString()==copy.id;})) return 246;
                recovered.property("openSelection").callWithInstance(recovered);
                if (!wait([&]{return nav.page().value("cruxId").toString()==copy.id &&
                    !view.property("mapOpen").toBool();}) || !settled(1) || !call("openDestination") ||
                    !MediaCheck::verify(window,copy.name,wait,copy.bytes)) return 247;
                auto *shelf=window->findChild<QObject *>("homeFiles");
                if (!shelf || !wait([&]{return !shelf->property("expanded").toBool() &&
                    shelf->property("currentId").toString()==copy.id;})) return 248;
                auto restored=engine.newQObject(shelf);
                restored.property("dismissed").callWithInstance(restored);
                if (!wait([&]{return !view.property("filesOpen").toBool();})) return 248;
            }
            observed.insert("offline-atlas-recovery",exports.size());
            // Rebind to the new controller. Each reader batch can add a
            // newer receipt, so follow the available history in Files.
            if (!call("openFiles",{""})) return 249;
            pane=window->findChild<QObject *>("homeFiles");
            manager=pane?pane->findChild<QObject *>("fileManager"):nullptr;
            if (!manager || !wait(idle)) return 249;
            ui=engine.newQObject(manager);
            int receipts=1;
            for (int i=0;i<receipts;++i) {
                ui.property("showTransfer").callWithInstance(ui,{i});
                if (!wait([&]{return readyDialog() && receipt().isObject() &&
                    ui.property("activity").property("index").toInt()==i;})) return 249;
                if (i==0) receipts=ui.property("activity").property("total").toInt();
                if (receipt().property("source").toString()=="Split export") break;
            }
            if (QJsonObject::fromVariantMap(receipt().toVariant().toMap())!=splitReceipt) return 249;
            QTemporaryDir reportDir;
            if (!reportDir.isValid()) return 249;
            QFile report(reportDir.filePath("summary.json"));
            auto request=engine.newObject();
            const auto activity=ui.property("activity");
            request.setProperty("index",activity.property("index"));
            request.setProperty("stamp",activity.property("stamp"));
            request.setProperty("url",QUrl::fromLocalFile(report.fileName()).toString());
            ui.property("apply").callWithInstance(ui,{"saveReceipt",0,request});
            if (!wait([&]{return readyDialog() && report.exists();}) || !report.open(QIODevice::ReadOnly)) return 249;
            const auto bytes=report.readAll();
            const QJsonObject expected{{"version",1},{"receipt",splitReceipt}};
            if (QJsonDocument::fromJson(bytes).object()!=expected || bytes.contains(".jpg") ||
                bytes.contains(".m3u") || bytes.contains(".flac") || bytes.contains("candidates") ||
                bytes.contains("origin") || !migrationButton("dismissMigration") || !wait(watchClosed)) return 249;
            observed.insert("offline-receipt-recovery",true);
            if (!checkImportRecovery(engine,window,nav,files,profile,wait,key)) return 250;
            observed.insert("interrupted-export-recovery",true);
        }
#endif
    }
#endif
    std::puts(QJsonDocument(observed).toJson(QJsonDocument::Compact).constData());
    return 0;
}
