#pragma once

#include "KiwixText.h"
#include <QDate>
#include <QDesktopServices>
#include <QNetworkAccessManager>
#include <QNetworkProxy>
#include <QNetworkReply>
#include <QPointer>
#include <QTimer>
#include <QUuid>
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

struct Hit { QString title, excerpt, path; };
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
        QTimer::singleShot(5000,reply,[reply]{ if (!reply->isFinished()) reply->abort(); });
        connect(reply,&QNetworkReply::finished,this,[this,reply,limit,article,accept=std::move(accept),rev=generation] {
            reply->deleteLater();
            if (generation!=rev) return;
            current.clear();
            if (!allowed()) { clear(); finish("Reconnect to Home to search."); return; }
            if (reply->error()!=QNetworkReply::NoError ||
                reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt()!=200 ||
                reply->bytesAvailable()>limit) {
                finish(article ? "This article is unavailable or exceeds 2 MiB." :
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
        network.setProxy(QNetworkProxy::NoProxy);
        allowed=[nav=QPointer<Navigation>(nav),isolated] {
            if (isolated || !nav || nav->busy() || !nav->error().isEmpty()) return false;
            const auto catalog=nav->destinations();
            return catalog.value("offlineWikipedia").toBool() &&
                   !catalog.value("ids").toMap().value("books").toString().isEmpty();
        };
        if (nav) connect(nav,&Navigation::changed,this,[this] {
            if ((!book.id.isEmpty() || current) && !allowed()) clear();
        });
    }
    ~KiwixSearch() override { if (current) current->disconnect(this); }
    QString notice() const { return message; }
    QString edition() const { return book.label; }
    bool busy() const { return current; }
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
            rows.append(QVariantMap{{"title",hit.title},{"excerpt",hit.excerpt}});
        return rows;
    }

    Q_INVOKABLE void clear() {
        book={};
        updateCatalog({});
        edit();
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
