#include "LinuxCalendar.h"
#include <QCoreApplication>
#include <QDateTime>
#include <QDBusConnection>
#include <QDBusMessage>

using namespace LinuxCalendar;

static void notifyDesktop(bool sound) {
    auto alert=QDBusMessage::createMethodCall(notifications,"/org/freedesktop/Notifications",
        notifications,"Notify");
    alert.setAutoStartService(false);
    alert << QString("Crux Garden") << uint(0) << QString("crux-home") << QString("Crux Garden")
          << QString("A timer or reminder is due.") << QStringList{}
          << QVariantMap{{"suppress-sound",!sound},{"transient",true}} << -1;
    QDBusConnection::sessionBus().call(alert,QDBus::Block,500);
}

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    const auto token=app.arguments().value(1), path=marker();
    if (argc!=2 || path.isEmpty() || !validToken(token)) return 1;
    deliverDue(path,token,QDateTime::currentSecsSinceEpoch,notifyDesktop);
    return 0;
}
