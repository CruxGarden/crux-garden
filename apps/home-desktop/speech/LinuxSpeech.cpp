#include "LinuxSpeech.h"

#include <QAudioSource>
#include <QCoreApplication>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QMediaDevices>
#include <QProcess>
#include <QRegularExpression>
#include <QTemporaryFile>
#include <QThread>
#include <QTimer>
#include <QtEndian>
#include <algorithm>
#include <cmath>
#include <utility>

namespace {
const QString program = QStringLiteral("/usr/bin/pocketsphinx");
const QString model = QStringLiteral("/usr/share/pocketsphinx/model/en-us/");
const QString unclear = QStringLiteral("I couldn’t hear a request. Try again or type it.");
const QString unavailable = QStringLiteral("Local speech recognition is unavailable. Type your request instead.");

// PocketSphinx's general language model easily confuses spoken numbers. Limit
// this turn to a local timer, thermostat or single light review. Never interpolate user data into
// the grammar, shell arguments or filesystem. Audio travels only over stdin.
constexpr char grammar[] = R"(#JSGF V1.0;
grammar home;
<digit> = one | two | three | four | five | six | seven | eight | nine;
<target> = zero | <digit> | ten | eleven | twelve | thirteen | fourteen | fifteen |
           sixteen | seventeen | eighteen | nineteen |
           (twenty | thirty | forty | fifty | sixty | seventy | eighty | ninety) [<digit>];
<room> = hall | bedroom | kitchen | office | living room | upstairs | downstairs;
<duration> = <target> (second | seconds | minute | minutes | hour | hours);
<timer> = (set | start) [a] (<duration> timer | timer for <duration>);
<heat> = (set | change | adjust) [the | my] [<room>]
                   (temperature | thermostat) to <target> [degree | degrees] [fahrenheit | celsius];
<lamp> = [the] (<room> | study | desk | porch | den | bathroom | garage | dining room) (light | lamp);
<switch> = (turn | switch) ((on | off) <lamp> | <lamp> (on | off));
public <request> = [gyro] [please] (<heat> | <timer> | <switch>);
)";

constexpr int sampleRate = 16000;
constexpr int maxSeconds = 9;
constexpr int maxOutput = 16384;

// Pull in short chunks on the main thread. Prefer the server's native conversion
// to mono 16 kHz. For fixed-format USB mics, downmix and average each output
// sample's source frames, retaining the fractional rate across chunk boundaries.
struct Recording {
    QByteArray pcm, pending;
    int phase = 0, frames = 0, count = 0, voiced = 0, quiet = 0;
    double sum = 0, level = 0, squares = 0;
    bool complete() const { return voiced >= 15 && quiet >= 45; }

    void append(const QByteArray &bytes, const QAudioFormat &format) {
        pending += bytes;
        const int stride = format.bytesPerFrame();
        qsizetype pos = 0;
        while (pos + stride <= pending.size() && !complete() && pcm.size() < sampleRate * maxSeconds * 2) {
            for (int i = 0; i < format.channelCount(); ++i) {
                const auto sample = format.normalizedSampleValue(pending.constData() + pos + i * format.bytesPerSample());
                if (std::isfinite(sample)) sum += std::clamp(sample, -1.f, 1.f);
            }
            pos += stride;
            frames++;
            phase += sampleRate;
            if (phase < format.sampleRate()) continue;
            phase -= format.sampleRate();
            const auto value = qint16(std::lround(sum * 32767 / (frames * format.channelCount())));
            frames = 0;
            sum = 0;
            const auto le = qToLittleEndian(value);
            pcm.append(reinterpret_cast<const char *>(&le), sizeof(le));

            // 20 ms blocks. Reject silence and constant offsets. Stop after
            // at least 300 ms of activity followed by a 900 ms natural pause.
            level += value;
            squares += double(value) * value;
            if (++count == sampleRate / 50) {
                const auto mean = level / count;
                if (squares / count - mean * mean >= 250 * 250) {
                    ++voiced;
                    quiet = 0;
                } else {
                    ++quiet;
                }
                level = squares = count = 0;
            }
        }
        pending.remove(0, pos);
    }
};

QString transcript(const QByteArray &output) {
    if (output.size() > maxOutput) return {};
    const auto result = QJsonDocument::fromJson(output).object();
    const auto text = result.value("t").toString();
    const auto confidence = result.value("p").toDouble(-1);
    const auto duration = result.value("d").toDouble(-1);
    static const QRegularExpression command(QStringLiteral(
        R"(\A(?:gyro )?(?:please )?(?:(?:turn|switch) (?:(?:on|off) (?:[a-z]+ ){1,3}(?:light|lamp)|(?:[a-z]+ ){1,3}(?:light|lamp) (?:on|off))|(?:set|start) (?:[a-z]+ ){0,5}(?:timer|seconds?|minutes?|hours?)|(?:set|change|adjust) (?:[a-z]+ ){0,3}(?:temperature|thermostat) to [a-z]+(?: [a-z]+){0,3})\z)"));
    if (confidence < 0 || confidence > 1 || duration < .3 || duration > maxSeconds + .1 ||
        text.size() > 240 || !command.match(text).hasMatch()) return {};
    return text;
}
}

bool LinuxSpeech::available() {
    const QFileInfo binary(program);
    if (!binary.isFile() || !binary.isExecutable() || binary.ownerId() != 0 ||
        (binary.permissions() & (QFile::WriteGroup | QFile::WriteOther))) return false;
    for (const auto *name : {"cmudict-en-us.dict", "en-us/mdef", "en-us/feat.params",
                             "en-us/means", "en-us/variances", "en-us/transition_matrices",
                             "en-us/sendump", "en-us/noisedict"}) {
        const QFileInfo file(model + name);
        if (!file.isFile() || !file.isReadable() || file.size() == 0) return false;
    }
    return true;
}

struct LinuxSpeech::Turn : QObject {
    std::function<void(QString)> listening;
    std::function<void(QString, QString)> result;
    QAudioSource *source = nullptr;
    QPointer<QIODevice> input;
    QTimer reader;
    Recording recording;
    QTemporaryFile rules{QStringLiteral("/tmp/crux-temperature-XXXXXX.gram")};
    QProcess decoder;
    QByteArray output;
    bool closed = false;

    Turn() : QObject(QCoreApplication::instance()) {}

    void stopInput() {
        reader.stop();
        input.clear();
        if (source) std::exchange(source, nullptr)->stop();
    }

    void close() {
        if (closed) return;
        closed = true;
        listening = {};
        result = {};
        stopInput();
        if (rules.isOpen()) rules.remove();
        recording = {};
        output.clear();
        decoder.disconnect(this);
        if (decoder.state() == QProcess::NotRunning) {
            deleteLater();
        } else {
            // Never block the UI waiting for a killed process to be reaped.
            connect(&decoder, &QProcess::stateChanged, this, [this](QProcess::ProcessState state) {
                if (state == QProcess::Running) decoder.kill();
                if (state == QProcess::NotRunning) deleteLater();
            });
            decoder.kill();
        }
    }

    void finish(QString text, QString error) {
        if (closed) return;
        auto callback = std::move(result);
        close();
        if (callback) callback(std::move(text), std::move(error));
    }

    void listen() {
        if (closed) return;
        if (!LinuxSpeech::available()) return finish({}, unavailable);
        const auto device = QMediaDevices::defaultAudioInput();
        const auto noMic = QStringLiteral("Check your microphone or type your request.");
        if (device.isNull()) return finish({}, noMic);
        QAudioFormat format;
        format.setSampleRate(sampleRate);
        format.setChannelCount(1);
        format.setSampleFormat(QAudioFormat::Int16);
        if (!device.isFormatSupported(format)) format = device.preferredFormat();
        if (!format.isValid() || format.channelCount() > 8 || format.sampleRate() < sampleRate ||
            format.sampleRate() > 96000) return finish({}, noMic);
        source = new QAudioSource(device, format, this);
        input = source->start();
        if (!input || source->error() != QAudio::NoError) return finish({}, noMic);
        connect(&reader, &QTimer::timeout, this, [this, format, noMic] {
            if (closed || !source) return;
            if (!input || source->state() == QAudio::StoppedState || source->error() != QAudio::NoError)
                return finish({}, noMic);
            recording.append(input->read(format.bytesForDuration(100000)), format);
            if (recording.complete()) decode();
        });
        reader.start(25);
        QTimer::singleShot(maxSeconds * 1000, Qt::PreciseTimer, this, [this] {
            if (source) finish({}, unclear); // Never recognize a command cut off mid-sentence.
        });
        if (auto callback = std::move(listening)) callback(QStringLiteral("Listening on this device…"));
    }

    void readOutput() {
        output += decoder.read(maxOutput + 1 - output.size());
        if (output.size() > maxOutput) finish({}, unclear);
    }

    void decode() {
        stopInput();
        if (!rules.open() || rules.write(grammar, sizeof(grammar) - 1) != sizeof(grammar) - 1 || !rules.flush())
            return finish({}, unavailable);
        QProcessEnvironment environment;
        environment.insert("LC_ALL", "C");
        decoder.setProcessEnvironment(environment);
        decoder.setWorkingDirectory(QStringLiteral("/"));
        decoder.setStandardErrorFile(QProcess::nullDevice());
        connect(&decoder, &QProcess::readyReadStandardOutput, this, &Turn::readOutput);
        connect(&decoder, &QProcess::errorOccurred, this, [this] { finish({}, unavailable); });
        connect(&decoder, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
            if (code || status != QProcess::NormalExit) return finish({}, unavailable);
            readOutput();
            const auto text = transcript(output);
            finish(text, text.isEmpty() ? unclear : QString());
        });
        QTimer::singleShot(4500, Qt::PreciseTimer, this, [this] { finish({}, unavailable); });
        decoder.start(program, {"-hmm", model + "en-us", "-dict", model + "cmudict-en-us.dict",
                                "-jsgf", rules.fileName(), "-samprate", "16000", "single", "-"});
        if (closed) return;
        if (decoder.write(recording.pcm) != recording.pcm.size()) return finish({}, unavailable);
        decoder.closeWriteChannel();
        recording = {};
    }
};

LinuxSpeech::LinuxSpeech() = default;
LinuxSpeech::~LinuxSpeech() { cancel(); }

void LinuxSpeech::start(std::function<void(QString)> listening,
                        std::function<void(QString, QString)> result) {
    Q_ASSERT(QThread::isMainThread());
    cancel();
    current = new Turn;
    current->listening = std::move(listening);
    current->result = std::move(result);
    QTimer::singleShot(0, current.data(), &Turn::listen);
}

void LinuxSpeech::cancel() {
    Q_ASSERT(QThread::isMainThread());
    if (current) current->close();
    current.clear();
}
