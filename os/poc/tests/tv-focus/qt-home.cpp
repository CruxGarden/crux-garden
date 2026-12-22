// Real Qt Wayland window and Home's process and input adapters. The second
// window and Guide key are fixtures. No gamepad, game or GPU is required.
#include "garden-view/TvFocus.h"
#include "navigation/LinuxGamepad.h"
#include <QRasterWindow>
#include <QPainter>
#include <QElapsedTimer>
#include <QThread>
#include <cstdio>

class Window final : public QRasterWindow {
    void paintEvent(QPaintEvent *) override {
        QPainter(this).fillRect(0,0,width(),height(),Qt::darkGreen);
    }
};

template<class Predicate> static bool until(Predicate done) {
    QElapsedTimer t;
    t.start();
    while (!done()) {
        if (t.elapsed()>4000) return false;
        QCoreApplication::processEvents(QEventLoop::AllEvents,10);
        QCoreApplication::sendPostedEvents(nullptr,QEvent::DeferredDelete);
        QThread::msleep(5);
    }
    return true;
}

int main(int argc,char **argv) {
    QGuiApplication app(argc,argv);
    app.setDesktopFileName("garden.crux.Home");
    Window window;
    window.showFullScreen();
    if (!until([&]{ return window.isActive() && window.isExposed(); })) {
        qWarning()<<"Qt Home failed to activate"<<window.isActive()<<window.isExposed();
        return 1;
    }
    bool observedAway=false;
    TvFocus focus([&]{ observedAway=focus.available() && !focus.canResume() && focus.notice().isEmpty(); });
    QProcess game;
    auto *bridge=new QProcess(&focus);
    bridge->setProcessEnvironment(TvSession::environment(QProcessEnvironment::systemEnvironment()));
    bridge->setProgram(app.arguments().at(1));
    focus.observe(bridge,[&]{ if (focus.available()) game.start("./client",{"org.example.Game"}); });
    HomePad::Input pad;
    auto guide=[&](bool fromHome) {
        int calls=0;
        input_event press{};
        press.type=EV_KEY;
        press.code=BTN_MODE;
        press.value=1;
        pad.dispatch(&window,press,[&](bool foreground) {
            if (foreground==fromHome) ++calls;
            if (foreground) focus.resume();
            else focus.home();
            return true;
        });
        return calls==1;
    };
    auto away=[&]{ return observedAway && !window.isActive() && game.canReadLine(); };
    if (!until(away)) { qWarning()<<"No game focus"<<focus.notice(); return 2; }
    if (game.readLine()!="active\n") return 3;
    const auto pid=game.processId();
    for (int i=1;i<=2;++i) {
        if (!guide(false) || !until([&]{return window.isActive() && focus.canResume() && game.canReadLine();})
            || game.readLine()!="inactive\n") return 4;
        game.write("?");
        if (!until([&]{return game.canReadLine();}) || game.readLine()!="hidden "+QByteArray::number(i)+"\n") return 5;
        if (!guide(true) || !until(away) || game.readLine()!="active\n" || game.processId()!=pid) return 6;
    }
    game.closeWriteChannel();
    if (!until([&]{ return window.isActive() && game.state()==QProcess::NotRunning; }) || game.exitCode()!=0) return 7;
    focus.stop();
    if (!until([&]{return !focus.findChild<QProcess *>();})) return 8;
    puts("PASS: Qt Guide return and resume passed twice");
    fflush(stdout);
}
