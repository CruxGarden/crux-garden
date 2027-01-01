#pragma once
#include "FileSession.h"
#include <QJsonArray>
#include <QElapsedTimer>
#include <QTemporaryDir>
#include <QThread>
#include <memory>

static QString gardenDataLocation() {
#ifdef HOME_GARDEN_TRIAL
    const QString path=QString::fromUtf8(HOME_GARDEN_TRIAL);
    return QFile::exists(path+"/Home-v1/files.version") ? path : QString();
#else
    return QStandardPaths::writableLocation(QStandardPaths::AppLocalDataLocation);
#endif
}

static int runGardenView(QGuiApplication &app, QQmlApplicationEngine &engine, const QStringList &args, FrameStats &controls,
                         const QString &selected={}, std::function<void(QProcessEnvironment&)> authorize={},
                         const QVariantMap &person={})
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
    const bool compact = check && args.contains("--compact-check");
    engine.rootContext()->setContextProperty("testWidth", compact ? 390 : 1440);
    engine.rootContext()->setContextProperty("testHeight", compact ? 740 : 900);
    const bool files = args.contains("--files");
    const auto location = gardenDataLocation();
    const bool embedded = !files && !film && !check && !args.contains("--files-check")
                          && !args.contains("--garden-view");
    const bool verify = args.contains("--files-check") || args.contains("--home-files-check");
    std::unique_ptr<QTemporaryDir> scratch;
    if (verify) {
        if (film || check) return 32;
        scratch = std::make_unique<QTemporaryDir>();
        if (!scratch->isValid()) return 32;
        QFile sample(scratch->filePath("fixture.txt"));
        if (!sample.open(QIODevice::NewOnly | QIODevice::WriteOnly) || sample.write("fixture") != 7) return 32;
        engine.rootContext()->setContextProperty("checkSource", QUrl::fromLocalFile(sample.fileName()).toString());
    }
#ifdef HOME_SERVICE
    // Diagnostic flags must never fall back to the original owner.
    if (!verify && !film && !check && selected.isEmpty()) return 32;
    const QString profile=selected;
    if (!verify && !film && !check)
        engine.rootContext()->setContextProperty("gardenSample", QVariantList{data.first().toVariant()});
#else
    const QString profile=location+"/GardenFiles-v1";
#endif
    FileSession session(verify ? scratch->filePath("profile") :
                        check || film || location.isEmpty() ? QString() :
                        profile);
    if (!person.isEmpty()) session.applyProfile(person);
    session.authorizeProfile=std::move(authorize);
    engine.rootContext()->setContextProperty("fileSession", &session);
    engine.rootContext()->setContextProperty("fileMode", files || (!check && !film));
    engine.load(QUrl(embedded ? "qrc:/Home.qml" : "qrc:/GardenWindow.qml"));
    if (engine.rootObjects().isEmpty()) return 25;
    auto window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
    if (!window) return 25;
    if (embedded) {
        controls.attach(window);
        window->setMinimumSize({360, 460});
        window->resize(1280, 800);
    }
    if (verify) {
        QElapsedTimer deadline;
        deadline.start();
        while (deadline.elapsed() < 20000) {
            app.processEvents();
            QVariant status;
            if (!QMetaObject::invokeMethod(window, "checkFiles", Q_RETURN_ARG(QVariant, status))) return 33;
            if (status.toString()=="ok") {
                if (args.contains("--save-check")) {
                    app.processEvents();
                    if (!window->grabWindow().save("files-live.png")) return 36;
                }
                puts("Files live check passed");
                return 0;
            }
            if (status.toString()!="waiting") { qWarning() << status; return 34; }
            QThread::msleep(10);
        }
        return 35;
    }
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
        if (!QMetaObject::invokeMethod(window, files ? "fileFrame" : "tourFrame", Q_RETURN_ARG(QVariant, good),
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
