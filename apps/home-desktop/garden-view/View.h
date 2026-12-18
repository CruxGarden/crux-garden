#pragma once
#include <QJsonArray>
#include <QElapsedTimer>

static int runGardenView(QGuiApplication &app, QQmlApplicationEngine &engine, const QStringList &args)
{
    QFile file(":/sample.json");
    if (!file.open(QIODevice::ReadOnly)) return 24;
    const auto data = QJsonDocument::fromJson(file.readAll()).array();
    if (data.isEmpty()) return 24;
    const bool film = args.contains("--view-tour");
    const bool check = args.contains("--view-check");
    engine.rootContext()->setContextProperty("gardenSample", data.toVariantList());
    engine.rootContext()->setContextProperty("fixedClock", film || check);
    engine.rootContext()->setContextProperty("orbitCapture", args.contains("--orbit"));
    engine.load(QUrl("qrc:/GardenView.qml"));
    if (engine.rootObjects().isEmpty()) return 25;
    auto window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
    if (!window) return 25;
    if (!film && !check) { followDisplay(window); return app.exec(); }
    QVariant observed;
    if (!QMetaObject::invokeMethod(window, "exercise", Q_RETURN_ARG(QVariant, observed))) return 31;
    if (args.contains("--view-probe")) {
        puts(observed.toString().toUtf8().constData());
        return 0;
    }
    QElapsedTimer timer;
    timer.start();
    while (!window->isExposed() && timer.elapsed() < 5000) app.processEvents();
    if (!window->isExposed()) return 26;
    for (int i = 0; i < 900; ++i) {
        if (check && i % 120 != 0) continue;
        QVariant good;
        if (!QMetaObject::invokeMethod(window, "tourFrame", Q_RETURN_ARG(QVariant, good),
                                       Q_ARG(QVariant, QVariant(i)), Q_ARG(QVariant, QVariant(check))) || !good.toBool()) {
            qWarning() << "Garden navigation assertion failed at frame" << i;
            return 27;
        }
        app.processEvents();
        auto image = window->grabWindow();
        if (image.isNull()) return 28;
        if (check) {
            if (!image.save(QString("garden-%1.png").arg(i))) return 29;
        } else {
            auto frame = image.scaled(1440, 900, Qt::IgnoreAspectRatio, Qt::SmoothTransformation)
                             .convertToFormat(QImage::Format_RGBA8888);
            const size_t bytes = frame.sizeInBytes();
            if (fwrite(frame.constBits(), 1, bytes, stdout) != bytes) return 30;
        }
    }
    return 0;
}
