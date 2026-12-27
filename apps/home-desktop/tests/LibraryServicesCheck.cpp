#include "../garden-view/LibraryServices.h"
#include <QCoreApplication>
#include <QEventLoop>
#include <QTcpServer>
#include <QTcpSocket>
#include <memory>

namespace {
const QByteArray jellyfin=R"({"ProductName":"Jellyfin Server","Version":"test"})";
const QByteArray kiwix=R"(<feed xmlns="http://www.w3.org/2005/Atom">
    <entry><link rel="subsection" href="/catalog/v2/entries"/></entry>
</feed>)";

QByteArray response(const QByteArray &body,const QByteArray &status="200 OK") {
    return "HTTP/1.1 "+status+"\r\nConnection: close\r\nContent-Length: "+
           QByteArray::number(body.size())+"\r\n\r\n"+body;
}

bool check(const QString &id,const QByteArray &reply,bool expected,bool cancel=false) {
    QTcpServer server;
    server.setProxy(QNetworkProxy::NoProxy);
    if (!server.listen(QHostAddress::LocalHost,0)) return false;
    QEventLoop loop;
    auto context=std::make_unique<QObject>();
    int requests=0,calls=0;
    bool validRequest=false,result=false;
    QObject::connect(&server,&QTcpServer::newConnection,&loop,[&] {
        auto *socket=server.nextPendingConnection();
        QObject::connect(socket,&QTcpSocket::readyRead,&loop,[&,socket] {
            if (!socket->peek(4096).contains("\r\n\r\n")) return;
            ++requests;
            const auto request=socket->readAll();
            const auto headers=request.toLower();
            validRequest=request.startsWith(id=="jellyfin" ? "GET /System/Info/Public " :
                                                            "GET /catalog/v2/root.xml ") &&
                         !headers.contains("authorization:") && !headers.contains("cookie:");
            if (cancel) {
                context.reset();
                QTimer::singleShot(100,&loop,&QEventLoop::quit);
            }
            if (!reply.isEmpty()) {
                socket->write(reply);
                socket->disconnectFromHost();
            }
        });
    });
    QTimer::singleShot(4000,&loop,&QEventLoop::quit);
    LibraryServices::Detail::probeLocal(id,server.serverPort(),context.get(),[&](bool ready) {
        ++calls;
        result=ready;
        loop.quit();
    });
    if (calls) return false;
    loop.exec();
    return requests==1 && validRequest && calls==(cancel ? 0 : 1) && result==expected;
}
} // namespace

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    using LibraryServices::destination;
    if (destination("jellyfin")!=QUrl("http://127.0.0.1:8096/web/index.html") ||
        destination("kiwix")!=QUrl("http://127.0.0.1:8080/") ||
        destination("http://127.0.0.1:8096").isValid()) return 1;
    QEventLoop loop;
    int refused=0;
    LibraryServices::probe("unknown",&loop,[&](bool ready) {
        if (!ready) ++refused;
        loop.quit();
    });
    if (refused) return 2;
    QTimer::singleShot(500,&loop,&QEventLoop::quit);
    loop.exec();
    if (refused!=1) return 3;

    QTcpServer proxy;
    proxy.setProxy(QNetworkProxy::NoProxy);
    if (!proxy.listen(QHostAddress::LocalHost,0)) return 4;
    QNetworkProxy::setApplicationProxy({QNetworkProxy::HttpProxy,"127.0.0.1",proxy.serverPort()});
    if (!check("jellyfin",response(jellyfin),true)) return 5;
    if (!check("kiwix",response(kiwix),true)) return 6;
    if (!check("jellyfin",response(R"({"ServerName":"Jellyfin Server"})"),false)) return 7;
    if (!check("kiwix",response("<html>Kiwix</html>"),false)) return 8;
    if (!check("kiwix",response(kiwix.chopped(1)),false)) return 9;
    if (!check("kiwix",response(kiwix,"302 Found\r\nLocation: /next"),false)) return 10;
    if (!check("jellyfin",response(jellyfin,"401 Unauthorized"),false)) return 11;
    if (!check("jellyfin",response(jellyfin+QByteArray(32768,' ')),false)) return 12;
    if (!check("kiwix",response(kiwix),false,true)) return 13;
    if (!check("jellyfin",{},false)) return 14;
    const QByteArray chunked="HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n";
    const auto chunk=[](const QByteArray &bytes) {
        return QByteArray::number(bytes.size(),16)+"\r\n"+bytes+"\r\n";
    };
    if (!check("jellyfin",chunked+chunk(jellyfin.left(10))+chunk(jellyfin.mid(10))+chunk({}),true)) return 15;
    if (!check("jellyfin",chunked+chunk(jellyfin)+chunk(QByteArray(32768,' '))+chunk({}),false)) return 16;
    if (!check("kiwix",response("<!DOCTYPE feed>"+kiwix),false)) return 17;
    if (proxy.hasPendingConnections()) return 18;
    return 0;
}
