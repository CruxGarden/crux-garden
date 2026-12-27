#pragma once

#include <QByteArray>
#include <QString>

#ifdef HOME_TV_ECHO
#include <QtEndian>
#include <speex/speex_echo.h>
#include <array>
#include <cstring>
#include <memory>
#endif

// One local speaker reference per live TV microphone grant. Playback and
// capture callbacks both run on the link's Qt thread. No device access here.
class VisitEcho final {
public:
#ifdef HOME_TV_ECHO
    void reset() {
        pending.clear();
        state.reset();
    }

    void played(const QByteArray &pcm) {
        // Use only samples that reached the speaker queue. A discontinuity
        // invalidates the learned delay. Never let the reference queue grow
        // past the 200 ms playback bound or delay the outgoing microphone.
        if (pcm.isEmpty() || pcm.size()%2 || pcm.size()>maxPending) return reset();
        if (pending.size()+pcm.size()>maxPending) reset();
        pending.append(pcm);
    }

    QString filter(const QString &base64LE) {
        if (base64LE.size()!=bytes*4/3) return {};
        const auto input=QByteArray::fromBase64(base64LE.toLatin1(),QByteArray::AbortOnBase64DecodingErrors);
        if (input.size()!=bytes) return {};
        if (!state) {
            if (pending.isEmpty()) return base64LE;
            state.reset(speex_echo_state_init(frame,rate*320/1000));
            int frequency=rate;
            if (!state || speex_echo_ctl(state.get(),SPEEX_ECHO_SET_SAMPLING_RATE,&frequency)!=0) {
                reset();
                return {};
            }
        }
        // The wire uses 50 ms mono S16LE blocks. The local speaker uses
        // native byte order. Split into five 10 ms frames. Zero padding
        // represents a playback gap, never replay the previous reference.
        std::array<spx_int16_t,samples> reference{},mic,clean;
        const auto used=qMin<qsizetype>(bytes,pending.size());
        if (used) {
            std::memcpy(reference.data(),pending.constData(),used);
            pending.remove(0,used);
        }
        qFromLittleEndian<qint16>(input.constData(),samples,mic.data());
        for (int i=0;i<samples;i+=frame)
            speex_echo_cancellation(state.get(),mic.data()+i,reference.data()+i,clean.data()+i);
        QByteArray output(bytes,Qt::Uninitialized);
        qToLittleEndian<qint16>(clean.data(),samples,output.data());
        return QString::fromLatin1(output.toBase64());
    }

private:
    static constexpr int rate=24000, frame=rate/100, samples=5*frame;
    static constexpr int bytes=samples*2, maxPending=4*bytes;
    std::unique_ptr<SpeexEchoState,decltype(&speex_echo_state_destroy)> state{nullptr,speex_echo_state_destroy};
    QByteArray pending;
#else
    // Standalone builds do not ship the dedicated OS audio dependency.
    void reset() {}
    void played(const QByteArray &) {}
    QString filter(const QString &base64LE) const { return base64LE; }
#endif
};
