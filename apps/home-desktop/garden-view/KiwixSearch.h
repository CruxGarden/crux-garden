#pragma once

#include "KiwixText.h"
#include "KiwixServe.h"
#include <QJsonObject>
#include <QTcpServer>
#include <QDate>
#include <QDesktopServices>
#include <QNetworkAccessManager>
#include <QNetworkProxy>
#include <QNetworkReply>
#include <QPointer>
#include <QTimer>
#include <QUuid>
#include <QCryptographicHash>
#include <QVariant>
#include <QXmlStreamReader>
#include <algorithm>
#include <functional>

// Kiwix Serve's public OPDS and XML search APIs. Never send a search until
// an indexed Wikipedia edition has been identified on this computer.
namespace Wikipedia {
struct Edition {
    QString id, label, path, date;
    bool indexed=false, english=false;
    bool same(const Edition &other) const { return id==other.id && path==other.path; }
};

inline bool begin(QXmlStreamReader &xml,QStringView name) {
    while (!xml.atEnd()) {
        xml.readNext();
        if (xml.isDTD()) return false;
        if (xml.isStartElement()) return xml.name()==name;
    }
    return false;
}

inline bool finished(QXmlStreamReader &xml) {
    while (!xml.atEnd()) xml.readNext();
    return !xml.hasError();
}

inline QString plain(const QString &text,int limit) {
    return text.simplified().left(limit);
}

inline bool safePath(const QString &path) {
    if (!path.startsWith("/content/") || path.contains("//") || path.contains('%') ||
        path.contains('\\') || path.endsWith('/')) return false;
    for (const auto &part:path.split('/')) if (part=="." || part=="..") return false;
    for (const auto c:path) if (c.category()==QChar::Other_Control) return false;
    return true;
}

// Pick the newest indexed English edition, then the newest indexed alternative.
// The catalog response supplies the edition UUID and its local reader path.
inline QList<Edition> editions(const QByteArray &body) {
    QXmlStreamReader xml(body);
    if (!begin(xml,u"feed") || xml.namespaceUri()!=u"http://www.w3.org/2005/Atom") return {};
    QList<Edition> books;
    while (xml.readNextStartElement()) {
        if (xml.name()!=u"entry") { xml.skipCurrentElement(); continue; }
        QString category,language,title;
        Edition item;
        while (xml.readNextStartElement()) {
            const auto name=xml.name();
            if (name==u"id") {
                const auto urn=xml.readElementText();
                if (urn.startsWith("urn:uuid:"))
                    item.id=QUuid(urn.mid(9)).toString(QUuid::WithoutBraces);
            } else if (name==u"category") category=xml.readElementText();
            else if (name==u"title") title=plain(xml.readElementText(),96);
            else if (name==u"language") language=plain(xml.readElementText(),18);
            else if (name==u"issued") item.date=xml.readElementText().left(10);
            else if (name==u"tags") item.indexed=xml.readElementText().split(';').contains("_ftindex:yes");
            else {
                if (name==u"link" && xml.attributes().value("type")==u"text/html") {
                    const QUrl href(xml.attributes().value("href").toString(),QUrl::StrictMode);
                    if (href.isValid() && href.isRelative() && href.authority().isEmpty())
                        item.path=href.path();
                }
                xml.skipCurrentElement();
            }
        }
        if (category!="wikipedia" || QUuid(item.id).isNull() || title.isEmpty() ||
            !safePath(item.path) || item.path.count('/')!=2) continue;
        if (!QDate::fromString(item.date,Qt::ISODate).isValid()) item.date.clear();
        item.english=language=="eng";
        item.label=title;
        if (!language.isEmpty()) item.label+=" · "+language;
        if (!item.date.isEmpty()) item.label+=" · "+item.date;
        if (books.size()>=24) return {};
        for (const auto &known:books)
            if (known.id==item.id || known.path==item.path) return {};
        books.append(item);
    }
    if (!finished(xml)) return {};
    std::stable_sort(books.begin(),books.end(),[](const Edition &a,const Edition &b) {
        if (a.indexed!=b.indexed) return a.indexed;
        if (a.english!=b.english) return a.english;
        return a.date>b.date;
    });
    return books;
}

// Strip inline search highlights as data. Avoid recursive traversal of
// arbitrary markup from an unrelated process listening on the same port.
inline QString snippet(QXmlStreamReader &xml) {
    QString text;
    int depth=1;
    while (depth && !xml.atEnd()) {
        xml.readNext();
        if (xml.isStartElement() && ++depth>8) {
            xml.raiseError("Unexpected nesting in search results");
            return {};
        }
        if (xml.isEndElement()) --depth;
        if (xml.isCharacters()) text.append(xml.text());
    }
    return plain(text,360);
}

// Match the portable API's article identity. Keep the provider path and
// article bytes local, and revalidate the actual edition before reading.
inline QString articleAddress(const Edition &book,const QString &path) {
    const auto parent=book.id.toLower();
    auto bytes=QCryptographicHash::hash(("article:"+parent+":"+path).toUtf8(),
                                      QCryptographicHash::Sha256).left(16);
    bytes[6]=char((quint8(bytes[6])&15)|128);
    bytes[8]=char((quint8(bytes[8])&63)|128);
    return "/garden/"+parent+"/crux/"+QUuid::fromRfc4122(bytes).toString(QUuid::WithoutBraces);
}
struct Hit { QString title, excerpt, path, address; };
inline bool articles(const QByteArray &body,const Edition &book,QList<Hit> &hits) {
    QXmlStreamReader xml(body);
    if (!begin(xml,u"rss") || !xml.readNextStartElement() || xml.name()!=u"channel") return false;
    while (xml.readNextStartElement()) {
        if (xml.name()!=u"item") { xml.skipCurrentElement(); continue; }
        Hit item;
        while (xml.readNextStartElement()) {
            if (xml.name()==u"title") item.title=plain(xml.readElementText(),160);
            else if (xml.name()==u"description")
                item.excerpt=snippet(xml);
            else if (xml.name()==u"link") {
                const QUrl link(xml.readElementText(),QUrl::StrictMode);
                if (!link.isValid() || !link.isRelative() || !link.authority().isEmpty() ||
                    link.hasQuery() || link.hasFragment()) return false;
                item.path=link.path();
            } else xml.skipCurrentElement();
        }
        if (item.title.isEmpty() || !safePath(item.path) || !item.path.startsWith(book.path+"/") ||
            item.path.size()>2048 || hits.size()>=5) return false;
        item.address=articleAddress(book,item.path);
        hits.append(item);
    }
    return finished(xml);
}
} // namespace Wikipedia

class KiwixSearch final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString notice READ notice NOTIFY changed)
    Q_PROPERTY(QString edition READ edition NOTIFY changed)
    Q_PROPERTY(QVariantList choices READ choices NOTIFY choicesChanged)
    Q_PROPERTY(QVariantList results READ results NOTIFY resultsChanged)
    Q_PROPERTY(int reading READ reading NOTIFY changed)
    Q_PROPERTY(QVariantList paragraphs READ paragraphs NOTIFY textChanged)
    Q_PROPERTY(bool busy READ busy NOTIFY changed)
    Q_PROPERTY(bool canOpen READ canOpen CONSTANT)
    Q_PROPERTY(bool serverInstalled READ serverInstalled CONSTANT)
    Q_PROPERTY(bool running READ running NOTIFY changed)
    Q_PROPERTY(bool preparing READ preparing NOTIFY changed)
    Q_PROPERTY(QString archive READ archive NOTIFY changed)
    Q_PROPERTY(QStringList mounted READ mounted NOTIFY changed)
    QString (*resolveServer)()=Wikipedia::installedServer;
    Wikipedia::TvShelf shelf;
    QString installation;
    QPointer<QProcess> child;
    QString pinned, mount, mountRequest;
    QStringList archives;
    QUrl chosen;
    bool starting=false, fromLibrary=false;
    std::function<bool(const QJsonObject &)> lookup;
    quint64 setupGeneration=0;

    void shutdown() {
        ++setupGeneration;
        mountRequest.clear();
        starting=false;
        if (child) {
            auto *owned=child.data();
            child.clear();
            owned->disconnect(this);
            if (owned->state()!=QProcess::NotRunning) {
                connect(owned,&QProcess::finished,owned,&QObject::deleteLater);
                connect(owned,&QProcess::started,owned,&QProcess::kill);
                owned->kill();
            } else owned->deleteLater();
            port=8080;
        }
        pinned.clear();
    }
    void failed(const QString &reason) {
        shutdown();
        resetSearch();
        finish(reason);
    }
    void checkArchive() {
        const auto library=fromLibrary ? mount : QString{};
        Wikipedia::inspect(this,[path=chosen,library,tv=!canOpen(),shelf=shelf] {
            if (tv && (!shelf.available() || !shelf.accepts(QFileInfo(path.toLocalFile())))) return QString{};
            if (!library.isEmpty() && !Wikipedia::libraryMounted(library)) return QString{};
            return Wikipedia::archiveId(path);
        },
            [this,rev=setupGeneration](const QString &id) {
                if (rev!=setupGeneration) return;
                if (!allowed() || id.isEmpty()) {
                    failed("Choose a readable, single-file Wikipedia ZIM archive.");
                    return;
                }
                pinned=id;
                launch();
            });
    }
    void requestMount() {
        const auto id="kiwix-"+QUuid::createUuid().toString(QUuid::WithoutBraces);
        mountRequest=id;
        const bool sent=lookup && lookup({{"v",1},{"op","mountedLibrary"},{"app","kiwix"},{"id",id}});
        // A reply can arrive inside lookup(). Never arm a timer for a
        // cleared request, which would also match a later local archive.
        if (mountRequest!=id) return;
        if (!sent) return receivedMount({});
        QTimer::singleShot(5000,this,[this,id] {
            if (mountRequest==id) receivedMount({});
        });
    }
    void receivedMount(const QString &path) {
        mountRequest.clear();
        if (!allowed()) { clear(); return; }
        if (starting || running()) {
            if (path.isEmpty() || path!=mount) {
                clear();
                finish("Your Kiwix library changed. Open setup again.");
            } else if (starting) checkArchive();
            else monitorMount();
            return;
        }
        mount=path;
        if (mount.isEmpty()) return;
        Wikipedia::inspect(this,[path] {
            return Wikipedia::libraryMounted(path) ? Wikipedia::mountedArchives(path) : QStringList{};
        },
            [this,rev=setupGeneration](const QStringList &list) {
                if (rev==setupGeneration && allowed()) { archives=list; emit changed(); }
            });
    }
    void monitorMount() {
        QTimer::singleShot(8000,this,[this,rev=setupGeneration] {
            if (rev==setupGeneration && running() && fromLibrary) requestMount();
        });
    }
    void launch() {
        if (installation.isEmpty() || resolveServer()!=installation) {
            failed("Kiwix Serve changed. Reopen Home to check the installation.");
            return;
        }
        QTcpServer reservation;
        if (!reservation.listen(QHostAddress::LocalHost,0)) {
            failed("Couldn’t reserve a local port. Try again.");
            return;
        }
        child=new QProcess(this);
        port=reservation.serverPort();
        Wikipedia::prepareServer(*child,installation,port,chosen.toLocalFile());
        connect(child,&QProcess::errorOccurred,this,[this](QProcess::ProcessError) {
            failed("Kiwix Serve couldn’t run. Check the archive and installation.");
        });
        connect(child,&QProcess::finished,this,[this] {
            failed("Kiwix Serve stopped. Check the archive and try again.");
        });
        connect(child,&QProcess::started,this,[this]{ probe(); });
        reservation.close();
        child->start();
    }
    void probe() {
        QTimer::singleShot(180,this,[this,rev=setupGeneration] {
            if (rev!=setupGeneration || !child || !starting) return;
            get(catalog(),[this](const QByteArray &body) {
                if (!refresh(body)) return;
                starting=false;
                if (fromLibrary) monitorMount();
                finish("Ready to search this archive.");
            });
        });
    }

    std::function<bool()> allowed;
    QNetworkAccessManager network;
    QPointer<QNetworkReply> current;
    Wikipedia::Edition book;
    QList<Wikipedia::Edition> available;
    void updateCatalog(const QList<Wikipedia::Edition> &books) {
        available.clear();
        for (const auto &item:books) if (item.indexed) available.append(item);
        emit choicesChanged();
    }
    bool refresh(const QByteArray &body) {
        const auto books=Wikipedia::editions(body);
        if (child && (books.size()!=1 || books.first().id!=pinned || !books.first().indexed)) {
            failed("Choose a Wikipedia archive with a full-text index.");
            return false;
        }
        if (book.indexed) {
            // A changed server must never retarget a typed query or a selected article.
            for (const auto &item:books) if (item.indexed && item.same(book)) {
                book=item;
                updateCatalog(books);
                return true;
            }
            clear();
            finish("The local edition changed. Search again.");
            return false;
        }
        book=books.value(0);
        updateCatalog(books);
        if (book.id.isEmpty()) { finish("No local Wikipedia edition found. Add a Wikipedia ZIM to Kiwix Serve."); return false; }
        if (!book.indexed) { finish("This edition has no full-text index. Use an indexed edition."); return false; }
        return true;
    }
    QList<Wikipedia::Hit> hits;
    QString message;
    int selected=-1;
    QVariantList textRows;
    int port=8080;
    quint64 generation=0;
    friend struct KiwixCheck;

    QUrl local(const QString &path) const {
        QUrl url(QStringLiteral("http://127.0.0.1"));
        url.setPort(port);
        url.setPath(path,QUrl::DecodedMode);
        return url;
    }
    void finish(const QString &text) { message=text; emit changed(); }
    void get(const QUrl &url,std::function<void(const QByteArray &)> accept,bool article=false) {
        if (!allowed()) { clear(); finish("Reconnect to Home to search."); return; }
        QNetworkRequest req(url);
        req.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
        req.setAttribute(QNetworkRequest::AuthenticationReuseAttribute,QNetworkRequest::Manual);
        req.setAttribute(QNetworkRequest::CookieLoadControlAttribute,QNetworkRequest::Manual);
        req.setAttribute(QNetworkRequest::CookieSaveControlAttribute,QNetworkRequest::Manual);
        req.setRawHeader("Accept-Encoding","identity");
        auto *reply=network.get(req);
        current=reply;
        const qint64 limit=article ? 2*1024*1024 : 128*1024;
        reply->setReadBufferSize(limit+1);
        connect(reply,&QNetworkReply::readyRead,reply,[reply,limit] {
            if (reply->bytesAvailable()>limit) reply->abort();
        });
        auto *watchdog=new QTimer(reply);
        watchdog->setSingleShot(true);
        connect(watchdog,&QTimer::timeout,reply,[reply]{ if (!reply->isFinished()) reply->abort(); });
        watchdog->start(5000);
        connect(reply,&QNetworkReply::finished,this,[this,reply,watchdog,limit,article,accept=std::move(accept),rev=generation] {
            reply->deleteLater();
            if (generation!=rev) return;
            current.clear();
            if (!allowed()) { clear(); finish("Reconnect to Home to search."); return; }
            if (reply->error()!=QNetworkReply::NoError ||
                reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt()!=200 ||
                reply->bytesAvailable()>limit) {
                // A cold local server may stay silent instead of refusing
                // the connection. Retry only a startup probe with no reply.
                // startArchive's original 15-second deadline still applies.
                const bool silentTimeout=!watchdog->isActive() &&
                    reply->error()==QNetworkReply::OperationCanceledError &&
                    !reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).isValid() &&
                    reply->bytesAvailable()==0;
                if (starting && (reply->error()==QNetworkReply::ConnectionRefusedError || silentTimeout)) {
                    probe();
                    return;
                }
                if (child && !article) { failed("Kiwix Serve isn’t responding. Start the archive again."); return; }
                finish(article ? "This article is unavailable or exceeds 2 MiB." : (canOpen() || serverInstalled()) ?
                    "Choose Set up to open an archive, or check Kiwix Serve on port 8080." :
                    "Check Kiwix Serve on this computer, port 8080, and try again.");
                return;
            }
            if (article) {
                const auto mime=reply->rawHeader("Content-Type").split(';').first().trimmed().toLower();
                const auto tag=reply->rawHeader("ETag");
                if (mime!="text/html" || (!tag.isEmpty() && !tag.startsWith("\""+book.id.toUtf8()+"/"))) {
                    finish("The article or edition changed. Search again.");
                    return;
                }
            }
            accept(reply->read(limit));
        });
        emit changed();
    }
    QUrl catalog() const {
        auto url=local("/catalog/v2/entries");
        url.setQuery("category=wikipedia&count=24");
        return url;
    }
public:
    template<class Navigation>
    KiwixSearch(Navigation *nav,bool isolated) {
        if (!isolated) installation=resolveServer();
        network.setProxy(QNetworkProxy::NoProxy);
        allowed=[nav=QPointer<Navigation>(nav),isolated] {
            if (isolated || !nav || nav->busy() || !nav->error().isEmpty()) return false;
            const auto catalog=nav->destinations();
            return catalog.value("offlineWikipedia").toBool() &&
                   !catalog.value("ids").toMap().value("books").toString().isEmpty();
        };
        if (nav) connect(nav,&Navigation::changed,this,[this] {
            if ((!book.id.isEmpty() || current || child || starting || !chosen.isEmpty() || !mount.isEmpty() || !archives.isEmpty()) && !allowed()) clear();
        });
    }
    ~KiwixSearch() override {
        if (current) current->disconnect(this);
        shutdown();
        for (auto *process:findChildren<QProcess *>(Qt::FindDirectChildrenOnly))
            if (process->state()!=QProcess::NotRunning) process->waitForFinished(500);
    }
    template<class Session>
    void connectLibrary(Session &session) {
#ifdef Q_OS_MACOS
        lookup=[owner=QPointer<Session>(&session)](const QJsonObject &packet) {
            return owner && owner->navigate(packet);
        };
        connect(&session,&Session::navigationReply,this,[this](const QJsonObject &packet) {
            if (mountRequest.isEmpty() || packet.value("id").toString()!=mountRequest) return;
            receivedMount(packet.value("result").toObject().value("path").toString());
        });
#else
        Q_UNUSED(session)
#endif
    }
    bool serverInstalled() const { return !installation.isEmpty(); }
    bool running() const { return child && !starting; }
    bool preparing() const { return starting; }
    QString archive() const {
        const auto name=QFileInfo(chosen.toLocalFile()).fileName();
        return fromLibrary ? Wikipedia::displayName(name) : name;
    }
    QStringList mounted() const {
        if (!canOpen()) return archives;
        QStringList names;
        for (const auto &name:archives) names.append(Wikipedia::displayName(name));
        return names;
    }
    Q_INVOKABLE void setup() {
        if (!allowed() || child || starting) return;
        clear();
        if (!serverInstalled()) return;
        if (!canOpen()) {
            finish("Looking for Wikipedia archives…");
            Wikipedia::inspect(this,[shelf=shelf] { return shelf.list(); },
                [this,rev=setupGeneration](const QStringList &list) {
                    if (rev!=setupGeneration || !allowed()) return;
                    archives=list;
                    finish(list.isEmpty() ? "Ask the owner to add a Wikipedia archive to this TV." : QString{});
                });
        } else if (lookup) requestMount();
    }
    Q_INVOKABLE void chooseArchive(const QUrl &url) {
        if (!canOpen() || !serverInstalled() || !allowed() || child || starting) return;
        fromLibrary=false;
        chosen=url;
        finish({});
    }
    Q_INVOKABLE void chooseMounted(int index) {
        if (!serverInstalled() || !allowed() || child || starting || index<0 || index>=archives.size()) return;
        fromLibrary=canOpen();
        const QDir folder(fromLibrary ? QDir(mount).filePath("Archives") : shelf.path);
        chosen=QUrl::fromLocalFile(folder.filePath(archives.at(index)));
        finish({});
    }
    Q_INVOKABLE void startArchive() {
        if (!serverInstalled() || !allowed() || child || starting || chosen.isEmpty()) return;
        starting=true;
        mountRequest.clear();
        ++setupGeneration;
        resetSearch();
        QTimer::singleShot(15000,this,[this,rev=setupGeneration] {
            if (rev==setupGeneration && starting) failed("Kiwix Serve took too long. Check the archive and try again.");
        });
        if (fromLibrary) requestMount();
        else checkArchive();
    }

    QString notice() const { return message; }
    QString edition() const { return book.label; }
    bool busy() const { return starting || current; }
    int reading() const { return selected; }
    QVariantList paragraphs() const { return textRows; }
    bool canOpen() const {
#ifdef HOME_DEVICE
        return false;
#else
        return true;
#endif
    }
    QVariantList choices() const {
        QVariantList rows;
        for (const auto &item:available)
            rows.append(QVariantMap{{"title",item.label},{"excerpt",item.same(book) ? "Current edition" : ""}});
        return rows;
    }
    QVariantList results() const {
        QVariantList rows;
        for (const auto &hit:hits)
            rows.append(QVariantMap{{"title",hit.title},{"excerpt",hit.excerpt},{"address",hit.address}});
        return rows;
    }

private:
    void resetSearch() {
        book={};
        updateCatalog({});
        edit();
    }
public:
    Q_INVOKABLE void clear() {
        shutdown();
        chosen=QUrl{};
        fromLibrary=false;
        archives.clear();
        mount.clear();
        resetSearch();
    }
    Q_INVOKABLE void closeArticle() {
        selected=-1;
        textRows.clear();
        emit textChanged();
        ++generation;
        if (current) current->abort();
        current.clear();
        finish({});
    }
    Q_INVOKABLE void edit() {
        closeArticle();
        if (!hits.isEmpty()) {
            hits.clear();
            emit resultsChanged();
        }
        finish({});
    }
    Q_INVOKABLE void selectEdition(int index,const QString &query) {
        if (busy() || index<0 || index>=available.size()) return;
        if (!allowed()) { clear(); return; }
        book=available[index];
        emit choicesChanged();
        if (query.trimmed().isEmpty()) edit();
        else search(query);
    }
    Q_INVOKABLE void search(const QString &query) {
        if (starting) return;
        if (!chosen.isEmpty() && !child) { finish("Start the archive in setup, or choose the existing server."); return; }
        edit();
        const auto text=query.simplified();
        if (text.isEmpty() || text.size()>160) {
            finish("Enter up to 160 characters.");
            return;
        }
        get(catalog(),[this,text](const QByteArray &body) {
            if (!refresh(body)) return;
            auto url=local("/search");
            url.setQuery("format=xml&pageLength=5&books.id="+book.id+"&pattern="+QUrl::toPercentEncoding(text));
            get(url,[this](const QByteArray &xml) {
                QList<Wikipedia::Hit> found;
                if (!Wikipedia::articles(xml,book,found)) { finish("Kiwix returned unreadable results."); return; }
                hits=found;
                emit resultsChanged();
                finish(hits.isEmpty() ? "No matches in this edition." : QString{});
            });
        });
    }
    Q_INVOKABLE void readArticle(int index) {
        if (busy() || selected>=0 || index<0 || index>=hits.size()) return;
        if (hits[index].address!=Wikipedia::articleAddress(book,hits[index].path)) return;
        selected=index;
        message.clear();
        get(catalog(),[this,index](const QByteArray &body) {
            if (!refresh(body)) return;
            // Only the selected result can supply an entry path. Request
            // original ZIM bytes without the browser's injected navigation.
            const auto archive=book.path.mid(QStringLiteral("/content/").size());
            const auto entry=hits[index].path.mid(book.path.size());
            get(local("/raw/"+archive+"/content"+entry),[this](const QByteArray &bytes) {
                textRows=Wikipedia::prose(bytes);
                emit textChanged();
                finish(textRows.isEmpty() ? "No readable paragraphs in this article." : QString{});
            },true);
        });
    }
    Q_INVOKABLE void openArticle(int index) {
#ifndef HOME_DEVICE
        if (busy() || index<0 || index>=hits.size()) return;
        get(catalog(),[this,index](const QByteArray &body) {
            if (!refresh(body)) return;
            finish(QDesktopServices::openUrl(local(hits[index].path))
                ? "Switch back to Home to return here." : "Couldn’t open the article in your browser.");
        });
#else
        Q_UNUSED(index)
#endif
    }
signals:
    void textChanged();
    void resultsChanged();
    void choicesChanged();
    void changed();
};
