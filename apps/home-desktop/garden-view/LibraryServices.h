#pragma once

#include <QJsonDocument>
#include <QJsonObject>
#include <QNetworkAccessManager>
#include <QNetworkProxy>
#include <QNetworkReply>
#include <QTimer>
#include <QUrl>
#include <QXmlStreamReader>
#include <functional>
#include <utility>

namespace LibraryServices {

inline QUrl destination(const QString &id) {
    if (id=="jellyfin") return QUrl(QStringLiteral("http://127.0.0.1:8096/web/index.html"));
    if (id=="kiwix") return QUrl(QStringLiteral("http://127.0.0.1:8080/"));
    return {};
}

namespace Detail {
constexpr qint64 bodyLimit=16*1024;

// Recognize Kiwix Serve's public OPDS root without fetching any linked data.
inline bool catalog(const QByteArray &body) {
    QXmlStreamReader xml(body);
    bool feed=false,entries=false;
    while (!xml.atEnd()) {
        xml.readNext();
        if (xml.isDTD()) return false;
        if (!xml.isStartElement()) continue;
        const bool atom=xml.namespaceUri()==u"http://www.w3.org/2005/Atom";
        if (!feed) {
            if (!atom || xml.name()!=u"feed") return false;
            feed=true;
        } else if (atom && xml.name()==u"link" &&
                   xml.attributes().value("href")==u"/catalog/v2/entries") entries=true;
    }
    return !xml.hasError() && entries;
}

// The isolated check passes a temporary loopback port. Neither the host nor
// any request data comes from the catalog, the member or the server.
inline void probeLocal(const QString &id,int port,QObject *context,std::function<void(bool)> done) {
    if (!context || !done) return;
    auto url=destination(id);
    if (!url.isValid()) {
        QTimer::singleShot(0,context,[done=std::move(done)] { done(false); });
        return;
    }
    const bool jellyfin=id=="jellyfin";
    url.setPort(port);
    url.setPath(jellyfin ? QStringLiteral("/System/Info/Public") : QStringLiteral("/catalog/v2/root.xml"));
    auto *network=new QNetworkAccessManager(context);
    network->setProxy(QNetworkProxy::NoProxy);
    QNetworkRequest request(url);
    request.setAttribute(QNetworkRequest::RedirectPolicyAttribute,QNetworkRequest::ManualRedirectPolicy);
    request.setAttribute(QNetworkRequest::AuthenticationReuseAttribute,QNetworkRequest::Manual);
    request.setAttribute(QNetworkRequest::CookieLoadControlAttribute,QNetworkRequest::Manual);
    request.setAttribute(QNetworkRequest::CookieSaveControlAttribute,QNetworkRequest::Manual);
    request.setRawHeader("Accept-Encoding","identity");

    auto *reply=network->get(request);
    reply->setReadBufferSize(bodyLimit+1);
    QObject::connect(reply,&QNetworkReply::readyRead,reply,[reply] {
        if (reply->bytesAvailable()>bodyLimit) reply->abort();
    });
    // Absolute deadline, including a service sending just one byte at a time.
    QTimer::singleShot(1500,reply,[reply] {
        if (!reply->isFinished()) reply->abort();
    });
    QObject::connect(reply,&QNetworkReply::finished,context,
                     [network,reply,context,jellyfin,done=std::move(done)] {
        bool ready=false;
        if (reply->error()==QNetworkReply::NoError &&
            reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt()==200 &&
            reply->bytesAvailable()<=bodyLimit) {
            const auto body=reply->read(bodyLimit);
            ready=jellyfin ? QJsonDocument::fromJson(body).object().value("ProductName").toString()=="Jellyfin Server"
                           : catalog(body);
        }
        network->deleteLater();
        QTimer::singleShot(0,context,[done,ready] { done(ready); });
    });
}
} // namespace Detail

inline void probe(const QString &id,QObject *context,std::function<void(bool)> done) {
    Detail::probeLocal(id,destination(id).port(),context,std::move(done));
}

} // namespace LibraryServices
