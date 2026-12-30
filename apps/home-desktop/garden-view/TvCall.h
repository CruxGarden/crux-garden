#pragma once

#include "TvSession.h"
#include <QDateTime>
#include <QDir>
#include <QElapsedTimer>
#include <QFileInfo>
#include <QRegularExpression>
#include <QTimer>
#include <QProcess>
#include <QProcessEnvironment>
#include <optional>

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
enum class Channels { Silent, ProfileInput, StatusOutput, DirectStartup, Standby };
inline void prepare(QProcess &child,const QProcessEnvironment &session,Channels channels=Channels::Silent) {
    QProcessEnvironment env;
    for (const auto *key:{"HOME","LANG","LC_ALL","LC_CTYPE","LC_MESSAGES","XDG_RUNTIME_DIR",
                          "WAYLAND_DISPLAY","DBUS_SESSION_BUS_ADDRESS"})
        if (session.contains(key)) env.insert(key,session.value(key));
    env.insert("CRUX_OS_SESSION","1");
    env.insert("XDG_SESSION_TYPE","wayland");
    env.insert("QT_QPA_PLATFORM","wayland");
    // Match the fullscreen Cage session and the Wayland TV checks without
    // inheriting Qt options or plugin paths from the caller.
    env.insert("QT_WAYLAND_DISABLE_WINDOWDECORATION","1");
    env.insert("PATH","/usr/bin:/bin");
    child.setProcessEnvironment(env);
    child.setProgram(executable());
    child.setArguments({});
    child.setWorkingDirectory("/usr/libexec/crux-home");
#ifdef Q_OS_LINUX
    child.setUnixProcessParameters(QProcess::UnixProcessFlag::CloseFileDescriptors);
#endif
    if (channels!=Channels::ProfileInput && channels!=Channels::Standby) child.setStandardInputFile(QProcess::nullDevice());
    if (channels!=Channels::StatusOutput && channels!=Channels::DirectStartup && channels!=Channels::Standby)
        child.setStandardOutputFile(QProcess::nullDevice());
    if (channels!=Channels::DirectStartup) child.setStandardErrorFile(QProcess::nullDevice());
}

// The private profile is never a command-line argument, environment variable
// or a web page parameter. The helper validates it again before connecting.
struct ContactProgram {
    bool (*available)()=installed;
    std::function<void(QProcess &)> configure=[](QProcess &child) {
        prepare(child,QProcessEnvironment::systemEnvironment(),Channels::ProfileInput);
    };
};
inline void launchContact(const ContactProgram &program,QProcess &child,bool host,QByteArray &input,bool temporaryGroup) {
    program.configure(child);
    child.setArguments({temporaryGroup ? "--invited-trio" : host ? "--contact-host" : "--contact-guest"});
    child.start();
    if (child.write(input)!=input.size()) child.kill();
    child.closeWriteChannel();
    input.fill(0);
    input.clear();
}

// Only public addresses and the group roster tag reach Home. The helper checks its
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
    QString lookup;
    QString groupTag;
};

// Match the helper's exact family, optional relay, optional lookup, guest tag order.
// Malformed or unrequested routes must never turn into direct calls.
inline Destinations destinations(const QByteArray &output,bool trio=false) {
    if (output.size()>864 || !output.endsWith('\n')) return {};
    auto lines=output.chopped(1).split('\n');
    if (lines.isEmpty() || lines.size()>4) return {};
    Destinations result;
    result.family=familyName(lines.takeFirst()+'\n');
    if (result.family.isEmpty()) return {};
    if (!lines.isEmpty() && lines.last().startsWith("group:")) {
        result.groupTag=QString::fromLatin1(lines.takeLast());
        static const QRegularExpression guest(R"(\Agroup:[23]:[0-9a-f]{64}\z)");
        static const QRegularExpression member(R"(\Agroup:[123]:[0-9a-f]{64}\z)");
        if (!(trio ? member : guest).match(result.groupTag).hasMatch()) return {};
    } else if (trio) return {};
    if (!lines.isEmpty() && lines.first().startsWith("turns:")) {
        result.relay=QString::fromLatin1(lines.takeFirst());
        static const QRegularExpression tls(
            R"(\Aturns:((?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}):([1-9][0-9]{0,4})\z)");
        const auto match=tls.match(result.relay);
        if (!match.hasMatch() || match.captured(1).size()>253 || !match.captured(2).toUShort()) return {};
    }
    if (!lines.isEmpty()) {
        if (lines.size()!=1) return {};
        result.lookup=QString::fromLatin1(lines.first());
        const auto port=result.lookup.section(':',-1).toUShort();
        if (!port || result.lookup!="stun:"+result.family.section(':',0,0)+":"+QString::number(port)) return {};
    }
    return result;
}

using Launch=std::function<void(QProcess &,const QStringList &)>;
inline void launchHelper(QProcess &child,const QStringList &args) {
    const auto channels=args.isEmpty() ? Channels::DirectStartup :
        args==QStringList{"--direct-standby"} ? Channels::Standby :
        (args.last()=="--family-name" || args.last()=="--setup-status") ? Channels::StatusOutput : Channels::Silent;
    prepare(child,QProcessEnvironment::systemEnvironment(),channels);
    child.setArguments(args);
    child.start();
}

// One private pipe, no endpoint or contact credentials in the Home UI.
// The helper owns the listeners and becomes the call window only on a
// verified ring. Closing stdin releases every port before manual calling.
class Doorbell final : public QObject {
    QProcess child;
    QElapsedTimer cooldown;
    bool presented=false, waiting=false, foreground=false, closing=false, disabled=false;
    // R means the helper verified a saved, ringing-enabled peer. Keep the
    // same pipe and its original deadline while Home regains focus. Y only
    // opens a review screen. It never accepts the call or starts capture.
    void review() {
        if (!waiting || closing || child.state()!=QProcess::Running) return;
        waiting=false;
        presented=child.write("Y",1)==1;
        if (!presented) child.kill();
        notify(presented);
    }
    void withdraw() {
        closing=true;
        child.closeWriteChannel();
        if (std::exchange(waiting,false)) notify(false);
    }
    std::function<bool()> permitted;
    std::function<void(bool)> notify;
    Launch launch;
public:
    Doorbell(std::function<bool()> permit, std::function<void(bool)> update, Launch start=launchHelper)
        : permitted(std::move(permit)),notify(std::move(update)),launch(std::move(start)) {
        connect(&child,&QProcess::readyReadStandardOutput,this,[this] {
            if (child.readAllStandardOutput()!="R" || presented || waiting || closing || !permitted()) {
                child.kill();
                return;
            }
            waiting=true;
            if (foreground) review();
            else notify(false);
        });
        connect(&child,&QProcess::finished,this,[this](int code,QProcess::ExitStatus status) {
            disabled=status==QProcess::NormalExit && code==10;
            cooldown.restart();
            const bool changed=presented || waiting;
            presented=waiting=false;
            if (changed) notify(false);
        });
    }
    ~Doorbell() override {
        child.disconnect(this);
        if (child.state()!=QProcess::NotRunning) { child.kill(); child.waitForFinished(1000); }
    }
    bool active() const { return presented; }
    bool pending() const { return waiting; }
    void changed() { disabled=false; cooldown.invalidate(); }
    void tick(bool canPresent=true) {
        foreground=canPresent;
        if (presented) return;
        if (!permitted()) {
            if (child.state()!=QProcess::NotRunning && !closing) withdraw();
            return;
        }
        if (waiting && foreground) return review();
        if (disabled || child.state()!=QProcess::NotRunning ||
            (cooldown.isValid() && cooldown.elapsed()<5000)) return;
        cooldown.restart();
        closing=false;
        launch(child,{"--direct-standby"});
    }
    bool stop() {
        if (presented) return false;
        if (child.state()==QProcess::NotRunning) return true;
        withdraw();
        return child.waitForFinished(500) && !presented;
    }
};

// Exit 42 requests a fresh review of the same pinned three-TV group.
// Reopen only after the old helper exits. Never carry over a route, a
// guest answer, a microphone decision or the old WebEngine profile.
class Window final : public QObject {
    std::function<bool()> permitted;
    std::function<void(bool)> finished;
    Launch launch;
    QProcess *task=nullptr;
    bool stopped=false;
    static constexpr int startupLimit=16384;
    int failure=0;
    bool reviewSetup=false;
public:
    int startupFailure() const { return failure; }
    bool wantsSetupReview() const { return reviewSetup; }
    Window(std::function<bool()> permit,std::function<void(bool)> done,Launch start=launchHelper)
        : permitted(std::move(permit)),finished(std::move(done)),launch(std::move(start)) {}
    ~Window() override {
        if (task) {
            task->disconnect(this);
            task->kill();
            task->waitForFinished(2000);
        }
    }
    bool active() const { return task!=nullptr; }
    void stop() {
        stopped=true;
        if (task) task->kill();
    }
    bool open(const QStringList &args) {
        if (task) return false;
        stopped=false;
        failure=0;
        reviewSetup=false;
        auto *child=new QProcess(this);
        task=child;
        if (args.isEmpty()) {
            // Only the local chooser has a startup channel. Discard stderr
            // once the window exists (W), or if startup is unusually noisy.
            // Never forward diagnostics, names or addresses to the UI or logs.
            const auto limit=[child] {
                const bool built=child->bytesAvailable()>=5;
                child->setReadChannel(QProcess::StandardError);
                const bool overflow=child->bytesAvailable()>startupLimit;
                child->setReadChannel(QProcess::StandardOutput);
                if (built || overflow) {
                    child->closeReadChannel(QProcess::StandardError);
                    child->readAllStandardError();
                }
            };
            connect(child,&QProcess::readyReadStandardOutput,child,limit);
            connect(child,&QProcess::readyReadStandardError,child,limit);
        }
        TvSession::watch(child,this,[this,child,args](bool ok) {
            child->deleteLater();
            task=nullptr;
            static const QRegularExpression host(R"(\Agroup:1:[0-9a-f]{64}\z)");
            if (!stopped && child->exitStatus()==QProcess::NormalExit && child->exitCode()==42 &&
                args.size()==2 && args[0]=="--trio" && host.match(args[1]).hasMatch() && permitted()) {
                open(args);
                return;
            }
            // Only a locally opened chooser may request a return to the
            // assisted setup screen. This exit never pairs a TV or dials.
            if (!stopped && args.isEmpty() && child->exitStatus()==QProcess::NormalExit &&
                child->exitCode()==43 && permitted()) {
                reviewSetup=true;
                finished(true);
                return;
            }
            // The direct launcher reserves stdout for the startup sequence.
            // Never interpret malformed or post-startup data as a
            // specific crash. Contact and group windows have no status pipe.
            if (!ok && !stopped) {
                if (child->error()==QProcess::FailedToStart) failure=29;
                else if (child->exitStatus()==QProcess::CrashExit) {
                    failure=28;
                    if (args.isEmpty() && child->bytesAvailable()>0 && child->bytesAvailable()<6) {
                        const auto prefix=child->read(6);
                        if (!prefix.isEmpty() && QByteArrayLiteral("TQALWR").startsWith(prefix))
                            failure=29+int(prefix.size());
                        if (prefix=="TQAL") {
                            const auto startup=child->readAllStandardError();
                            static const QRegularExpression browser(
                                R"(FATAL:(?:[a-zA-Z0-9_./-]{1,120}/)?zygote_host_impl_linux\.cc[:(])");
                            if (startup.size()<=startupLimit && browser.match(QString::fromLatin1(startup)).hasMatch())
                                failure=35;
                        }
                    }
                } else if (child->exitCode()>=20 && child->exitCode()<=27) failure=child->exitCode();
            }
            finished(ok);
        });
        launch(*child,args);
        return true;
    }
};

// Only two bounded, non-identifying status lines may reach the TV menu.
inline constexpr int setupLimit=48;
inline QString setupStatus(const QByteArray &output) {
    if (output.size()>setupLimit || !output.endsWith('\n')) return {};
    const auto summary=QString::fromLatin1(output.chopped(1));
    const auto lines=summary.split('\n');
    static const QRegularExpression line(
        R"(\A(?:(?:empty|invalid) direct (?:none|invalid)|(?:manual|pair|group[123]) (?:direct|lookup) (?:none|ready|expired|invalid))\z)");
    if (lines.size()!=2 || !line.match(lines[0]).hasMatch() || !line.match(lines[1]).hasMatch() ||
        lines[1].startsWith("manual") || lines[1].startsWith("pair") ||
        (lines[1].startsWith("group") && (lines[0].startsWith("group") || lines[0].startsWith("invalid")))) return {};
    return summary;
}

class SetupCheck final : public QObject {
    std::function<void()> notify;
    Launch launch;
    QProcess *task=nullptr;
    QTimer timer;
    QString status;
    void cancel() {
        timer.stop();
        if (task) {
            auto *old=task;
            task=nullptr;
            old->kill();
        }
    }
public:
    explicit SetupCheck(std::function<void()> update,Launch start=launchHelper)
        : notify(std::move(update)),launch(std::move(start)) {
        timer.setSingleShot(true);
        connect(&timer,&QTimer::timeout,this,[this] {
            cancel();
            status="unavailable";
            notify();
        });
    }
    ~SetupCheck() override {
        if (task) {
            task->disconnect(this);
            task->kill();
            task->waitForFinished(1500);
        }
    }
    QString value() const { return status; }
    bool active() const { return !status.isEmpty(); }
    void stop() {
        if (!active()) return;
        cancel();
        status.clear();
        notify();
    }
    bool check() {
        if (task) return false;
        auto *child=new QProcess(this);
        task=child;
        status="checking";
        connect(child,&QProcess::readyReadStandardOutput,this,[child] {
            if (child->bytesAvailable()>setupLimit) child->kill();
        });
        TvSession::watch(child,this,[this,child](bool ok) {
            child->deleteLater();
            if (task!=child) return;
            task=nullptr;
            timer.stop();
            status=ok ? setupStatus(child->readAllStandardOutput()) : QString();
            if (status.isEmpty()) status="unavailable";
            notify();
        });
        timer.start(5000);
        launch(*child,{"--setup-status"});
        if (task==child) notify();
        return true;
    }
};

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
    Launch launch;
    const bool trio;
    std::function<qint64()> now;
    // Only one bit of context survives an unanswered invitation. No
    // destination, caller, route, or group tag is kept for a return call.
    QTimer forget;
    bool missedGroup=false;
    qint64 missedUntil=0;
    static constexpr int noticeMs=15*60000;

    int left() const {
        const auto wall=now()-started;
        return wall<0 ? 0 : int(qMax<qint64>(0,budget-qMax(wall,elapsed.elapsed())));
    }
    void enter(Phase next,int ms=0) {
        phase=next;
        if (phase==Off) route={};
        clock.stop();
        budget=ms;
        remaining=(ms+999)/1000;
        if (ms) {
            started=now();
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
                    route=destinations(child->readAllStandardOutput(),trio);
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
    explicit Listener(std::function<void()> update,Launch start=launchHelper,bool extra=false,
                      std::function<qint64()> wallClock=QDateTime::currentMSecsSinceEpoch)
        : notify(std::move(update)),launch(std::move(start)),trio(extra),now(std::move(wallClock)) {
        forget.setSingleShot(true);
        clock.setInterval(250);
        connect(&clock,&QTimer::timeout,this,[this] {
            const int seconds=(left()+999)/1000;
            if (!seconds && phase==Prompt) {
                const auto wall=now()-started;
                const auto keep=budget+noticeMs-qMax(wall,elapsed.elapsed());
                if (wall>=0 && keep>0) {
                    missedGroup=groupSeat()!=0;
                    missedUntil=started+budget+noticeMs;
                    forget.start(int(keep));
                }
                return enter(Off);
            }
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
    QString takeMissed() {
        if (!forget.isActive()) return {};
        forget.stop();
        const auto left=missedUntil-now();
        if (left<=0 || left>noticeMs) return {};
        return missedGroup ? "group" : "private";
    }
    void stop() {
        forget.stop();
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
        if (phase==Reading) run(trio ? QStringList{"--trio","--family-name"} : QStringList{"--family-name"});
    }
    bool reading() const { return phase==Reading; }
    std::optional<QStringList> outgoing() const {
        if (pending()) return std::nullopt;
        if (!trio) return QStringList{};
        if (route.groupTag.isEmpty()) return std::nullopt;
        return QStringList{"--trio",route.groupTag};
    }
    QString family() const { return route.family; }
    QString relay() const { return route.relay; }
    QString lookup() const { return route.lookup; }
    int groupSeat() const { return route.groupTag.isEmpty() ? 0 : route.groupTag.at(6).digitValue(); }
    bool waiting() const { return phase==Waiting; }
    bool pending() const { return phase==Prompt; }
    int seconds() const { return remaining; }
    bool listen(const QString &reviewed,const QString &endpoint={}) {
        if (phase!=Ready || groupSeat()==1 || reviewed!=route.family ||
            (!endpoint.isEmpty() && endpoint!=route.relay && endpoint!=route.lookup)) return false;
        // Keep only the chosen endpoint for this one invitation.
        forget.stop();
        if (endpoint!=route.relay) route.relay.clear();
        if (endpoint!=route.lookup) route.lookup.clear();
        enter(Waiting,15*60000);
        if (waiting()) run(arguments(false));
        return waiting();
    }
    QStringList take(const QString &reviewed,const QString &endpoint={}) {
        if (!pending() || reviewed!=route.family ||
            endpoint!=(route.relay.isEmpty() ? route.lookup : route.relay)) return {};
        const auto accepted=left()>0 ? arguments(true) : QStringList{};
        stop();
        return accepted;
    }
private:
    QStringList arguments(bool answer) const {
        QStringList args;
        if (!route.lookup.isEmpty())
            args={answer ? "--answer-lookup" : "--listen-lookup",route.family,route.lookup};
        else if (!route.relay.isEmpty())
            args={answer ? "--answer-relay" : "--listen-relay",route.family,route.relay};
        else
            args={answer ? "--answer-direct" : "--listen",route.family};
        if (trio) args.prepend("--trio");
        if (!route.groupTag.isEmpty()) args.append(route.groupTag);
        return args;
    }
};

// Probe the two fixed slots independently. Even identical server names do
// not authorize switching the audience during a wait or an invitation.
class Audience final {
    std::function<void()> notify;
    Listener primary, trio;
    bool selected=false;
    // A saved-TV call carries no caller, address or callback authority here.
    QElapsedTimer savedAge;
    qint64 savedAt=0;
public:
    void savedMissed() {
        savedAt=QDateTime::currentMSecsSinceEpoch();
        savedAge.start();
    }
    void clearSavedMissed() { savedAge.invalidate(); }
    explicit Audience(std::function<void()> update,Launch start=launchHelper)
        : notify(std::move(update)),primary(notify,start),trio(notify,std::move(start),true) {}
    Listener &current() { return selected ? trio : primary; }
    const Listener &current() const { return selected ? trio : primary; }
    QString takeMissed() {
        // Inspection can reset the selected slot before the menu opens.
        const auto first=primary.takeMissed();
        const auto second=trio.takeMissed();
        if (savedAge.isValid()) {
            constexpr int limit=15*60000;
            const auto wall=QDateTime::currentMSecsSinceEpoch()-savedAt;
            const bool recent=wall>=0 && wall<limit && savedAge.elapsed()<limit;
            clearSavedMissed();
            if (recent && first.isEmpty() && second.isEmpty()) return "saved";
        }
        return second.isEmpty() ? first : second;
    }
    bool reading() const { return primary.reading() || trio.reading(); }
    bool hasTrio() const { return trio.groupSeat()!=0 && !primary.groupSeat() && !primary.reading(); }
    bool trioSelected() const { return selected; }
    bool chooseTrio(bool enable) {
        if (current().waiting() || current().pending() || (enable && !hasTrio())) return false;
        selected=enable;
        notify();
        return true;
    }
    std::optional<QStringList> outgoing() const { return current().outgoing(); }
    void inspect() {
        if (current().waiting() || current().pending() || reading()) return;
        selected=false;
        primary.inspect();
        trio.inspect();
    }
    void stop() {
        clearSavedMissed();
        trio.stop();
        primary.stop();
        if (selected) {
            selected=false;
            notify();
        }
    }
};
}
