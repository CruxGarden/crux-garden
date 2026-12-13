#pragma once

#include <QKeyEvent>
#include <QQuickWindow>

// This filter belongs to the study window only. A wake gesture must never
// reach a control that was invisible when the person initiated it.
class GardenActivity final : public QObject {
    QQuickWindow *view;
    int wakeKey = Qt::Key_unknown;
    bool wakeTouch = false;

public:
    explicit GardenActivity(QQuickWindow *window) : QObject(window), view(window) {
        view->installEventFilter(this);
    }

    bool eventFilter(QObject *, QEvent *event) override {
        const auto type = event->type();
        const bool demo = view->property("showingDemo").toBool();
        if (demo) {
            // The key which launched the tour may still be held. Pointer
            // drift on a shared screen should not stop the presentation.
            if (type == QEvent::MouseMove || type == QEvent::MouseButtonRelease ||
                type == QEvent::KeyRelease) return false;
            if (type == QEvent::ShortcutOverride || type == QEvent::KeyPress) {
                auto *key = static_cast<QKeyEvent *>(event);
                if (key->key() == Qt::Key_F8 || key->key() == Qt::Key_F11) return false;
                if (key->isAutoRepeat()) return true;
            }
        }
        const bool sleeping = demo || view->property("exploring").toBool();
        switch (type) {
        case QEvent::ShortcutOverride:
        case QEvent::KeyPress:
        case QEvent::KeyRelease: {
            auto *key = static_cast<QKeyEvent *>(event);
            bool held = wakeKey != Qt::Key_unknown && key->key() == wakeKey;
            if (type == QEvent::ShortcutOverride) {
                // Override before QML's Return / Space shortcuts can engage Gyro.
                if (!sleeping && !held) return false;
                event->accept();
                return true;
            }
            if (held) {
                if (type == QEvent::KeyRelease && !key->isAutoRepeat())
                    wakeKey = Qt::Key_unknown;
                return true;
            }
            if (sleeping && type == QEvent::KeyPress) wakeKey = key->key();
            break;
        }
        case QEvent::TouchBegin:
            wakeTouch = sleeping;
            break;
        case QEvent::TouchUpdate:
        case QEvent::TouchEnd:
        case QEvent::TouchCancel:
            if (wakeTouch) {
                wakeTouch = type == QEvent::TouchUpdate;
                event->accept();
                return true;
            }
            break;
        case QEvent::MouseButtonPress:
        case QEvent::MouseButtonRelease:
        case QEvent::MouseButtonDblClick:
        case QEvent::Wheel:
            // A click can deliver a pointer move first, which already woke
            // the scene. Never hit a control while it is still sliding in.
            if (view->property("returning").toBool()) {
                event->accept();
                return true;
            }
            break;
        case QEvent::MouseMove:
            break;
        case QEvent::WindowDeactivate:
            wakeKey = Qt::Key_unknown;
            wakeTouch = false;
            return false;
        default:
            return false;
        }
        QMetaObject::invokeMethod(view, "activity");
        if (sleeping) event->accept();
        return sleeping;
    }
};
