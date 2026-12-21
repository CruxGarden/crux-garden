#pragma once

#include "navigation/GardenNavigation.h"
#include <QCoreApplication>
#include <QDir>
#include <QElapsedTimer>
#include <QFile>
#include <QJsonArray>
#include <QJsonObject>
#include <QLibraryInfo>
#include <QPluginLoader>
#include <QQuickWindow>
#include <QThread>
#include <cstdio>
#include <memory>

// The forest can render even when the local owner has failed to start.
// Wait for a page accepted by QML, then for a swap from that window.
class HomeStartup final : public QObject {
    QFile marker;
    std::unique_ptr<QObject> pendingFrame;
    bool published = false;

    void withdraw() {
        pendingFrame.reset(); // also cancels a swap queued on the GUI thread
        if (published && !marker.remove())
            qWarning() << "Could not withdraw Home readiness" << marker.errorString();
        published = false;
    }

public:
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
            connect(window, &QQuickWindow::frameSwapped, pendingFrame.get(), [this] {
                if (!marker.open(QIODevice::WriteOnly | QIODevice::NewOnly)) {
                    qWarning() << "Could not record Home readiness" << marker.errorString();
                    return;
                }
                marker.close();
                published = true;
            }, Qt::ConnectionType(Qt::SingleShotConnection | Qt::QueuedConnection));
            window->update();
        };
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

static int checkHomeStartup(const QTemporaryDir &profile, QQuickWindow *window,
                            GardenNavigation &nav, FileSession &session) {
#if defined(Q_OS_LINUX)
    if (!checkDisplayPlugin(QStringLiteral("wayland"))) return 53;
#elif defined(Q_OS_MACOS)
    if (!checkDisplayPlugin(QStringLiteral("cocoa"))) return 53;
#endif
    const auto marker = profile.filePath("ready-" + QString::number(QCoreApplication::applicationPid()));
    const auto ready = [&] {
        QElapsedTimer deadline;
        deadline.start();
        while (!QFile::exists(marker) && deadline.elapsed()<30000 && nav.error().isEmpty()) {
            QCoreApplication::processEvents();
            QThread::msleep(5);
        }
        return QFile::exists(marker) && nav.page().value("status")=="ready" && nav.error().isEmpty();
    };
    if (QFile::exists(marker)) return 49;
    window->show();
    if (!ready()) return 50;
    if (!session.interruptTestService(profile) || QFile::exists(marker)) return 51;
    nav.retry();
    if (!ready()) return 52;
    qInfo() << "Home startup, service loss and recovery verified";
    std::puts("home-startup-recovery-v1");
    return 0;
}
