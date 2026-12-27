#include "../garden-view/VisitMicrophone.h"
#include <QCoreApplication>
#include <QThread>
#include <cstring>
#include <iostream>

#define CHECK(test) do { if (!(test)) { \
    std::cerr << "Visit microphone check failed on line " << __LINE__ << ": " #test << std::endl; \
    return 1; \
} } while (false)

// The fixture never constructs QAudioSource or enumerates system inputs.
struct FakeInput final : VisitMicrophone::Capture {
    int opens=0,closes=0,reads=0;
    QAudioFormat format;
    qsizetype capacity=0;
    QByteArray selected="first",current="first",pending;
    bool shortRead=false,changeOnRead=false,blocked=false;
    QByteArray open(const QAudioFormat &request,qsizetype limit) override {
        ++opens;
        format=request;
        capacity=limit;
        return selected;
    }
    QByteArray currentId() const override { return current; }
    qint64 available() const override {
        if (blocked) QThread::msleep(240);
        return pending.size();
    }
    QByteArray read(qsizetype count) override {
        ++reads;
        if (changeOnRead) current="second";
        const auto data=pending.left(shortRead ? count-1 : count);
        pending.remove(0,data.size());
        return data;
    }
    void close() override {
        ++closes;
        pending.clear();
    }
};

template<class F> static bool waitFor(F condition,int ms=2000) {
    QElapsedTimer elapsed;
    elapsed.start();
    while (elapsed.elapsed()<ms) {
        QCoreApplication::processEvents();
        if (condition()) return true;
        QThread::msleep(3);
    }
    return false;
}

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    auto capture=std::make_unique<FakeInput>();
    auto *input=capture.get();
    VisitMicrophone microphone(std::move(capture));
    int failures=0;
    bool stoppedBeforeFailure=true;
    QStringList packets;
    QObject::connect(&microphone,&VisitMicrophone::unavailable,[&] {
        ++failures;
        stoppedBeforeFailure &= !microphone.active() && input->pending.isEmpty();
    });
    QObject::connect(&microphone,&VisitMicrophone::sample,[&](const QString &data) { packets.append(data); });
    CHECK(microphone.metaObject()->indexOfMethod("start()")==-1);
    CHECK(microphone.metaObject()->indexOfMethod("stop()")==-1);
    microphone.stop();
    CHECK(!microphone.active() && input->opens==0 && input->closes==0);

    input->selected.clear();
    CHECK(!microphone.start() && !microphone.active() && failures==1);
    input->selected="first";
    input->current="second";
    CHECK(!microphone.start() && !microphone.active() && failures==2);
    input->current="first";
    CHECK(microphone.start() && microphone.active());
    CHECK(!microphone.start() && input->opens==3 && failures==2);
    CHECK(input->format.sampleRate()==24000 && input->format.channelCount()==1);
    CHECK(input->format.sampleFormat()==QAudioFormat::Int16 && input->capacity==7200);

    // A single marker distinguishes packet order and verifies the wire byte order.
    QByteArray block(2400,'\0');
    const qint16 marker=0x1234;
    std::memcpy(block.data(),&marker,sizeof(marker));
    const auto wire=QByteArray::fromHex("3412")+QByteArray(2398,'\0');
    const QByteArray empty(2400,'\0');
    input->pending=block.left(1600);
    CHECK(!waitFor([&]{return !packets.isEmpty();},40) && input->reads==0);
    input->pending+=block.mid(1600)+empty;
    CHECK(waitFor([&]{return packets.size()==2;}));
    CHECK(packets.first().size()==3200 && packets.first().toLatin1()==wire.toBase64());
    CHECK(packets.last().toLatin1()==empty.toBase64() && input->pending.isEmpty());
    input->pending=block.left(1000);
    microphone.stop();
    microphone.stop();
    CHECK(input->pending.isEmpty() && !microphone.active() && input->closes==3);

    // Stop before a stale queue, removed input or replacement can reach the pipe.
    const auto failed=[&]{ return waitFor([&]{return !microphone.active();}) && packets.size()==2; };
    CHECK(microphone.start());
    input->pending=block+empty+block;
    CHECK(failed() && failures==3 && input->reads==2);
    CHECK(microphone.start());
    input->pending=block;
    input->current.clear();
    CHECK(failed() && failures==4 && input->reads==2);
    input->current="first";
    CHECK(microphone.start());
    input->pending=block;
    input->changeOnRead=true;
    CHECK(failed() && failures==5);
    input->changeOnRead=false;
    input->current="first";
    CHECK(microphone.start());
    input->pending=block;
    input->shortRead=true;
    CHECK(failed() && failures==6);
    input->shortRead=false;
    CHECK(microphone.start());
    input->pending=block;
    QThread::msleep(240);
    CHECK(failed() && failures==7);
    CHECK(microphone.start());
    input->pending=block;
    input->blocked=true;
    CHECK(failed() && failures==8);
    input->blocked=false;
    CHECK(microphone.start());
    CHECK(failed() && failures==9 && stoppedBeforeFailure);
    CHECK(input->opens==input->closes);

    // Waiting for the device to produce its first byte can take longer
    // than completing a block. Never join old half-blocks to fresh data.
    CHECK(microphone.start());
    input->pending=block.left(1200);
    CHECK(waitFor([&]{return !microphone.active();},700));
    CHECK(failures==10 && packets.size()==2 && input->pending.isEmpty());

    // A synchronous refusal by the owner bridge must suppress the next block.
    QObject::connect(&microphone,&VisitMicrophone::sample,[&]{ microphone.stop(); });
    CHECK(microphone.start());
    input->pending=empty+block;
    CHECK(waitFor([&]{return !microphone.active();}));
    CHECK(!waitFor([&]{return packets.size()!=3;},40));
    CHECK(packets.last().toLatin1()==empty.toBase64() && failures==10);
    CHECK(input->opens==input->closes && input->pending.isEmpty());
    return 0;
}
