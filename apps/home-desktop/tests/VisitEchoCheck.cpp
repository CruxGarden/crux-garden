#include "../garden-view/VisitEcho.h"
#include <cmath>
#include <iostream>
#include <random>
#include <vector>

#ifndef HOME_TV_ECHO
#error This check needs the same SpeexDSP path as the OS
#endif

#define CHECK(x) do { if (!(x)) { std::cerr<<"Echo check failed at line "<<__LINE__<<'\n'; return false; } } while (0)

namespace {
constexpr int block=1200, rate=24000;
using Block=std::array<qint16,block>;
QString encode(const Block &pcm) {
    QByteArray le(block*2,Qt::Uninitialized);
    qToLittleEndian<qint16>(pcm.data(),block,le.data());
    return QString::fromLatin1(le.toBase64());
}
QByteArray speaker(const Block &pcm) {
    return {reinterpret_cast<const char *>(pcm.data()),block*2};
}

// In-memory numerical fixture only. The microphone sees a delayed,
// attenuated copy of the reference and a quieter reflection. A second
// independent input overlaps the reference during the final second.
bool trial(int delayMs) {
    VisitEcho echo;
    std::mt19937 rng(72);
    auto next=[&] { return int(rng()&0x3fff)-8192; };
    constexpr int count=160;
    const int delay=rate*delayMs/1000, reflection=delay+457;
    std::vector<qint16> history(reflection+block*count);
    double before=0,after=0,nearPower=0,cross=0;
    Block output{},input{},local{},clean{};
    for (int n=0;n<count;++n) {
        const bool talking=n>=count-20;
        for (int i=0;i<block;++i) {
            const int pos=reflection+n*block+i;
            history[pos]=output[i]=next();
            local[i]=talking ? next()/2 : 0;
            input[i]=history[pos-delay]/2+history[pos-reflection]/6+local[i];
        }
        auto pcm=speaker(output);
        // Split writes to verify the reference follows accepted samples.
        echo.played(pcm.left(626));
        echo.played(pcm.mid(626));
        const auto bytes=QByteArray::fromBase64(echo.filter(encode(input)).toLatin1());
        CHECK(bytes.size()==block*2);
        qFromLittleEndian<qint16>(bytes.constData(),block,clean.data());
        for (int i=0;i<block;++i) {
            if (talking) {
                nearPower+=double(local[i])*local[i];
                cross+=double(local[i])*clean[i];
            } else if (n>=count-60) {
                before+=double(input[i])*input[i];
                after+=double(clean[i])*clean[i];
            }
        }
    }
    CHECK(before>0 && nearPower>0);
    const auto reduction=10*std::log10(before/qMax(1.,after));
    std::cout<<delayMs<<" ms delayed reference, "<<reduction<<" dB reduction, local gain "<<cross/nearPower<<'\n';
    CHECK(reduction>12);
    CHECK(cross/nearPower>0.65 && cross/nearPower<1.25);
    // Discard both queued reference and model when the grant ends.
    echo.played(speaker(output));
    echo.reset();
    CHECK(echo.filter(encode(input))==encode(input));
    CHECK(echo.filter(QString(3200,'?')).isEmpty());
    CHECK(echo.filter("AAAA").isEmpty());
    return true;
}
}
int main() {
    return trial(47) && trial(163) ? 0 : 1;
}
