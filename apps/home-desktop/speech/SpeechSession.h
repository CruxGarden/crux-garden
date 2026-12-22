#pragma once

#include <QGuiApplication>
#include <QPointer>
#include <QKeyEvent>
#include <QTimer>
#include <functional>

// Short, user-initiated capture. The only output is a proposed transcript.
// Never forward this to the chat service, history or a device automatically.
class SpeechSession final : public QObject {
    Q_OBJECT
    Q_PROPERTY(bool busy READ busy NOTIFY changed)
    Q_PROPERTY(QString status READ status NOTIFY changed)

public:
    template<class Backend>
    explicit SpeechSession(Backend &source)
        : begin([&source](auto listening, auto result) {
              source.start(std::move(listening), std::move(result));
          }), stop([&source] { source.cancel(); }) {
        qGuiApp->installEventFilter(this);
        deadline.setSingleShot(true);
        connect(&deadline, &QTimer::timeout, this, [this] {
            finish({}, QStringLiteral("Listening timed out. Try again or type the request."));
        });
        connect(qGuiApp, &QGuiApplication::applicationStateChanged, this, [this](auto state) {
            if (state != Qt::ApplicationActive && busy())
                finish({}, QStringLiteral("Listening stopped. Return to Home and try again."));
        });
        connect(qGuiApp, &QCoreApplication::aboutToQuit, this, &SpeechSession::cancel);
    }

    ~SpeechSession() override { cancel(); }
    bool busy() const { return deadline.isActive(); }
    QString status() const { return message; }

    Q_INVOKABLE void start() {
        if (busy()) return;
        if (QGuiApplication::applicationState() != Qt::ApplicationActive) {
            emit completed({}, QStringLiteral("Return to Home before using the microphone."));
            return;
        }
        const auto ticket = ++generation;
        const QPointer<SpeechSession> self(this);
        message = QStringLiteral("Checking microphone access…");
        deadline.start(30000);
        emit changed();
        if (!self || generation != ticket) return;
        begin([self, ticket](QString status) {
            if (!self || self->generation != ticket) return;
            self->deadline.start(15000);
            self->message = status.isEmpty() ? QStringLiteral("Listening…") : status;
            emit self->changed();
        }, [self, ticket](QString text, QString error) {
            if (!self || self->generation != ticket) return;
            self->finish(text.trimmed(), error);
        });
    }

    Q_INVOKABLE void cancel() {
        if (!busy()) return;
        reset();
        emit changed();
    }

signals:
    void requested();
    void changed();
    void completed(QString transcript, QString error);

private:
    bool eventFilter(QObject *, QEvent *event) override {
        if (event->type() != QEvent::KeyPress) return false;
        auto *key = static_cast<QKeyEvent *>(event);
        if (key->isAutoRepeat()) return false;
        if (key->key() == Qt::Key_MicMute && busy())
            finish({}, QStringLiteral("Microphone stopped."));
        // A voice button can only bring up the consent sheet. Keep volume
        // and mute handling with the platform and never start on a key press.
        if (key->key() == Qt::Key_VoiceDial && !busy()) emit requested();
        return false;
    }

    void reset() {
        ++generation; // Invalidate delayed permission, recognition and cancellation callbacks first.
        deadline.stop();
        message.clear();
        stop();
    }
    void finish(QString text, QString error) {
        reset();
        if (error.isEmpty() && (text.isEmpty() || text.size() > 240 || text.contains('\n')))
            error = QStringLiteral("Try a short request or type it instead.");
        emit changed();
        emit completed(error.isEmpty() ? text : QString(), error);
    }
    std::function<void(std::function<void(QString)>, std::function<void(QString,QString)>)> begin;
    std::function<void()> stop;
    QTimer deadline;
    QString message;
    quint64 generation = 0;
};
