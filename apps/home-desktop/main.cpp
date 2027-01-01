#include <cstdio>
#include <cstring>
#include <QFile>
#include <QFontDatabase>
#include <QGuiApplication>
#include <QJsonDocument>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQmlExpression>
#include <QQuickStyle>
#include <QQuickWindow>
#include <QScreen>
#include <QSurfaceFormat>
#include <QTimer>
#include "garden.h"
#include "idle.h"
#include "FrameStats.h"
#include "DisplayClock.h"
#ifdef HOME_GARDEN_TRIAL
#include "tests/AtlasImport.h"
#include "tests/AtlasPhotos.h"
#endif
#include "demo-check.h"
#ifdef HOME_SERVICE
#include <QShortcut>
#if defined(Q_OS_MACOS) || defined(Q_OS_LINUX)
#include "speech/SpeechSession.h"
#ifdef Q_OS_MACOS
#include "speech/MacSpeech.h"
#else
#include "speech/LinuxSpeech.h"
#endif
#endif
#include "garden-view/HomeCheck.h"
#include "garden-view/ProfileGate.h"
#include "tests/ProfileJourney.h"
#include "garden-view/LocalMoods.h"
#include "garden-view/AppHandoff.h"
#include "garden-view/KiwixSearch.h"
#if defined(HOME_DEVICE) && defined(Q_OS_LINUX)
#include "navigation/LinuxGamepad.h"
#endif
#include "navigation/HomeJourney.h"
#ifdef HOME_DEVICE
#include "tests/ColdChat.h"
#include "tests/DuplicateExports.h"
#endif
#include "navigation/GardenNavigation.h"
#endif
#ifdef HOME_GARDEN_VIEW
#include "garden-view/View.h"
#include "garden-view/PearlField.h"
#include "garden-view/AtlasSculpture.h"
#include "garden-view/GraphWarmup.h"
#endif
#ifdef HOME_NAVIGATION
#include "navigation/GardenNavigation.h"
#include "navigation/Journey.h"
#include <QDir>
#include <QTemporaryDir>
#endif

#ifdef HOME_DEVICE
#include "OsControls.h"
#ifdef HOME_SERVICE
#include "HomeStartup.h"
#endif
#endif

#if defined(Q_OS_WIN) && !defined(HOME_GARDEN_TRIAL)
#include <windows.h>
#include <shobjidl.h>
#endif

#ifdef Q_OS_MACOS
bool reducedMotion();
#else
bool reducedMotion() { return false; }
#endif

static void setHomeName(QCoreApplication &app) {
#ifdef HOME_GARDEN_TRIAL
    app.setApplicationName("Crux Garden Atlas");
#else
    app.setApplicationName("Crux Garden Home");
#endif
}

#if defined(Q_OS_WIN) && defined(HOME_QUIT_ALERTS)
#include "garden-view/WindowsTray.h"
static int runHome(int argc,char **argv);
int main(int argc,char **argv) {
    const int result=runHome(argc,argv);
    // Qt, the API and all profile objects must close before the tray waits.
    if (!result) WindowsTray::run();
    return result;
}

static int runHome(int argc,char **argv) {
#else
int main(int argc, char **argv) {
#endif
#if defined(Q_OS_WIN) && !defined(HOME_GARDEN_TRIAL)
    // Match the per-user Start menu shortcut before Qt creates any windows.
    const HRESULT identity=SetCurrentProcessExplicitAppUserModelID(L"garden.crux.Home");
    for (int i=1; i<argc; ++i) {
        if (std::strcmp(argv[i],"--check-windows-identity")) continue;
        if (argc!=3 || i!=1 || FAILED(identity)) return 40;
        PWSTR actual=nullptr;
        const bool matches=SUCCEEDED(GetCurrentProcessExplicitAppUserModelID(&actual)) &&
                           actual && QString::fromWCharArray(actual)==QString::fromLatin1(argv[2]);
        CoTaskMemFree(actual);
        return matches ? 0 : 40;
    }
#endif
    // Validate before Qt consumes arguments or another probe selects a profile.
#ifdef HOME_SERVICE
    bool checkingProfiles=false;
    for (int i=1;i<argc;++i) {
        if (std::strcmp(argv[i],"--check-profiles")) continue;
        if ((argc!=4 && (argc!=5 || std::strcmp(argv[4],"--screenshots"))) ||
            i!=1 || std::strcmp(argv[2],"--ai-off") ||
            std::strcmp(argv[3],"--silent") || qEnvironmentVariableIsSet("CRUX_OS_SESSION")) return 40;
        checkingProfiles=true;
    }
#endif
#ifdef HOME_VISIT_PAIR_CHECK
    if (argc!=6 || qEnvironmentVariableIsSet("CRUX_OS_SESSION") ||
        qgetenv("QT_QPA_PLATFORM")!="offscreen" ||
        std::strcmp(argv[1],"--check-home-navigation") || std::strcmp(argv[2],"--check-companions") ||
        std::strcmp(argv[3],"--ai-off") || std::strcmp(argv[4],"--silent") ||
        std::strcmp(argv[5],"--check-visit-pair")) return 40;
#else
    for (int i=1; i<argc; ++i)
        if (!std::strcmp(argv[i],"--check-visit-pair")) return 40;
#endif
#if defined(HOME_DEVICE) && defined(HOME_SERVICE)
    bool topicSeed=false, topicReopen=false;
#endif
    for (int i=1; i<argc; ++i) {
        if (!std::strcmp(argv[i],"--check-tv-profile")) {
#if defined(HOME_DEVICE) && defined(HOME_SERVICE) && !defined(HOME_GARDEN_TRIAL) && \
    !defined(HOME_SETUP_CHECK) && !defined(HOME_MIGRATE_CHECK) && !defined(HOME_PROJECT_CHECK)
            if (argc!=2 || qEnvironmentVariableIsSet("CRUX_OS_SESSION")) return 40;
            QCoreApplication app(argc,argv);
            setHomeName(app);
            // The image check supplies a fresh parent, never an existing
            // library. Resolve it through the same Qt call as the console.
            const auto path=gardenDataLocation();
            if (path!="/var/lib/greetd/.local/share/Crux Garden Home" ||
                QDir::tempPath()!=path || !QFileInfo(path).isDir() ||
                !QDir(path).isEmpty(QDir::AllEntries | QDir::Hidden | QDir::System | QDir::NoDotAndDotDot))
                return 40;
            const auto result=checkHomeService();
            if (!result) std::puts("home-tv-profile-v2");
            return result;
#else
            return 40;
#endif
        }
        if (!std::strncmp(argv[i],"--check-topic-",14)) {
#if defined(HOME_DEVICE) && defined(HOME_SERVICE)
            QStringList flags;
            for (int j=1; j<argc; ++j) flags.append(QString::fromLocal8Bit(argv[j]));
            if (flags.last()=="--reduce-motion") flags.removeLast();
            topicSeed=flags==QStringList{"--check-home-navigation","--check-local-chat","--silent",
                                         "--check-gyro-actions","--check-lmstudio","--check-topic-seed"};
            topicReopen=flags==QStringList{"--check-home-navigation","--check-topic-reopen",
                                           "--silent","--ai-local-only"};
            if ((!topicSeed && !topicReopen) || qEnvironmentVariableIsSet("CRUX_OS_SESSION")) return 48;
#else
            return 48;
#endif
        }
        if (std::strcmp(argv[i],"--check-startup")) continue;
#if defined(HOME_DEVICE) && defined(HOME_SERVICE)
        if (qEnvironmentVariableIsSet("CRUX_OS_SESSION")) return 48;
        QStringList required{"--check-home-navigation","--check-startup","--ai-off","--silent"};
        QStringList optional{"--reduce-motion","--eco"};
        for (int j=1; j<argc; ++j) {
            const auto flag=QString::fromLocal8Bit(argv[j]);
            if (!required.removeOne(flag) && !optional.removeOne(flag)) return 48;
        }
        if (!required.isEmpty()) return 48;
#else
        return 48;
#endif
    }
#ifdef HOME_SETUP_CHECK
    if ((argc!=5 && argc!=6) || qEnvironmentVariableIsSet("CRUX_OS_SESSION") ||
        std::strcmp(argv[1],"--check-home-navigation") || std::strcmp(argv[2],"--check-setup-recovery") ||
        std::strcmp(argv[3],"--ai-local-only") || std::strcmp(argv[4],"--silent") ||
        (argc==6 && std::strcmp(argv[5],"--reduce-motion"))) return 40;
#else
    for (int i=1; i<argc; ++i)
        if (!std::strcmp(argv[i],"--check-setup-recovery")) return 40;
#endif
#ifdef HOME_MIGRATE_CHECK
    if ((argc!=5 && argc!=6) || qEnvironmentVariableIsSet("CRUX_OS_SESSION") ||
        std::strcmp(argv[1],"--check-home-navigation") || std::strcmp(argv[2],"--check-migrate-connections") ||
        std::strcmp(argv[3],"--ai-off") || std::strcmp(argv[4],"--silent") ||
        (argc==6 && std::strcmp(argv[5],"--reduce-motion"))) return 40;
#else
    for (int i=1; i<argc; ++i)
        if (!std::strcmp(argv[i],"--check-migrate-connections")) return 40;
#endif
#ifdef HOME_PROJECT_CHECK
    // The dedicated fixture binary must never open a real profile.
    if ((argc!=5 && argc!=6) || qEnvironmentVariableIsSet("CRUX_OS_SESSION") ||
        std::strcmp(argv[1],"--check-home-navigation") ||
        std::strcmp(argv[2],"--check-local-chat") || std::strcmp(argv[3],"--silent") ||
        std::strcmp(argv[4],"--check-lmstudio") ||
        (argc==6 && std::strcmp(argv[5],"--reduce-motion"))) return 40;
#endif
#ifdef HOME_SERVICE
    for (int i=1; i<argc; ++i) {
        if (std::strcmp(argv[i],"--check-home-service")!=0) continue;
        // An invalid probe must never fall through to the personal profile.
        if (argc!=2) return 40;
        QCoreApplication app(argc,argv);
        return checkHomeService();
    }
#endif
    if (argc == 2 && std::strcmp(argv[1], "--version") == 0) {
        std::puts(HOME_VERSION);
        return 0;
    }
    // Installed packages can verify their embedded payload without a display.
    // The graphical smoke test separately exercises the driver and Qt plugin.
    if (argc == 2 && std::strcmp(argv[1], "--check-scene") == 0) {
        for (const auto path : {":/Home.qml", ":/Garden.qml", ":/garden.frag.qsb",
                                ":/gyro.frag.qsb", ":/silver.frag.qsb",
                                ":/understory.wav", ":/storm.wav"}) {
            QFile asset(path);
            if (!asset.open(QFile::ReadOnly) || !asset.size()) return 14;
            if (asset.fileName().endsWith(".wav") && asset.read(4) != "RIFF") return 14;
        }
        QFile weather(":/weather.json");
        if (!weather.open(QFile::ReadOnly)) return 14;
        return QJsonDocument::fromJson(weather.readAll()).toVariant().toList().size() == 720 ? 0 : 14;
    }
    QSurfaceFormat format;
    format.setRenderableType(QSurfaceFormat::OpenGL);
    format.setVersion(3, 3);
    format.setProfile(QSurfaceFormat::CoreProfile);
    format.setRedBufferSize(8);
    format.setGreenBufferSize(8);
    format.setBlueBufferSize(8);
    QSurfaceFormat::setDefaultFormat(format);
    // The panels move over translucent layers and run on displays with
    // different subpixel layouts. Keep glyph edges neutral on every surface.
    if (qEnvironmentVariableIsEmpty("QSG_DISTANCEFIELD_ANTIALIASING"))
        qputenv("QSG_DISTANCEFIELD_ANTIALIASING", "gray");
    QGuiApplication app(argc, argv);
#ifdef HOME_GARDEN_VIEW
    qmlRegisterType<GraphWarmup>("Crux.Map",1,0,"GraphWarmup");
    qmlRegisterType<PearlField>("Crux.Map",1,0,"PearlField");
    qmlRegisterType<AtlasSculpture>("Crux.Map",1,0,"AtlasSculpture");
#endif
    setHomeName(app);
    // Keep the storage identity stable while using a short window label.
#ifdef HOME_GARDEN_TRIAL
    app.setApplicationDisplayName("Atlas");
#else
    app.setApplicationDisplayName("Home");
#endif
#if defined(HOME_SERVICE) && defined(HOME_DEVICE) && defined(Q_OS_LINUX)
    app.setDesktopFileName(QStringLiteral("garden.crux.Home"));
#endif
    app.setApplicationVersion(HOME_VERSION);
    QQuickWindow::setGraphicsApi(QSGRendererInterface::OpenGL);
    QQuickStyle::setStyle("Basic");
#ifdef HOME_DEVICE
    OsControls controls;
#else
    FrameStats controls;
#endif
#ifdef HOME_NAVIGATION
    std::unique_ptr<QTemporaryDir> testProfile;
    std::unique_ptr<GardenNavigation> navigation;
#endif
    QObject *speechSource = nullptr;
#if defined(HOME_SERVICE) && defined(Q_OS_MACOS)
    MacSpeech recognizer;
    SpeechSession speech(recognizer);
    speechSource = &speech;
#elif defined(HOME_SERVICE) && defined(Q_OS_LINUX)
    LinuxSpeech recognizer;
    SpeechSession speech(recognizer);
    if (LinuxSpeech::available()) speechSource = &speech;
#endif
    QQmlApplicationEngine engine;
    const auto bin = app.applicationDirPath();
#if defined(HOME_DEVICE) && !defined(Q_OS_MACOS)
    engine.addImportPath(bin + "/plasma");
#elif defined(Q_OS_MACOS)
    engine.addImportPath(bin + "/../Resources/plasma");
#elif defined(Q_OS_WIN)
    engine.addImportPath(bin + "/../plasma");
#else
    engine.addImportPath(bin + "/../lib/crux-home/plasma");
#endif
    auto context = engine.rootContext();
    context->setContextProperty("frameStats", &controls);
    context->setContextProperty("localGyroSpeech", speechSource);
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
    const auto args = app.arguments();
    // Setup probes must never fall through to a normal Home or an active
    // device session. Keep model downloads and cloud access out of the run.
    if (args.contains("--check-companions") &&
        (!args.contains("--check-home-navigation") || !args.contains("--ai-off") ||
         qEnvironmentVariableIsSet("CRUX_OS_SESSION"))) return 48;
    const bool checkWifi=args.contains("--check-wifi");
    const bool checkSetup=args.contains("--check-local-setup");
    if (checkWifi || checkSetup) {
        if (checkWifi==checkSetup || !args.contains("--check-home-navigation") ||
            qEnvironmentVariableIsSet("CRUX_OS_SESSION") ||
            args.contains("--ai-off")==args.contains("--ai-local-only") ||
            (checkWifi && !args.contains("--ai-off"))) return 48;
#ifndef HOME_DEVICE
        if (checkWifi) return 48;
#endif
        for (const auto &flag : args.mid(1)) {
            if (flag != "--check-home-navigation" && flag != "--check-wifi" && flag != "--check-local-setup" &&
                flag != "--ai-off" && flag != "--ai-local-only" && flag != "--silent" &&
                flag != "--screenshots" && flag != "--reduce-motion") return 48;
        }
    }
    if (args.contains("--check-video-reader") && !args.contains("--check-media-reader")) return 48;
    if (args.contains("--check-media-reader")) {
        if (!args.contains("--check-home-navigation") || !args.contains("--ai-off") ||
            !args.contains("--silent") || qEnvironmentVariableIsSet("CRUX_OS_SESSION")) return 48;
        for (const auto &flag : args.mid(1)) {
            if (flag != "--check-home-navigation" && flag != "--check-media-reader" && flag != "--check-video-reader" &&
                flag != "--check-document-reader" && flag != "--check-transfer-resume" &&
                flag != "--ai-off" && flag != "--silent" && flag != "--reduce-motion") return 48;
        }
    }
#if defined(HOME_DEVICE) && defined(HOME_SERVICE)
    if ((topicSeed || topicReopen) && !args.contains("--check-home-navigation")) return 48;
    const bool checkingStartup = args.contains("--check-startup");
    QString startupNote;
#endif
    context->setContextProperty("systemStill", reducedMotion() || args.contains("--reduce-motion"));
#ifdef HOME_DEVICE
    context->setContextProperty("television", true);
    context->setContextProperty("osControls", &controls);
#else
    context->setContextProperty("television", false);
#endif
    for (const auto key : {"controlled", "exerciseInteraction", "unframed",
                           "silhouetteOnly"})
        context->setContextProperty(key, false);
#ifdef HOME_NAVIGATION
    const int demoIndex = args.indexOf("--garden-demo");
    const bool recording = args.contains("--navigation-tour");
    if (demoIndex >= 0 || args.contains("--check-navigation") || recording) {
        QString directory = args.value(demoIndex + 1);
        if (args.contains("--check-navigation") || recording) {
            testProfile = std::make_unique<QTemporaryDir>();
            directory = testProfile->path();
        }
        if (!QDir::isAbsolutePath(directory) || !QDir().mkpath(directory)) return 21;
        navigation = std::make_unique<GardenNavigation>(directory);
        if (!navigation->launch()) return 22;
    }
    context->setContextProperty("gardenNav", navigation.get());
#else
    if (args.contains("--garden-demo") || args.contains("--check-navigation") || args.contains("--navigation-tour")) {
        qWarning() << "Build with HOME_LOCAL_API to use local navigation";
        return 21;
    }
#endif
    const bool capture = args.contains("--film") || args.contains("--still") || args.contains("--benchmark");
    const bool idleTour = args.contains("--idle-tour");
    if (args.contains("--smoke-test") && capture) return 15;
    const int option = args.indexOf("--idle-seconds");
    bool valid = true;
#ifdef HOME_DEVICE
    constexpr int defaultIdleSeconds = 90;
#else
    constexpr int defaultIdleSeconds = 0;
#endif
    const int timeout = option < 0 ? (idleTour ? 3 : defaultIdleSeconds) : args.value(option+1).toInt(&valid);
    if (!valid || timeout < 0) {
        qWarning() << "Expected a nonnegative whole number for --idle-seconds";
        return 15;
    }
    context->setContextProperty("idleSeconds",timeout);
    context->setContextProperty("idleTour",idleTour);
    context->setContextProperty("capture",capture);
    context->setContextProperty("noLamp",args.contains("--unlit"));
    context->setContextProperty("noGyro",args.contains("--forest"));
    QFile profile(":/weather.json");
    if (!profile.open(QFile::ReadOnly)) return 14;
    const auto samples = QJsonDocument::fromJson(profile.readAll()).toVariant().toList();
    if (samples.size()!=24*30) return 14;
    context->setContextProperty("weatherProfile",samples);
    context->setContextProperty("weatherTour",args.contains("--weather-tour"));
    context->setContextProperty("noWeather",args.contains("--calm"));
    context->setContextProperty("tour",args.contains("--tour"));
    // Desktop opens on Home with sound off. The design study starts in the forest.
#ifdef HOME_STUDY
    const bool openHome = false;
    const bool muteByDefault = false;
#else
    const bool openHome = !args.contains("--ambient") && !args.contains("--forest")
        && !args.contains("--tour") && !args.contains("--weather-tour");
    const bool muteByDefault = !args.contains("--sound");
#endif
    context->setContextProperty("startHome",openHome || timeout>0 || args.contains("--home")
                                || args.contains("--smoke-test"));
    context->setContextProperty("silent",muteByDefault || args.contains("--silent")
                                || args.contains("--smoke-test"));
    const int textureWidth = args.contains("--eco") ? 800 : args.contains("--hd") ? 1920 : 1280;
    context->setContextProperty("maxGardenWidth", textureWidth);
#ifdef HOME_GARDEN_VIEW
#ifdef HOME_SERVICE
    context->setContextProperty("gardenNav",static_cast<QObject *>(nullptr));
    // Preserve the regular Home path, including the OS health signal, audio and idle.
    const bool personal = !capture && !args.contains("--smoke-test") && !args.contains("--check-demo")
        && !args.contains("--check-device") && !args.contains("--audio-check") && !idleTour;
    std::unique_ptr<QTemporaryDir> profileTrial;
    if (checkingProfiles) {
        profileTrial=std::make_unique<QTemporaryDir>();
        if (!profileTrial->isValid()) return 149;
    }
    const auto location=profileTrial ? profileTrial->path() : gardenDataLocation();
    const bool checkingNavigation=args.contains("--check-home-navigation");
    ProfileGate profiles;
    const bool privateHome=personal && !checkingNavigation && !args.contains("--home-files-check") &&
        !args.contains("--files-check") && !args.contains("--view-check") && !args.contains("--view-tour");
    if (checkingProfiles) {
        if (!privateHome || !exercisePicker(profiles,*profileTrial)) return 150;
    } else if (privateHome && !profiles.unlock(location)) return 1;
    context->setContextProperty("profiles", privateHome ? &profiles : nullptr);
    if (args.contains("--home-files") || args.contains("--home-files-check")
        || args.contains("--garden-view") || args.contains("--view-check")
        || args.contains("--view-tour") || args.contains("--files") || args.contains("--files-check"))
        return runGardenView(app, engine, args, controls, profiles.directory(),
            [&profiles](QProcessEnvironment &env) { profiles.authorize(env); },profiles.profile());
    const auto moodFolder=qEnvironmentVariable("CRUX_MOOD_FOLDER",
        checkingNavigation || location.isEmpty() ? QString() : location+"/Moods");
    auto templates=localMoods(moodFolder);
#ifdef Q_OS_MACOS
    if (templates.isEmpty() && !checkingNavigation && !qEnvironmentVariableIsSet("CRUX_MOOD_FOLDER"))
        templates=localMoods(QDir(app.applicationDirPath()).absoluteFilePath("../Resources/Moods"));
#endif
    context->setContextProperty("localMoodGallery",templates);
    std::unique_ptr<QTemporaryDir> disposable;
    if (checkingNavigation) {
#ifdef HOME_DEVICE
        if (topicSeed || topicReopen) {
            disposable=coldChatProfile(topicReopen);
            if (!disposable) return 48;
        } else
#endif
            disposable=std::make_unique<QTemporaryDir>();
        if (!personal || !disposable->isValid()) return 48;
#ifdef HOME_SETUP_CHECK
        QFile marker(disposable->filePath("setup-check"));
        if (!marker.open(QIODevice::WriteOnly|QIODevice::NewOnly) ||
            marker.write("isolated")!=8 || !marker.flush()) return 48;
        marker.close();
#endif
#ifdef HOME_DEVICE
        if (checkingStartup) {
            const int result = checkHomeOwner(disposable->path(), startupNote);
            if (result) return result;
            // Present an incomplete profile to the real owner on its next launch.
            if (!QFile::rename(disposable->filePath("files.version"),
                               disposable->filePath("withheld.version"))) return 49;
        }
        if (args.contains("--check-local-chat") && args.contains("--check-gyro-actions") &&
            args.contains("--check-lmstudio") && args.filter("--check-local-model=").isEmpty() &&
            !prepareDuplicateExports(*disposable)) return 49;
#endif
    }
    // Decide before the owner starts. A new Home opens the optional guide
    // once its first real route is ready. Never show it over a recovery.
    const QString homeRoot=privateHome ? profiles.directory() : location+"/Home-v1";
    const QString guideStep=profiles.profile().value("desktopGuide").toString();
    const bool firstVisit=personal && !checkingProfiles && (checkingNavigation ?
        args.contains("--check-companions") : !guideStep.isEmpty() ? guideStep!="done" : !location.isEmpty() &&
        !QFileInfo::exists(homeRoot+"/files.db") && !QFileInfo::exists(homeRoot+"/files.version"));
    context->setContextProperty("firstHomeVisit",firstVisit);
    FileSession session(disposable ? disposable->path() :
        !personal || location.isEmpty() ? QString() : homeRoot);
    if (privateHome) {
        session.applyProfile(profiles.profile());
        session.authorizeProfile=[&profiles](QProcessEnvironment &env) { profiles.authorize(env); };
    }
    std::unique_ptr<GardenNavigation> navigation;
    if (personal) {
        navigation=std::make_unique<GardenNavigation>(session);
        context->setContextProperty("gardenNav",navigation.get());
    }
    AppHandoff handoff(navigation.get(),checkingNavigation,&session);
    context->setContextProperty("appHandoff",&handoff);
    KiwixSearch wikipedia(navigation.get(),checkingNavigation);
    wikipedia.connectLibrary(session);
    context->setContextProperty("kiwixSearch",&wikipedia);
    context->setContextProperty("fileSession",&session);
    context->setContextProperty("fileMode",true);
    context->setContextProperty("fixedClock",false);
    context->setContextProperty("orbitCapture",false);
    context->setContextProperty("gardenSample",QVariantList{QVariantMap{{"title","Home"},{"parent",-1},{"garden",true}}});
#ifdef HOME_QUIT_ALERTS
    if (personal && args.filter("--check").isEmpty() && !disposable && !location.isEmpty()) {
        session.quitAlerts.connectOwner(session,args.contains("--silent"));
        if (!args.contains("--silent")) context->setContextProperty("homeQuitAlerts",&session.quitAlerts);
    }
#endif
    if (personal && !session.launch()) qWarning() << "Home storage unavailable, check for an existing Home session";
#else
    if ((!capture && !args.contains("--smoke-test") && !args.contains("--check-demo"))
        || args.contains("--home-files") || args.contains("--home-files-check")
        || args.contains("--garden-view") || args.contains("--view-check")
        || args.contains("--view-tour") || args.contains("--files") || args.contains("--files-check"))
        return runGardenView(app, engine, args, controls);
#endif
#endif
    engine.load(QUrl("qrc:/Home.qml"));
    if (engine.rootObjects().isEmpty()) return 2;
    auto window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
    if (!window) return 2;
#ifdef HOME_SERVICE
    // The shared components already honor systemStill, including those that
    // outlive a visit. Keep the platform preference intact across Mood changes.
    const auto originalFace = context->contextProperty("outfitFamily");
    const auto still = context->contextProperty("systemStill").toBool();
    auto *appearance = new QQmlExpression(context, window, QStringLiteral("interfaceFace"), window);
    appearance->setNotifyOnValueChanged(true);
    const auto applyMood = [context, appearance, originalFace, still, window] {
        const auto face = appearance->evaluate().toString();
        const bool classic = window->property("classic").toBool();
        context->setContextProperty("systemStill", still || classic);
        context->setContextProperty("outfitFamily", face.isEmpty() ? originalFace : QVariant(face));
    };
    QObject::connect(appearance, &QQmlExpression::valueChanged, window, applyMood);
    applyMood();
#endif
#if defined(HOME_DEVICE) && defined(HOME_SERVICE)
    std::unique_ptr<HomeStartup> startup;
    if (navigation && (checkingStartup || (!checkingNavigation && qEnvironmentVariable("CRUX_OS_SESSION")=="1"))) {
        const QString directory = checkingStartup ? disposable->filePath("run") : QStringLiteral("/run/crux-os");
        startup = std::make_unique<HomeStartup>(directory, window, *navigation, session);
        if (checkingStartup) {
            GardenActivity activity(window);
            return checkHomeStartup(*disposable, *startup, window, *navigation, session, startupNote);
        }
    }
#endif
#ifdef HOME_GARDEN_TRIAL
    window->setTitle(QStringLiteral("Atlas · Preview"));
#endif
#ifdef HOME_SERVICE
    if (checkingProfiles) return checkProfileJourney(window,context);
    if (privateHome && args.filter("--check").isEmpty()) session.attachVisitPanel(window);
    if (checkingNavigation) {
        GardenActivity activity(window);
        const int result=checkHomeNavigation(engine, window, *navigation, session, *disposable);
#ifdef HOME_DEVICE
        if (!result && topicSeed) {
            const QFileInfo proof(disposable->filePath("topic-proof.json"));
            if (!proof.isFile() || proof.isSymLink() || proof.size()<=0) return 49;
            // The runner waits for FileSession teardown and process exit before moving the fixture.
            disposable->setAutoRemove(false);
        }
#endif
        return result;
    }
#endif
    if (args.contains("--check-demo")) return checkDemo(engine, window) ? 0 : 18;
#if defined(HOME_SERVICE) && !defined(HOME_DEVICE)
    if (personal) {
        auto *browser=new QShortcut(QKeySequence("Ctrl+Shift+B"),window);
        QObject::connect(browser,&QShortcut::activated,&session,&FileSession::openBrowser);
    }
#endif
    window->setMinimumSize({480, 270});
    controls.attach(window);
#ifdef HOME_NAVIGATION
    if (recording) return recordJourney(window, navigation.get());
#endif
    if (!capture) followDisplay(window);
#ifdef HOME_GARDEN_TRIAL
    if (args.contains("--check-atlas-import")) return checkAtlasImport(engine, window);
    if (args.contains("--check-atlas-photos")) return checkAtlasPhotos(engine, window);
#endif
#ifdef HOME_DEVICE
    auto panel = window->findChild<QObject *>("devicePanel");
    if (!panel) {
        qCritical() << "Missing device controls";
        return 16;
    }
    if (args.contains("--check-device")) {
        // Test the same shortcuts as the console without dispatching a power action.
        if (!QMetaObject::invokeMethod(window, "quitOrMenu") || !panel->property("opened").toBool()
            || !QMetaObject::invokeMethod(panel, "select", Q_ARG(QVariant, QVariant(2)))
            || panel->property("confirmation").toInt() != 2
            || !QMetaObject::invokeMethod(window, "backHome") || panel->property("confirmation").toInt()
            || !QMetaObject::invokeMethod(window, "activateHome") || panel->property("opened").toBool()
            || window->property("engaged").toBool()) return 16;
        // The installed image check uses an offscreen display. Advance the idle
        // clock explicitly so the check also covers the actual OS default.
        if (QGuiApplication::platformName() == "offscreen") {
            window->show();
            GardenActivity activity(window);
            const auto tick = [window](double seconds) {
                return QMetaObject::invokeMethod(window, "idleTick", Q_ARG(QVariant, QVariant(seconds)));
            };
            if (timeout != 90 || !QMetaObject::invokeMethod(window, "quitOrMenu")
                || !tick(91) || window->property("exploring").toBool()
                || !QMetaObject::invokeMethod(window, "backHome")
                || !tick(89) || window->property("exploring").toBool()
                || !tick(1) || !window->property("exploring").toBool()
                || !window->property("quiet").toBool()) return 17;
            QKeyEvent wake(QEvent::KeyPress, Qt::Key_Space, Qt::NoModifier);
            QCoreApplication::sendEvent(window, &wake);
            if (window->property("exploring").toBool() || window->property("quiet").toBool()
                || window->property("engaged").toBool()) return 18;
            qInfo() << "Device idle, menu inhibition and wake verified";
        }
        qInfo() << "Device controls and restart cancellation verified";
        return 0;
    }
    window->showFullScreen();
#else
    if (args.contains("--fullscreen")) window->showFullScreen();
#endif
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
#ifdef HOME_NAVIGATION
    if (args.contains("--check-navigation")) checkNavigation(window, navigation.get(), &controls);
#endif
    if (capture) return gardenCapture(window,args);
    if (!idleTour) new GardenActivity(window);
#if defined(HOME_SERVICE) && defined(HOME_DEVICE) && defined(Q_OS_LINUX)
    if (!idleTour && qEnvironmentVariable("CRUX_OS_SESSION")=="1" &&
        !args.contains("--smoke-test")) {
        new HomePad::Reader(window,[window,&handoff,&session](bool foreground) {
            // The call window owns Guide. Never bring a game to the front
            // while it is starting or handing the display back to Home.
            if (session.tvCalling()) return true;
            if (!foreground) handoff.returnToHome();
            else if (handoff.canResume() && window->property("resumeVisible").toBool()) handoff.resume();
            else return false;
            return true;
        },[&controls,&session](quint64 device,int key,HomePad::Source source) {
            if (session.tvCalling() && key!=Qt::Key_Escape) return true;
            return controls.testPadButton(device,key,source==HomePad::Source::Stick,
                                          source==HomePad::Source::Guide);
        });
    }
#endif
    if (!args.contains("--smoke-test")) {
        auto sounds = soundscape(window);
        if (args.contains("--audio-check")) {
            QTimer::singleShot(2500, window, [window,sounds] {
                const bool ok = sounds.first->isPlaying() && sounds.second->status()==QSoundEffect::Ready
                    && (!window->property("weatherActive").toBool() || sounds.second->isPlaying());
                qInfo() << "Forest audio and storm ready" << ok;
                QCoreApplication::exit(ok ? 0 : 13);
            });
        }
    }
#ifdef HOME_QUIT_ALERTS
    if (personal && !checkingNavigation && !args.contains("--silent")) {
        QObject::connect(&app,&QCoreApplication::aboutToQuit,window,[window,&session] {
            session.quitHandoff=session.quitAlerts.beginShutdown(
                window->property("linked").toBool(),!window->property("muted").toBool());
        });
    }
#endif
    return app.exec();
}
