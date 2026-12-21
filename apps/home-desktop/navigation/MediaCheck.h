#pragma once
#include <QAudioBuffer>
#include <QAudioDecoder>
#include <QColor>
#include <QDataStream>
#include <QFile>
#include <QImage>
#include <QMediaPlayer>
#include <QPointer>
#include <QQuickItem>
#include <QStringList>
#include <QTemporaryDir>
#include <QUrl>

// Generated originals only. No speakers, microphone, host library or codecs
// outside the installed Qt backend are needed to exercise the reader.
namespace MediaCheck {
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
    return pcm.status() == QDataStream::Ok && wave.flush();
}

template<class Wait>
bool verify(QObject *window, const QString &name, Wait wait, const QByteArray &expected = {}) {
    QPointer<QObject> reader;
    QUrl url;
    const bool audio = name.endsWith(".wav");
    if (!wait([&] {
        for (auto *item : window->findChildren<QQuickItem *>("homeMedia"))
            if (item->isVisible() && item->property("title").toString() == name) reader = item;
        if (!reader) return false;
        if (reader->property("failed").toBool()) return true;
        if (audio) {
            auto *player = reader->findChild<QMediaPlayer *>("mediaPlayer");
            if (!player || !player->hasAudio() || player->duration() < 900) return false;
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
    auto *back = reader ? reader->findChild<QQuickItem *>("mediaBack") : nullptr;
    if (!back || !back->isVisible() || !QMetaObject::invokeMethod(back, "click")) return false;
    // A nested event pump can defer QObject destruction until the outer loop.
    return wait([&] { return (!reader || !reader->property("visible").toBool()) &&
                             !QFile::exists(url.toLocalFile()); });
}
}
