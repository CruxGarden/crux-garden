#pragma once

#include "TvSession.h"
#include <QDateTime>
#include <QElapsedTimer>
#include <QFileInfo>
#include <QRegularExpression>
#include <QTimer>
#include <QProcess>
#include <QProcessEnvironment>

// One installed, sandboxed call window. No profile, URL, argument or
// file descriptor from the owner service goes to the visitor.
namespace TvCall {
inline QString executable() {
    return QStringLiteral("/usr/libexec/crux-home/crux-tv-call");
}
inline bool installed() {
#if defined(HOME_DEVICE) && defined(HOME_SERVICE) && defined(Q_OS_LINUX)
    const QFileInfo file(executable());
    return qEnvironmentVariable("CRUX_OS_SESSION")=="1" &&
        file.isFile() && file.isExecutable() && file.ownerId()==0 &&
        !file.isSymLink() && file.canonicalFilePath()==executable() &&
        !(file.permissions() & (QFileDevice::WriteGroup | QFileDevice::WriteOther));
#else
    return false;
#endif
}
inline void prepare(QProcess &child,const QProcessEnvironment &session,bool readHost=false) {
    QProcessEnvironment env;
    for (const auto *key:{"HOME","LANG","LC_ALL","LC_CTYPE","LC_MESSAGES","XDG_RUNTIME_DIR",
                          "WAYLAND_DISPLAY","DBUS_SESSION_BUS_ADDRESS"})
        if (session.contains(key)) env.insert(key,session.value(key));
    env.insert("CRUX_OS_SESSION","1");
    env.insert("XDG_SESSION_TYPE","wayland");
    env.insert("QT_QPA_PLATFORM","wayland");
    env.insert("PATH","/usr/bin:/bin");
    child.setProcessEnvironment(env);
    child.setProgram(executable());
    child.setArguments({});
    child.setWorkingDirectory("/usr/libexec/crux-home");
#ifdef Q_OS_LINUX
    child.setUnixProcessParameters(QProcess::UnixProcessFlag::CloseFileDescriptors);
#endif
    child.setStandardInputFile(QProcess::nullDevice());
    if (!readHost) child.setStandardOutputFile(QProcess::nullDevice());
    child.setStandardErrorFile(QProcess::nullDevice());
}

// A display name is the only information the Home process receives. The
// helper separately checks it against the provisioned endpoint at each step.
inline QString familyName(const QByteArray &line) {
    if (line.isEmpty() || line.size()>260 || !line.endsWith('\n')) return {};
    const auto host=QString::fromLatin1(line.chopped(1));
    static const QRegularExpression pattern(
        R"(\A[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::[1-9][0-9]{0,4})?\z)");
    if (!pattern.match(host).hasMatch() || host.section(':',0,0).size()>253) return {};
    if (host.contains(':') && !host.section(':',1).toUShort()) return {};
    return host;
}

// A single opt-in listen. Neither querying the name nor receiving an
// invitation runs a call window. Dismissal and expiry consume the offer.
class Listener final : public QObject {
    enum Phase { Off, Reading, Ready, Waiting, Prompt };
    Phase phase=Off;
    QProcess *task=nullptr;
    QString host;
    QElapsedTimer elapsed;
    qint64 started=0;
    int budget=0, remaining=0;
    QTimer clock;
    std::function<void()> notify;
    using Launch=std::function<void(QProcess &,const QStringList &)>;
    Launch launch;

    int left() const {
        const auto wall=QDateTime::currentMSecsSinceEpoch()-started;
        return wall<0 ? 0 : int(qMax<qint64>(0,budget-qMax(wall,elapsed.elapsed())));
    }
    void enter(Phase next,int ms=0) {
        phase=next;
        if (phase==Off) host.clear();
        clock.stop();
        budget=ms;
        remaining=(ms+999)/1000;
        if (ms) {
            started=QDateTime::currentMSecsSinceEpoch();
            elapsed.start();
            clock.start();
        }
        notify();
    }
    void run(const QStringList &args) {
        auto *child=new QProcess(this);
        task=child;
        TvSession::watch(child,this,[this,child](bool ok) {
            child->deleteLater();
            if (task!=child) return;
            task=nullptr;
            if (ok && left()>0) {
                if (phase==Reading) {
                    host=familyName(child->readAllStandardOutput());
                    if (!host.isEmpty()) return enter(Ready);
                } else if (phase==Waiting) {
                    return enter(Prompt,40000);
                }
            }
            enter(Off);
        });
        launch(*child,args);
    }
public:
    explicit Listener(std::function<void()> update,Launch start=[](QProcess &child,const QStringList &args) {
        prepare(child,QProcessEnvironment::systemEnvironment(),args.first()=="--family-name");
        child.setArguments(args);
        child.start();
    }) : notify(std::move(update)),launch(std::move(start)) {
        clock.setInterval(250);
        connect(&clock,&QTimer::timeout,this,[this] {
            const int seconds=(left()+999)/1000;
            if (!seconds) return stop();
            if (seconds!=remaining) { remaining=seconds; notify(); }
        });
    }
    ~Listener() override {
        if (task) {
            task->disconnect(this);
            task->kill();
            task->waitForFinished(1500);
        }
    }
    void stop() {
        if (task) {
            auto *old=task;
            task=nullptr;
            old->kill();
        }
        if (phase!=Off) enter(Off);
    }
    void inspect() {
        if (phase==Waiting || phase==Prompt || phase==Reading) return;
        host.clear();
        enter(Reading,5000);
        if (phase==Reading) run({"--family-name"});
    }
    QString family() const { return host; }
    bool waiting() const { return phase==Waiting; }
    bool pending() const { return phase==Prompt; }
    int seconds() const { return remaining; }
    bool listen(const QString &reviewed) {
        if (phase!=Ready || reviewed!=host) return false;
        enter(Waiting,15*60000);
        if (waiting()) run({"--listen",host});
        return waiting();
    }
    QString take(const QString &reviewed) {
        if (!pending() || reviewed!=host) return {};
        const QString accepted=left()>0 ? host : QString();
        stop();
        return accepted;
    }
};
}
