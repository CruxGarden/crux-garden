#pragma once
#include <QAudioBuffer>
#include <QAudioDecoder>
#include <QAudioOutput>
#include <QColor>
#include <QCoreApplication>
#include <QDataStream>
#include <QFile>
#include <QImage>
#include <QKeyEvent>
#include <QMediaPlayer>
#include <QPointer>
#include <QQuickItem>
#include <QStringList>
#include <QTemporaryDir>
#include <QUrl>
#include <QVideoFrame>
#include <QVideoSink>
#include <cstdio>
#ifdef Q_OS_WIN
#include <fcntl.h>
#include <io.h>
#else
#include <unistd.h>
#endif

// Generated originals only. No speakers, microphone, host library or codecs
// outside the installed Qt backend are needed to exercise the reader.
namespace MediaCheck {
// Only the explicit isolated video check reads the builder's small sample.
// The sender cannot supply a filename or select a profile.
inline bool addClip(const QTemporaryDir &dir, QStringList &names) {
    if (!QCoreApplication::arguments().contains("--check-video-reader")) return true;
#ifdef Q_OS_WIN
    if (_isatty(_fileno(stdin)) || _setmode(_fileno(stdin), _O_BINARY)==-1) return false;
#else
    if (isatty(fileno(stdin))) return false;
#endif
    constexpr int limit = 256 * 1024;
    QByteArray clip(limit + 1, Qt::Uninitialized);
    const auto size = std::fread(clip.data(), 1, clip.size(), stdin);
    if (size < 12 || size > limit || std::ferror(stdin)) return false;
    clip.truncate(size);
    if (clip.startsWith("\x1a\x45\xdf\xa3")) names.append("Current.webm");
    else if (clip.mid(4, 4) == "ftyp") names.append("Current.mp4");
    else return false;
    QFile video(dir.filePath(names.last()));
    return video.open(QIODevice::WriteOnly | QIODevice::NewOnly) &&
           video.write(clip) == clip.size() && video.flush();
}

inline bool prepare(const QTemporaryDir &dir, QStringList &names) {
    if (!dir.isValid()) return false;
    names = {"Pool.png", "Pool.jpg"};
#ifdef Q_OS_LINUX
    names.append("Pool.webp");
#endif
    QImage photo(192, 128, QImage::Format_RGB32);
    photo.fill(QColor("#308a81"));
    for (const auto &name : names) {
        if (!photo.save(dir.filePath(name))) {
            qWarning() << "Missing image plugin for" << name;
            return false;
        }
    }
    names.append("River.wav");
    QFile wave(dir.filePath(names.last()));
    if (!wave.open(QIODevice::WriteOnly | QIODevice::NewOnly)) return false;
    QDataStream pcm(&wave);
    pcm.setByteOrder(QDataStream::LittleEndian);
    constexpr quint32 rate = 16000, size = 2 * rate;
    pcm.writeRawData("RIFF", 4);
    pcm << quint32(36 + size);
    pcm.writeRawData("WAVEfmt ", 8);
    pcm << quint32(16) << quint16(1) << quint16(1) << rate << quint32(2 * rate)
        << quint16(2) << quint16(16);
    pcm.writeRawData("data", 4);
    pcm << size;
    for (quint32 i = 0; i < rate; ++i) pcm << qint16(i % 32 < 16 ? 64 : -64);
    return pcm.status() == QDataStream::Ok && wave.flush() && addClip(dir, names);
}

template<class Wait>
bool verify(QObject *window, const QString &name, Wait wait, const QByteArray &expected = {}) {
    QPointer<QObject> reader;
    QUrl url;
    const bool audio = name.endsWith(".wav");
    const bool video = name.endsWith(".webm") || name.endsWith(".mp4");
    QPointer<QMediaPlayer> player;
    if (!wait([&] {
        for (auto *item : window->findChildren<QQuickItem *>("homeMedia"))
            if (item->isVisible() && item->property("title").toString() == name) reader = item;
        if (!reader) return false;
        if (reader->property("failed").toBool()) return true;
        if (audio || video) {
            player = reader->findChild<QMediaPlayer *>("mediaPlayer");
            if (!player || player->duration() < 900 || (video ? !player->hasVideo() : !player->hasAudio())) return false;
            url = player->source();
        } else {
            auto *image = reader->findChild<QQuickItem *>("mediaPhoto");
            if (!image || image->property("status").toInt() != 1) return false;
            url = image->property("source").toUrl();
        }
        return true;
    }) || !url.isLocalFile() || !QFile::exists(url.toLocalFile())) {
        qWarning() << "Media did not load" << name << bool(reader);
        return false;
    }

    if (!expected.isEmpty()) {
        QFile copy(url.toLocalFile());
        if (!copy.open(QIODevice::ReadOnly) || copy.readAll()!=expected) return false;
    }
    if (audio) {
        // MediaPlayer can recognize the container without decoding audio.
        // Decode the verified private copy into memory to check the backend.
        bool finished = false;
        qint64 duration = 0;
        QAudioDecoder decoder;
        QObject::connect(&decoder, &QAudioDecoder::bufferReady, &decoder, [&] {
            const auto buffer = decoder.read();
            if (buffer.isValid()) duration += buffer.duration();
        });
        QObject::connect(&decoder, &QAudioDecoder::finished, &decoder, [&] { finished = true; });
        decoder.setSource(url);
        decoder.start();
        if (!wait([&] { return finished || decoder.error() != QAudioDecoder::NoError; }) ||
            decoder.error() != QAudioDecoder::NoError || duration < 990000 || duration > 1010000)
            return false;
    }
    if (video) {
        if (!player || !player->videoSink() || player->hasAudio()) return false;
        if (player->audioOutput()) player->audioOutput()->setMuted(true);
        auto *play = reader->findChild<QQuickItem *>("mediaPlay");
        if (!play || !play->isVisible() || !QMetaObject::invokeMethod(play, "click")) return false;
        // Require both colors from video-sample on the actual QML sink.
        // A moving clock or an audio track alone cannot prove video playback.
        bool blue = false, red = false;
        if (!wait([&] {
            if (!player || !player->videoSink() || player->error() != QMediaPlayer::NoError ||
                player->mediaStatus() == QMediaPlayer::EndOfMedia) return true;
            const auto frame = player->videoSink()->videoFrame();
            if (!frame.isValid() || frame.size() != QSize(128,64)) return false;
            const auto image = frame.toImage();
            if (image.isNull()) return false;
            const auto pixel = image.pixelColor(64,32);
            blue |= pixel.blue() > pixel.red() + 100;
            red |= pixel.red() > pixel.blue() + 100;
            return blue && red;
        }) || !blue || !red || !player || !player->isPlaying()) {
            qWarning() << "Expected two decoded video colors" << name << blue << red;
            return false;
        }
    }
    for (auto type : {QEvent::KeyPress, QEvent::KeyRelease}) {
        QKeyEvent event(type, Qt::Key_Back, Qt::NoModifier);
        QCoreApplication::sendEvent(window, &event);
    }
    // A nested event pump can defer QObject destruction until the outer loop.
    return wait([&] { return (!reader || !reader->property("visible").toBool()) &&
                             (!player || !player->isPlaying()) && !QFile::exists(url.toLocalFile()); });
}
}
