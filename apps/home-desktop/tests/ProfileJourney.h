#pragma once
#include <QElapsedTimer>
#include <QQmlExpression>
#include <QTemporaryDir>
#include <QThread>

// This probe runs against a new directory only. Drive the same picker and
// service as a regular launch, including the private pipe and profile ticket.
static bool exercisePicker(ProfileGate &profiles, const QTemporaryDir &scratch) {
    if (!scratch.isValid() || !QDir(scratch.path()).isEmpty()) return false;
    QTimer::singleShot(0,&profiles,[] {
        for (auto *window:QGuiApplication::topLevelWindows()) {
            auto *field=window->findChild<QObject *>("profileName");
            if (!field) continue;
            auto *pin=window->findChild<QObject *>("profilePin");
            auto *repeat=window->findChild<QObject *>("profileRepeat");
            if (pin && repeat) {
                field->setProperty("text","River");
                pin->setProperty("text","265107");
                repeat->setProperty("text",pin->property("text"));
                QMetaObject::invokeMethod(window,"submit");
            }
            if (!window->property("warning").toString().isEmpty()) window->close();
        }
    });
    QTimer timeout;
    QObject::connect(&timeout,&QTimer::timeout,&profiles,[]{
        for (auto *window:QGuiApplication::topLevelWindows()) window->close();
    });
    timeout.start(15000);
    return profiles.unlock(scratch.path()) && profiles.name()=="River" &&
        profiles.directory()==scratch.filePath("Home-v1");
}

static int checkProfileJourney(QQuickWindow *window, QQmlContext *context) {
    const auto evaluate=[&](const QString &script) {
        QQmlExpression expression(context,window,script);
        const auto result=expression.evaluate();
        if (expression.hasError()) qWarning()<<expression.error();
        return result.toBool();
    };
    const auto wait=[&](const QString &script) {
        QElapsedTimer limit;
        limit.start();
        do {
            QCoreApplication::processEvents(QEventLoop::AllEvents,25);
            if (evaluate(script)) return true;
            QThread::msleep(12);
        } while (limit.elapsed()<6500);
        qWarning()<<"Profile check timed out"<<script<<window->size()
                  <<window->property("mapOpen")<<window->property("linked");
        evaluate("console.log('Workspace',workspace.width,conversations.width,conversations.expanded,conversations.active);true");
        return false;
    };
    const auto capture=[&](const QString &name) {
        if (!QCoreApplication::arguments().contains("--screenshots")) return;
        QElapsedTimer elapsed;
        elapsed.start();
        while (elapsed.elapsed()<1100) { QCoreApplication::processEvents(QEventLoop::AllEvents,20); QThread::msleep(12); }
        window->grabWindow().save(name);
    };
    window->resize(1360,810);
    window->show();
    if (!wait("welcomeReady && conversations.active && Number.isFinite(homeY) && Number.isFinite(homeScale) && Number.isFinite(side)")) return 151;
    if (!evaluate("conversations.open(); true") ||
        !wait("conversations.roster.me?.name==='River' && workspace.width<1050")) return 152;
    capture("Home-Conversations.png");
    if (!evaluate("conversations.go('chat','home','Home'); true") ||
        !wait("!conversations.pending && !conversations.warning")) return 153;
    auto *input=window->findChild<QObject *>("conversationInput");
    if (!input || !input->setProperty("text","Set a timer")) return 154;
    if (!evaluate("conversations.send(); true") ||
        !wait("conversations.messages[0]?.text==='Set a timer' && !conversations.sending")) return 155;
    if (!evaluate("openLibrary(); true") ||
        !wait("mapOpen && conversations.expanded && conversations.messages.length===1")) return 156;
    if (!wait("workspace.fitsAtlas && conversations.place==='Library'")) return 159;
    capture("Library-Conversations.png");
    auto *map=window->findChild<QQuickItem *>("homeMap");
    auto *tab=map ? map->findChild<QQuickItem *>("atlasConversations") : nullptr;
    if (!tab || !tab->isVisible() || !QMetaObject::invokeMethod(tab,"click") ||
        !wait("conversations.scopeTitle==='Library' && conversations.mode==='inbox' && !conversations.pending"))
        { qWarning()<<"Atlas conversation control unavailable"<<map<<tab; return 160; }
    if (!evaluate("conversations.start('home','Home'); true") ||
        !wait("!conversations.pending && !conversations.warning && conversations.messages.length===0"))
        return 161;
    if (!input->setProperty("text","Which book should we read next?") ||
        !evaluate("conversations.send(); true") ||
        !wait("conversations.messages.length===1 && conversations.messages[0].text==='Which book should we read next?'"))
        return 162;
    capture("Atlas-Scoped.png");
    window->resize(390,760);
    if (!wait("conversations.covering && workspace.width===390")) return 157;
    capture("Compact-Conversations.png");
    if (!evaluate("conversations.close(); true") ||
        !wait("mapOpen && workspace.enabled && !conversations.expanded")) return 158;
    qInfo("Profile creation, Home chat, Library navigation and narrow return passed with AI off");
    std::puts("{\"profile-conversations\":true}");
    return 0;
}
