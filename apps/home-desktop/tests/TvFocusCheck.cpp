#include "../garden-view/TvFocus.h"
#include <QCoreApplication>
#include <QElapsedTimer>
#include <QThread>
#include <cstdio>
#include <iostream>
#include <string>
#ifdef Q_OS_WIN
#include <fcntl.h>
#include <io.h>
#endif

static int helper(const QString &mode) {
#ifdef Q_OS_WIN
    // Match the Wayland helper's LF bytes even when the CRT redirects stdout.
    if (_setmode(_fileno(stdout),_O_BINARY)==-1) {
        std::perror("TV focus helper could not set binary stdout");
        return 5;
    }
#endif
    if (mode=="early-exit") return 1;
    if (mode=="bad") { std::cout << "not-ready" << std::endl; return 2; }
    if (mode=="hang") { std::string line; std::getline(std::cin,line); return 0; }
    std::cout << (mode=="crlf" ? "ready\r\n" : "ready\n") << "away" << std::endl;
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
    QString scenario;
    const auto fail=[&](int code,const char *step) {
        std::cerr << "TV focus check failed (" << scenario.toStdString() << ", " << step
                  << ") launches=" << launches << " updates=" << updates
                  << " available=" << focus.available() << " canResume=" << focus.canResume()
                  << " notice=" << focus.notice().toStdString() << std::endl;
        return code;
    };
    const auto begin=[&](const QString &name) {
        scenario=name;
        auto *child=new QProcess(&focus);
        child->setProcessChannelMode(QProcess::ForwardedErrorChannel);
        child->setProgram(app.applicationFilePath()+(name=="absent" ? "/missing" : ""));
        child->setArguments({name});
        focus.observe(child,[&]{++launches;});
    };
    const auto stop=[&] {
        focus.stop();
        if (focus.available() || focus.canResume() || focus.clientActive() || !focus.notice().isEmpty()) return false;
        return wait([&]{
            QCoreApplication::sendPostedEvents(nullptr,QEvent::DeferredDelete);
            return focus.findChildren<QProcess *>().isEmpty();
        });
    };
    begin("hang");
    begin("ready");
    if (!wait([&]{return launches==1 && updates==1 && focus.available();}) || focus.canResume())
        return fail(1,"ready and away");
    focus.home();
    focus.home();
    if (!wait([&]{return focus.canResume();}) || updates!=2 || focus.clientActive()) return fail(2,"home");
    focus.resume();
    if (focus.clientActive()) return fail(3,"unconfirmed resume");
    if (!wait([&]{return focus.clientActive();}) || updates!=3 || focus.canResume()) return fail(3,"resume");
    if (!stop() || launches!=1) return fail(4,"stop");

    for (const auto mode:{"bad","crlf","early-exit","absent","hang"}) {
        const auto prior=launches;
        begin(mode);
        if (!wait([&]{return launches>prior;}) || focus.notice().isEmpty() ||
            focus.available() || !stop() || launches!=prior+1) return fail(5,"launch fallback");
    }
    for (const auto mode:{"disconnect","timeout","closed"}) {
        const auto prior=launches;
        const int before=updates;
        begin(mode);
        if (!wait([&]{return launches>prior && updates>before;})) return fail(6,"observe");
        focus.home();
        if (QString(mode)=="closed") {
            if (!wait([&]{return focus.canResume();})) return fail(7,"home before close");
            focus.resume();
            if (!wait([&]{return !focus.canResume();}) || focus.clientActive() ||
                !focus.notice().isEmpty()) return fail(8,"window lost");
        } else if (!wait([&]{return !focus.notice().isEmpty();}) || focus.canResume()) return fail(9,"switch failed");
        if (!stop() || launches!=prior+1) return fail(10,"stop after switch");
    }
    const int beforeCancel=launches;
    begin("ready");
    if (!stop() || launches!=beforeCancel) return fail(11,"cancel before launch");
    std::cout << "TV focus observation, single launch, timeout, cancellation and window loss passed\n";
}
