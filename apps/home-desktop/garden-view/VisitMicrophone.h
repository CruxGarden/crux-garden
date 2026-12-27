#pragma once

#include <QAudioSource>
#include <QDateTime>
#include <QElapsedTimer>
#include <QMediaDevices>
#include <QPointer>
#include <QTimer>
#include <memory>
#include <utility>

// Private to the native owner bridge. Do not expose sample() to QML.
// Only a new explicit grant may call start(), including after an outage.
class VisitMicrophone final : public QObject {
    Q_OBJECT
public:
    struct Capture {
        virtual ~Capture()=default;
        virtual QByteArray open(const QAudioFormat &format,qsizetype capacity)=0;
        virtual QByteArray currentId() const=0;
        virtual qint64 available() const=0;
        virtual QByteArray read(qsizetype count)=0;
        virtual void close()=0;
    };

    explicit VisitMicrophone(QObject *parent=nullptr)
        : VisitMicrophone(std::make_unique<Input>(),parent) {}
    explicit VisitMicrophone(std::unique_ptr<Capture> capture,QObject *parent=nullptr)
        : QObject(parent),input(std::move(capture)) {
        timer.setTimerType(Qt::PreciseTimer);
        connect(&timer,&QTimer::timeout,this,&VisitMicrophone::poll);
    }
    ~VisitMicrophone() override { stop(); }

    bool active() const { return timer.isActive(); }
    bool start() {
        if (active()) return false;
        QAudioFormat format;
        format.setSampleRate(24000);
        format.setChannelCount(1);
        format.setSampleFormat(QAudioFormat::Int16);
        // Leave one block of headroom so a stalled backend can report an
        // overflow instead of silently saturating at the acceptance limit.
        if (input) device=input->open(format,maxBuffered+block);
        if (device.isEmpty() || input->currentId()!=device) {
            fail();
            return false;
        }
        elapsed.start();
        wall=QDateTime::currentMSecsSinceEpoch();
        lastTick=0;
        // Allow an initial backend warmup, then require regular full blocks.
        deadline=1000;
        timer.start(10);
        if (!timer.isActive()) {
            fail();
            return false;
        }
        return true;
    }
    void stop() {
        if (active()) release();
    }

signals:
    void sample(QString data);
    void unavailable();

private:
    class Input final : public Capture {
        std::unique_ptr<QMediaDevices> devices;
        std::unique_ptr<QAudioSource> source;
        QPointer<QIODevice> stream;
        bool changed=false;
    public:
        QByteArray open(const QAudioFormat &format,qsizetype capacity) override {
            const auto device=QMediaDevices::defaultAudioInput();
            if (device.isNull() || device.id().isEmpty() || !device.isFormatSupported(format)) return {};
            // Never follow a new default input, including an unplug and
            // replug between polls. Give callbacks the capture's lifetime.
            changed=false;
            devices=std::make_unique<QMediaDevices>();
            QObject::connect(devices.get(),&QMediaDevices::audioInputsChanged,devices.get(),
                             [this]{ changed=true; });
            source=std::make_unique<QAudioSource>(device,format);
            if (source->isNull()) return {};
            source->setBufferSize(capacity);
            stream=source->start();
            return device.id();
        }
        QByteArray currentId() const override {
            if (changed || !stream || !stream->isReadable() || source->error()!=QtAudio::NoError ||
                source->state()==QtAudio::StoppedState || source->state()==QtAudio::SuspendedState) return {};
            return QMediaDevices::defaultAudioInput().id();
        }
        qint64 available() const override {
            return qMax<qint64>(source->bytesAvailable(),stream->bytesAvailable());
        }
        QByteArray read(qsizetype count) override { return stream->read(count); }
        void close() override {
            devices.reset();
            stream.clear();
            if (source && !source->isNull()) source->reset();
            source.reset();
        }
    };

    static constexpr qsizetype block=2400, maxBuffered=2*block;
    std::unique_ptr<Capture> input;
    QByteArray device;
    QTimer timer;
    QElapsedTimer elapsed;
    qint64 wall=0,lastTick=0,deadline=0;

    void release() {
        timer.stop();
        device.clear();
        if (input) input->close();
    }
    void fail() {
        release();
        emit unavailable();
    }
    bool stale() const {
        // The monotonic clock can pause during system sleep. Refuse a late
        // wake on either clock before forwarding any buffered microphone data.
        const auto now=elapsed.elapsed();
        const auto gap=QDateTime::currentMSecsSinceEpoch()-wall;
        return now>=deadline || now-lastTick>=200 || gap<0 || gap>=200;
    }
    void poll() {
        if (!active()) return;
        if (stale() || input->currentId()!=device) return fail();
        const auto bytes=input->available();
        // A backend query or read can itself stall. Do not advance either
        // clock until it has returned and the original deadline still holds.
        if (bytes<0 || bytes>maxBuffered || stale()) return fail();
        QByteArray pcm;
        if (bytes>=block) {
            pcm=input->read(block);
            if (pcm.size()!=block || input->currentId()!=device || stale()) return fail();
        }
        lastTick=elapsed.elapsed();
        wall=QDateTime::currentMSecsSinceEpoch();
        if (pcm.isEmpty()) {
            if (bytes>0) deadline=qMin(deadline,lastTick+200);
            return;
        }
#if Q_BYTE_ORDER == Q_BIG_ENDIAN
        for (qsizetype i=0;i<block;i+=2) std::swap(pcm[i],pcm[i+1]);
#endif
        deadline=lastTick+500;
        emit sample(QString::fromLatin1(pcm.toBase64()));
    }
};
