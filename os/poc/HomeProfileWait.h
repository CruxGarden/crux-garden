#pragma once

#include <QCoreApplication>
#include <QFile>
#include <QQuickWindow>
#include <QTimer>

// A painted, working profile picker can defer an unattended update check.
// It can never confirm an update. HomeStartup owns the separate ready marker
// after an unlocked owner has supplied a page and that page has been drawn.
class HomeProfileWait final : public QObject {
    QFile marker;
    QTimer retry;
    bool published = false;

public:
    explicit HomeProfileWait(const QString &directory)
        : marker(directory + "/locked-" + QString::number(QCoreApplication::applicationPid())) {
        const auto ready = directory + "/ready-" + QString::number(QCoreApplication::applicationPid());
        // A console restart can reuse an earlier PID. Retire both signals
        // even if this launch failed to open the profile index.
        QFile::remove(ready);
        marker.remove();
    }

    void awaitingInput(QQuickWindow *window) {
        retry.setInterval(2000);
        connect(&retry, &QTimer::timeout, window, &QQuickWindow::update);
        connect(window, &QQuickWindow::frameSwapped, this, [this, window] {
            if (published || !window->isVisible()) return;
            if (!marker.open(QIODevice::WriteOnly | QIODevice::NewOnly)) return;
            marker.close();
            published = true;
            retry.stop();
        }, Qt::QueuedConnection);
        retry.start(); // tmpfiles may be late, then require another frame
    }

    ~HomeProfileWait() override {
        if (published) marker.remove();
    }
};
