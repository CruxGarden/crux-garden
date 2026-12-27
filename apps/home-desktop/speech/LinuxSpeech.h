#pragma once

#include <QPointer>
#include <QString>
#include <functional>

// Called on the Qt main thread, after Home's explicit per-utterance consent.
// This adapter only proposes text for local review. It never controls a device.
class LinuxSpeech final {
public:
    LinuxSpeech();
    ~LinuxSpeech();
    LinuxSpeech(const LinuxSpeech &) = delete;
    LinuxSpeech &operator=(const LinuxSpeech &) = delete;

    static bool available();
    void start(std::function<void(QString)> onListening,
               std::function<void(QString, QString)> onResult);
    void cancel();

private:
    struct Turn;
    QPointer<Turn> current;
};
