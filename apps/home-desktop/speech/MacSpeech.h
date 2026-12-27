#pragma once

#include <QString>
#include <functional>
#include <memory>

// One explicit utterance at a time. Use and destroy on the Qt main thread.
// Cancel (including replacement) is silent. Other terminal paths call
// onResult once, after releasing the microphone.
class MacSpeech final {
public:
    MacSpeech();
    ~MacSpeech();
    MacSpeech(const MacSpeech &) = delete;
    MacSpeech &operator=(const MacSpeech &) = delete;

    void start(std::function<void(QString)> onListening,
               std::function<void(QString, QString)> onResult);
    void cancel();

private:
    struct Turn;
    std::shared_ptr<Turn> current;
};
