#include "../garden-view/TvFocus.h"
#include <QCoreApplication>
#include <QElapsedTimer>
#include <QThread>
#include <iostream>
#include <string>

static int helper(const QString &mode) {
    if (mode=="early-exit") return 1;
    if (mode=="bad") { std::cout << "not-ready" << std::endl; return 2; }
    if (mode=="hang") { std::string line; std::getline(std::cin,line); return 0; }
    std::cout << "ready\naway" << std::endl;
    std::string cmd;
    while (std::getline(std::cin,cmd)) {
        if (mode=="disconnect") return 3;
        if (mode=="timeout") continue;
        if (cmd=="home") std::cout << "home" << std::endl;
        else if (cmd=="resume") std::cout << (mode=="closed" ? "lost" : "away") << std::endl;
        else return 4;
    }
    return 0;
}

template<class F> static bool wait(F test) {
    QElapsedTimer deadline;
    deadline.start();
    while (deadline.elapsed()<5000) {
        QCoreApplication::processEvents();
        if (test()) return true;
        QThread::msleep(5);
    }
    return false;
}

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    if (argc==2) return helper(QString::fromUtf8(argv[1]));
    int launches=0,updates=0;
    TvFocus focus([&]{++updates;});
    const auto begin=[&](const QString &name) {
        auto *child=new QProcess(&focus);
        child->setProgram(app.applicationFilePath()+(name=="absent" ? "/missing" : ""));
        child->setArguments({name});
        focus.observe(child,[&]{++launches;});
    };
    const auto stop=[&] {
        focus.stop();
        if (focus.available() || focus.canResume() || !focus.notice().isEmpty()) return false;
        return wait([&]{
            QCoreApplication::sendPostedEvents(nullptr,QEvent::DeferredDelete);
            return focus.findChildren<QProcess *>().isEmpty();
        });
    };
    begin("hang");
    begin("ready");
    if (!wait([&]{return launches==1 && updates==1 && focus.available();}) || focus.canResume()) return 1;
    focus.home();
    focus.home();
    if (!wait([&]{return focus.canResume();}) || updates!=2) return 2;
    focus.resume();
    if (!wait([&]{return !focus.canResume();}) || updates!=3 || !focus.available()) return 3;
    if (!stop() || launches!=1) return 4;

    for (const auto mode:{"bad","early-exit","absent","hang"}) {
        const auto prior=launches;
        begin(mode);
        if (!wait([&]{return launches>prior;}) || focus.notice().isEmpty() ||
            focus.available() || !stop() || launches!=prior+1) return 5;
    }
    for (const auto mode:{"disconnect","timeout","closed"}) {
        const auto prior=launches;
        const int before=updates;
        begin(mode);
        if (!wait([&]{return launches>prior && updates>before;})) return 6;
        focus.home();
        if (QString(mode)=="closed") {
            if (!wait([&]{return focus.canResume();})) return 7;
            focus.resume();
            if (!wait([&]{return !focus.canResume();}) || !focus.notice().isEmpty()) return 8;
        } else if (!wait([&]{return !focus.notice().isEmpty();}) || focus.canResume()) return 9;
        if (!stop() || launches!=prior+1) return 10;
    }
    begin("ready");
    if (!stop() || launches!=8) return 11;
    std::cout << "TV focus observation, single launch, timeout, cancellation and window loss passed\n";
}
