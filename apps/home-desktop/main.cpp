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
            QMetaObject::invokeMethod(window, "enter");
            QTimer::singleShot(3300, window, [&] {
                if (app.arguments().contains("--screenshots")) window->grabWindow().save("Gyro.png");
                if (!window->property("engaged").toBool() || window->property("shot").toDouble() < .99) {
                    app.exit(4);
                    return;
                }
                QMetaObject::invokeMethod(window, "leave");
                QTimer::singleShot(3300, window, [&] {
                    app.exit(window->property("homeLevel").toDouble() == 1 &&
                             window->property("shot").toDouble() == 0 ? 0 : 5);
                });
            });
        });
    }
    return app.exec();
}
