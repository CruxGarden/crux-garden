#pragma once

#include <QBuffer>
#include <QCamera>
#include <QDateTime>
#include <QElapsedTimer>
#include <QMediaCaptureSession>
#include <QMediaDevices>
#include <QMutex>
#include <QTimer>
#include <QTransform>
#include <QVideoSink>
#include <functional>
#include <memory>
#include <utility>

// Native only. The owner bridge grants one attempt, consumes raw JPEGs
// and must call stop() when the display or its permission goes away.
class VisitCamera final : public QObject {
public:
    struct Capture {
        virtual ~Capture()=default;
        virtual QByteArray open()=0;
        virtual QByteArray currentId() const=0;
        virtual QVideoFrame take()=0;
        virtual void close()=0;
    };

    explicit VisitCamera(QObject *parent=nullptr)
        : VisitCamera(std::make_unique<Input>(),parent) {}
    explicit VisitCamera(std::unique_ptr<Capture> capture,QObject *parent=nullptr)
        : QObject(parent),input(std::move(capture)) {
        timer.setTimerType(Qt::PreciseTimer);
        connect(&timer,&QTimer::timeout,this,&VisitCamera::poll);
    }
    ~VisitCamera() override { stop(); }

    bool active() const { return timer.isActive(); }
    // Drop any picture still waiting in the local preview slot. The next
    // timer tick must see a new frame before it can feed the call.
    void discardPreview() { if (active()) input->take(); }
    bool start(std::function<void(QByteArray)> frame,std::function<void()> failure) {
        if (active() || !input || !frame || !failure) return false;
        // A small image skips the smooth resize that HD captures need.
        // Prime conversion, scaling and JPEG with blank pixels before open.
        // Keep the same 300 ms stale-frame limit from the first real frame.
        static const bool codecReady=[] {
            QImage blank(1280,720,QImage::Format_RGB32);
            if (blank.isNull()) return false;
            blank.fill(Qt::black);
            return !encode(QVideoFrame(blank)).isEmpty();
        }();
        if (!codecReady) return false;
        device=input->open();
        if (device.isEmpty() || input->currentId()!=device) {
            release();
            return false;
        }
        send=std::move(frame);
        lost=std::move(failure);
        elapsed.start();
        wall=QDateTime::currentMSecsSinceEpoch();
        lastTick=0;
        nextFrame=0;
        deadline=2500;
        timer.start(20);
        if (active()) return true;
        release();
        return false;
    }
    void stop() {
        if (active()) release();
    }

private:
    class Input final : public Capture {
        struct Latest {
            QMutex lock;
            QVideoFrame frame;
        };
        std::shared_ptr<Latest> latest;
        std::unique_ptr<QMediaDevices> devices;
        std::unique_ptr<QCamera> camera;
        std::unique_ptr<QMediaCaptureSession> session;
        std::unique_ptr<QVideoSink> sink;
        bool changed=false;
    public:
        QByteArray open() override {
            const auto selected=QMediaDevices::defaultVideoInput();
            if (selected.isNull() || selected.id().isEmpty()) return {};
            changed=false;
            devices=std::make_unique<QMediaDevices>();
            QObject::connect(devices.get(),&QMediaDevices::videoInputsChanged,devices.get(),
                             [this]{ changed=true; });
            camera=std::make_unique<QCamera>(selected);
            if (!camera->isAvailable()) return {};
            // Prefer a modest source resolution on this device. Qt's
            // default may otherwise require converting a 4K frame each time.
            QCameraFormat best;
            int distance=0;
            const auto formats=selected.videoFormats();
            for (const auto &format:formats) {
                const auto size=format.resolution();
                if (size.isEmpty() || format.maxFrameRate()<10) continue;
                const int score=qAbs(size.width()-640)+qAbs(size.height()-360);
                if (best.isNull() || score<distance) { best=format; distance=score; }
            }
            if (!best.isNull()) camera->setCameraFormat(best);
            QObject::connect(camera.get(),&QCamera::cameraDeviceChanged,devices.get(),[this]{ changed=true; });
            QObject::connect(camera.get(),&QCamera::errorOccurred,devices.get(),[this]{ changed=true; });
            QObject::connect(camera.get(),&QCamera::activeChanged,devices.get(),
                             [this](bool active){ if (!active) changed=true; });
            session=std::make_unique<QMediaCaptureSession>();
            sink=std::make_unique<QVideoSink>();
            // The backend can deliver frames on a worker thread. Replace a
            // single slot instead of queuing full frames on the UI thread.
            // A late callback retains only its own retired slot.
            latest=std::make_shared<Latest>();
            QObject::connect(sink.get(),&QVideoSink::videoFrameChanged,sink.get(),
                             [slot=latest](const QVideoFrame &frame) {
                QMutexLocker guard(&slot->lock);
                slot->frame=frame;
            },Qt::DirectConnection);
            session->setCamera(camera.get());
            session->setVideoSink(sink.get());
            if (currentId()!=selected.id()) return {};
            camera->start();
            return selected.id();
        }
        QByteArray currentId() const override {
            if (changed || !camera->isAvailable() || camera->error()!=QCamera::NoError) return {};
            const auto id=camera->cameraDevice().id();
            return QMediaDevices::defaultVideoInput().id()==id ? id : QByteArray{};
        }
        QVideoFrame take() override {
            QMutexLocker guard(&latest->lock);
            return std::exchange(latest->frame,{});
        }
        void close() override {
            devices.reset();
            if (camera) camera->stop();
            session.reset();
            sink.reset();
            latest.reset();
            camera.reset();
        }
    };

    std::unique_ptr<Capture> input;
    std::function<void(QByteArray)> send;
    std::function<void()> lost;
    QByteArray device;
    QTimer timer;
    QElapsedTimer elapsed;
    qint64 lastTick=0,wall=0,nextFrame=0,deadline=0;

    void release() {
        timer.stop();
        send={};
        lost={};
        device.clear();
        input->close();
    }
    void fail() {
        auto notify=std::move(lost);
        release();
        notify();
    }
    bool stale() const {
        const auto now=elapsed.elapsed();
        const auto gap=QDateTime::currentMSecsSinceEpoch()-wall;
        return now>=deadline || now-lastTick>=300 || gap<0 || gap>=300;
    }
    static QByteArray encode(const QVideoFrame &frame) {
        const auto size=frame.size();
        if (size.isEmpty() || qMax(size.width(),size.height())>4096 ||
            qMin(size.width(),size.height())>2160) return {};
        auto image=frame.toImage();
        if (image.isNull()) return {};
        if (frame.rotation()!=QtVideo::Rotation::None)
            image=image.transformed(QTransform().rotate(int(frame.rotation())));
        if (frame.mirrored()) image=image.transformed(QTransform::fromScale(-1,1));
        if (image.width()>640 || image.height()>360)
            image=image.scaled(640,360,Qt::KeepAspectRatio,Qt::SmoothTransformation);
        // Rebuild from pixels alone so a source's text metadata never travels.
        const auto rgb=image.convertToFormat(QImage::Format_RGB32);
        if (rgb.isNull()) return {};
        QImage pixels(rgb.constBits(),rgb.width(),rgb.height(),rgb.bytesPerLine(),rgb.format());
        for (const int quality:{70,45,30}) {
            if (quality==30) pixels=pixels.scaled(320,180,Qt::KeepAspectRatio,Qt::SmoothTransformation);
            QBuffer buffer;
            if (!buffer.open(QIODevice::WriteOnly) || !pixels.save(&buffer,"JPEG",quality)) return {};
            if (buffer.size()<=49152) return buffer.data();
        }
        return {};
    }
    void poll() {
        if (!active()) return;
        if (stale() || input->currentId()!=device) return fail();
        QByteArray jpeg;
        if (elapsed.nsecsElapsed()>=nextFrame) {
            const auto frame=input->take();
            if (frame.isValid()) {
                jpeg=encode(frame);
                if (jpeg.isEmpty() || input->currentId()!=device) return fail();
            }
        }
        if (stale()) return fail();
        lastTick=elapsed.elapsed();
        wall=QDateTime::currentMSecsSinceEpoch();
        if (jpeg.isEmpty()) return;
        deadline=lastTick+1000;
        nextFrame=elapsed.nsecsElapsed()+100000000;
        // A consumer can stop or replace the attempt from inside its callback.
        const auto deliver=send;
        deliver(std::move(jpeg));
    }
};
