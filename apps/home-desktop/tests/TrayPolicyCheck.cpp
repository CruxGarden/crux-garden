#include "../garden-view/QuitAlerts.h"
#include "../garden-view/WindowsTray.h"
#include <QCoreApplication>
#include <QThread>
#include <cstdio>

// Run production opt-in and plan transfer without starting a tray, touching
// a real login session or delivering any desktop notification.
namespace WindowsTray {
int reclaims=0, submissions=0;
bool shell=false;
Queue received;
bool takeOver() { ++reclaims; return true; }
bool available() { return shell; }
void prepare(Queue plan) { ++submissions; received=plan; }
}

class Owner final : public QObject {
    Q_OBJECT
public:
    bool ready=false;
    bool browserAvailable() const { return ready; }
signals:
    void browserChanged();
};

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    using namespace WindowsTray;
    Owner owner;
    QuitAlerts trial;
    trial.connectOwner(owner);
    trial.calendarReady();
    if (reclaims || trial.state()!="off") return 1;
    owner.ready=true;
    emit owner.browserChanged();
    if (reclaims) return 2;
    trial.calendarReady();
    trial.toggle();
    if (reclaims!=1 || trial.state()!="denied" || trial.beginShutdown(true,true)) return 3;
    const auto now=QDateTime::currentSecsSinceEpoch();
    const QJsonArray times{now+60,now+90};
    trial.schedule(times,true);
    if (submissions) return 4;
    shell=true;
    trial.toggle();
    if (trial.state()!="enabled" || trial.beginShutdown(false,true)) return 5;
    owner.ready=false;
    emit owner.browserChanged();
    if (trial.beginShutdown(true,true)) return 10;
    owner.ready=true;
    emit owner.browserChanged();

    // The event loop exits before the owner pipe closes. A slow companion
    // cleanup cannot move the cutoff past a newly due pair of reminders.
    std::optional<QuitAlerts::Shutdown> handoff;
    QObject::connect(&app,&QCoreApplication::aboutToQuit,&trial,[&] {
        handoff=trial.beginShutdown(true,false);
    });
    const auto before=QDateTime::currentMSecsSinceEpoch();
    QTimer::singleShot(0,&app,&QCoreApplication::quit);
    if (app.exec()!=0 || !handoff || handoff->sound) return 11;
    const auto stopped=QDateTime::currentMSecsSinceEpoch();
    QThread::msleep(30);
    const auto packet=QJsonDocument::fromJson(handoff->request()).object();
    const auto started=packet.value("requestedAt").toInteger();
    if (started<before || started>stopped || started!=handoff->requestedAtMs) return 12;
    trial.schedule({},false);
    if (submissions) return 6;
    trial.schedule(times,handoff->sound,handoff->requestedAtMs/1000);
    if (submissions!=1 || received.sound || received.next()!=now+60) return 7;
    trial.toggle();
    trial.schedule(times,true);
    if (submissions!=1 || trial.state()!="off") return 8;
    QuitAlerts silent;
    silent.connectOwner(owner,true);
    emit owner.browserChanged();
    if (reclaims!=2 || silent.state()!="off") return 9;
    std::puts("Windows tray opt-in, unavailable shell, mute, withdrawal and silent reopen passed");
    return 0;
}
#include "TrayPolicyCheck.moc"
