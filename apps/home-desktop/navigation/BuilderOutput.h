#pragma once
#include <QAudioSink>
#include <QCoreApplication>
#include <QSaveFile>
#include <QUrl>
#include <cmath>
#include <memory>

// Only fixed instruments are available to a project. A grid cell can select
// a pitch, never a device, an executable, or a source of external audio.
class BuilderOutput {
    std::unique_ptr<QAudioSink> sink;
    QIODevice *stream = nullptr;
public:
    bool play(int row, int voice, int other, int second) {
        if (row< -1 || row>7 || other< -1 || other>7 || (row<0 && other<0) || QCoreApplication::arguments().contains("--silent")) return false;
        constexpr int rate=48000;
        if (!sink) {
            QAudioFormat format;
            format.setChannelCount(2);
            format.setSampleRate(rate);
            format.setSampleFormat(QAudioFormat::Int16);
            sink=std::make_unique<QAudioSink>(format);
            sink->setBufferSize(rate);
            stream=sink->start();
        }
        if (!stream || sink->state()==QAudio::StoppedState) { stop(); return false; }
        constexpr int semitones[]={12,11,9,7,5,4,2,0};
        const auto frequency=[&](int key) { return key<0 ? 0. : 261.625565*std::exp2(semitones[key]/12.0); };
        const double a=frequency(row), b=frequency(other);
        const auto tone=[](int voice,double hz,double t) {
            const double phase=6.283185307179586*hz*t;
            if (voice==1) return std::exp(-t*15)*(std::sin(phase)+0.35*std::sin(phase*2));
            if (voice==2) return std::sin(phase+0.85*std::exp(-t*24)*std::sin(phase*2.01));
            return std::sin(phase);
        };
        constexpr int frames=rate*11/100;
        QList<qint16> samples;
        samples.reserve(frames*2);
        for (int i=0;i<frames;++i) {
            const double t=double(i)/rate;
            const double envelope=std::min(1.,t*260)*std::exp(-t*27)*std::min(1.,(frames-i)/480.);
            const auto sample=qint16(4900*envelope*(tone(voice,a,t)+tone(second,b,t)));
            samples<<sample<<sample;
        }
        const auto bytes=frames*4;
        return stream->write(reinterpret_cast<const char *>(samples.constData()),bytes)==bytes;
    }
    void stop() {
        if (sink) sink->reset();
        stream=nullptr;
        sink.reset();
    }
    static bool save(const QUrl &url, const QString &kind, const QString &contents) {
        const auto path=url.toLocalFile();
        if (!url.isLocalFile() || !url.host().isEmpty() || contents.isEmpty() || contents.size()>256000 ||
            (kind!="website" && kind!="file") ||
            !path.endsWith(kind=="website" ? ".html" : ".txt",Qt::CaseInsensitive)) return false;
        QSaveFile file(path);
        const auto bytes=contents.toUtf8();
        return file.open(QIODevice::WriteOnly) && file.write(bytes)==bytes.size() && file.commit();
    }
};
