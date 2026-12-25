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

// Only the two display addresses reach Home. The helper checks its
// independently provisioned grants again before listening and answering.
inline QString familyName(const QByteArray &line) {
    if (line.isEmpty() || line.size()>260 || !line.endsWith('\n')) return {};
    const auto host=QString::fromLatin1(line.chopped(1));
    static const QRegularExpression pattern(
        R"(\A[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::[1-9][0-9]{0,4})?\z)");
    if (!pattern.match(host).hasMatch() || host.section(':',0,0).size()>253) return {};
    if (host.contains(':') && !host.section(':',1).toUShort()) return {};
    return host;
}

struct Destinations {
    QString family;
    QString relay;
};

// Mirror tvRelayPass in the OS helper. Reject the entire record on malformed
// output so a rejected relay can never silently turn into a direct route.
inline Destinations destinations(const QByteArray &output) {
    if (output.size()>526) return {};
    const auto newline=output.indexOf('\n');
    if (newline<0) return {};
    const QString host=familyName(output.left(newline+1));
    if (host.isEmpty()) return {};
    if (newline+1==output.size()) return {host,{}};
    if (!output.endsWith('\n')) return {};
    const auto relay=QString::fromLatin1(output.mid(newline+1).chopped(1));
    static const QRegularExpression tls(
        R"(\Aturns:((?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}):([1-9][0-9]{0,4})\z)");
    const auto match=tls.match(relay);
    if (!match.hasMatch() || match.captured(1).size()>253 || !match.captured(2).toUShort()) return {};
    return {host,relay};
}

// A single opt-in listen. Neither querying the name nor receiving an
// invitation runs a call window. Dismissal and expiry consume the offer.
class Listener final : public QObject {
    enum Phase { Off, Reading, Ready, Waiting, Prompt };
    Phase phase=Off;
    QProcess *task=nullptr;
    Destinations route;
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
        if (phase==Off) route={};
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
                    route=destinations(child->readAllStandardOutput());
                    if (!route.family.isEmpty()) return enter(Ready);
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
        route={};
        enter(Reading,5000);
        if (phase==Reading) run({"--family-name"});
    }
    QString family() const { return route.family; }
    QString relay() const { return route.relay; }
    bool waiting() const { return phase==Waiting; }
    bool pending() const { return phase==Prompt; }
    int seconds() const { return remaining; }
    bool listen(const QString &reviewed,const QString &relay={}) {
        if (phase!=Ready || reviewed!=route.family || (!relay.isEmpty() && relay!=route.relay)) return false;
        // Pin this attempt to the chosen route. A direct invitation can
        // never use even a configured relay, or vice versa.
        if (relay.isEmpty()) route.relay.clear();
        enter(Waiting,15*60000);
        if (waiting()) run(route.relay.isEmpty() ? QStringList{"--listen",route.family} :
                           QStringList{"--listen-relay",route.family,route.relay});
        return waiting();
    }
    QStringList take(const QString &reviewed,const QString &relay={}) {
        if (!pending() || reviewed!=route.family || relay!=route.relay) return {};
        QStringList accepted;
        if (left()>0) accepted=relay.isEmpty() ? QStringList{"--answer-direct",reviewed} :
                                               QStringList{"--answer-relay",reviewed,relay};
        stop();
        return accepted;
    }
};
}
