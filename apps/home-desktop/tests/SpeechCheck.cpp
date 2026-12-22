// No permissions, audio backend, transcript storage or network.
#include "../speech/SpeechSession.h"
#include <QWindow>

struct FakeRecognizer {
    int starts=0, stops=0;
    std::function<void(QString)> listening;
    std::function<void(QString,QString)> result;
    void start(std::function<void(QString)> state, std::function<void(QString,QString)> done) {
        ++starts;
        listening=std::move(state);
        result=std::move(done);
    }
    void cancel() { ++stops; }
};

int main(int argc,char **argv) {
    qputenv("QT_QPA_PLATFORM","offscreen");
    QGuiApplication app(argc,argv);
    QWindow window;
    window.show();
    window.requestActivate();
    QGuiApplication::processEvents();
    FakeRecognizer source;
    QString transcript,problem;
    int completions=0;
    {
        SpeechSession session(source);
        QObject::connect(&session,&SpeechSession::completed,&app,[&](QString text,QString error) {
            ++completions;
            transcript=text;
            problem=error;
        });
        int prompts=0;
        QObject::connect(&session,&SpeechSession::requested,&app,[&] { ++prompts; });
        QKeyEvent voice(QEvent::KeyPress,Qt::Key_VoiceDial,Qt::NoModifier);
        QCoreApplication::sendEvent(&window,&voice);
        if (prompts!=1 || source.starts || session.busy()) return 1;
        session.start();
        session.start();
        if (source.starts!=1 || !session.busy()) return 2;
        auto stale=source.result;
        auto delayed=source.listening;
        session.cancel();
        if (session.busy() || source.stops!=1) return 3;
        session.start();
        delayed("stale");
        stale("set the temperature to 70 degrees",{});
        if (completions || session.status()=="stale") return 4;
        source.listening("Listening");
        if (session.status()!="Listening") return 5;
        source.result(" set a timer for an hour ",{});
        source.result("duplicate",{});
        if (session.busy() || completions!=1 || !problem.isEmpty() || transcript!="set a timer for an hour") return 6;
        session.start();
        source.result("partial","Permission denied");
        if (session.busy() || !transcript.isEmpty() || problem!="Permission denied") return 7;
        session.start();
        // Simulate a change of foreground application without touching the desktop.
        app.applicationStateChanged(Qt::ApplicationInactive);
        source.result("late",{});
        if (completions!=3 || session.busy() || !transcript.isEmpty()) return 8;
        session.start();
        QKeyEvent mute(QEvent::KeyPress,Qt::Key_MicMute,Qt::NoModifier);
        QCoreApplication::sendEvent(&window,&mute);
        if (completions!=4 || session.busy() || !transcript.isEmpty()) return 10;
        session.start();
    }
    source.result("late",{});
    if (completions!=4 || source.starts!=source.stops) return 9;
    qInfo("Speech cancellation, permission refusal, late and duplicate callback checks passed");
}
