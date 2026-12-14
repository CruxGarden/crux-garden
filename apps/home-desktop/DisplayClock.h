#pragma once

#include <QElapsedTimer>
#include <QQuickWindow>
#include <QVariant>
#include <algorithm>

// FrameAnimation can advance at ~62 Hz while Qt swaps at 120 Hz. Drive
// tick() once before scene sync on the GUI thread, independent of refresh
// rate. Only live scenes opt in. Fixed-step captures own their clock.
inline void followDisplay(QQuickWindow *window) {
    if (!window->setProperty("displayClock", true)) return;
    QObject::connect(window, &QQuickWindow::afterAnimating, window,
                     [window, timer = QElapsedTimer{}, step = 0.]() mutable {
        if (!window->isExposed() || window->visibility() == QWindow::Minimized ||
            window->property("clockPaused").toBool()) {
            timer.invalidate();
            step = 0;
            return;
        }
        if (timer.isValid()) {
            // Smooth short/long callback pairs and bound the first step
            // after a pause. Avoid assuming a 60 or 120 Hz panel.
            const double elapsed = std::min(0.05, timer.nsecsElapsed() * 1.e-9);
            timer.start();
            step += .25 * (elapsed - step);
            QMetaObject::invokeMethod(window, "tick", Q_ARG(QVariant, QVariant(step)));
        } else {
            timer.start();
        }
        window->requestUpdate();
    });
    window->requestUpdate();
}
