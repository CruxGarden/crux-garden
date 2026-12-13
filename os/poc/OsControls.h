#pragma once

#include <QElapsedTimer>
#include <QFile>
#include <QOpenGLContext>
#include <QOpenGLFunctions>
#include <QProcess>
#include <QQuickWindow>
#include <QScreen>
#include <algorithm>
#include <atomic>
#include <vector>

// The UI reads one snapshot per interval. All individual swaps are timed
// on the emitting thread, independently of the GUI event queue.
class OsControls final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString renderer READ renderer NOTIFY rendererChanged)
    Q_PROPERTY(QString timing READ timing NOTIFY timingChanged)
    Q_PROPERTY(QString powerError READ powerError NOTIFY powerErrorChanged)

    QString gpu = QStringLiteral("Identifying renderer…");
    QString summary;
    QString error;
    QProcess power;
    std::atomic_uint epoch{0};

public:
    QString renderer() const { return gpu; }
    QString timing() const { return summary; }
    QString powerError() const { return error; }

    void attach(QQuickWindow *window) {
        if (qEnvironmentVariable("CRUX_OS_SESSION") == "1") {
            connect(window, &QQuickWindow::frameSwapped, this, [] {
                QFile ready("/run/crux-os/ready");
                if (!ready.open(QIODevice::WriteOnly))
                    qWarning() << "Could not record first frame" << ready.errorString();
            }, Qt::ConnectionType(Qt::SingleShotConnection | Qt::QueuedConnection));
        }
        connect(window, &QQuickWindow::beforeRendering, this, [this] {
            auto *ctx = QOpenGLContext::currentContext();
            if (!ctx) return;
            auto *name = ctx->functions()->glGetString(GL_RENDERER);
            if (!name) return;
            const auto text = QString::fromUtf8(reinterpret_cast<const char *>(name));
            QMetaObject::invokeMethod(this, [this, text] {
                gpu = text;
                emit rendererChanged();
            }, Qt::QueuedConnection);
        }, Qt::ConnectionType(Qt::SingleShotConnection | Qt::DirectConnection));

        connect(window, &QQuickWindow::frameSwapped, this,
                [this, last = 0u, clock = QElapsedTimer{}, elapsed = qint64(0),
                 intervals = std::vector<qint64>{}]() mutable {
            const auto id = epoch.load();
            if (!(id & 1u)) return;
            if (last != id) {
                last = id;
                intervals.clear();
                elapsed = 0;
                clock.start();
                return;
            }
            const auto ns = clock.nsecsElapsed();
            clock.start();
            intervals.push_back(ns);
            elapsed += ns;
            if (elapsed < 2000000000LL) return;
            auto p95 = intervals.begin() + (intervals.size() * 95 - 1) / 100;
            std::nth_element(intervals.begin(), p95, intervals.end());
            const double rate = 1e9 * intervals.size() / elapsed;
            const double tail = *p95 / 1e6;
            intervals.clear();
            elapsed = 0;
            QMetaObject::invokeMethod(this, [this, id, rate, tail] {
                if (id != epoch.load()) return;
                summary = QStringLiteral("%1 FPS    ·    p95 %2 ms")
                    .arg(rate, 0, 'f', 1).arg(tail, 0, 'f', 1);
                emit timingChanged();
            }, Qt::QueuedConnection);
        }, Qt::DirectConnection);

        connect(&power, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
            if (code || status != QProcess::NormalExit) powerFailed();
        });
        connect(&power, &QProcess::errorOccurred, this, [this] { powerFailed(); });
    }

    Q_INVOKABLE void measure(bool active) {
        if (bool(epoch.load() & 1u) == active) return;
        ++epoch;
        summary = QStringLiteral("Measuring…");
        emit timingChanged();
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
    void rendererChanged();
    void timingChanged();
    void powerErrorChanged();

private:
    void powerFailed() {
        error = QStringLiteral("Power request failed. Use the administrator console.");
        emit powerErrorChanged();
    }
};
