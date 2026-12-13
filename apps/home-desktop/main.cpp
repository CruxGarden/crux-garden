#include <cstdio>
#include <cstring>
#include <QFile>
#include <QFontDatabase>
#include <QGuiApplication>
#include <QJsonDocument>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickStyle>
#include <QQuickWindow>
#include <QScreen>
#include <QSurfaceFormat>
#include <QTimer>

#ifdef Q_OS_MACOS
bool reducedMotion();
#else
bool reducedMotion() { return false; }
#endif

int main(int argc, char **argv) {
    if (argc == 2 && std::strcmp(argv[1], "--version") == 0) {
        std::puts(HOME_VERSION);
        return 0;
    }
    QSurfaceFormat format;
    format.setRenderableType(QSurfaceFormat::OpenGL);
    format.setVersion(3, 3);
    format.setProfile(QSurfaceFormat::CoreProfile);
    format.setRedBufferSize(8);
    format.setGreenBufferSize(8);
    format.setBlueBufferSize(8);
    QSurfaceFormat::setDefaultFormat(format);
    QGuiApplication app(argc, argv);
    app.setApplicationName("Crux Garden Home");
    app.setApplicationVersion(HOME_VERSION);
    QQuickWindow::setGraphicsApi(QSGRendererInterface::OpenGL);
    QQuickStyle::setStyle("Basic");
    QQmlApplicationEngine engine;
    const auto bin = app.applicationDirPath();
#ifdef Q_OS_MACOS
    engine.addImportPath(bin + "/../Resources/plasma");
#elif defined(Q_OS_WIN)
    engine.addImportPath(bin + "/../plasma");
#else
    engine.addImportPath(bin + "/../lib/crux-home/plasma");
#endif
    auto context = engine.rootContext();
    QFile catalog(":/persona.json");
    if (!catalog.open(QFile::ReadOnly)) return 1;
    const auto data = QJsonDocument::fromJson(catalog.readAll()).toVariant().toMap();
    if (!data.contains("mood")) return 1;
    context->setContextProperty("catalog", data);
    for (const auto face : {QString("Outfit-Regular"), QString("CormorantGaramond-Latin")}) {
        const int id = QFontDatabase::addApplicationFont(":/fonts/" + face + ".ttf");
        const auto names = QFontDatabase::applicationFontFamilies(id);
        if (names.isEmpty()) return 1;
        context->setContextProperty(face.startsWith("Outfit") ? "outfitFamily" : "wordmarkFamily",
                                    names.first());
    }
    context->setContextProperty("scenePath", QStringLiteral("qrc:/"));
    context->setContextProperty("systemStill", reducedMotion());
    for (const auto key : {"television", "controlled", "exerciseInteraction", "unframed",
                           "silhouetteOnly"})
        context->setContextProperty(key, false);
    engine.load(QUrl("qrc:/Home.qml"));
    if (engine.rootObjects().isEmpty()) return 2;
    auto window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
    if (!window) return 2;
    window->setMinimumSize({480, 270});
    if (app.arguments().contains("--fullscreen")) window->showFullScreen();
    if (app.arguments().contains("--smoke-test")) {
        // Exercise the installed plugin, shaders and scene with a real graphics context.
        QTimer::singleShot(1500, window, [&] {
            const auto frame = window->grabWindow();
            if (frame.isNull() || !window->property("rendering").toBool() ||
                !window->property("issue").toString().isEmpty()) {
                qCritical() << "Plasma failed" << window->property("issue");
                app.exit(3);
                return;
            }
            if (app.arguments().contains("--screenshots")) frame.save("Home.png");
            // Software rendering can take several refreshes per frame. Wait for
            // the actual states, with a deadline for a stalled animation.
            auto poll = new QTimer(window);
            QTimer::singleShot(45000, window, [&] {
                qCritical() << "Transition stalled" << window->property("shot")
                            << window->property("homeLevel");
                app.exit(4);
            });
            if (!QMetaObject::invokeMethod(window, "enter")) {
                app.exit(4);
                return;
            }
            QObject::connect(poll, &QTimer::timeout, window, [&, returning = false]() mutable {
                const double shot = window->property("shot").toDouble();
                const bool engaged = window->property("engaged").toBool();
                if (!returning && engaged && shot == 1 && window->property("homeLevel").toDouble() == 0) {
                    if (app.arguments().contains("--screenshots"))
                        window->grabWindow().save("Gyro.png");
                    returning = true;
                    if (!QMetaObject::invokeMethod(window, "leave")) app.exit(5);
                } else if (returning && !engaged && shot == 0 &&
                           window->property("homeLevel").toDouble() == 1) {
                    qInfo() << "Home, Gyro and return verified";
                    app.exit(0);
                }
            });
            poll->start(100);
        });
    }
    return app.exec();
}
