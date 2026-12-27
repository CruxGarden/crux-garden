#import <AVFoundation/AVFoundation.h>
#import <Speech/Speech.h>

#include "MacSpeech.h"
#include <mutex>
#include <utility>

namespace {
// Tap callbacks run on an audio queue. Do not let an outstanding tap append
// to a request after endAudio, or wait on the UI from the audio thread.
struct Feed {
    std::mutex lock;
    SFSpeechAudioBufferRecognitionRequest *request = nil;

    void append(AVAudioPCMBuffer *buffer) {
        std::unique_lock guard(lock, std::try_to_lock);
        if (guard && request) [request appendAudioPCMBuffer:buffer];
    }

    void detach() {
        std::lock_guard guard(lock);
        request = nil;
    }
};

bool hasUsageDescription(NSString *key) {
    id value = [NSBundle.mainBundle objectForInfoDictionaryKey:key];
    return [value isKindOfClass:NSString.class] && [value length] > 0;
}

bool installTap(AVAudioInputNode *input, AVAudioNodeTapBlock tap) {
#if __MAC_OS_X_VERSION_MAX_ALLOWED >= 270000
    if (@available(macOS 27, *))
        return [input installTapOnBus:0 bufferSize:4096 format:nil error:nil block:tap];
#endif
    [input installTapOnBus:0 bufferSize:4096 format:nil block:tap];
    return true;
}
}

// Each call gets its own weak identity. Neither a late permission reply nor
// a cancelled recognition task can reach the caller of a subsequent turn.
struct MacSpeech::Turn : std::enable_shared_from_this<Turn> {
    std::function<void(QString)> listening;
    std::function<void(QString, QString)> result;
    SFSpeechRecognizer *recognizer = nil;
    SFSpeechAudioBufferRecognitionRequest *request = nil;
    SFSpeechRecognitionTask *task = nil;
    AVAudioEngine *engine = nil;
    AVAudioInputNode *tapped = nil;
    id deviceChange = nil;
    NSTimer *pause = nil;
    std::shared_ptr<Feed> feed = std::make_shared<Feed>();
    bool done = false;

    void stopInput() {
        [pause invalidate];
        pause = nil;
        if (deviceChange) [NSNotificationCenter.defaultCenter removeObserver:deviceChange];
        deviceChange = nil;
        feed->detach();
        [engine stop];
        [tapped removeTapOnBus:0];
        tapped = nil;
        engine = nil;
    }

    void finish(QString text, QString error) {
        if (done) return;
        done = true;
        stopInput();
        [task cancel];
        task = nil;
        request = nil;
        recognizer = nil;
        listening = {};
        auto callback = std::move(result);
        if (callback) callback(std::move(text), std::move(error));
    }

    void fail(QString error) { finish({}, std::move(error)); }

    void authorize() {
        // macOS terminates an application that prompts without these keys.
        if (!hasUsageDescription(@"NSSpeechRecognitionUsageDescription") ||
            !hasUsageDescription(@"NSMicrophoneUsageDescription"))
            return fail(QStringLiteral("Voice input needs the installed Home app. Type your request instead."));

        auto weak = weak_from_this();
        [SFSpeechRecognizer requestAuthorization:^(SFSpeechRecognizerAuthorizationStatus status) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (auto turn = weak.lock(); turn && !turn->done) {
                    if (status != SFSpeechRecognizerAuthorizationStatusAuthorized)
                        return turn->fail(QStringLiteral("Allow Speech Recognition in System Settings or type your request."));
                    turn->askForMicrophone();
                }
            });
        }];
    }

    bool localEnglish() const {
        return recognizer.isAvailable && recognizer.supportsOnDeviceRecognition &&
            [recognizer.locale.languageCode isEqualToString:@"en"] &&
            [recognizer.locale.countryCode isEqualToString:@"US"];
    }

    void askForMicrophone() {
        recognizer = [[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:@"en-US"]];
        if (!localEnglish())
            return fail(QStringLiteral("On-device English (US) speech is unavailable. Type your request instead."));

        auto weak = weak_from_this();
        [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL allowed) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (auto turn = weak.lock(); turn && !turn->done) {
                    if (!allowed)
                        return turn->fail(QStringLiteral("Allow microphone access in System Settings or type your request."));
                    turn->record();
                }
            });
        }];
    }

    void endAudio() {
        if (done || !engine) return;
        stopInput();
        [request endAudio];
    }

    void receive(SFSpeechRecognitionResult *speech, NSError *error) {
        if (done) return;
        if (error || !speech)
            return fail(QStringLiteral("Speech could not be recognized locally. Try again or type your request."));
        if (speech.isFinal) {
            auto text = QString::fromNSString(speech.bestTranscription.formattedString).trimmed();
            if (text.isEmpty()) return fail(QStringLiteral("No speech detected. Try again or type your request."));
            return finish(std::move(text), {});
        }
        // Partials only indicate that the user is still speaking. Never
        // return one, even if the final callback is late or fails.
        if (!engine || !speech.bestTranscription.formattedString.length) return;
        [pause invalidate];
        auto weak = weak_from_this();
        pause = [NSTimer scheduledTimerWithTimeInterval:1.4 repeats:NO block:^(NSTimer *) {
            if (auto turn = weak.lock()) turn->endAudio();
        }];
    }

    void record() {
        if (!localEnglish() ||
            SFSpeechRecognizer.authorizationStatus != SFSpeechRecognizerAuthorizationStatusAuthorized ||
            [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio] != AVAuthorizationStatusAuthorized)
            return fail(QStringLiteral("Local voice input is unavailable. Type your request instead."));

        auto weak = weak_from_this();
        @try {
            engine = [[AVAudioEngine alloc] init];
            AVAudioInputNode *input = engine.inputNode;
            AVAudioFormat *format = [input outputFormatForBus:0];
            if (!format.channelCount || !(format.sampleRate > 0))
                return fail(QStringLiteral("No microphone available. Check the input in System Settings."));

            // Do not tear down the engine on its internal notification queue.
            deviceChange = [NSNotificationCenter.defaultCenter
                addObserverForName:AVAudioEngineConfigurationChangeNotification object:engine
                queue:nil usingBlock:^(NSNotification *) {
                    dispatch_async(dispatch_get_main_queue(), ^{
                        if (auto turn = weak.lock(); turn && turn->engine)
                            turn->fail(QStringLiteral("Audio input changed. Try again or type your request."));
                    });
                }];

            request = [[SFSpeechAudioBufferRecognitionRequest alloc] init];
            request.requiresOnDeviceRecognition = YES;
            request.shouldReportPartialResults = YES;
            request.taskHint = SFSpeechRecognitionTaskHintDictation;
            if (!request.requiresOnDeviceRecognition || !localEnglish())
                return fail(QStringLiteral("On-device English (US) speech is unavailable. Type your request instead."));
            task = [recognizer recognitionTaskWithRequest:request
                resultHandler:^(SFSpeechRecognitionResult *speech, NSError *error) {
                    dispatch_async(dispatch_get_main_queue(), ^{
                        if (auto turn = weak.lock()) turn->receive(speech, error);
                    });
                }];
            if (!task) return fail(QStringLiteral("Unable to start on-device speech recognition."));

            feed->request = request;
            auto audio = feed;
            if (!installTap(input, ^(AVAudioPCMBuffer *buffer, AVAudioTime *) { audio->append(buffer); }))
                return fail(QStringLiteral("Microphone unavailable. Check your audio input."));
            tapped = input;
            [engine prepare];
            if (![engine startAndReturnError:nil] || !engine.isRunning)
                return fail(QStringLiteral("Could not start the microphone. Check your audio input."));
        } @catch (NSException *) {
            // An input can disappear between the format check and starting
            // the engine. Older AVAudioNode taps report that with an exception.
            return fail(QStringLiteral("Microphone interrupted. Try again or type your request."));
        }

        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 7 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
            if (auto turn = weak.lock()) turn->endAudio();
        });
        auto started = std::move(listening);
        if (started) started(QStringLiteral("Listening on this Mac…"));
    }
};

MacSpeech::MacSpeech() = default;
MacSpeech::~MacSpeech() { cancel(); }

void MacSpeech::start(std::function<void(QString)> onListening,
                      std::function<void(QString, QString)> onResult) {
    cancel();
    current = std::make_shared<Turn>();
    current->listening = std::move(onListening);
    current->result = std::move(onResult);
    auto weak = current->weak_from_this();
    dispatch_async(dispatch_get_main_queue(), ^{
        if (auto turn = weak.lock(); turn && !turn->done) turn->authorize();
    });
}

void MacSpeech::cancel() {
    if (auto turn = std::move(current)) {
        turn->result = {};
        turn->finish({}, {});
    }
}
