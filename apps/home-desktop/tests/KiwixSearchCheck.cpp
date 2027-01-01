#include "../garden-view/KiwixSearch.h"
#include <QCoreApplication>
#include <QElapsedTimer>
#include <QTcpServer>
#include <QTcpSocket>
#include <QTemporaryDir>
#include <QThread>

// The child fixture is this same test binary. No third-party tool or real profile.
class Home : public QObject {
    Q_OBJECT
public:
    bool access=true;
    QString mount;
    bool navigate(const QJsonObject &request) {
        if (request.value("op")!="mountedLibrary" || request.value("app")!="kiwix") return false;
        emit navigationReply({{"id",request.value("id")},{"result",QJsonObject{{"path",mount}}}});
        return true;
    }
    QUrl opened;
    Q_INVOKABLE void capture(const QUrl &url) { opened=url; }
    bool busy() const {return false;}
    QString error() const {return {};}
    QVariantMap destinations() const {
        return {{"ids",QVariantMap{{"books","fixture"}}},{"offlineWikipedia",access}};
    }
signals:
    void changed();
    void navigationReply(QJsonObject);
};

struct KiwixCheck {
    static void mockMount(KiwixSearch &reader,const QString &root) {
        reader.mount=root;
        reader.archives=Wikipedia::mountedArchives(root);
    }
    static void tvShelf(KiwixSearch &reader,const QFileInfo &folder) {
        reader.shelf={folder.canonicalFilePath(),folder.ownerId()};
    }
    static void fixture(KiwixSearch &reader) {
        reader.resolveServer=[] { return QCoreApplication::applicationFilePath(); };
        reader.installation=reader.resolveServer();
    }
    static QPointer<QProcess> child(KiwixSearch &reader) { return reader.child; }
    static void use(KiwixSearch &reader,int port) { reader.port=port; }
};

static bool wait(KiwixSearch &reader,int limitMs=7000) {
    QElapsedTimer clock;
    clock.start();
    while (reader.busy() && clock.elapsed()<limitMs) {
        QCoreApplication::processEvents(QEventLoop::AllEvents,20);
        if (reader.busy()) QThread::msleep(2);
    }
    return !reader.busy();
}

// KiwixSearch gives a new process up to 15 seconds to serve its catalog.
// Let Home report its own failure before the harness stops waiting.
static constexpr int archiveWaitMs=17000;

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    Home nav;
    QDesktopServices::setUrlHandler("http",&nav,"capture");
    KiwixSearch reader(&nav,false);
    QTcpServer server;
    const auto args=app.arguments();
    const bool serving=args.size()>1 && args[1]=="-i";
    if (serving && (args.size()!=9 || args[2]!="127.0.0.1" || args[3]!="-p" || args[5]!="-b" ||
        args[6]!="-a" || args[7].toLongLong()<=0 || QFileInfo(args[8]).fileName()!="Book & Test.zim" ||
        qEnvironmentVariableIsSet("CRUX_TEST_PRIVATE"))) return 51;
    if (!server.listen(QHostAddress::LocalHost,serving ? args[4].toUShort() : 0)) return 1;
    KiwixCheck::use(reader,server.serverPort());
    const QByteArray catalog=R"(<feed xmlns="http://www.w3.org/2005/Atom"><entry>
      <title>Wikipedia test</title><id>urn:uuid:95abf1ce-6911-47e5-90d2-12629a16902e</id>
      <issued>2026-12-19</issued><language>eng</language><category>wikipedia</category>
      <link type="text/html" href="/content/offline"/><tags>_ftindex:yes</tags></entry></feed>)";
    const QByteArray matches=R"(<rss><channel><item><title>Fox &amp; hare</title>
      <link>/content/offline/A/Fox_%26_hare</link><description>A <b>forest</b> animal.</description>
      <book><title>Encyclopedia</title></book></item></channel></rss>)";
    QByteArray content=R"(<html><head><script>hidden</script></head>
       <body><nav><p>Skip navigation</p></nav><h2>In a forest</h2>
       <p>Fox &amp; <a href="https://example.com">hare</a> &#x1f344;
       <img src="file:///dummy"><script>ignore</script><sup>[1]</sup></p>
       <table><tr><td><p>Table</p></td></tr></table><p>&lt;b&gt;plain text&lt;/b&gt;</p></body></html>)";
    QByteArray mime="text/html; charset=utf-8";
    QByteArray tag="\"95abf1ce-6911-47e5-90d2-12629a16902e/Z\"";
    bool redirect=false;
    QList<QByteArray> requests;
    QByteArray directory=catalog,results=matches;
    QObject::connect(&server,&QTcpServer::newConnection,&app,[&] {
        auto socket=server.nextPendingConnection();
        QObject::connect(socket,&QTcpSocket::readyRead,socket,[&,socket] {
            if (!socket->peek(4096).contains("\r\n\r\n")) return;
            const auto request=socket->readAll();
            requests.append(request.split(' ')[1]);
            // Simulate a starting child that accepts the first connection
            // before its catalog is ready. A fresh probe must succeed within
            // the same startup budget, even after a synchronous mount reply.
            if (serving && requests.size()==1) return;
            const bool raw=request.startsWith("GET /raw/");
            const auto response=raw ? content : request.startsWith("GET /catalog/") ? directory : results;
            const auto headers=raw ? "Content-Type: "+mime+"\r\nETag: "+tag+"\r\n" : QByteArray{};
            if (redirect) {
                socket->write("HTTP/1.1 302 Found\r\nLocation: /redirected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
            } else socket->write("HTTP/1.1 200 OK\r\n"+headers+"Connection: close\r\nContent-Length: "+
                          QByteArray::number(response.size())+"\r\n\r\n"+response);
            socket->disconnectFromHost();
        });
    });
    if (serving) {
        QTimer::singleShot(20000,&app,&QCoreApplication::quit);
        return app.exec();
    }
    reader.search("fox & hare+#%25?");
    if (!wait(reader) || requests.size()!=2 ||
        requests.first()!="/catalog/v2/entries?category=wikipedia&count=24" ||
        requests.last()!="/search?format=xml&pageLength=5&books.id=95abf1ce-6911-47e5-90d2-12629a16902e&pattern=fox%20%26%20hare%2B%23%2525%3F") return 2;
    if (!reader.edition().contains("2026-12-19") || reader.results().size()!=1 ||
        reader.results().first().toMap()!=QVariantMap{{"title","Fox & hare"},{"excerpt","A forest animal."},
          {"address","/garden/95abf1ce-6911-47e5-90d2-12629a16902e/crux/63d2381f-887a-8dad-9051-92001d7153d9"}}) return 3;

    for (auto link:{"https://example.com/x","//example.com/x","/content/other/A/a",
                    "/content/offline/../escape","/content/offline/%2e%2e/escape","/content/offline/%252e%252e",
                    "/content/offline/%5Cevil","/content/offline/A/x?redirect"}) {
        results=matches;
        results.replace("/content/offline/A/Fox_%26_hare",link);
        reader.search("fox");
        if (!wait(reader) || !reader.results().isEmpty() || reader.notice().isEmpty()) return 4;
    }
    results=QByteArray(180000,' ');
    reader.search("fox");
    if (!wait(reader) || !reader.results().isEmpty() || reader.notice().isEmpty()) return 5;
    results=matches;
    reader.clear();
    directory.replace("_ftindex:yes","_ftindex:no");
    requests.clear();
    reader.search("fox");
    if (!wait(reader) || requests.size()!=1 || !reader.notice().contains("index")) return 6;
    directory=catalog;
    directory.replace("wikipedia","other");
    requests.clear();
    reader.search("fox");
    if (!wait(reader) || requests.size()!=1 || !reader.results().isEmpty()) return 7;
    directory=catalog;
    reader.search("fox");
    if (!wait(reader) || reader.results().size()!=1) return 8;
    if (reader.results().first().toMap()["address"].toString()!=
        "/garden/95abf1ce-6911-47e5-90d2-12629a16902e/crux/63d2381f-887a-8dad-9051-92001d7153d9") return 82;
    requests.clear();
    reader.readArticle(0);
    if (!wait(reader) || !reader.notice().isEmpty() || reader.reading()!=0 ||
        requests.size()!=2 || requests.last()!="/raw/offline/content/A/Fox_&_hare") return 30;
    const auto rows=reader.paragraphs();
    if (rows.size()!=3 || !rows[0].toMap()["heading"].toBool() ||
        rows[1].toMap()["text"].toString()!=QString::fromUtf8("Fox & hare 🍄") ||
        rows[2].toMap()["text"].toString()!="<b>plain text</b>") return 31;
    reader.closeArticle();
    if (reader.reading()!=-1 || !reader.paragraphs().isEmpty() || reader.results().size()!=1) return 32;
    mime="image/png";
    reader.readArticle(0);
    if (!wait(reader) || !reader.paragraphs().isEmpty() || reader.notice().isEmpty()) return 33;
    reader.closeArticle();
    mime="text/html";
    tag.replace("95abf1ce","95abf1cb");
    reader.readArticle(0);
    if (!wait(reader) || !reader.paragraphs().isEmpty() || reader.notice().isEmpty()) return 34;
    reader.closeArticle();
    requests.clear();
    reader.readArticle(0);
    reader.closeArticle();
    if (reader.busy() || !reader.paragraphs().isEmpty() || reader.results().size()!=1) return 35;
    if (Wikipedia::prose(QByteArray("<p>x</p>").repeated(700)).size()>513 ||
        !Wikipedia::prose("<script><p>ignore</p></script>").isEmpty()) return 36;
    if (nav.opened.isValid()) return 17;
    reader.openArticle(0);
    if (!wait(reader)) return 18;
    if (reader.canOpen()) {
        const QUrl expected("http://127.0.0.1:"+QString::number(server.serverPort())+"/content/offline/A/Fox_&_hare");
        if (nav.opened!=expected) return 19;
        nav.opened.clear();
        // A different edition must invalidate the selection before any handoff.
        directory.replace("95abf1ce","95abf1cf");
        reader.openArticle(0);
        if (!wait(reader) || !reader.results().isEmpty() || !reader.notice().contains("changed")) return 9;
    }
    if (nav.opened.isValid()) return 20;
    // A topic archive and a full-language edition can live side by side.
    reader.clear();
    QByteArray alternative=catalog.mid(catalog.indexOf("<entry>")).chopped(7);
    alternative.replace("95abf1ce","95abf1cb").replace("offline","gaelic")
               .replace(">eng<",">gla<").replace("Wikipedia test","Uicipeid");
    directory=catalog;
    // Ambiguous IDs and reader paths cannot identify a safe selection.
    auto duplicate=alternative;
    duplicate.replace("95abf1cb","95abf1ce");
    if (!Wikipedia::editions(QByteArray(catalog).replace("</feed>",duplicate+"</feed>")).isEmpty()) return 28;
    duplicate=alternative;
    duplicate.replace("gaelic","offline");
    if (!Wikipedia::editions(QByteArray(catalog).replace("</feed>",duplicate+"</feed>")).isEmpty()) return 29;
    directory.replace("</feed>",alternative+"</feed>");
    reader.search("fox");
    if (!wait(reader) || reader.choices().size()!=2 || !reader.edition().contains("eng")) return 21;
    reader.selectEdition(2,"ignored");
    if (reader.busy() || reader.results().isEmpty()) return 22;
    results=matches;
    results.replace("/content/offline/","/content/gaelic/");
    reader.selectEdition(1,"Alba");
    if (!wait(reader) || !reader.edition().contains("gla") || reader.results().size()!=1 ||
        !requests.last().contains("books.id=95abf1cb-") || !requests.last().endsWith("pattern=Alba")) return 23;
    if (reader.canOpen()) {
        reader.openArticle(0);
        if (!wait(reader) || !nav.opened.path().startsWith("/content/gaelic/")) return 24;
        nav.opened.clear();
    }
    // Editing drops results, retains the choice and does not send keystrokes.
    requests.clear();
    reader.edit();
    if (!reader.results().isEmpty() || !reader.edition().contains("gla") || !requests.isEmpty()) return 25;
    reader.search("Alba");
    if (!wait(reader) || !requests.last().contains("books.id=95abf1cb-")) return 26;
    // Never retry against an unrelated edition after removal.
    directory=catalog;
    requests.clear();
    reader.search("Alba");
    if (!wait(reader) || requests.size()!=1 || !reader.results().isEmpty() ||
        !reader.choices().isEmpty() || !reader.notice().contains("changed")) return 27;
    results=matches;
    QDesktopServices::unsetUrlHandler("http");
    reader.search("withdrawn");
    nav.access=false;
    emit nav.changed();
    reader.search("denied");
    if (reader.busy() || !reader.results().isEmpty() || reader.notice().isEmpty()) return 10;
    nav.access=true;
    reader.search("replaced");
    reader.search("current");
    if (!wait(reader) || reader.results().size()!=1 || !requests.last().endsWith("pattern=current")) return 11;
    for (const auto &path:requests)
        if (path.contains("denied") || path.contains("withdrawn") || path.contains("replaced")) return 12;
    requests.clear();
    redirect=true;
    reader.search("go");
    if (!wait(reader) || requests.size()!=1 || !reader.results().isEmpty()) return 13;
    redirect=false;
    results=matches;
    results.replace("<b>forest</b>","<a><b><c><d><e><f><g><h>x</h></g></f></e></d></c></b></a>");
    reader.search("deep");
    if (!wait(reader) || !reader.results().isEmpty() || reader.notice().isEmpty()) return 14;
    requests.clear();
    reader.search(QString(161,'x'));
    if (reader.busy() || reader.notice().isEmpty()) return 15;
    KiwixSearch isolated(&nav,true);
    KiwixCheck::use(isolated,server.serverPort());
    isolated.search("never send");
    if (!wait(isolated) || !requests.isEmpty()) return 16;
    QTemporaryDir root;
    if (!root.isValid() || !QDir(root.path()).mkdir("Archives")) return 37;
    QFile file(root.filePath("Archives/Book & Test.zim"));
    if (!file.open(QIODevice::WriteOnly)) return 38;
    auto header=QByteArray::fromHex("5a494d040600030095abf1ce691147e590d212629a16902e");
    file.write(header.leftJustified(80,'x'));
    file.close();
    const auto archive=QUrl::fromLocalFile(file.fileName());
    if (Wikipedia::archiveId(archive)!="95abf1ce-6911-47e5-90d2-12629a16902e" ||
        !Wikipedia::archiveId(QUrl("https://other.invalid/test.zim")).isEmpty() ||
        !Wikipedia::archiveId(QUrl("file://other.invalid/test.zim")).isEmpty() ||
        Wikipedia::mountedArchives(root.path())!=QStringList{"Book & Test.zim"}) return 39;
    KiwixCheck::fixture(isolated);
    isolated.chooseArchive(archive);
    isolated.startArchive();
    if (isolated.busy() || !isolated.archive().isEmpty()) return 40;
    KiwixCheck::fixture(reader);
    reader.clear();
    reader.chooseArchive(archive);
    if (!reader.canOpen()) {
        reader.startArchive();
        if (reader.busy() || !reader.archive().isEmpty() || !reader.serverInstalled()) return 41;
        const QFileInfo folder(root.filePath("Archives"));
        const auto rw=QFileDevice::ReadOwner|QFileDevice::WriteOwner;
        if (!QFile::setPermissions(folder.filePath(),rw|QFileDevice::ExeOwner) ||
            !file.setPermissions(rw)) return 66;
        KiwixCheck::tvShelf(reader,folder);
        if (!file.link(root.filePath("Archives/Shortcut.zim")) ||
            !file.copy(root.filePath("Archives/Shared.zim")) ||
            !QFile::setPermissions(root.filePath("Archives/Shared.zim"),
                QFileDevice::ReadOwner|QFileDevice::WriteGroup)) return 54;
        // Only the owner-approved, unlinked file is visible. Selecting
        // an item is separate from consenting to start the local server.
        reader.setup();
        reader.clear();
        reader.setup();
        QElapsedTimer scan;
        scan.start();
        while (reader.mounted().isEmpty() && scan.elapsed()<3000) {
            QCoreApplication::processEvents(QEventLoop::AllEvents,20);
            QThread::msleep(2);
        }
        if (reader.mounted()!=QStringList{"Book & Test.zim"}) return 55;
        reader.chooseMounted(1);
        if (!reader.archive().isEmpty()) return 56;
        reader.chooseMounted(0);
        if (reader.archive()!="Book & Test.zim" || reader.busy() || reader.running()) return 57;
        const auto permissions=file.permissions();
        if (!file.setPermissions(permissions|QFileDevice::WriteGroup)) return 58;
        reader.startArchive();
        if (!wait(reader) || reader.running() || reader.notice().isEmpty()) return 59;
        if (!file.setPermissions(permissions)) return 60;
        reader.startArchive();
        if (!wait(reader,archiveWaitMs) || !reader.running()) return 61;
        reader.search("fox");
        if (!wait(reader) || reader.results().size()!=1) return 62;
        reader.readArticle(0);
        if (!wait(reader) || reader.paragraphs().size()!=3) return 63;
        reader.openArticle(0);
        if (nav.opened.isValid()) return 64;
        auto owned=KiwixCheck::child(reader);
        nav.access=false;
        emit nav.changed();
        return reader.running() || !reader.mounted().isEmpty() || !reader.paragraphs().isEmpty() ||
               (owned && owned->state()!=QProcess::NotRunning && !owned->waitForFinished(2500)) ? 65 : 0;
    }
    if (reader.archive()!="Book & Test.zim" || reader.running() || reader.busy()) return 42;
    reader.startArchive();
    reader.clear();
    if (!wait(reader) || reader.running() || !reader.archive().isEmpty()) return 43;
#ifdef Q_OS_MACOS
    nav.mount=root.path();
    reader.connectLibrary(nav);
    if (Wikipedia::libraryMounted(nav.mount) ||
        Wikipedia::displayName("Knots [0123456789abcdef].zim")!="Knots.zim") return 53;
    KiwixCheck::mockMount(reader,nav.mount);
    reader.chooseMounted(0);
    if (reader.archive()!="Book & Test.zim") return 44;
    nav.mount.clear();
    reader.startArchive();
    if (reader.running() || !reader.archive().isEmpty() || !reader.notice().contains("changed")) return 45;
#endif
    qputenv("CRUX_TEST_PRIVATE","fixture");
    reader.chooseArchive(archive);
    reader.startArchive();
    if (!wait(reader,archiveWaitMs) || !reader.running() || !reader.edition().contains("Wikipedia test")) {
        qWarning() << "Kiwix fixture startup failed. Busy:" << reader.busy()
                   << "running:" << reader.running() << "notice:" << reader.notice();
        return 46;
    }
    reader.search("fox");
    if (!wait(reader) || reader.results().size()!=1) return 47;
    auto owned=KiwixCheck::child(reader);
    nav.access=false;
    emit nav.changed();
    if (reader.running() || !reader.results().isEmpty() ||
        (owned && owned->state()!=QProcess::NotRunning && !owned->waitForFinished(2500))) return 48;
    nav.access=true;
    if (!file.open(QIODevice::WriteOnly)) return 49;
    header[8]='x';
    file.write(header.leftJustified(80,'x'));
    file.close();
    reader.chooseArchive(archive);
    reader.startArchive();
    if (!wait(reader,archiveWaitMs) || reader.running() ||
        !reader.notice().contains("full-text index")) return 50;
    reader.search("never send");
    if (reader.busy() || !requests.isEmpty()) return 52;
    return 0;
}

#include "KiwixSearchCheck.moc"
