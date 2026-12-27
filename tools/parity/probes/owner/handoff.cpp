// Test-only Qt process. The private socket on fd 3 goes only to the
// Playwright driver. Never write a browser credential to logs or arguments.
#include <QGuiApplication>
#include <QSocketNotifier>
#include <QTimer>
#include <QTemporaryDir>
#include <unistd.h>
#include "FileSession.h"

class Capture final : public QObject {
    Q_OBJECT
public:
    QUrl url;
public slots:
    void capture(const QUrl &value) { url=value; }
};

static void reply(const QJsonObject &value) {
    const auto bytes=QJsonDocument(value).toJson(QJsonDocument::Compact)+'\n';
    if (::write(3,bytes.constData(),bytes.size())!=bytes.size()) QCoreApplication::exit(2);
}

int main(int argc,char **argv) {
    QGuiApplication app(argc,argv);
    QTemporaryDir profile;
    if (!profile.isValid()) return 1;
    FileSession owner(profile.filePath("Home-v1"));
    Capture capture;
    QDesktopServices::setUrlHandler("http",&capture,"capture");
    QObject::connect(&owner,&FileSession::failed,&app,[&]{ app.exit(3); });
    QObject::connect(&owner,&FileSession::browserChanged,&app,[&]{
        if (!owner.browserAvailable() || !owner.openDevices()) return app.exit(4);
        const QUrl devices=capture.url;
        auto expected=owner.localUrl();
        expected.setFragment("devices:"+expected.fragment());
        if (devices!=expected || !owner.openBrowser() || capture.url!=owner.localUrl())
            return app.exit(5);
        const auto url = owner.localUrl();
        expected.setFragment("visit:"+url.fragment());
        if (!owner.personalBrowserAvailable() || !owner.openVisit() || capture.url!=expected)
            return app.exit(6);
        reply({{"url",url.toString()},{"devicesUrl",devices.toString()}});
    });
    // Add the reminder through the same desktop command as Calendar. The
    // browser must learn about the change from the shared owner.
    QObject::connect(&owner,&FileSession::householdReply,&app,
        [&](const QString &id,const QVariantMap &result){
            if (id=="household-501") reply({{"result",QJsonObject::fromVariantMap(result)}});
        });
    QSocketNotifier input(3,QSocketNotifier::Read);
    QByteArray buffer;
    QObject::connect(&input,&QSocketNotifier::activated,&app,[&]{
        char data[1024];
        const auto n=::read(3,data,sizeof data);
        if (!n) return app.quit();
        if (n<0 || buffer.size()+n>1024) return app.exit(6);
        buffer.append(data,n);
        if (!buffer.endsWith('\n')) return;
        const auto packet=QJsonDocument::fromJson(buffer).object();
        buffer.clear();
        const auto value=packet["value"].toObject();
        if (packet["id"]!="household-501" || packet["area"]!="agenda" ||
            value["op"]!="add" || value["kind"]!="reminder" ||
            !owner.household("household-501","agenda",value.toVariantMap())) app.exit(7);
    });
    QTimer::singleShot(120000,&app,[&]{ app.exit(8); });
    if (!owner.launch()) return 9;
    const int result=app.exec();
    QDesktopServices::unsetUrlHandler("http");
    return result;
}
#include "handoff.moc"
