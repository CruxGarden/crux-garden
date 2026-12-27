#pragma once
#include <QDesktopServices>
#include <QObject>
#include <QUrl>

// Only installed during the disposable scene check. Never log the URL or
// pass the private owner fragment back into QML.
class BrowserCapture final : public QObject {
    Q_OBJECT
public:
    BrowserCapture() { QDesktopServices::setUrlHandler("http",this,"capture"); }
    ~BrowserCapture() override { QDesktopServices::unsetUrlHandler("http"); }
    QUrl url;
    int count=0;
public slots:
    void capture(const QUrl &value) { url=value; ++count; }
};
