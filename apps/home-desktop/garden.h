#pragma once
#include <QElapsedTimer>
#include <QRandomGenerator>
#include <QJSValue>
#include <QFile>
#include <QSoundEffect>
#include <QAudioSink>
#include <QBuffer>
#include <QMediaDevices>
#include <QPointer>
#include <QQuickWindow>
#include <QTimer>
#include <QThread>
#include <QDebug>
#include <QOpenGLContext>
#include <QOpenGLFunctions>
#include <QGuiApplication>
#include <cstdio>
#include <cmath>
#include <utility>
#ifdef Q_OS_WIN
#include <io.h>
#include <fcntl.h>
#endif
#include <algorithm>

// Recording walks the exact same QML timeline at a fixed step, independent
// of actual render speed. No screen recording or system audio is involved.
static int gardenCapture(QQuickWindow *window, const QStringList &args) {
    const int width = args.contains("--uhd") ? 3840 : args.contains("--hd") ? 1920 : 1280;
    const int fps = args.contains("--fps60") ? 60 : 30;
    const bool still = args.contains("--still");
    const bool bench = args.contains("--benchmark");
    const double start = still ? args.value(args.indexOf("--still")+1).toDouble() : 0.;
    // Study only. Sample the full timeline at 60 steps/s, without pacing.
    const bool trace = bench && !still && args.contains("--frame-times");
    const bool slowTour = args.contains("--light-tour") || args.contains("--season-tour")
                          || args.contains("--conditions-tour");
    const int duration = args.contains("--showcase") || slowTour ? 48 : 24;
    const int count = still ? 1 : trace ? duration * 60 : bench ? duration * 10 : duration * fps;
    // Some offscreen backends silently omit shader layers. A fast blank
    // capture is not evidence of rendering performance.
    if (QGuiApplication::platformName() == "xcb")
        window->setFlags(Qt::FramelessWindowHint | Qt::BypassWindowManagerHint);
    else if (trace && QGuiApplication::platformName()=="cocoa")
        window->setFlags(Qt::WindowDoesNotAcceptFocus | Qt::FramelessWindowHint);
    QObject::connect(window, &QQuickWindow::beforeRendering, window, [] {
        if (auto gl = QOpenGLContext::currentContext())
            std::fprintf(stderr,"GPU: %s\n",gl->functions()->glGetString(GL_RENDERER));
    }, Qt::ConnectionType(Qt::DirectConnection | Qt::SingleShotConnection));
    window->resize(qRound(width/window->devicePixelRatio()), qRound((width*9./16)/window->devicePixelRatio()));
    QFile video;
#ifdef Q_OS_WIN
    if (!still && !bench) _setmode(_fileno(stdout),_O_BINARY);
#endif
    if (!still && !bench && !video.open(stdout,QIODevice::WriteOnly)) return 8;
    auto step = [window](double dt) {
        return QMetaObject::invokeMethod(window,"tick",Q_ARG(QVariant,QVariant(dt)));
    };
    QElapsedTimer time;
    // Local SVG data URLs still decode asynchronously. Wait before the
    // first frame so capture and benchmarks do not record empty app tiles.
    if (args.contains("--apps") || args.contains("--app-tour")) {
        time.start();
        for (;;) {
            QCoreApplication::processEvents();
            QVariant ready;
            if (!QMetaObject::invokeMethod(window,"appMasksReady",Q_RETURN_ARG(QVariant,ready)))
                return 9;
            if (ready.toBool()) break;
            if (time.elapsed()>10000) {
                qWarning() << "App artwork did not load";
                return 10;
            }
            QThread::msleep(5);
        }
    }
    QVector<qint64> times;
    for(int i=bench?-12:-3;i<count;++i) {
        if(!step(i<0?0.:i==0?start:bench?double(duration)/count:1./fps)) return 9;
        QCoreApplication::processEvents();
        auto frame = window->grabWindow();
        if (frame.isNull() || !window->property("issue").toString().isEmpty()) {
            qWarning() << "Failed frame" << i << window->property("issue");
            return 10;
        }
        if (i<0) { time.start(); continue; }
        if (i==0 && !window->property("rendering").toBool()) {
            std::fprintf(stderr,"Plasma renderer is unavailable\n");
            return 10;
        }
        if (bench && frame.size() != QSize(width,width*9/16)) {
            std::fprintf(stderr,"Expected width %d, received %dx%d\n",width,frame.width(),frame.height());
            return 10;
        }
        if (bench) { times.append(time.nsecsElapsed()); time.restart(); continue; }
        if (frame.width()!=width || frame.height()!=width*9/16)
            frame=frame.scaled(width,width*9/16,Qt::IgnoreAspectRatio,Qt::SmoothTransformation);
        if (still) return frame.save("garden.png")?0:11;
        auto rgba = frame.convertToFormat(QImage::Format_RGBA8888);
        if (video.write(reinterpret_cast<const char *>(rgba.constBits()),rgba.sizeInBytes())!=rgba.sizeInBytes()) return 12;
    }
    if (bench) {
        if (trace) {
            for (int i=0; i<times.size(); ++i)
                std::fprintf(stderr,"sample %d %.4f\n",i,times[i]/1.e6);
        }
        std::sort(times.begin(),times.end());
        std::fprintf(stderr,"%d frames %dx%d including readback, ms p50 %.3f p95 %.3f p99 %.3f\n",
                     count,width,width*9/16,times[count/2]/1.e6,
                     times[count*95/100]/1.e6,times[count*99/100]/1.e6);
    } else qInfo() << count << "frames in" << time.elapsed() << "ms";
    return 0;
}

// One rounded attack with a quiet fifth and a short, fading overtone.
// Render locally and keep the peak well below full scale, independent of
// the ambience level. No file, audio input or persistent output stream.
static QByteArray timerBellPcm(int rate) {
    const int frames = rate * 3 / 2;
    QByteArray pcm;
    pcm.reserve(frames * 2 * sizeof(qint16));
    for (int i=0; i<frames; ++i) {
        const double t = double(i) / rate;
        const double phase = 6.283185307179586 * t;
        const double attack = 1. - std::exp(-38.*t);
        const double fall = std::exp(-2.9*t);
        const double tail = std::min(1., (frames-1-i)*5./rate);
        const double note = std::sin(523.25*phase) + .26*std::sin(784.*phase)
                          + .09*fall*std::sin(1048.*phase);
        const qint16 sample = qint16(5100. * attack * attack * fall * tail * note);
        const qint16 stereo[2] = {sample, sample};
        pcm.append(reinterpret_cast<const char *>(stereo), sizeof(stereo));
    }
    return pcm;
}

static QAudioSink *playTimerBell(QQuickWindow *window) {
    const auto output = QMediaDevices::defaultAudioOutput();
    if (output.isNull()) return nullptr;
    QAudioFormat format;
    format.setSampleRate(output.preferredFormat().sampleRate());
    format.setChannelCount(2);
    format.setSampleFormat(QAudioFormat::Int16);
    if (!output.isFormatSupported(format)) return nullptr;
    auto sink = new QAudioSink(output, format, window);
    auto buffer = new QBuffer(sink);
    buffer->setData(timerBellPcm(format.sampleRate()));
    buffer->open(QIODevice::ReadOnly);
    sink->start(buffer);
    QTimer::singleShot(2000, sink, &QObject::deleteLater);
    return sink;
}

// QML animation timers may pause when Home is minimized or behind a game.
// Keep the owner poll on the event loop, independent of frame presentation.
static void startCalendarClock(QQuickWindow *window) {
    if (window->metaObject()->indexOfMethod("calendarPulse()")<0) return;
    auto clock = new QTimer(window);
    QObject::connect(clock,&QTimer::timeout,window,[window] {
        QMetaObject::invokeMethod(window,"calendarPulse");
    });
    clock->start(1000);
}

static std::pair<QSoundEffect *, QSoundEffect *> soundscape(QQuickWindow *window) {
    startCalendarClock(window);
    // Keep all five seamless loops on the same timeline. Only gain changes
    // during a weather front or a change of light. No microphone or network.
    QVector<QSoundEffect *> layers;
    for (const auto &name : {"air", "water", "leaves", "rain", "wildlife"}) {
        auto layer = new QSoundEffect(window);
        layer->setLoopCount(QSoundEffect::Infinite);
        layer->setVolume(0);
        layer->setSource(QUrl("qrc:/" + QString::fromLatin1(name) + ".wav"));
        layers.append(layer);
    }
    auto effect = layers.first();
    auto storm = new QSoundEffect(window);
    storm->setVolume(0);
    storm->setSource(QUrl("qrc:/storm.wav"));
    const bool checking = QCoreApplication::arguments().contains("--audio-check");
    auto update = new QTimer(effect);
    QObject::connect(update,&QTimer::timeout,effect,[checking,layers,storm,window,previous=25.,calls=true,interval=6500,callWindow=QElapsedTimer(),
            bell=QPointer<QAudioSink>(),lastCue=0]() mutable {
        const bool muted = window->property("muted").toBool();
        const bool quiet = muted || !window->isVisible() || window->property("clientForeground").toBool()
            || window->property("pauseForest").toBool();
        const bool allowBell = !muted && window->property("linked").toBool();
        const int cue = window->property("timerChimeCount").toInt();
        if (!allowBell && bell) {
            bell->reset();
            bell->deleteLater();
            bell.clear();
        }
        if (cue != lastCue) {
            lastCue = cue;
            if (allowBell && !bell) bell = playTimerBell(window);
        }
        const auto levels = window->property("forestLevels").value<QJSValue>().toVariant().toList();
        // Let the wildlife track run under silence between short, irregular
        // windows. No restart at a weather change or at the 24-second seam.
        if (quiet) callWindow.invalidate();
        else if (!callWindow.isValid()) { calls=true; interval=6500; callWindow.start(); }
        else if (callWindow.hasExpired(interval)) {
            calls=!calls;
            interval=calls ? 6500 : QRandomGenerator::global()->bounded(45000,155000) *
                (window->property("rareCalls").toBool() ? 3 : 1);
            callWindow.start();
        }
        const float volume = quiet ? 0.f : bell ? .10f : .8f-.55f*window->property("shot").toFloat();
        for (int i=0; i<layers.size(); ++i) {
            auto layer = layers[i];
            if (layer->status()!=QSoundEffect::Ready) continue;
            if (!layer->isPlaying() && (!quiet || checking))
                layer->play();
            const float target = i==4 && !calls ? 0.f : volume * levels.value(i).toFloat();
            layer->setVolume(quiet ? 0.f : layer->volume() + (target-layer->volume())*.08f);
            if (quiet && layer->isPlaying() && !checking)
                layer->stop();
        }
        const double second = window->property("weatherTime").toDouble();
        if (storm->status()==QSoundEffect::Ready) {
            if (second<previous && second<1.) storm->play();
            if (second>=24. && storm->isPlaying()) storm->stop();
            previous=second;
        }
        const float thunder = volume * levels.value(5).toFloat();
        storm->setVolume(quiet ? 0.f : storm->volume() + (thunder-storm->volume())*.14f);
    });
    update->start(32);
    return {effect,storm};
}
