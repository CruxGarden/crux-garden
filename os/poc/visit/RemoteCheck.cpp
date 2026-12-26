// Synthetic owner packets in, actual remote actions and completion out.
// Only the sibling check-tv-pair receives the private launch profile.
#include "VisitLinkSession.h"
#include <QGuiApplication>
#include <QQmlContext>
#include <QQuickItem>
#include <QQuickView>
#include <QTest>
#include <iostream>
#include <QEventLoop>
#include <QSocketNotifier>
#include <unistd.h>

int main(int argc, char **argv) {
    const bool direct = argc == 2 && argv[1][0] == '/';
    if ((!direct && argc != 1) || qEnvironmentVariableIsSet("CRUX_OS_SESSION") ||
        qEnvironmentVariable("QT_QPA_PLATFORM") != "offscreen") return 2;
    QGuiApplication app(argc, argv);
    const auto helper = QCoreApplication::applicationDirPath() + "/check-tv-pair";
    int starts = 0;
    TvCall::ContactProgram program;
    program.available = [] { return true; };
    program.configure = [&](QProcess &child) {
        ++starts;
        child.setProgram(helper);
        child.setStandardErrorFile(QProcess::nullDevice());
        child.setStandardOutputFile(QProcess::nullDevice());
        auto environment = QProcessEnvironment::systemEnvironment();
        environment.insert("QT_LOGGING_RULES", "*.info=true");
        child.setProcessEnvironment(environment);
    };
    const auto launch = [&](QProcess &child, const QStringList &args) {
        if (!direct || !args.isEmpty() || ++starts != 1) qFatal("Unexpected helper launch");
        const auto binary = qEnvironmentVariableIsSet("CG_TV_TEST_ROUTED")
            ? QCoreApplication::applicationDirPath() + "/check-tv-routed" : helper;
        child.setInputChannelMode(QProcess::ForwardedInputChannel);
        child.setProcessChannelMode(QProcess::ForwardedChannels);
        child.start(binary, {QString::fromLocal8Bit(argv[1])});
    };
    VisitLinkSession owner(std::make_unique<VisitMicrophone>(), std::make_unique<VisitCamera>(),
                           nullptr, 30*60*1000, program, launch);
    owner.permitTV = [] { return true; };
    QJsonObject action;
    owner.postGardens = [&](const QJsonObject &command) {
        if (!action.isEmpty()) qFatal("Duplicate remote action");
        action = command;
        return true;
    };
    QQuickView view;
    view.rootContext()->setContextProperty("testLink", &owner);
    view.setSource(QUrl("qrc:/Remote.qml"));
    if (view.status() != QQuickView::Ready) return 2;
    view.show();
    view.requestActivate();
    const auto focus = [&] {
        return view.activeFocusItem() ? view.activeFocusItem()->objectName() : QString();
    };
    // Start with the same remote path offered on a new TV. Reaching
    // Visit family must not grant network access or open a media helper.
    if (!QTest::qWaitFor([&] {
        return view.isExposed() && focus() == "quickStart_home";
    }, 5000)) return 2;
    for (int step = 0; step < 3; ++step) QTest::keyClick(&view, Qt::Key_Down);
    if (focus() != "quickStart_visit") return 2;
    QTest::keyClick(&view, Qt::Key_Select);
    if (!QTest::qWaitFor([&] {
        return view.rootObject()->property("ready").toBool();
    }, 5000) || !action.isEmpty() || starts != 0) return 2;

    if (direct) {
        // The service is disabled, with no saved assisted contacts. Use the
        // actual guide and Visit family actions for each fresh helper.
        owner.receiveGardens({{"view", QJsonObject{{"state","idle"}, {"enabled",false}}}});
        QObject::connect(&owner, &VisitLinkSession::tvCallFinished, &app, [&](bool ok) {
            app.exit(ok && action.isEmpty() && starts == 1 ? 0 : 4);
        });
        for (const auto *step : {"Local", "OpenLocal"}) {
            if (!QTest::qWaitFor([&] { return focus() == "visitLinkStatus"; }, 3000)) return 3;
            const auto target = "visitLinkGarden" + QString(step);
            for (int i = 0; i < 12 && focus() != target; ++i)
                QTest::keyClick(&view, Qt::Key_Right);
            if (focus() != target || !action.isEmpty() || starts) return 3;
            QTest::keyClick(&view, Qt::Key_Select);
        }
        if (!owner.tvCalling() || starts != 1 || !action.isEmpty()) return 4;
        return app.exec();
    }

    // Keep servicing QProcess while the driver operates the other TV.
    // A blocking getline can lose the next command to SIGCHLD on macOS.
    QSocketNotifier inputReady(STDIN_FILENO, QSocketNotifier::Read);
    QEventLoop waiting;
    QObject::connect(&inputReady, &QSocketNotifier::activated, &waiting, &QEventLoop::quit);
    for (;;) {
        inputReady.setEnabled(true);
        waiting.exec();
        inputReady.setEnabled(false);
        std::string line;
        if (!std::getline(std::cin, line)) return std::cin.eof() ? 0 : 6;
        const auto input = QJsonDocument::fromJson(QByteArray::fromStdString(line)).object();
        if (!input.value("view").isObject()) return 2;
        owner.receiveGardens({{"view", input.value("view")}});
        // Let deferred QML focus changes (especially Decline) settle first.
        QTest::qWait(35);
        // The driver must never type or approve digits a viewer cannot see.
        // Keep the actual code inside this process, including on failure.
        const auto packet = input.value("view").toObject();
        const auto state = packet.value("state").toString();
        const bool sharing = state == "invite" || state == "trioInvite";
        const auto key = input.value("key").toString();
        if (sharing || key == "Match" || key == "SaveTrio") {
            const auto expected = packet.value(sharing ? "code" : "safety").toString();
            const auto label = view.rootObject()->findChild<QQuickItem *>("visitLinkCode");
            if (!label || expected.size() != 8 || !label->isVisible() ||
                label->property("truncated").toBool() ||
                label->property("text").toString() != expected.left(4) + " " + expected.mid(4) ||
                !view.contentItem()->boundingRect().contains(label->mapRectToScene(label->boundingRect())))
                return 7;
        }
        if (input.contains("launch")) {
            if (owner.tvCalling()) return 4;
            const auto relay = input.value("relay").toString();
            if (relay.isEmpty()) qunsetenv("CG_TV_TEST_RELAY_ADDRESS");
            else qputenv("CG_TV_TEST_RELAY_ADDRESS", relay.toLatin1());
            const int before = starts;
            owner.receiveGardens({{"launch", input.value("launch")}});
            if (input.value("reject").toBool()) {
                if (starts != before || owner.tvCalling()) return 4;
            } else if (starts != before + 1 || !owner.tvCalling() || !action.isEmpty()) return 4;
        }
        if (input.value("finish").toBool() &&
            !QTest::qWaitFor([&] { return !owner.tvCalling() && !action.isEmpty(); }, 5000)) return 5;
        if (!key.isEmpty()) {
            if (key != "Select") {
                const auto target = "visitLinkGarden" + key;
                for (int i = 0; i < 48 && focus() != target; ++i)
                    QTest::keyClick(&view, Qt::Key_Right);
                if (focus() != target) return 3;
            }
            QTest::keyClick(&view, Qt::Key_Select);
            QTest::qWait(35);
        }
        const QJsonObject response{{"action", action}, {"focus", focus()},
                                   {"rings", view.rootObject()->property("rings").toInt()}};
        std::cout << QJsonDocument(response).toJson(QJsonDocument::Compact).constData() << std::endl;
        action = {};
    }
}
