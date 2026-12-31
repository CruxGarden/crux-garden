#pragma once

#include <QObject>
#include <QPointer>
#include <QUrl>
#include <QWindow>
#include <functional>
#include <memory>

// Intentionally not a QML context property. The session and navigation
// credential never appear in the object tree or in a Qt signal.
class MacVisitPanel final : public QObject {
    Q_OBJECT
public:
    MacVisitPanel();
    ~MacVisitPanel() override;
    void attach(QWindow *window);
    bool active() const;
    bool open(const QUrl &owner,const QString &invite,std::function<void()> browser);
    void close();
signals:
    void changed();
private slots:
    void layout();
private:
    struct Page;
    std::unique_ptr<Page> page;
    QPointer<QWindow> host;
    QPointer<QObject> dock;
    bool allowed() const;
};
