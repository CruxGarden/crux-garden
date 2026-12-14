#pragma once
#include "GardenSound.h"
#include <QAudioSink>
#include <QElapsedTimer>
#include <QMediaDevices>
#include <QMutex>
#include <QQuickWindow>
#include <QRandomGenerator>
#include <QTimer>
#include <QVector2D>
#include <QVector3D>
#include <QVector4D>
#include <atomic>
#include <cstring>
#include <memory>

namespace garden {

inline Texture textureFor(const QStringList &args) {
    if (args.contains("--hum"))
        return Texture::Hum;
    if (args.contains("--grain-air"))
        return Texture::Air;
    if (args.contains("--grain-rain"))
        return Texture::Rain;
    return Texture::Natural;
}

// Read on the GUI thread. Both film and playback use the shader's weather,
// including partial values while moving between two conditions.
inline Scene listen(const QQuickWindow *window) {
    Scene scene;
    auto weather = window->property("weather").value<QVector4D>();
    scene.daylight = weather.x();
    scene.rain = weather.z();
    scene.lightning = weather.w();
    scene.snow = window->property("snowfall").toFloat();
    scene.presence = 1 - .58f * window->property("shot").toFloat();
    if (window->property("audibleGyro").toBool()) {
        scene.balance = window->property("soloGyro").toBool() ? Balance::Solo : Balance::Gyro;
        scene.binaural = window->property("binaural").toBool();
        scene.phased = window->property("phaseSweep").toBool();
        scene.pan = 2 * window->property("lampPosition").value<QVector2D>().x() - 1;
        const auto a = window->property("ringAngles").value<QVector3D>();
        scene.size = window->property("gyroSize").toFloat();
        if (window->property("airyChirp").toBool())
            scene.chirp = Chirp::Air;
        else if (window->property("chirp").toBool())
            scene.chirp = Chirp::Warm;
        scene.crossings(a.x(), a.y(), a.z(), window->property("ringSpeed").toFloat());
    }
    auto wind = [&](const char *name) {
        auto value = window->property(name);
        if (!value.isValid())
            return weather.y(); // Original Understory study
        auto v = value.value<QVector4D>();
        return weather.y() * (.38f * v.x() + .34f * v.y() + .28f * v.w());
    };
    scene.wind[0] = wind("windLeft");
    scene.wind[1] = wind("windRight");
    return scene;
}

// The audio callback owns the synthesizer. Only the tiny snapshot crosses
// threads. No UI access, event scheduling or allocation while rendering.
class Stream final : public QIODevice {
    QMutex mutex;
    Scene scene;
    Sound synth;
    bool silent;
    std::atomic<bool> rendered{false};

public:
    Stream(int rate, bool quiet, Texture mode)
        : synth(rate, QRandomGenerator::global()->generate(), mode), silent(quiet) {
        open(ReadOnly | Unbuffered);
    }
    bool isSequential() const override { return true; }
    qint64 bytesAvailable() const override { return 16384 + QIODevice::bytesAvailable(); }
    void update(Scene value) {
        QMutexLocker lock(&mutex);
        scene = value;
    }
    bool working() const { return rendered.load(); }

private:
    qint64 writeData(const char *, qint64) override { return -1; }
    qint64 readData(char *out, qint64 bytes) override {
        Scene snapshot;
        {
            QMutexLocker lock(&mutex);
            snapshot = scene;
        }
        qint64 written = 0;
        while (bytes - written >= 4) {
            float samples[1024];
            int count = int(std::min<qint64>(512, (bytes - written) / 4));
            synth.render(samples, count, snapshot);
            for (int i = 0; i < 2 * count; ++i) {
                qint16 pcm = silent ? 0 : qint16(samples[i] * 32767);
                std::memcpy(out + written, &pcm, 2);
                written += 2;
            }
        }
        if (written)
            rendered.store(true);
        return written;
    }
};

class Playback final : public QObject {
    QQuickWindow *window;
    bool check;
    Texture texture;
    QMediaDevices devices;
    QTimer poll;
    QElapsedTimer fade;
    std::unique_ptr<Stream> stream;
    std::unique_ptr<QAudioSink> sink;
    bool unavailable = false;

    void release() {
        if (sink)
            sink->reset();
        sink.reset();
        stream.reset();
        fade.invalidate();
    }
    void tick() {
        const bool quiet = window->property("muted").toBool() || !window->isVisible() ||
                           window->visibility() == QWindow::Minimized;
        if (quiet && !check) {
            if (stream) {
                if (!fade.isValid())
                    fade.start();
                Scene muted;
                muted.presence = 0;
                stream->update(muted);
                if (fade.elapsed() > 650)
                    release();
            }
            unavailable = false;
            return;
        }
        fade.invalidate();
        if (unavailable)
            return;
        auto scene = listen(window);
        if (sink && sink->state() == QtAudio::StoppedState) {
            qWarning() << "Garden audio stopped" << sink->error();
            release();
            unavailable = true;
            return;
        }
        if (stream) {
            stream->update(scene);
            return;
        }
        const auto device = QMediaDevices::defaultAudioOutput();
        QAudioFormat format;
        format.setChannelCount(2);
        format.setSampleFormat(QAudioFormat::Int16);
        format.setSampleRate(48000);
        if (!device.isFormatSupported(format))
            format.setSampleRate(44100);
        if (device.isNull() || !device.isFormatSupported(format)) {
            qWarning() << "Garden needs a 48 or 44.1 kHz stereo output";
            unavailable = true;
            return;
        }
        stream = std::make_unique<Stream>(format.sampleRate(), check, texture);
        stream->update(scene);
        sink = std::make_unique<QAudioSink>(device, format);
        sink->setBufferSize(format.bytesForDuration(85000));
        sink->start(stream.get());
    }

public:
    Playback(QQuickWindow *view, bool test, Texture mode)
        : QObject(view), window(view), check(test), texture(mode) {
        connect(&devices, &QMediaDevices::audioOutputsChanged, this, [this] {
            release();
            unavailable = false;
        });
        connect(&poll, &QTimer::timeout, this, [this] { tick(); });
        poll.start(32);
    }
    ~Playback() override { release(); }
    bool working() const {
        return stream && stream->working() && sink->state() == QtAudio::ActiveState &&
               sink->processedUSecs() > 0;
    }
};
} // namespace garden
