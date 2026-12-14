#include "release.h"
#include "writer.h"
#include "DisplayClock.h"
#include <QtConcurrent>
#include <QDesktopServices>
#include <QElapsedTimer>
#include <QFontDatabase>
#include <QGuiApplication>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickStyle>
#include <QQuickWindow>
#include <QSettings>

using namespace Installer;

static QByteArray readAsset(QString path) {
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        qFatal("Missing installer resource");
    return file.readAll();
}
static QString findWriter() {
#ifdef Q_OS_MACOS
    const auto app = QString("/Applications/balenaEtcher.app/Contents/MacOS/balenaEtcher");
    const QStringList candidates{app, QDir::homePath() + app};
#elif defined(Q_OS_WIN)
    QStringList candidates;
    for (auto base :
         {qEnvironmentVariable("ProgramFiles"), qEnvironmentVariable("LOCALAPPDATA") + "/Programs"})
        for (auto file : {"/balenaEtcher/balenaEtcher.exe", "/balenaEtcher/Etcher.exe"})
            if (QDir::isAbsolutePath(base))
                candidates << base + file;
#else
    const QStringList candidates{disksProgram, QStandardPaths::findExecutable("balena-etcher"),
                                 QStandardPaths::findExecutable("balena-etcher-electron"),
                                 "/opt/balenaEtcher/etcher"};
#endif
    for (auto path : candidates) {
        QFileInfo f(path);
        if (!path.isEmpty() && f.isFile() && f.isExecutable())
            return f.absoluteFilePath();
    }
    return {};
}
class Assistant final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString phase MEMBER phase NOTIFY changed)
    Q_PROPERTY(QString version READ version NOTIFY changed)
    Q_PROPERTY(QString detail MEMBER detail NOTIFY changed)
    Q_PROPERTY(QString fileName READ fileName NOTIFY changed)
    Q_PROPERTY(QString writerName READ writerName NOTIFY changed)
    Q_PROPERTY(bool paused READ paused NOTIFY changed)
    Q_PROPERTY(double progress MEMBER progress NOTIFY changed)
    Q_PROPERTY(QUrl downloads READ downloads CONSTANT)
    Task task;
    Catalog catalog{};
    QFutureWatcher<QString> work;
    QString phase = "check", detail, saved;
    qint64 savedSize = 0;
    QDateTime lastWrite;
    double progress = 0;
    bool running = false;
    QString version() const { return catalog.sequence ? catalog.tag().mid(4) : QString(); }
    QString fileName() const { return QFileInfo(saved).fileName(); }
    QString writerName() const {
        const auto program = findWriter();
        if (program == disksProgram)
            return "Disks";
        return program.isEmpty() ? QString() : QStringLiteral("Etcher");
    }
    bool paused() const { return task.paused; }
    QUrl downloads() const {
        return QUrl::fromLocalFile(QStandardPaths::writableLocation(QStandardPaths::DownloadLocation));
    }
    void show(QString next, QString info = {}, double fraction = 0) {
        phase = next;
        detail = info;
        progress = fraction;
        emit changed();
    }

  public:
    explicit Assistant() {
        connect(&work, &QFutureWatcher<QString>::finished, this, [this] {
            running = false;
            auto message = work.result();
            if (!message.isEmpty()) {
                if (task.cancel)
                    show("choose");
                else
                    show("error", message);
            } else if (saved.isEmpty()) {
                QSettings().setValue("highestPreview", catalog.sequence);
                show("choose");
            } else {
                QFileInfo item(saved);
                savedSize = item.size();
                lastWrite = item.lastModified();
                show("ready", {}, 1);
            }
        });
    }
    ~Assistant() override {
        task.cancel = true;
        work.waitForFinished();
    }
    Q_INVOKABLE void refresh() {
        if (running)
            return;
        running = true;
        task.cancel = false;
        task.paused = false;
        saved.clear();
        show("check");
        auto floor = QSettings().value("highestPreview", 7).toLongLong();
        work.setFuture(QtConcurrent::run([this, floor]() -> QString {
            try {
                auto verified = load(readAsset(":/preview.pem"), floor, task);
                QMetaObject::invokeMethod(
                    this, [this, verified] { catalog = verified; }, Qt::QueuedConnection);
                return {};
            } catch (const QString &e) {
                return e;
            }
        }));
    }
    Q_INVOKABLE void start(bool arm, bool disk, QUrl directory) {
        if (running || phase != "choose" || !directory.isLocalFile())
            return;
        running = true;
        task.cancel = false;
        task.paused = false;
        show("download");
        auto release = catalog;
        work.setFuture(QtConcurrent::run([this, release, arm, disk, directory]() -> QString {
            try {
                QElapsedTimer timer;
                timer.start();
                QString previous;
                task.report = [&](const QString &state, qint64 pos, qint64 total) {
                    if (state == previous && pos != total && timer.elapsed() < 100)
                        return;
                    previous = state;
                    timer.restart();
                    QMetaObject::invokeMethod(
                        this,
                        [this, state, pos, total] {
                            auto amounts = QString("%1 of %2 GB")
                                               .arg(pos / 1e9, 0, 'f', 2)
                                               .arg(total / 1e9, 0, 'f', 2);
                            show(state, amounts, double(pos) / total);
                        },
                        Qt::QueuedConnection);
                };
                auto result = download(release, arm, disk, directory.toLocalFile(), task);
                QMetaObject::invokeMethod(this, [this, result] { saved = result; }, Qt::QueuedConnection);
                return {};
            } catch (const QString &e) {
                return e;
            }
        }));
    }
    Q_INVOKABLE void pause() {
        if (phase == "download") {
            task.paused = !task.paused;
            emit changed();
        }
    }
    Q_INVOKABLE void cancel() {
        if (phase != "check")
            task.cancel = true;
    }
    Q_INVOKABLE void folder() {
        if (phase == "ready")
            QDesktopServices::openUrl(QUrl::fromLocalFile(QFileInfo(saved).absolutePath()));
    }
    Q_INVOKABLE void writer() {
        if (phase != "ready")
            return;
        QFileInfo item(saved);
        if (!item.isFile() || item.isSymLink() || item.size() != savedSize ||
            item.lastModified() != lastWrite) {
            show("error", "The file has changed or moved. Download a fresh copy.");
            return;
        }
        const auto program = findWriter();
        if (program.isEmpty()) {
            QDesktopServices::openUrl(QUrl("https://etcher.io/"));
            return;
        }
        if (!QProcess::startDetached(program, writerArguments(program, saved))) {
            detail = "Open the image writer manually and select the verified file.";
            emit changed();
        }
    }
  signals:
    void changed();
};

int main(int argc, char **argv) {
    QGuiApplication app(argc, argv);
    app.setOrganizationName("Crux Garden");
    app.setApplicationName("Crux Garden Installer");
    const auto args = app.arguments();
    const bool capture = args.contains("--screenshot");
    QElapsedTimer elapsed;
    if (capture) {
        elapsed.start();
        qInfo() << "Installer capture starting";
        QStandardPaths::setTestModeEnabled(true);
    }
    QQuickStyle::setStyle("Basic");
    Assistant setup;
    if (capture && args.contains("--expect-disks") && setup.property("writerName").toString() != "Disks")
        return 10;
    QQmlApplicationEngine engine;
    auto context = engine.rootContext();
    context->setContextProperty("setup", &setup);
    context->setContextProperty("catalog",
                                QJsonDocument::fromJson(readAsset(":/persona.json")).toVariant());
    context->setContextProperty("silhouetteOnly", false);
    context->setContextProperty("still", args.contains("--still") || capture);
    for (auto name : {QString("Outfit-Regular"), QString("CormorantGaramond-Latin")}) {
        auto id = QFontDatabase::addApplicationFont(":/" + name + ".ttf");
        if (id < 0)
            return 2;
        context->setContextProperty(name.startsWith("Outfit") ? "uiFamily" : "wordmark",
                                    QFontDatabase::applicationFontFamilies(id).first());
    }
    engine.load(QUrl("qrc:/Main.qml"));
    if (engine.rootObjects().isEmpty())
        return 3;
    auto window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
    if (!window)
        return 4;
    if (!capture && !args.contains("--still")) {
        QObject::connect(window, SIGNAL(clockPausedChanged()), window, SLOT(update()));
        followDisplay(window);
    }
    if (capture) {
        window->setFlags(Qt::Tool | Qt::WindowDoesNotAcceptFocus | Qt::FramelessWindowHint);
        window->setOpacity(0);
        // Wait for the signed catalog and a frame containing its controls.
        // Software shader compilation can block event dispatch on a cold runner.
        // The parent process also enforces a wall-clock deadline.
        QTimer::singleShot(180000, &app, [&] {
            qWarning() << "Capture timed out in phase" << setup.property("phase").toString()
                       << "after" << elapsed.elapsed() << "ms";
            app.exit(8);
        });
        const bool verifyLocal = args.contains("--verify-local");
        qInfo() << "Installer QML ready after" << elapsed.elapsed() << "ms";
        QObject::connect(window, &QQuickWindow::frameSwapped, &app, [&elapsed] {
            qInfo() << "Installer first frame after" << elapsed.elapsed() << "ms";
        }, Qt::ConnectionType(Qt::QueuedConnection | Qt::SingleShotConnection));
        QObject::connect(&setup, &Assistant::changed, &app, [&setup, &app, window, verifyLocal, &elapsed] {
            auto phase = setup.property("phase").toString();
            if (phase == "check")
                return;
            if (verifyLocal && phase == "choose") {
                const auto file = QDir::current().filePath(
                    "Crux-Garden-OS-" + setup.property("version").toString() + "-x86_64.iso");
                if (!QFileInfo::exists(file)) {
                    app.exit(9);
                    return;
                }
                setup.start(false, false, QUrl::fromLocalFile(QDir::currentPath()));
                return;
            }
            if (phase != "choose" && phase != "ready" && phase != "error")
                return;
            qInfo() << "Installer state" << phase << "after" << elapsed.elapsed() << "ms";
            QObject::connect(window, &QQuickWindow::frameSwapped, &app,
                             [&app, &setup, window, verifyLocal, &elapsed] {
                const auto state = setup.property("phase").toString();
                qInfo() << state << setup.property("detail") << setup.property("version")
                        << setup.property("writerName");
                auto frame = window->grabWindow();
                if (frame.isNull() || !frame.save("Installer.png") ||
                    state != (verifyLocal ? "ready" : "choose")) {
                    app.exit(5);
                    return;
                }
                // The scene can render its text even when a GPU shader is missing.
                // Check the illuminated center of Gyro in the installed bundle.
                const int x = qRound(frame.width() * .745);
                const int y = qRound(frame.height() * .43);
                int lit = 0;
                for (int i = -4; i <= 4; ++i) {
                    const QColor pixel = frame.pixelColor(x + i, y);
                    if (pixel.green() > 115 && pixel.blue() > 90) ++lit;
                }
                qInfo() << "Installer capture" << frame.size() << "in" << elapsed.elapsed()
                        << "ms, lit samples" << lit;
                app.exit(lit >= 5 ? 0 : 11);
            }, Qt::ConnectionType(Qt::QueuedConnection | Qt::SingleShotConnection));
            window->update();
        });
    }
    window->show();
    setup.refresh();
    return app.exec();
}
#include "main.moc"
