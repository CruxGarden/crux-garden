#include "LinuxCalendar.h"
#include <QCoreApplication>
#include <QDateTime>
#include <QDBusConnection>
#include <QDBusMessage>
#include <QLockFile>

using namespace LinuxCalendar;

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    const auto token=app.arguments().value(1), path=marker();
    if (argc!=2 || path.isEmpty() || !validToken(token)) return 1;
    QLockFile lock(path+".lock");
    if (!lock.tryLock(300)) return 0;
    auto plan=Plan::read(path);
    if (token!=plan.token || !plan.claim(path,QDateTime::currentSecsSinceEpoch())) return 0;
    lock.unlock();

    auto alert=QDBusMessage::createMethodCall(notifications,"/org/freedesktop/Notifications",
        notifications,"Notify");
    alert.setAutoStartService(false);
    alert << QString("Crux Garden") << uint(0) << QString("crux-home") << QString("Crux Garden")
          << QString("A timer or reminder is due.") << QStringList{}
          << QVariantMap{{"suppress-sound",!plan.sound},{"transient",true}} << -1;
    QDBusConnection::sessionBus().call(alert,QDBus::Block,500);
    return 0;
}
