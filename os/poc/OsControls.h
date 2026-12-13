#pragma once

#include "FrameStats.h"
#include <QFile>
#include <QProcess>

class OsControls final : public FrameStats {
    Q_OBJECT
    Q_PROPERTY(QString powerError READ powerError NOTIFY powerErrorChanged)

    QString error;
    QProcess power;

public:
    QString powerError() const { return error; }

    void attach(QQuickWindow *window) {
        if (qEnvironmentVariable("CRUX_OS_SESSION") == "1") {
            connect(window, &QQuickWindow::frameSwapped, this, [] {
                QFile ready("/run/crux-os/ready");
                if (!ready.open(QIODevice::WriteOnly))
                    qWarning() << "Could not record first frame" << ready.errorString();
            }, Qt::ConnectionType(Qt::SingleShotConnection | Qt::QueuedConnection));
        }
        FrameStats::attach(window);
        connect(&power, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
            if (code || status != QProcess::NormalExit) powerFailed();
        });
        connect(&power, &QProcess::errorOccurred, this, [this] { powerFailed(); });
    }

    Q_INVOKABLE void requestPower(bool restart) {
        if (power.state() != QProcess::NotRunning ||
            qEnvironmentVariable("CRUX_OS_SESSION") != QStringLiteral("1")) {
            powerFailed();
            return;
        }
        error.clear();
        emit powerErrorChanged();
        // Use the active seat's normal logind permissions. No shell or elevation.
        power.start("/usr/bin/systemctl", {"--no-ask-password", restart ? "reboot" : "poweroff"});
    }

signals:
    void powerErrorChanged();

private:
    void powerFailed() {
        error = QStringLiteral("Power request failed. Use the administrator console.");
        emit powerErrorChanged();
    }
};
