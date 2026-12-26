// Synthetic owner views in, actual remote choices out. Only check-tv-pair
// receives a launch profile. Never start the installed call helper here.
#include "VisitLinkSession.h"
#include <QGuiApplication>
#include <QQmlContext>
#include <QQuickItem>
#include <QQuickView>
#include <QTest>
#include <iostream>

int main(int argc, char **argv) {
    if (argc != 1 || qEnvironmentVariableIsSet("CRUX_OS_SESSION") ||
        qEnvironmentVariable("QT_QPA_PLATFORM") != "offscreen") return 2;
    QGuiApplication app(argc, argv);
    VisitLinkSession owner;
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
    if (!QTest::qWaitFor([&] {
        return view.isExposed() && view.rootObject()->property("ready").toBool();
    }, 5000)) return 2;

    std::string line;
    while (std::getline(std::cin, line)) {
        const auto input = QJsonDocument::fromJson(QByteArray::fromStdString(line)).object();
        if (!input.value("view").isObject()) return 2;
        owner.receiveGardens({{"view", input.value("view")}});
        // Let deferred QML focus changes (especially Decline) settle first.
        QTest::qWait(35);
        const auto key = input.value("key").toString();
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
