#pragma once

#include <QElapsedTimer>
#include <QOpenGLContext>
#include <QOpenGLFunctions>
#include <QQuickWindow>
#include <algorithm>
#include <atomic>
#include <vector>

// The UI reads one snapshot per interval. All individual swaps are timed
// on the emitting thread, independently of the GUI event queue.
class FrameStats : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString renderer READ renderer NOTIFY rendererChanged)
    Q_PROPERTY(QString timing READ timing NOTIFY timingChanged)

    QString gpu = QStringLiteral("Identifying renderer…");
    QString summary;
    std::atomic_uint epoch{0};

public:
    QString renderer() const { return gpu; }
    QString timing() const { return summary; }

    void attach(QQuickWindow *window) {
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
#ifdef Q_OS_WASM
            // F8 selects the same sampling window as the overlay.
            QByteArray trace("swap_us");
            for (auto interval : intervals) trace += ' ' + QByteArray::number(interval / 1000);
            qInfo().noquote() << trace;
#endif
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

    }

    Q_INVOKABLE void measure(bool active) {
        if (bool(epoch.load() & 1u) == active) return;
        ++epoch;
        summary = QStringLiteral("Measuring…");
        emit timingChanged();
    }

signals:
    void rendererChanged();
    void timingChanged();
};
