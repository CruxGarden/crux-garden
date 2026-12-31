// Synthetic desktop, local fixture and disposable website stores only.
// No capture devices or hardware permission prompts are used.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include "../garden-view/MacVisitPanel.h"
#include <QGuiApplication>
#include <QElapsedTimer>
#include <QQmlApplicationEngine>
#include <QQuickWindow>
#include <QTcpServer>
#include <QTcpSocket>
#include <QThread>

static bool waitUntil(const std::function<bool()> &done) {
    QElapsedTimer clock;
    clock.start();
    while (!done() && clock.elapsed()<15000) {
        QCoreApplication::processEvents(QEventLoop::AllEvents,30);
        QThread::msleep(10);
    }
    return done();
}

int main(int argc,char **argv) {
    QGuiApplication app(argc,argv);
    QQmlApplicationEngine engine;
    engine.loadData(R"(
        import QtQuick
        Window {
            visible: true; width: 960; height: 540; opacity: 0
            property bool visitPaneAllowed: true
            property Item conversations: Item { property real visitWidth: 332 }
        }
    )");
    if (engine.rootObjects().isEmpty()) return 1;
    auto *host=qobject_cast<QWindow *>(engine.rootObjects().first());
    if (!host || !waitUntil([&]{return host->isVisible();})) return 2;
    QTcpServer owner;
    if (!owner.listen(QHostAddress::LocalHost)) return 3;
    int requests=0,unexpected=0,browsers=0;
    QObject::connect(&owner,&QTcpServer::newConnection,&owner,[&]{
        auto *socket=owner.nextPendingConnection();
        QObject::connect(socket,&QTcpSocket::readyRead,socket,[&,socket]{
            if (!socket->peek(16384).contains("\r\n\r\n")) return;
            const auto bytes=socket->readAll();
            if (!bytes.startsWith("GET / HTTP/") || bytes.contains("visit-pane") || bytes.contains(QByteArray(64,'a'))) ++unexpected;
            ++requests;
            const QByteArray html=R"(<html><title>loading</title><script>
                const valid=/^#visit-pane:([0-9a-f-]{36}:)?a{64}$/.test(location.hash) && !localStorage.getItem('prior');
                history.replaceState(null,'','/');
                localStorage.setItem('prior','yes');
                webkit.messageHandlers.visitPane.postMessage('ready');
                document.title=valid?'ready':'invalid';
            </script></html>)";
            socket->write("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nConnection: close\r\nContent-Length: "+
                          QByteArray::number(html.size())+"\r\n\r\n"+html);
            socket->disconnectFromHost();
        });
    });
    MacVisitPanel panel;
    panel.attach(host);
    auto *parent=(__bridge NSView *)(void *)host->winId();
    const auto view=[&]() -> WKWebView * {
        for (NSView *item in parent.subviews) if ([item isKindOfClass:WKWebView.class]) return (WKWebView *)item;
        return nil;
    };
    auto url=QUrl(QString("http://127.0.0.1:%1/#").arg(owner.serverPort())+QString(64,'a'));
    const auto open=[&](const QString &invite=QString()) {
        return panel.open(url,invite,[&]{ ++browsers; });
    };
    if (open("not-a-project")) return 4;
    url.setHost("localhost");
    if (open()) return 5;
    url.setHost("127.0.0.1");
    const auto ready=[&]{ return [view().title isEqualToString:@"ready"]; };
    if (!open() || !waitUntil(ready) || requests!=1 || unexpected || !panel.active()) return 6;
    if (open() || view().configuration.websiteDataStore.persistent || view().URL.fragment ||
        view().frame.origin.x!=628 || view().frame.size.height!=540) return 7;
    auto *dock=host->property("conversations").value<QObject *>();
    dock->setProperty("visitWidth",410);
    if (view().frame.origin.x!=550 || view().frame.size.width!=410) return 8;
    // A navigation that succeeds unloads this document and cancels its timer.
    [view() evaluateJavaScript:@"webkit.messageHandlers.visitPane.postMessage('unexpected');"
             "setTimeout(()=>document.title='retained',100); location='/not-visit';" completionHandler:nil];
    if (!waitUntil([&]{return [view().title isEqualToString:@"retained"];}) ||
        !panel.active() || requests!=1 || unexpected || ![view().URL.path isEqualToString:@"/"]) return 9;
    [view() evaluateJavaScript:@"webkit.messageHandlers.visitPane.postMessage('close')" completionHandler:nil];
    if (!waitUntil([&]{return !panel.active();}) || view() || unexpected || browsers) return 10;
    if (!open("01234567-89ab-4cde-8abc-0123456789ab") || !waitUntil(ready) || requests!=2 || unexpected) return 11;
    host->setProperty("visitPaneAllowed",false);
    if (panel.active() || view() || open() || browsers) return 12;
    qInfo("Visit pane origin, private storage, geometry, dismissal and withdrawal passed");
    return 0;
}
