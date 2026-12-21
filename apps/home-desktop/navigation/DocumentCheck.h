#pragma once

#include <QKeyEvent>
#include <QPainter>
#include <QPainterPath>
#include <QPdfWriter>
#include <QPointer>
#include <QQuickItem>
#include <QQuickWindow>

// Share one two-page original and the physical key sequence across the
// independent Files and Gyro readers. Use a disposable profile only.
namespace DocumentCheck {
inline bool write(const QString &path) {
    QPdfWriter pdf(path);
    pdf.setPageSize(QPageSize(QPageSize::A5));
    pdf.setResolution(120);
    QPainter art(&pdf);
    if (!art.isActive()) return false;
    for (int i=0;i<2;++i) {
        if (i && !pdf.newPage()) return false;
        art.setWindow(0,0,600,860);
        art.fillRect(0,0,600,860,QColor("#f4f5ec"));
        art.setPen(QColor("#264c41"));
        art.setFont(QFont("Outfit",14));
        art.drawText(46,83,QString("FIELD NOTES     0%1").arg(i+1));
        art.setFont(QFont("Outfit",33));
        art.drawText(44,161,i?"After the rain":"Understory");
        art.fillRect(46,217,508,372,QColor(i?"#283e4b":"#153c36"));
        art.setPen(QPen(QColor(i?"#a3c4dc":"#a6d7ac"),1));
        for (int j=0;j<48;++j) {
            QPainterPath curve;
            curve.moveTo(52,525-3*j);
            curve.cubicTo(228,496-6*j,342,181+6*j,548,335+3*j);
            art.drawPath(curve);
        }
        art.setPen(QColor("#264c41"));
        art.setFont(QFont("Outfit",15));
        art.drawText(QRect(46,630,508,175),Qt::TextWordWrap,
            i?"The new leaves hold the last drops of rain.":"At first light, a pale green seam appears along the edge of each leaf.");
    }
    return art.end();
}

template<typename Wait, typename Key, typename Capture>
bool read(QQuickWindow *window, const Wait &wait, const Key &key, const Capture &capture, QString &token) {
    QPointer<QQuickItem> viewer;
    if (!wait([&] {
        for (auto *item:window->findChildren<QQuickItem *>("homeDocument")) {
            if (item->isVisible()) { viewer=item; return true; }
        }
        return false;
    })) return false;
    auto *canvas=viewer->findChild<QQuickItem *>("documentImage");
    auto *scroll=viewer->findChild<QQuickItem *>("documentScroll");
    token=viewer->property("token").toString();
    if (!canvas || !scroll || token.isEmpty()) return false;
    const auto rendered=[&](int page) {
        return viewer && viewer->isVisible() && viewer->property("pages").toInt()==2 &&
            viewer->property("page").toInt()==page && canvas->property("status").toInt()==1;
    };
    const auto scrollY=[&] { return scroll->property("contentY").toReal(); };
    if (!wait([&]{return rendered(1);}) || viewer->property("wide").toBool() || scrollY()!=0) return false;
    capture("DocumentReader.png",28);
    const auto first=canvas->property("source").toUrl();
    const auto firstSize=canvas->property("sourceSize").toSize();
    key(Qt::Key_Right);
    if (!wait([&]{return rendered(2);}) || first.isEmpty() || canvas->property("source").toUrl()==first) {
        qWarning()<<"PDF Right failed"<<window->activeFocusItem();
        return false;
    }
    key(Qt::Key_Down);
    if (!wait([&]{return rendered(2) && viewer->property("wide").toBool() &&
        scroll->property("contentHeight").toReal()>scroll->height();})) return false;
    capture("DocumentWidth.png",12);
    key(Qt::Key_Down);
    if (!wait([&]{return rendered(2) && scrollY()>0;})) return false;
    key(Qt::Key_Up);
    if (!wait([&]{return rendered(2) && scrollY()==0;})) return false;
    key(Qt::Key_Up);
    if (!wait([&]{return rendered(2) && !viewer->property("wide").toBool();})) return false;
    key(Qt::Key_Left);
    if (!wait([&]{return rendered(1);})) return false;
    if (canvas->property("source").toUrl()!=first) {
        qWarning()<<"PDF first page changed after returning"<<firstSize<<canvas->property("sourceSize");
        return false;
    }
    QKeyEvent held(QEvent::KeyPress,Qt::Key_Back,Qt::NoModifier,{},true);
    QCoreApplication::sendEvent(window,&held);
    if (!held.isAccepted() || !rendered(1) || viewer->property("token")!=token) {
        qWarning()<<"Held Back escaped the PDF reader";
        return false;
    }
    key(Qt::Key_Back);
    return true;
}
} // namespace DocumentCheck
