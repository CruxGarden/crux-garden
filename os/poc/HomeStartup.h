#pragma once

#include "navigation/GardenNavigation.h"
#include <QCoreApplication>
#include <QDir>
#include <QElapsedTimer>
#include <QFile>
#include <QJsonArray>
#include <QJsonObject>
#include <QKeyEvent>
#include <QLibraryInfo>
#include <QPluginLoader>
#include <QQuickItem>
#include <QQuickWindow>
#include <QThread>
#include <QTimer>
#include <cstdio>
#include <memory>

// The forest can render even when the local owner has failed to start.
// Wait for a page accepted by QML, then for a swap from that window.
class HomeStartup final : public QObject {
    QFile marker;
    std::unique_ptr<QObject> pendingFrame;
    QTimer retryMarker;
    bool published = false;

    void withdraw() {
        retryMarker.stop();
        pendingFrame.reset(); // also cancels a swap queued on the GUI thread
        if (published && !marker.remove())
            qWarning() << "Could not withdraw Home readiness" << marker.errorString();
        published = false;
    }

public:
    bool waitingForDirectory() const { return retryMarker.isActive(); }

    HomeStartup(const QString &directory, QQuickWindow *window, GardenNavigation &nav,
                FileSession &session)
        : marker(directory + "/ready-" + QString::number(QCoreApplication::applicationPid())) {
        // A restarted console can reuse an earlier process number in this boot.
        if (marker.exists()) marker.remove();
        connect(&session, &FileSession::failed, this, &HomeStartup::withdraw);
        const auto awaitFrame = [this, window, &nav] {
            if (published || pendingFrame || !nav.error().isEmpty() ||
                nav.page().value("status").toString() != "ready") return;
            pendingFrame = std::make_unique<QObject>();
            connect(window, &QQuickWindow::frameSwapped, pendingFrame.get(), [this, &nav] {
                if (!nav.error().isEmpty() || nav.page().value("status")!="ready") {
                    retryMarker.start();
                    return;
                }
                if (!marker.open(QIODevice::WriteOnly | QIODevice::NewOnly)) {
                    qWarning() << "Could not record Home readiness, retrying" << marker.errorString();
                    retryMarker.start();
                    return;
                }
                marker.close();
                published = true;
            }, Qt::ConnectionType(Qt::SingleShotConnection | Qt::QueuedConnection));
            window->update();
        };
        // tmpfiles owns the directory. If it is late, require another live
        // page and frame. Losing the service cancels the pending attempt.
        retryMarker.setSingleShot(true);
        retryMarker.setInterval(2000);
        connect(&retryMarker,&QTimer::timeout,this,[this,awaitFrame] {
            pendingFrame.reset();
            awaitFrame();
        });
        connect(&nav, &QAbstractItemModel::modelReset, this, awaitFrame);
        awaitFrame(); // QML can accept the first page while loading the scene.
    }
    ~HomeStartup() override { withdraw(); }
};

// Offscreen rendering bypasses the plugin that opens the first window on
// the TV. Resolve its dependencies without starting a compositor or display.
static bool checkDisplayPlugin(const QString &key) {
    const QDir plugins(QLibraryInfo::path(QLibraryInfo::PluginsPath) + "/platforms");
    for (const auto &file : plugins.entryInfoList(QDir::Files)) {
        QPluginLoader loader(file.absoluteFilePath());
        const auto keys = loader.metaData().value("MetaData").toObject().value("Keys").toArray();
        if (!keys.contains(key)) continue;
        loader.setLoadHints(QLibrary::ResolveAllSymbolsHint | QLibrary::PreventUnloadHint);
        if (loader.load()) return true;
        qWarning() << "Cannot load display plugin" << key << loader.errorString();
    }
    qCritical() << "No usable Qt display plugin for" << key;
    return false;
}

static int checkHomeStartup(const QTemporaryDir &profile, HomeStartup &startup, QQuickWindow *window,
                            GardenNavigation &nav, FileSession &session, const QString &noteId) {
#if defined(Q_OS_LINUX)
    if (!checkDisplayPlugin(QStringLiteral("wayland"))) return 53;
#elif defined(Q_OS_MACOS)
    if (!checkDisplayPlugin(QStringLiteral("cocoa"))) return 53;
#endif
    const auto marker = profile.filePath("run/ready-" + QString::number(QCoreApplication::applicationPid()));
    const auto wait = [](auto condition) {
        QElapsedTimer deadline;
        deadline.start();
        while (deadline.elapsed()<30000) {
            QCoreApplication::processEvents();
            if (condition()) return true;
            QThread::msleep(5);
        }
        return false;
    };
    auto *retry = window->findChild<QQuickItem *>("homeRetry");
    if (!retry || QFile::exists(marker) || noteId.isEmpty()) return 49;
    window->show();
    window->requestActivate();
    const auto disconnected = [&] {
        if (!wait([&]{ return window->isActive() && !nav.error().isEmpty() &&
                              retry->isVisible() && retry->property("text").toString().contains("Retry"); })) {
            qWarning() << "Missing Retry after service failure";
            return false;
        }
        // Even a fully painted recovery screen must not approve an update.
        QObject frame;
        bool painted = false;
        QObject::connect(window,&QQuickWindow::frameSwapped,&frame,[&]{ painted=true; },Qt::QueuedConnection);
        window->update();
        return wait([&]{ return painted; }) && !QFile::exists(marker);
    };
    const auto press = [&](int key) {
        for (auto type : {QEvent::KeyPress,QEvent::KeyRelease}) {
            QKeyEvent event(type,key,Qt::NoModifier);
            QCoreApplication::sendEvent(window,&event);
        }
    };
    const auto recover = [&](int key, int id, bool lateDirectory=false) {
        QElapsedTimer elapsed;
        elapsed.start();
        int resets=0, repliesReceived=0;
        QObject attempts;
        QObject::connect(&nav,&GardenNavigation::resettingSession,&attempts,[&]{ ++resets; });
        QObject::connect(&session,&FileSession::navigationReply,&attempts,[&](const QJsonObject &p) {
            if (p.value("event")=="ready") ++repliesReceived;
        });
        press(key);
        if (!nav.error().isEmpty() || !nav.busy()) return false;
        // Advance the deadline before Qt can deliver the actual child reply.
        // A slow owner may already be writing. Repeated Retry must wait for
        // that same reply without resetting the panes or sending another hello.
        for (int i=0; i<2; ++i) {
            nav.requestTimedOut();
            if (!retry->isVisible() || nav.error().isEmpty() || QFile::exists(marker)) return false;
            press(key);
            if (!nav.error().isEmpty() || !nav.busy()) return false;
        }
        if (lateDirectory) {
            if (!wait([&]{return startup.waitingForDirectory();}) || QFile::exists(marker) ||
                nav.page().value("status")!="ready" || !nav.error().isEmpty() ||
                !QDir(profile.path()).mkdir("run")) return false;
        }
        // On the final restart leave the opening notice up, even on fast
        // builders. The original reply must recover without another Retry.
        if (!lateDirectory) {
            nav.requestTimedOut();
            if (!nav.openingDelayed() || !retry->isVisible() || QFile::exists(marker)) return false;
        }
        const auto terminalError = [&] { return !nav.error().isEmpty() && !nav.openingDelayed(); };
        if (terminalError() || !wait([&]{return QFile::exists(marker) || terminalError();}) ||
            !nav.error().isEmpty() || nav.page().value("status")!="ready") {
            qWarning() << "Retry did not reopen Home" << key << elapsed.elapsed() << "ms"
                       << "error" << nav.error() << "resets" << resets << "replies" << repliesReceived;
            return false;
        }
        bool saved=false, disabled=false;
        QObject replies;
        QObject::connect(&session,&FileSession::result,&replies,[&](const QVariantMap &result) {
            for (const auto &row : result.value("rows").toList()) {
                const auto note=row.toMap();
                if (note.value("id")==noteId && note.value("title")=="Light" &&
                    note.value("description")=="Forest") saved=true;
            }
        });
        QObject::connect(&session,&FileSession::chatReply,&replies,[&](const QVariantMap &result) {
            if (result.value("id").toInt()==id && result.value("done").toBool() &&
                result.value("error")=="AI is off for this session.") disabled=true;
        });
        if (!session.start() || !session.chat({{"op","history"},{"id",id}}) ||
            !wait([&]{return saved && disabled;})) {
            qWarning() << "Recovery missing saved note or AI Off" << saved << disabled;
            return false;
        }
        if (resets!=1 || repliesReceived!=1) {
            qWarning() << "Startup repeated the handshake" << resets << repliesReceived;
            return false;
        }
        return QFile::exists(marker) && nav.error().isEmpty();
    };
    if (!disconnected() || !nav.page().isEmpty() ||
        !QFile::rename(profile.filePath("withheld.version"),profile.filePath("files.version")) ||
        !recover(Qt::Key_Select,9101,true)) return 50;
    if (!session.interruptTestService(profile) || !disconnected() ||
        !QDir(profile.path()).rmdir("run")) return 51;
    // Lose the next service after its page was painted, while the directory
    // is still absent. A delayed callback cannot confirm the stopped owner.
    press(Qt::Key_Return);
    if (!wait([&]{return startup.waitingForDirectory();}) ||
        !session.interruptTestService(profile) || startup.waitingForDirectory() ||
        !disconnected() || !QDir(profile.path()).mkdir("run")) return 54;
    QElapsedTimer grace;
    grace.start();
    if (!wait([&]{return QFile::exists(marker) || grace.elapsed()>=2500;}) ||
        QFile::exists(marker)) {
        qWarning() << "Stopped service published readiness during the grace period";
        return 52;
    }
    if (!recover(Qt::Key_Return,9102)) {
        qWarning() << "Final startup recovery failed" << nav.error() << "busy" << nav.busy();
        return 52;
    }
    qInfo() << "Home recovered a saved note with AI off before and after first display";
    std::puts("home-startup-recovery-v3");
    return 0;
}
