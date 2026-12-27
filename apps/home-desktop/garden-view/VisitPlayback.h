#pragma once

#include <QAudioSink>
#include <QBuffer>
#include <QImageReader>
#include <QJsonObject>
#include <QMediaDevices>
#include <QPointer>
#include <QTimer>
#include <QPainter>
#include <QQuickPaintedItem>
#include <functional>
#include <memory>

// The incoming pictures are already decoded. Paint the image directly so
// software Qt Quick sessions can display the same frames as GPU sessions.
// VideoOutput can stay black when a software scene has no RHI device.
class VisitPicture final : public QQuickPaintedItem {
public:
    explicit VisitPicture(QQuickItem *surface): QQuickPaintedItem(surface) {
        auto fit=[this,surface] { setSize(surface->size()); };
        connect(surface,&QQuickItem::widthChanged,this,fit);
        connect(surface,&QQuickItem::heightChanged,this,fit);
        fit();
    }
    void show(const QImage &next) {
        image=next;
        update();
    }
    void paint(QPainter *painter) override {
        if (image.isNull()) return;
        auto bounds=boundingRect();
        const QSizeF fit=QSizeF(image.size()).scaled(bounds.size(),Qt::KeepAspectRatio);
        QRectF rect({},fit);
        rect.moveCenter(bounds.center());
        painter->setRenderHint(QPainter::SmoothPixmapTransform);
        painter->drawImage(rect,image);
    }
private:
    QImage image;
};

// Only FileSession can deliver packets after checking the current grant.
// The display gets a sink and frame visibility, never a media packet.
class VisitPlayback final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QQuickItem *sink READ sink WRITE setSink NOTIFY sinkChanged)
    Q_PROPERTY(bool active READ active NOTIFY activeChanged)
public:
    // The native check substitutes an in-memory output before any device
    // lookup. There is no capture path or file-backed playback queue.
    struct Audio {
        virtual ~Audio()=default;
        virtual bool open(const QAudioFormat &format,qsizetype capacity)=0;
        virtual qsizetype buffered() const=0;
        virtual qint64 write(const QByteArray &bytes)=0;
        virtual void reset()=0;
    };
    // Native callbacks only. QML can observe every argument of a Qt signal.
    std::function<void(const QByteArray &)> played;
    std::function<void()> stopped;
    explicit VisitPlayback(QObject *parent=nullptr)
        : VisitPlayback(std::unique_ptr<Audio>{},parent) {}
    explicit VisitPlayback(std::unique_ptr<Audio> output,QObject *parent=nullptr)
        : QObject(parent),audio(std::move(output)) {
        if (!audio) audio=std::make_unique<Speaker>();
        videoTimeout.setSingleShot(true);
        audioTimeout.setSingleShot(true);
        connect(&videoTimeout,&QTimer::timeout,this,&VisitPlayback::clearVideo);
        connect(&audioTimeout,&QTimer::timeout,this,&VisitPlayback::stopAudio);
    }
    ~VisitPlayback() override { stopped={}; reset(); setSink(nullptr); }

    QQuickItem *sink() const { return screen.data(); }
    bool active() const { return showing; }
    void setSink(QQuickItem *next) {
        if (screen==next) return;
        disconnect(destroyedSink);
        clearVideo();
        delete picture.data();
        screen=next;
        if (next) {
            picture=new VisitPicture(next);
            destroyedSink=connect(next,&QObject::destroyed,this,[this] {
                screen.clear();
                picture.clear();
                clearVideo();
                emit sinkChanged();
            });
        }
        emit sinkChanged();
    }

    void receive(const QJsonObject &packet) {
        if (failed || packet.size()!=1) return;
        if (packet.value("clear").toBool()) return clearVideo();
        if (packet.contains("audio")) {
            auto bytes=decode(packet.value("audio"),maxAudio);
            if (bytes.isEmpty() || bytes.size()%2) return;
#if Q_BYTE_ORDER == Q_BIG_ENDIAN
            for (qsizetype i=0;i<bytes.size();i+=2) std::swap(bytes[i],bytes[i+1]);
#endif
            play(bytes);
        } else if (picture && packet.contains("video")) {
            auto bytes=decode(packet.value("video"),49152);
            if (!bytes.startsWith("\xff\xd8") || !bytes.endsWith("\xff\xd9")) return;
            QBuffer buffer(&bytes);
            if (!buffer.open(QIODevice::ReadOnly)) return;
            QImageReader reader(&buffer,"jpeg");
            reader.setAutoDetectImageFormat(false);
            reader.setAutoTransform(false);
            // Inspect the header before allocating any decoded pixels.
            const auto size=reader.size();
            if (size.isEmpty() || size.width()>640 || size.height()>360) return;
            const auto image=reader.read();
            if (image.isNull() || image.size()!=size) return;
            videoTimeout.start(1000);
            const bool first=!showing;
            showing=true;
            picture->show(image);
            if (first) emit activeChanged();
        }
    }
    void reset() {
        stopAudio();
        failed=false;
        clearVideo();
    }

signals:
    void sinkChanged();
    void activeChanged();
    void unavailable();

private:
    class Speaker final : public Audio {
        std::unique_ptr<QAudioSink> output;
        QPointer<QIODevice> stream;
    public:
        bool open(const QAudioFormat &format,qsizetype capacity) override {
            const auto device=QMediaDevices::defaultAudioOutput();
            if (device.isNull() || !device.isFormatSupported(format)) return false;
            output=std::make_unique<QAudioSink>(device,format);
            output->setBufferSize(capacity);
            stream=output->start();
            return stream && stream->isWritable();
        }
        qsizetype buffered() const override {
            if (!stream || output->state()==QtAudio::StoppedState) return -1;
            return output->bufferSize()-output->bytesFree();
        }
        qint64 write(const QByteArray &bytes) override {
            return stream && output->bytesFree()>=bytes.size() ? stream->write(bytes) : -1;
        }
        void reset() override {
            stream.clear();
            // stop() can drain queued audio after consent has ended.
            if (output) output->reset();
            output.reset();
        }
    };

    static constexpr qsizetype maxAudio=4800, maxQueue=maxAudio*2;
    std::unique_ptr<Audio> audio;
    QTimer videoTimeout,audioTimeout;
    QPointer<QQuickItem> screen;
    QPointer<VisitPicture> picture;
    QMetaObject::Connection destroyedSink;
    bool showing=false,failed=false;

    static QByteArray decode(const QJsonValue &value,qsizetype limit) {
        const auto text=value.toString();
        if (text.isEmpty() || text.size()%4 || text.size()>4*((limit+2)/3)) return {};
        const auto encoded=text.toLatin1();
        const auto bytes=QByteArray::fromBase64(encoded,QByteArray::AbortOnBase64DecodingErrors);
        if (bytes.size()>limit || bytes.toBase64()!=encoded) return {};
        return bytes;
    }
    void play(const QByteArray &bytes) {
        if (!audioTimeout.isActive()) {
            QAudioFormat format;
            format.setChannelCount(1);
            format.setSampleRate(24000);
            format.setSampleFormat(QAudioFormat::Int16);
            if (!audio || !audio->open(format,maxQueue)) return fail();
            audioTimeout.start(500);
        }
        // The backend can allocate more than requested. Never accumulate
        // more than 200 ms or keep a stalled device alive by dropping data.
        const auto queued=audio->buffered();
        if (queued<0) return fail();
        if (queued>maxQueue-bytes.size()) return;
        if (audio->write(bytes)!=bytes.size()) return fail();
        audioTimeout.start(500);
        if (played) played(bytes);
    }
    void stopAudio() {
        audioTimeout.stop();
        if (audio) audio->reset();
        if (stopped) stopped();
    }
    void fail() {
        // Drop late packets until the owner retires this grant. Never keep
        // showing a silent call while the browser resumes local playback.
        failed=true;
        stopAudio();
        clearVideo();
        emit unavailable();
    }
    void clearVideo() {
        videoTimeout.stop();
        if (!showing) return;
        showing=false;
        if (picture) picture->show({});
        emit activeChanged();
    }
};
