#include <QGuiApplication>
#include <QQuickStyle>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickWindow>
#include <QFile>
#include <QTimer>
#include <QJsonDocument>
#include <QJsonObject>
#ifdef Q_OS_MACOS
bool reducedMotion();
#else
bool reducedMotion(){return false;}
#endif
int main(int argc, char **argv) {
    QGuiApplication app(argc,argv);
    QQuickStyle::setStyle("Basic");
    QQmlApplicationEngine engine;
    QFile data(":/persona.json");
    if(!data.open(QFile::ReadOnly))return 1;
    const auto catalog=QJsonDocument::fromJson(data.readAll()).object().toVariantMap();
    const bool capture=app.arguments().contains("--stills");
    engine.rootContext()->setContextProperty("catalog",catalog);
    engine.rootContext()->setContextProperty("controlled",capture);
    engine.rootContext()->setContextProperty("systemStill",reducedMotion());
    engine.load(QUrl("qrc:/Main.qml"));
    if(engine.rootObjects().isEmpty())return 2;
    auto window=qobject_cast<QQuickWindow*>(engine.rootObjects().first());
    if(capture) QTimer::singleShot(320,window,[&]{
        qInfo()<<window->rendererInterface()->graphicsApi();
        app.exit(window->grabWindow().save("build/test.png")?0:1);
    });
    return app.exec();
}
