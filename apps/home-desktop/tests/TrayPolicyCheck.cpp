#include "../garden-view/QuitAlerts.h"
#include "../garden-view/WindowsTray.h"
#include <QCoreApplication>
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
    if (reclaims!=1 || trial.state()!="denied") return 3;
    const auto now=QDateTime::currentSecsSinceEpoch();
    const QJsonArray times{now+60,now+90};
    trial.schedule(times,true);
    if (submissions) return 4;
    shell=true;
    trial.toggle();
    if (trial.state()!="enabled") return 5;
    trial.schedule({},false);
    if (submissions) return 6;
    trial.schedule(times,false);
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
