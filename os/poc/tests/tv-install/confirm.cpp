// Runs as the TV account inside the offline installer fixture only.
#include "TvApproval.h"
#include "TvClients.h"
#include <QCoreApplication>
#include <QEventLoop>
#include <QThread>
#include <unistd.h>

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    if (!geteuid() || !qEnvironmentVariableIsSet("CRUX_PRIVATE_INSTALL_TEST")) return 1;
    if (TvClients::available("heroic")) return 6;
    TvApproval::Exchange socket;
    TvApproval::Offer offer;
    const auto ask=[&](const QByteArray &request) {
        QEventLoop wait;
        QByteArray result;
        if (socket.request(request,[&](const QByteArray &reply) {
            result=reply;
            wait.quit();
        })) wait.exec();
        return result;
    };
    const auto reply=ask("STATUS\n");
    if (offer.accept("games","steam",1,reply) ||
        !offer.accept("games","heroic",2,reply) ||
        offer.matches("games","heroic",3)) return 2;
    const auto accepted=offer.take("games","heroic",2);
    if (accepted.isEmpty() || !offer.take("games","heroic",2).isEmpty()) return 3;
    if (ask(QByteArray(accepted).replace("heroic","steam"))!="DENIED\n") return 4;
    if (ask(accepted)!="STARTED\n") return 5;
    // An accepted request is not a completed deployment. Check Home can
    // discover the new entry as the shared account, without launching it.
    QDeadlineTimer installed(30000);
    while (!TvClients::available("heroic")) {
        if (installed.hasExpired()) return 7;
        QThread::msleep(100);
    }
    return 0;
}
