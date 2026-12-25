#pragma once

#include "TvSession.h"
#include <QTimer>
#include <utility>

// A separate Wayland connection observes one launch. The helper knows the
// original Home surface and the last foreground client, never game titles.
// Closing its pipe drops the display handles and leaves the player alone.
class TvFocus final : public QObject {
    QProcess *bridge=nullptr;
    QTimer deadline;
    enum class View { Starting, Waiting, Away, Home };
    View view=View::Starting;
    bool pending=false;
    QString problem;
    std::function<void()> changed;
    std::function<void()> launch;

    void detach() {
        deadline.stop();
        pending=false;
        if (auto *child=std::exchange(bridge,nullptr)) {
            child->disconnect(this);
            child->closeWriteChannel();
            // Do not let a wedged compositor keep an abandoned helper around.
            // This is the observer only. It never owns the launcher.
            if (child->state()==QProcess::NotRunning) child->deleteLater();
            else {
                connect(child,&QProcess::finished,child,&QObject::deleteLater);
                connect(child,&QProcess::errorOccurred,child,[child](QProcess::ProcessError error) {
                    if (error==QProcess::FailedToStart) child->deleteLater();
                });
                QTimer::singleShot(1000,child,[child] { child->kill(); });
            }
        }
    }
    void unavailable() {
        detach();
        problem=QStringLiteral("Guide is unavailable. Quit the app to return to Home.");
        if (auto start=std::exchange(launch,{})) start();
        else changed();
    }
    void receive(const QByteArray &message) {
        if (view==View::Starting) {
            if (message!="ready\n") return unavailable();
            deadline.stop();
            view=View::Waiting;
            if (auto start=std::exchange(launch,{})) start();
            return;
        }
        if (message=="home\n") view=View::Home;
        else if (message=="away\n") view=View::Away;
        else if (message=="lost\n") view=View::Waiting;
        else return unavailable();
        deadline.stop();
        pending=false;
        problem.clear();
        changed();
    }
    void send(const QByteArray &command) {
        if (pending || !bridge) return;
        if (bridge->write(command)!=command.size()) return unavailable();
        pending=true;
        deadline.start(1800);
    }

public:
    explicit TvFocus(std::function<void()> notify):changed(std::move(notify)) {
        deadline.setSingleShot(true);
        connect(&deadline,&QTimer::timeout,this,[this] {
            if (view==View::Starting) return unavailable();
            pending=false;
            problem=QStringLiteral("Couldn’t switch windows. Try again or quit the app to return.");
            changed();
        });
    }
    ~TvFocus() override { stop(); }
    void stop() {
        launch={};
        detach();
        problem.clear();
        view=View::Starting;
    }
    bool available() const { return bridge && view!=View::Starting; }
    bool canResume() const { return bridge && view==View::Home; }
    bool clientActive() const { return bridge && view==View::Away; }
    QString notice() const { return problem; }
    void resume() { if (canResume()) send("resume\n"); }
    void home() { if (bridge && view==View::Away) send("home\n"); }

    void prepare(std::function<void()> start) {
        auto *child=new QProcess(this);
        child->setProgram(QStringLiteral("/usr/libexec/crux-home/crux-tv-focus"));
        child->setProcessEnvironment(TvSession::environment(QProcessEnvironment::systemEnvironment()));
        child->setStandardErrorFile(QProcess::nullDevice());
#ifdef Q_OS_LINUX
        child->setUnixProcessParameters(QProcess::UnixProcessFlag::CloseFileDescriptors);
#endif
        observe(child,std::move(start));
    }

    // C++ test fixtures supply a disposable process. No invokable method,
    // command-line switch or environment override selects the executable.
    void observe(QProcess *child,std::function<void()> start) {
        stop();
        bridge=child;
        launch=std::move(start);
        connect(child,&QProcess::readyReadStandardOutput,this,[this,child] {
            while (bridge==child && child->canReadLine()) receive(child->readLine(32));
            if (bridge==child && child->bytesAvailable()>32) unavailable();
        });
        connect(child,&QProcess::errorOccurred,this,[this,child] {
            if (bridge==child) unavailable();
        });
        connect(child,&QProcess::finished,this,[this,child] {
            if (bridge==child) unavailable();
        });
        deadline.start(1800);
        child->start();
    }
};
