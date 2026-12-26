#include "../garden-view/VisitCamera.h"
#include <QCoreApplication>
#include <QRandomGenerator>
#include <QThread>
#include <iostream>

#define CHECK(test) do { if (!(test)) { \
    std::cerr << "Visit camera check failed on line " << __LINE__ << ": " #test << std::endl; \
    return 1; \
} } while (false)

// No QCamera, media device discovery or actual images in this check.
struct FakeCamera final : VisitCamera::Capture {
    int opens=0,closes=0,takes=0;
    QByteArray selected="first",current="first";
    QVideoFrame frame;
    QElapsedTimer lastTake;
    bool replace=false,blocked=false;
    QByteArray open() override { ++opens; return selected; }
    QByteArray currentId() const override { return current; }
    QVideoFrame take() override {
        ++takes;
        lastTake.start();
        if (replace) current="second";
        if (blocked) QThread::msleep(330);
        return std::exchange(frame,{});
    }
    void close() override { ++closes; frame={}; }
};

template<class F> static bool waitFor(F condition,int ms=1500) {
    QElapsedTimer elapsed;
    elapsed.start();
    while (elapsed.elapsed()<ms) {
        QCoreApplication::processEvents();
        if (condition()) return true;
        QThread::msleep(3);
    }
    return false;
}

static QVideoFrame picture(int w,int h,Qt::GlobalColor color=Qt::green) {
    QImage image(w,h,QImage::Format_RGB32);
    image.fill(color);
    image.setText("owner","synthetic metadata");
    return QVideoFrame(image);
}

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    auto capture=std::make_unique<FakeCamera>();
    auto *input=capture.get();
    VisitCamera camera(std::move(capture));
    int failures=0;
    qint64 failureAfterTakeMs=-1;
    bool stoppedBeforeFailure=true;
    QList<QByteArray> frames;
    QList<qint64> arrivals;
    QElapsedTimer clock;
    clock.start();
    const auto receive=[&](QByteArray jpeg) {
        arrivals.append(clock.nsecsElapsed());
        frames.append(jpeg);
    };
    const auto failure=[&] {
        ++failures;
        if (input->lastTake.isValid()) failureAfterTakeMs=input->lastTake.elapsed();
        stoppedBeforeFailure &= !camera.active() && input->opens==input->closes;
    };
    const auto start=[&]{ return camera.start(receive,failure); };
    const auto stopped=[&]{ return !camera.active(); };
    camera.stop();
    CHECK(!camera.start({},failure) && !camera.start(receive,{}));
    CHECK(stopped() && input->opens==0 && input->closes==0);
    input->selected.clear();
    CHECK(!start() && stopped());
    input->selected="first";
    input->current="second";
    CHECK(!start() && stopped() && failures==0 && input->closes==2);
    input->current="first";
    // A real camera prepares frames on another thread. Do the synthetic
    // allocation before starting the live timer, with conversion still timed.
    auto preview=picture(64,48,Qt::red);
    auto firstFrame=picture(1280,720);
    CHECK(preview.isValid() && firstFrame.isValid());
    CHECK(start() && camera.active());
    CHECK(!start() && input->opens==3 && frames.isEmpty());

    input->frame=std::move(preview);
    camera.discardPreview();
    CHECK(!input->frame.isValid() && frames.isEmpty());
    input->frame=std::move(firstFrame);
    if (!waitFor([&]{return frames.size()==1;})) {
        std::cerr << "First synthetic frame missing. Active=" << camera.active()
                  << " failures=" << failures << " takes=" << input->takes
                  << " frames=" << frames.size()
                  << " failureAfterTakeMs=" << failureAfterTakeMs << std::endl;
        return 1;
    }
    auto result=QImage::fromData(frames.last(),"JPEG");
    CHECK(result.size()==QSize(640,360) && result.pixelColor(50,50).green()>235);
    CHECK(result.textKeys().isEmpty() && !frames.last().contains("synthetic metadata"));
    input->frame=picture(640,480);
    CHECK(waitFor([&]{return frames.size()==2;}));
    CHECK(QImage::fromData(frames.last(),"JPEG").size()==QSize(480,360));
    input->frame=picture(120,80);
    input->frame.setRotation(QtVideo::Rotation::Clockwise90);
    CHECK(waitFor([&]{return frames.size()==3;}));
    CHECK(QImage::fromData(frames.last(),"JPEG").size()==QSize(80,120));

    // High detail can exceed the wire limit at normal JPEG quality.
    QRandomGenerator random(3);
    QImage noise(640,360,QImage::Format_RGB32);
    for (int y=0;y<noise.height();++y)
        for (int x=0;x<noise.width();++x) noise.setPixel(x,y,random.generate()|0xff000000);
    CHECK(waitFor([&] {
        input->frame=QVideoFrame(noise);
        return frames.size()==7;
    }));
    for (int i=0;i<frames.size();++i) {
        CHECK(frames[i].size()<=49152 && frames[i].toBase64().size()<=65536);
        const auto decoded=QImage::fromData(frames[i],"JPEG");
        CHECK(!decoded.isNull() && decoded.width()<=640 && decoded.height()<=360);
        if (i) CHECK(arrivals[i]-arrivals[i-1]>=99000000);
    }
    input->frame=picture(32,32);
    camera.stop();
    camera.stop();
    CHECK(!input->frame.isValid() && stopped() && input->closes==3 && failures==0);
    const auto sent=frames.size();

    // No stale frame after a restart, unplug, or a change during capture.
    CHECK(start());
    CHECK(!waitFor([&]{return frames.size()!=sent;},80));
    input->current.clear();
    CHECK(waitFor(stopped) && failures==1);
    input->current="first";
    CHECK(start());
    input->frame=picture(64,64);
    input->replace=true;
    CHECK(waitFor(stopped) && failures==2);
    input->replace=false;
    input->current="first";
    CHECK(start());
    input->frame=picture(4097,10);
    CHECK(waitFor(stopped) && failures==3);
    CHECK(start());
    input->frame=picture(64,64);
    input->blocked=true;
    CHECK(waitFor(stopped) && failures==4);
    input->blocked=false;
    CHECK(start());
    input->frame=picture(64,64);
    QThread::msleep(330);
    CHECK(waitFor(stopped) && failures==5);
    CHECK(start());
    CHECK(waitFor(stopped,3500) && failures==6 && frames.size()==sent);

    // A valid frame followed by a silent source must expire, not repeat.
    CHECK(start());
    input->frame=picture(64,64);
    CHECK(waitFor([&]{return frames.size()==sent+1;}));
    CHECK(waitFor(stopped) && failures==7 && stoppedBeforeFailure);
    CHECK(frames.size()==sent+1 && input->opens==input->closes);
    CHECK(camera.start([&](QByteArray jpeg) { camera.stop(); receive(jpeg); },failure));
    input->frame=picture(64,64);
    CHECK(waitFor(stopped) && failures==7 && frames.size()==sent+2);
    CHECK(input->opens==input->closes);
    return 0;
}
