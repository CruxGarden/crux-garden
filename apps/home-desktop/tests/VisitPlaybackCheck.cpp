#include "../garden-view/VisitLinkSession.h"
#include <QQuickView>
#include <QQmlContext>

#include <QGuiApplication>
#include <QQuickWindow>
#include <QElapsedTimer>
#include <QThread>
#include <iostream>

#define CHECK(test) do { if (!(test)) { \
    std::cerr << "Visit playback check failed on line " << __LINE__ << ": " #test << std::endl; \
    return 1; \
} } while (false)

struct MemoryCamera final : VisitCamera::Capture {
    bool running=false,connected=true;
    int opens=0;
    QByteArray open() override {
        if (++opens==2) return {}; // Simulate one unavailable device on the personal retry.
        running=true;
        return currentId();
    }
    QByteArray currentId() const override { return connected ? "simulated" : ""; }
    QVideoFrame take() override {
        QImage image(320,180,QImage::Format_RGB32);
        image.fill(Qt::magenta);
        return QVideoFrame(image);
    }
    void close() override { running=false; }
};

struct MemoryInput final : VisitMicrophone::Capture {
    int opens=0;
    bool running=false;
    QByteArray data;
    QByteArray open(const QAudioFormat &,qsizetype) override {
        ++opens;
        if (opens==2) return {}; // Simulate one unavailable device on the personal retry.
        running=true;
        return currentId();
    }
    QByteArray currentId() const override { return "test"; }
    qint64 available() const override { return data.size(); }
    QByteArray read(qsizetype n) override {
        const auto bytes=data.left(n);
        data.remove(0,n);
        return bytes;
    }
    void close() override { running=false; }
};

struct MemoryOutput final : VisitPlayback::Audio {
    QAudioFormat format;
    qsizetype capacity=0;
    int opens=0,writes=0;
    bool running=false,unavailable=false,partial=false;
    QByteArray queued;
    bool open(const QAudioFormat &request,qsizetype limit) override {
        ++opens;
        format=request;
        capacity=limit;
        running=!unavailable;
        return running;
    }
    qsizetype buffered() const override { return queued.size(); }
    qint64 write(const QByteArray &data) override {
        ++writes;
        if (!running) return -1;
        if (partial) return 1;
        queued.append(data);
        return data.size();
    }
    void reset() override { running=false; queued.clear(); }
};

static QByteArray picture(int width=640,int height=360,const char *format="JPEG") {
    QImage image(width,height,QImage::Format_RGB32);
    image.fill(Qt::green);
    QBuffer buffer;
    if (!buffer.open(QIODevice::WriteOnly) || !image.save(&buffer,format)) return {};
    return buffer.data();
}
static QString encoded(const QByteArray &bytes) { return QString::fromLatin1(bytes.toBase64()); }

// A legal JPEG comment fills the packet up to the requested boundary.
static QByteArray padded(QByteArray jpeg,int length) {
    const int count=length-jpeg.size()-2;
    QByteArray extra("\xff\xfe",2);
    extra.append(char(count>>8)).append(char(count&255)).append(QByteArray(count-2,' '));
    jpeg.insert(2,extra);
    return jpeg;
}

template<class F> static bool waitFor(F condition) {
    QElapsedTimer elapsed;
    elapsed.start();
    while (elapsed.elapsed()<2500) {
        QCoreApplication::processEvents();
        if (condition()) return true;
        QThread::msleep(5);
    }
    return false;
}

int main(int argc,char **argv) {
    qputenv("QT_QPA_PLATFORM","offscreen");
    qputenv("QT_QUICK_BACKEND","software");
    qputenv("QT_QUICK_CONTROLS_STYLE","Basic");
    QGuiApplication app(argc,argv);
    QQuickWindow window;
    window.setColor(Qt::black);
    window.resize(320,180);
    QQuickItem display(window.contentItem());
    display.setSize({320,180});
    window.show();
    auto green=[&] {
        const auto image=window.grabWindow();
        return !image.isNull() && image.pixelColor(100,80).green()>220;
    };
    CHECK(waitFor([&]{ return window.isExposed(); }));
    auto sink=std::make_unique<MemoryOutput>();
    auto *speaker=sink.get();
    VisitPlayback playback(std::move(sink));
    QList<QByteArray> accepted;
    int stopped=0;
    playback.played=[&](const QByteArray &pcm) { accepted.append(pcm); };
    playback.stopped=[&] { ++stopped; };
    CHECK(playback.metaObject()->indexOfSignal("played(QByteArray)")==-1);
    const auto video=[&](const QByteArray &jpeg) { playback.receive({{"video",encoded(jpeg)}}); };
    const auto audio=[&](const QByteArray &pcm) { playback.receive({{"audio",encoded(pcm)}}); };
    int changes=0,failures=0;
    QObject::connect(&playback,&VisitPlayback::activeChanged,[&]{ ++changes; });
    QObject::connect(&playback,&VisitPlayback::unavailable,[&]{ ++failures; });
    const auto jpeg=picture();
    CHECK(!jpeg.isEmpty() && jpeg.size()<49152);
    video(jpeg);
    CHECK(!playback.active());
    CHECK(playback.setProperty("sink",QVariant::fromValue(&display)));
    CHECK(playback.sink()==&display);
    CHECK(playback.metaObject()->indexOfMethod("receive(QJsonObject)")==-1);
    CHECK(playback.metaObject()->indexOfMethod("reset()")==-1);
    playback.receive({{"video",encoded(jpeg)},{"clear",true}});
    playback.receive({{"video",encoded(jpeg)+"!!!!"}});
    playback.receive({{"video",true}});
    video(jpeg.chopped(2));
    video(picture(641,360));
    video(picture(640,361));
    video(picture(40,40,"PNG"));
    video(padded(jpeg,49153));
    CHECK(!green() && !playback.active() && changes==0);
    video(padded(jpeg,49152));
    CHECK(playback.property("active").toBool() && waitFor(green));
    video(picture(160,90));
    CHECK(waitFor(green) && changes==1);
    playback.receive({{"clear",false}});
    playback.receive({{"clear","true"}});
    playback.receive({{"clear",true},{"key","unexpected"}});
    CHECK(green() && changes==1);

    // No QAudioSink or physical device is constructed by this fixture.
    const QByteArray packet(4800,'\0');
    audio({});
    audio(packet.chopped(1));
    audio(packet+"xx");
    playback.receive({{"audio",encoded(packet)},{"clear",true}});
    playback.receive({{"audio","AAB="}});
    playback.receive({{"audio","AAAA%%=="}});
    CHECK(speaker->opens==0 && accepted.isEmpty());
    audio(packet);
    CHECK(speaker->running && speaker->queued==packet && speaker->opens==1);
    CHECK(speaker->format.sampleRate()==24000 && speaker->format.channelCount()==1 &&
          speaker->format.sampleFormat()==QAudioFormat::Int16 && speaker->capacity==9600);
    playback.receive({{"clear",true}});
    CHECK(!playback.active() && !green() && changes==2);
    CHECK(speaker->running && speaker->queued==packet);
    audio(packet);
    audio(packet);
    CHECK(speaker->queued.size()==9600 && speaker->writes==2);
    CHECK(accepted.size()==2 && accepted[0]+accepted[1]==speaker->queued);
    speaker->queued.remove(0,2);
    audio(packet.left(2));
    CHECK(speaker->queued.size()==9600 && speaker->writes==3);
    CHECK(accepted.size()==3 && accepted.last().size()==2);
    video(jpeg);
    playback.reset();
    CHECK(!speaker->running && speaker->queued.isEmpty() && !playback.active());
    CHECK(!green() && changes==4);

    // Rebinding or destroying a QML output must never transfer the last frame.
    video(jpeg);
    {
        QQuickItem other(window.contentItem());
        other.setSize({320,180});
        playback.setSink(&other);
        CHECK(waitFor([&]{ return !green(); }) && !playback.active());
        video(jpeg);
        CHECK(playback.active() && waitFor(green));
    }
    CHECK(!playback.active() && playback.sink()==nullptr);
    playback.setSink(&display);

    const int beforeTimeout=stopped;
    audio(packet);
    video(jpeg);
    CHECK(waitFor([&]{ return !speaker->running && !playback.active(); }));
    CHECK(!green() && speaker->queued.isEmpty() && stopped>beforeTimeout);
    audio(packet);
    CHECK(speaker->running);
    playback.reset();
    speaker->unavailable=true;
    const auto before=speaker->opens;
    const auto beforeFailure=accepted.size();
    CHECK(failures==0);
    video(jpeg);
    CHECK(playback.active());
    audio(packet);
    audio(packet);
    video(jpeg);
    CHECK(failures==1 && !playback.active() && !green());
    CHECK(!speaker->running && speaker->opens==before+1);
    playback.reset();
    speaker->unavailable=false;
    speaker->partial=true;
    audio(packet);
    CHECK(!speaker->running && speaker->queued.isEmpty() && failures==2);
    CHECK(accepted.size()==beforeFailure);
    window.hide();
    auto input=std::make_unique<MemoryInput>();
    auto *capture=input.get();
    auto device=std::make_unique<MemoryCamera>();
    auto *lens=device.get();
    auto output=std::make_unique<MemoryOutput>();
    auto *tvSpeaker=output.get();
    auto microphone=std::make_unique<VisitMicrophone>(std::move(input));
    auto *source=microphone.get();
    VisitLinkSession link(std::move(microphone),
                          std::make_unique<VisitCamera>(std::move(device)),std::move(output));
    const auto *player=qobject_cast<VisitPlayback *>(link.player());
    CHECK(player && !player->played && !player->stopped);
    link.requestMic();
    link.confirmMic();
    CHECK(capture->opens==0);
    QJsonObject last;
    int sentFrames=0,sentVoice=0;
    link.post=[&](QJsonObject msg) {
        if (msg.value("action")=="camera") ++sentFrames;
        if (msg.value("action")=="voice") ++sentVoice;
        last=msg;
        return true;
    };
    link.start("192.168.1.10:45678");
    const auto attempt=last.value("id");
    link.receive({{"id",attempt},{"state","compare"},{"code","00012345"}},false);
    link.receive({{"id",attempt},{"state","ready"}},true,"chooseCall");
    link.displayChanged("reviewVideo");
    link.watch();
    CHECK(!link.requested());
    link.displayChanged("waitingControls");
    link.displayChanged("waitingControls");
    link.watch();
    CHECK(!link.requested());
    link.displayChanged("liveVideo");
    CHECK(!link.requested() && capture->opens==0 && lens->opens==0);
    QQuickView view;
    view.rootContext()->setContextProperty("testLink",&link);
    view.setSource(QUrl("qrc:/test/PlaybackScene.qml"));
    CHECK(view.status()==QQuickView::Ready);
    view.show();
    view.requestActivate();
    CHECK(waitFor([&]{return view.isExposed() && view.rootObject()->property("ready").toBool();}));
    auto press=[&](int key) {
        QKeyEvent down(QEvent::KeyPress,key,Qt::NoModifier),up(QEvent::KeyRelease,key,Qt::NoModifier);
        QCoreApplication::sendEvent(&view,&down);
        QCoreApplication::sendEvent(&view,&up);
        QCoreApplication::processEvents();
    };
    press(Qt::Key_Down);
    press(Qt::Key_Down);
    press(Qt::Key_Return);
    CHECK(link.requested() && !link.receiving() && last.value("action")=="watch");
    const QJsonObject msg{{"id",attempt},{"state","media"},{"video",encoded(jpeg)},
                          {"received",QDateTime::currentMSecsSinceEpoch()}};
    auto hasPicture=[&] {
        const auto image=view.grabWindow();
        if (image.isNull()) return false;
        const auto rgb=image.pixelColor(image.width()/4,image.height()/2);
        return rgb.green()>230 && rgb.red()<20 && rgb.blue()<20;
    };
    CHECK(!hasPicture());
    link.receive(msg,true);
    CHECK(waitFor(hasPicture));
    CHECK(capture->opens==0);
    press(Qt::Key_Down);
    press(Qt::Key_Down);
    press(Qt::Key_Return);
    CHECK(last.value("action")=="requestMic" && link.micState()=="waiting");
    link.confirmMic();
    CHECK(!capture->running && capture->opens==0);
    const QJsonObject compare{{"state","compareMic"},{"id",attempt},{"code","00034177"}};
    link.receive(compare,true);
    CHECK(link.micDigits()=="00034177" && !capture->running);
    CHECK(!player->played);
    press(Qt::Key_Down);
    press(Qt::Key_Return);
    CHECK(capture->running && capture->opens==1 && link.micState()=="live");
    CHECK(player->played && player->stopped);
    capture->data=QByteArray(2400,'X');
    CHECK(waitFor([&]{return last.value("action")=="voice";}));
    CHECK(last.value("data")==encoded(QByteArray(2400,'X')));
    // A live microphone is not a camera grant. The owner sends
    // digits, then the TV separately previews and shares via D-pad.
    link.previewCamera();
    link.shareCamera();
    CHECK(lens->opens==0);
    press(Qt::Key_Down);
    press(Qt::Key_Return);
    CHECK(last.value("action")=="requestCamera" && link.cameraState()=="waiting");
    link.previewCamera();
    CHECK(lens->opens==0);
    const QJsonObject cameraGrant{{"state","compareCamera"},{"id",attempt},{"code","00041051"}};
    link.receive(cameraGrant,true);
    CHECK(link.cameraDigits()=="00041051" && lens->opens==0);
    press(Qt::Key_Down);
    press(Qt::Key_Return);
    CHECK(lens->running && link.cameraState()=="preview");
    link.shareCamera();
    CHECK(link.cameraState()=="preview");
    CHECK(waitFor([&] {
        const auto image=view.grabWindow();
        if (image.isNull()) return false;
        const auto pixel=image.pixelColor(image.width()/4,image.height()/2);
        return pixel.red()>220 && pixel.blue()>220 && pixel.green()<25;
    }));
    CHECK(sentFrames==0 && capture->running);
    press(Qt::Key_Down);
    press(Qt::Key_Return);
    CHECK(link.cameraState()=="live" && waitFor([&]{return sentFrames>0;}));
    CHECK(last.value("action")=="camera" && capture->running);
    link.displayChanged("mutingVideo");
    link.displayChanged("mutedVideo");
    CHECK(lens->running);
    link.displayChanged("muted");
    CHECK(!lens->running && capture->running && link.cameraState()=="stopped");
    press(Qt::Key_Back);
    CHECK(!capture->running && !lens->running);
    CHECK(!player->played && !player->stopped);
    link.receive(compare,true);
    link.confirmMic();
    CHECK(capture->opens==1);

    CHECK(waitFor([&]{return view.rootObject()->property("closed").toBool();}));
    CHECK(!link.requested() && !link.receiving() && last.value("action")=="cancel");
    link.receive(msg,true);
    CHECK(!link.receiving() && !hasPicture());
    // An old approval cannot unlock a replacement session. An unplugged
    // source must end the grant and explain why, without opening another.
    link.start("192.168.1.10:45678");
    const auto retry=last.value("id");
    CHECK(retry!=attempt);
    link.receive({{"id",retry},{"state","compare"},{"code","00012345"}},false);
    link.receive({{"id",retry},{"state","ready"}},true,"incomingBoth");
    link.displayChanged("reviewAudio");
    link.displayChanged("waitingControls");
    link.displayChanged("muted");
    link.displayChanged("liveVideo"); // A late stage cannot upgrade this link.
    link.watch();
    auto fresh=msg;
    fresh.insert("id",retry);
    fresh.insert("received",QDateTime::currentMSecsSinceEpoch());
    link.receive(fresh,true);
    link.receive(cameraGrant,true);
    link.requestCamera(); // This time the call is audio only.
    link.previewCamera();
    CHECK(lens->opens==1 && link.cameraState().isEmpty());
    link.requestMic();
    link.receive(compare,true);
    link.confirmMic();
    CHECK(capture->opens==1 && link.micState()=="waiting");
    auto grant=compare;
    grant.insert("id",retry);
    link.receive(grant,true);
    link.confirmMic();
    QCoreApplication::processEvents();
    CHECK(capture->opens==2 && !capture->running && last.value("action")=="cancel");
    CHECK(link.state()=="micUnavailable" && !link.receiving() && link.micDigits().isEmpty());
    link.start("192.168.1.10:45678");
    const auto third=last.value("id");
    link.receive({{"id",third},{"state","compare"},{"code","00012345"}},false);
    link.receive({{"id",third},{"state","ready"}},true,"mutedVideo");
    link.watch();
    fresh.insert("id",third);
    fresh.insert("received",QDateTime::currentMSecsSinceEpoch());
    link.receive(fresh,true);
    link.requestCamera();
    link.receive(cameraGrant,true);
    link.previewCamera();
    CHECK(lens->opens==1 && link.cameraState()=="waiting");
    auto approved=cameraGrant;
    approved.insert("id",third);
    link.receive(approved,true);
    link.previewCamera();
    CHECK(lens->opens==2 && !lens->running && link.state()=="cameraUnavailable");
    CHECK(link.cameraDigits().isEmpty() && last.value("action")=="cancel");

    // Playing the other households never moves the inputs by itself.
    link.start("192.168.1.10:45678");
    const auto group=last.value("id");
    link.receive({{"id",group},{"state","compare"},{"code","00012345"}},false);
    link.receive({{"id",group},{"state","ready"}},true,"incomingBoth");
    link.displayChanged("reviewVideo");
    link.displayChanged("waitingGroup");
    link.displayChanged("waitingGroup");
    link.watch();
    CHECK(link.linked() && !link.requested());
    link.displayChanged("groupLiveVideo");
    CHECK(link.linked() && !link.requested());
    auto *scene=view.rootObject();
    CHECK(scene->setProperty("stage","groupLiveVideo"));
    CHECK(QMetaObject::invokeMethod(scene,"openPanel"));
    CHECK(waitFor([&]{return scene->property("ready").toBool();}));
    press(Qt::Key_Down);
    press(Qt::Key_Down);
    press(Qt::Key_Return);
    CHECK(link.requested() && !link.receiving() && last.value("action")=="watch");
    CHECK(!hasPicture() && tvSpeaker->opens==0);
    const auto media=[&](const QString &kind,QJsonValue data) {
        link.receive({{"id",group},{"state","media"},{kind,data},{"received",QDateTime::currentMSecsSinceEpoch()}},
                     true,scene->property("stage").toString());
    };
    media("video",encoded(jpeg));
    CHECK(waitFor(hasPicture));
    media("audio",encoded(packet));
    CHECK(tvSpeaker->running && tvSpeaker->queued==packet);
    press(Qt::Key_Down); // Mute on the computer
    press(Qt::Key_Down); // Request TV mic
    press(Qt::Key_Return);
    CHECK(last.value("action")=="requestMic" && link.micState()=="waiting");
    auto groupGrant=compare;
    groupGrant.insert("id",group);
    link.receive(groupGrant,true,"groupLiveVideo");
    link.confirmMic(); // Comparison before the muted poll cannot open the device.
    CHECK(link.micState()=="compare" && capture->opens==2);
    const int personalFrames=sentFrames;
    for (const QString stage:{"groupMutingVideo","groupMutedVideo","groupSwitching","groupMuted"}) {
        link.displayChanged(stage);
        CHECK(scene->setProperty("stage",stage));
        if (stage=="groupMutedVideo") {
            CHECK(!capture->running);
            press(Qt::Key_Down);
            press(Qt::Key_Return);
            CHECK(capture->running && link.micState()=="live");
            capture->data=QByteArray(2400,'G');
            CHECK(waitFor([&]{return last.value("action")=="voice";}));
            CHECK(last.value("data")==encoded(QByteArray(2400,'G')));
            // The mic grant cannot open the camera. Request separately,
            // compare, preview privately, then choose to share with the group.
            press(Qt::Key_Down);
            press(Qt::Key_Return);
            CHECK(last.value("action")=="requestCamera" && link.cameraState()=="waiting");
            link.receive(cameraGrant,true,stage);
            link.previewCamera();
            CHECK(lens->opens==2 && link.cameraState()=="waiting");
            auto groupCamera=cameraGrant;
            groupCamera.insert("id",group);
            groupCamera.insert("code","00112345");
            link.receive(groupCamera,true,stage);
            CHECK(link.cameraDigits()=="00112345" && !lens->running);
            press(Qt::Key_Down);
            press(Qt::Key_Return);
            CHECK(lens->running && link.cameraState()=="preview");
            CHECK(waitFor([&]{return link.preview()->property("active").toBool();}));
            CHECK(sentFrames==personalFrames && capture->running);
            press(Qt::Key_Down);
            press(Qt::Key_Return);
            CHECK(link.cameraState()=="live" && waitFor([&]{return sentFrames>personalFrames;}));
            CHECK(!link.preview()->property("active").toBool() && capture->running);
        } else {
            link.requestCamera();
            link.previewCamera();
            CHECK(!lens->running && !link.preview()->property("active").toBool());
            CHECK(link.cameraState()==(stage=="groupMutingVideo" ? "" : "stopped"));
        }
        CHECK(link.receiving() && link.player()->property("active").toBool());
    }
    CHECK(lens->opens==3 && capture->opens==3 && capture->running);
    media("audio",encoded(packet));
    CHECK(tvSpeaker->writes==2 && tvSpeaker->opens==1);
    media("clear",true);
    CHECK(waitFor([&]{return !hasPicture();}));
    media("video",encoded(jpeg));
    CHECK(waitFor(hasPicture));
    press(Qt::Key_Back);
    CHECK(waitFor([&]{return scene->property("closed").toBool();}));
    CHECK(last.value("action")=="cancel" && !link.linked() && !capture->running && !tvSpeaker->running && !hasPicture());
    media("audio",encoded(packet));
    CHECK(tvSpeaker->writes==2);

    // Even when the owner was already muted, a relink needs fresh approval.
    // If their microphone comes back, never transmit both inputs.
    link.start("192.168.1.10:45678");
    const auto relink=last.value("id");
    link.receive({{"id",relink},{"state","compare"},{"code","00012345"}},false);
    link.receive({{"id",relink},{"state","ready"}},true,"groupMuted");
    link.watch();
    link.receive({{"id",relink},{"state","media"},{"audio",encoded(packet)},
                  {"received",QDateTime::currentMSecsSinceEpoch()}},true,"groupMuted");
    link.requestCamera();
    CHECK(link.cameraState().isEmpty() && last.value("action")=="watch");
    link.requestMic();
    link.receive(groupGrant,true,"groupMuted");
    link.confirmMic();
    CHECK(link.micState()=="waiting" && !capture->running && capture->opens==3);
    groupGrant.insert("id",relink);
    groupGrant.insert("code","00052180");
    link.receive(groupGrant,true,"groupMuted");
    link.confirmMic();
    CHECK(capture->running && capture->opens==4);
    // Compare the native wire block to an independent filter with exactly
    // one accepted speaker block. Prior grants must not feed this one.
    tvSpeaker->queued.clear();
    const QByteArray reference(2400,'R'),nearEnd(2400,'M');
    link.receive({{"id",relink},{"state","media"},{"audio",encoded(reference)},
                  {"received",QDateTime::currentMSecsSinceEpoch()}},true,"groupMuted");
    CHECK(tvSpeaker->queued==reference);
    VisitEcho expected;
    expected.reset();
    expected.played(tvSpeaker->queued);
    const auto filtered=expected.filter(encoded(nearEnd));
#ifdef HOME_TV_ECHO
    CHECK(filtered!=encoded(nearEnd));
#endif
    capture->data=nearEnd;
    CHECK(waitFor([&]{return last.value("action")=="voice";}));
    CHECK(!filtered.isEmpty() && last.value("data")==filtered);
    link.displayChanged("groupLive");
    CHECK(!capture->running && !link.linked() && last.value("action")=="cancel");
    CHECK(!player->played && !player->stopped);

    // Camera alone on a fresh link. Loss during private preview must not
    // leave a frozen image or send the preview to the group.
    link.start("192.168.1.10:45678");
    const auto cameraOnly=last.value("id");
    link.receive({{"id",cameraOnly},{"state","compare"},{"code","00012345"}},false);
    link.receive({{"id",cameraOnly},{"state","ready"}},true,"groupLiveVideo");
    link.watch();
    link.receive({{"id",cameraOnly},{"state","media"},{"audio",encoded(packet)},
                  {"received",QDateTime::currentMSecsSinceEpoch()}},true,"groupLiveVideo");
    link.requestCamera();
    link.receive({{"state","compareCamera"},{"id",cameraOnly},{"code","00232100"}},true,"groupLiveVideo");
    const auto beforeLoss=sentFrames;
    link.previewCamera();
    CHECK(lens->running && !capture->running && link.micState().isEmpty());
    CHECK(waitFor([&]{return link.preview()->property("active").toBool();}));
    lens->connected=false;
    CHECK(waitFor([&]{return link.state()=="cameraUnavailable";}));
    link.shareCamera();
    CHECK(!lens->running && !link.preview()->property("active").toBool() && sentFrames==beforeLoss);
    CHECK(!tvSpeaker->running && last.value("action")=="cancel");

    // Simulate a capture failure at the filter boundary. An empty result
    // must tear down the grant without sending an unfiltered fallback.
    const auto priorVoice=sentVoice;
    for (const QString stop:{"mute","filter","speaker"}) {
        link.start("192.168.1.10:45678");
        const auto freshId=last.value("id");
        link.receive({{"id",freshId},{"state","compare"},{"code","00012345"}},false);
        link.receive({{"id",freshId},{"state","ready"}},true,"muted");
        link.watch();
        link.receive({{"id",freshId},{"state","media"},{"audio",encoded(packet)},
                      {"received",QDateTime::currentMSecsSinceEpoch()}},true,"muted");
        link.requestMic();
        link.receive({{"id",freshId},{"state","compareMic"},{"code","00011022"}},true,"muted");
        link.confirmMic();
        CHECK(player->played && capture->running);
        if (stop=="mute") {
            link.silence();
            CHECK(link.linked() && !player->played && !player->stopped && !capture->running);
            link.cancel();
        } else if (stop=="speaker") {
            tvSpeaker->partial=true;
            link.receive({{"id",freshId},{"state","media"},{"audio",encoded(packet)},
                          {"received",QDateTime::currentMSecsSinceEpoch()}},true,"muted");
            CHECK(!capture->running && !player->played && !player->stopped);
            CHECK(waitFor([&]{ return !link.linked(); }));
        } else {
            source->sample({});
            CHECK(link.state()=="micUnavailable");
        }
        CHECK(!link.linked() && !capture->running && !player->played && !player->stopped);
        CHECK(last.value("action")=="cancel" && sentVoice==priorVoice);
    }
    return 0;
}
