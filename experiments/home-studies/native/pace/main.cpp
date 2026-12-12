#include "capture.h"
#include "check.h"
#include "host.h"
#include <QFile>
#include <QFontDatabase>
#include <QGuiApplication>
#include <QJsonDocument>
#include <QJsonObject>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickStyle>
#include <QQuickWindow>
#include <QTimer>
#include <QSurfaceFormat>
#include <QtTest/QTest>
#include <QQuickItem>
#ifdef Q_OS_MACOS
bool reducedMotion();
#else
bool reducedMotion() { return false; }
#endif
#include "meter.h"
int main(int argc, char **argv) {
  QSurfaceFormat format;
  format.setRenderableType(QSurfaceFormat::OpenGL);
  format.setVersion(3,3);
  format.setProfile(QSurfaceFormat::CoreProfile);
  if(qEnvironmentVariableIsSet("UNCAP")) format.setSwapInterval(0);
  QSurfaceFormat::setDefaultFormat(format);
  QGuiApplication app(argc, argv);
  QQuickWindow::setGraphicsApi(QSGRendererInterface::OpenGL);
  QQuickStyle::setStyle("Basic");
  QFile data(":/persona.json");
  if (!data.open(QFile::ReadOnly))
    return 1;
  const auto catalog =
      QJsonDocument::fromJson(data.readAll()).object().toVariantMap();
  Soundscape audio(catalog);
  Host host(catalog);

  QQmlApplicationEngine engine;
  engine.addImportPath(QDir::current().absoluteFilePath("plasma"));
  engine.rootContext()->setContextProperty("scenePath",QUrl::fromLocalFile(QDir::currentPath()+"/").toString());
  engine.rootContext()->setContextProperty("quietMode",qEnvironmentVariableIsSet("QUIET"));
  engine.rootContext()->setContextProperty("unframed",qEnvironmentVariableIsSet("SCENERY"));
  for (auto face :
       {":/fonts/Outfit-Regular.ttf", ":/fonts/CormorantGaramond-Latin.ttf"}) {
    const auto names = QFontDatabase::applicationFontFamilies(
        QFontDatabase::addApplicationFont(face));
    if (names.isEmpty()) {
      qCritical() << "Unable to load" << face;
      return 1;
    }
    const auto contextName = QString::fromUtf8(face).contains("Outfit")
                                 ? "outfitFamily"
                                 : "wordmarkFamily";
    engine.rootContext()->setContextProperty(contextName, names.first());
  }

  const auto args = app.arguments();
  if (args.contains("--sound-study"))
    return studies(catalog, audio) ? 0 : 1;
  const bool personalities = args.contains("--personality-movie");
  const bool gimbalMovie = args.contains("--gimbal-movie");
  const bool upright = args.contains("--vertical");
  const bool rotorUp = args.contains("--vertical-rotor");
  if (upright && rotorUp)
    return 1;
  const bool gimbal =
      gimbalMovie || args.contains("--gimbal") || upright || rotorUp;
  const bool progress = args.contains("--progress-movie");
  const bool avatars = args.contains("--avatars");
  const bool living = args.contains("--living-movie");
  const bool scenery = args.contains("--settings-movie");
  const bool fast = args.contains("--fast-movie");
  const bool grid = args.contains("--speed-grid");
  const bool speeds = fast || grid || args.contains("--speed-movie");
  const bool film = gimbalMovie || progress || personalities || living ||
                    speeds || scenery || args.contains("--film");
  const bool ambient = args.contains("--ambient-movie");
  const bool collection = args.contains("--collection-movie");
  const bool settings = args.contains("--settings-stills");
  const bool plates = settings || args.contains("--collection-stills");
  const bool studio = args.contains("--studio");
  const bool states = args.contains("--states-movie");
  const bool demo =
      film || ambient || collection || states || args.contains("--demo-movie");
  const bool movie = demo || args.contains("--movie");
  const bool desktop = studio || args.contains("--desktop");
  const bool test = args.contains("--test");
  const bool icon = args.contains("--icon");
  if (icon)
    QQuickWindow::setDefaultAlphaBuffer(true);
  const bool stacked = args.contains("--logo-stacked");
  const bool logo = stacked || args.contains("--logo");
  const bool largeWordmark = args.contains("--large-wordmark");
  if (largeWordmark && !logo) {
    qCritical() << "Use --large-wordmark with --logo or --logo-stacked.";
    return 1;
  }
  if (icon && (logo || movie || desktop || test || plates || gimbal)) {
    qCritical() << "Use --icon alone to export the static mark.";
    return 1;
  }
  if (logo && (demo || plates || desktop || test ||
               (stacked && args.contains("--logo")))) {
    qCritical() << "Choose --logo or --logo-stacked with --movie or --stills.";
    return 1;
  }
  QString logoName = stacked ? "evidence/Crux-Garden-Square"
                             : "evidence/Crux-Garden-Horizontal";
  if (largeWordmark)
    logoName += "-Large-Type";
  engine.rootContext()->setContextProperty("wordmarkScale",
                                           largeWordmark ? 1.10 : 1.0);
  engine.rootContext()->setContextProperty("iconExport", icon);
  engine.rootContext()->setContextProperty("logoLayout", !logo     ? 0
                                                         : stacked ? 2
                                                                   : 1);
  const bool capture = icon || movie || plates || desktop || test ||
                       app.arguments().contains("--stills");
  engine.rootContext()->setContextProperty(
      "performanceMode", QString(gimbalMovie     ? "gimbal"
                                 : progress      ? "progress"
                                 : personalities ? "personalities"
                                 : living        ? "living"
                                                 : ""));
  engine.rootContext()->setContextProperty("fastMovie", fast);
  engine.rootContext()->setContextProperty("avatarStudy", avatars);
  engine.rootContext()->setContextProperty("speedMovie", speeds);
  engine.rootContext()->setContextProperty("speedGrid", grid);
  engine.rootContext()->setContextProperty("settingsMovie", scenery);
  engine.rootContext()->setContextProperty("filmMovie", film);
  engine.rootContext()->setContextProperty("ambientMovie", ambient);
  engine.rootContext()->setContextProperty("collectionMovie", collection);
  engine.rootContext()->setContextProperty("catalog", catalog);
  engine.rootContext()->setContextProperty("host", &host);
  engine.rootContext()->setContextProperty("audio", &audio);
  engine.rootContext()->setContextProperty("demoMovie", demo);
  engine.rootContext()->setContextProperty("statesMovie", states);
  engine.rootContext()->setContextProperty(
      "displayOnly",
      !desktop && (logo || capture || args.contains("--display")));
  engine.rootContext()->setContextProperty("controlled", capture);
  engine.rootContext()->setContextProperty("exerciseInteraction",args.contains("--interaction-test"));
  engine.rootContext()->setContextProperty("systemStill",
                                           !capture && reducedMotion());
  engine.rootContext()->setContextProperty("axisGuide",qEnvironmentVariableIsSet("GUIDES"));
  engine.rootContext()->setContextProperty("colorStudy",qEnvironmentVariableIsSet("PALETTES"));
  engine.rootContext()->setContextProperty("brandStudy",qEnvironmentVariableIsSet("LOCKUPS"));
  engine.rootContext()->setContextProperty("silhouetteOnly",qEnvironmentVariableIsSet("SILHOUETTE"));
  const QString pano=qEnvironmentVariable("PHOTO");
  if(!pano.isEmpty() && !QFile::exists(pano+".png")){
    qCritical()<<"Missing panorama"<<pano;
    return 1;
  }
  engine.rootContext()->setContextProperty("panoSource",pano.isEmpty()?QUrl():QUrl::fromLocalFile(QDir::current().absoluteFilePath(pano+".png")));
  engine.rootContext()->setContextProperty("panoIndex",pano=="arboretum"?0:pano=="mossy_forest"?1:2);
  engine.rootContext()->setContextProperty("supersample",qEnvironmentVariableIntValue("SAMPLES"));
  engine.rootContext()->setContextProperty("paced",qEnvironmentVariableIntValue("FPS")>0);
  engine.load(pano.isEmpty() ? QUrl("qrc:/Main.qml") : QUrl::fromLocalFile(QDir::current().absoluteFilePath("Home.qml")));
  if (engine.rootObjects().isEmpty())
    return 2;
  auto window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
  if(args.contains("--measure")) measure(window);
  if (movie && args.contains("--effects"))
    window->setProperty("muted", false);
  if ((upright || rotorUp) &&
      !QMetaObject::invokeMethod(
          window, "change", Q_ARG(QVariant, QString("personaAxis")),
          Q_ARG(QVariant,
                QString(rotorUp ? "Vertical rotor" : "Vertical pivot"))))
    return 1;
  const auto editions = catalog["studio"].toMap()["editions"].toList();
  auto apply = [window](int index) {
    return QMetaObject::invokeMethod(
        window, "applyEdition", Q_ARG(QVariant, index), Q_ARG(QVariant, false));
  };
  for (const auto &arg : args)
    if (arg.startsWith("--edition=")) {
      int i = 0;
      while (i < editions.size() &&
             editions[i].toMap()["personaEdition"].toString() != arg.mid(10))
        ++i;
      if (i == editions.size() || !apply(i))
        return 1;
    }
  for (auto arg : args)
    if (arg.startsWith("--trail=")) {
      bool ok = false;
      double n = arg.mid(8).toDouble(&ok);
      if (!ok || !std::isfinite(n) || n < 0 || n > 2)
        return 1;
      QMetaObject::invokeMethod(window, "change",
                                Q_ARG(QVariant, QString("personaTrail")),
                                Q_ARG(QVariant, QString::number(n)));
    }
  QString character;
  for (const auto &arg : args)
    if (arg.startsWith("--temperament=")) {
      character = arg.mid(14);
      if (!catalog["studio"].toMap()["personalities"].toStringList().contains(
              character) ||
          !QMetaObject::invokeMethod(
              window, "change", Q_ARG(QVariant, QString("personaTemperament")),
              Q_ARG(QVariant, character)))
        return 1;
    }
  double rate = 1;
  bool customSpeed = false;
  for (const auto &arg : args) {
    if (!arg.startsWith("--speed="))
      continue;
    rate = arg.mid(8).toDouble(&customSpeed);
    if (!customSpeed || !host.validRotationRate(rate) || speeds) {
      qCritical() << "Use --speed=0.25 through --speed=2.5 outside the speed "
                     "comparisons.";
      return 1;
    }
  }
  if ((customSpeed || speeds) &&
      !QMetaObject::invokeMethod(window, "startRotation",
                                 Q_ARG(QVariant, rate)))
    return 1;
  if (scenery &&
      !QMetaObject::invokeMethod(window, "study", Q_ARG(QVariant, 0)))
    return 1;
  if ((gimbal || args.contains("--orbit")) &&
      !QMetaObject::invokeMethod(
          window, "change", Q_ARG(QVariant, QString("personaMechanism")),
          Q_ARG(QVariant, QString(gimbal ? "Gimbal" : "Orbit"))))
    return 1;
  // Prime the opening pose before the first captured frame.
  if ((progress || personalities || living) &&
      !QMetaObject::invokeMethod(window, "tick", Q_ARG(QVariant, 0.0)))
    return 1;
  if (args.contains("--events"))
    host.listen();
  if (capture)
    QTimer::singleShot(320, window, [&] {
      qInfo() << "Metal"
              << (window->rendererInterface()->graphicsApi() ==
                  QSGRendererInterface::Metal);
      if(!pano.isEmpty()){
      for(int i=0;i<5;i++){
        QMetaObject::invokeMethod(window,"tick",Q_ARG(QVariant,0.0));
        window->grabWindow();
      }
      qInfo()<<"Plasma support"<<window->property("rendering")<<window->property("issue");
      if(args.contains("--interaction-test")){
        const auto step=[&](int ticks){
          for(int j=0;j<ticks;++j) QMetaObject::invokeMethod(window,"tick",Q_ARG(QVariant,1./60));
          qInfo()<<"step"<<ticks<<window->property("engaged")<<window->property("shot")<<window->property("stateText")<<window->property("homeLevel");
          window->grabWindow();
        };
        const auto click=[&](int x, int y){
          qInfo()<<"target"<<window->contentItem()->childAt(x,y);
          QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, QPoint(x,y));
          QCoreApplication::processEvents();
        };
        const auto engaged=[&]{return window->property("engaged").toBool();};
        const auto shot=[&]{return window->property("shot").toDouble();};
        const auto state=[&]{return window->property("stateText").toString();};
        bool ok=!engaged() && shot()==0;
        click(707,248);step(44);
        const auto searchEdge=[&]{return window->property("searchEdge").toDouble();};
        const auto dockEdge=[&]{return window->property("dockEdge").toDouble();};
        ok &= searchEdge()>0 && searchEdge()<308 && dockEdge()>500 && dockEdge()<600;
        const auto halfway=searchEdge();
        step(26);
        ok &= engaged() && shot()>.45 && shot()<.55;
        QMetaObject::invokeMethod(window,"leave");step(26);
        ok &= std::abs(halfway-searchEdge())<.01;
        step(49);
        ok &= searchEdge()==367 && dockEdge()==469;
        ok &= !engaged() && shot()==0;
        click(339,337);step(180);
        ok &= engaged() && shot()==1 && state()=="Listening";
        ok &= searchEdge()<0 && dockEdge()>600;
        step(195);ok &= state()=="Thinking";
        step(174);ok &= state()=="Speaking";
        step(302);ok &= state()=="Listening";
        click(73,49);step(148);
        ok &= !engaged() && shot()==0 && window->property("homeLevel").toDouble()==1;
        qInfo()<<"Activation, interrupted return, turn sequence and Home"<<ok;
        app.exit(ok?0:1);return;
      }
      if(args.contains("--home-test")){
        const auto still=window->grabWindow();
        for(int j=0;j<4;j++){
          QMetaObject::invokeMethod(window,"tick",Q_ARG(QVariant,.25));
          window->grabWindow();
        }
        const auto later=window->grabWindow();
        const bool ok=window->property("rendering").toBool() &&
                      window->property("issue").toString().isEmpty() &&
                      !still.isNull() && !later.isNull() && still!=later;
        app.exit(ok?0:1); return;
      }
      }
      if(qEnvironmentVariableIsSet("SWATCH_STILLS")){
        int previous=0;
        for(int k: {0,64,70,76,81,87,91,96,101,107,115,121,132,139,152,185,245,310,395,480,540,550,558,566,576,586,595,601,607,613,620,625,630}){
          for(int j=previous;j<k;j++) QMetaObject::invokeMethod(window,"tick",Q_ARG(QVariant,1./30));
          previous=k;
          window->grabWindow();
          if(!window->grabWindow().save(QString("shot-%1.png").arg(k))){app.exit(1);return;}
        }
        app.exit(0); return;
      }
      if(qEnvironmentVariableIsSet("CHECK_ANGLES")){
        for(int k=0; k<=8; ++k){
          if(k)for(int j=0;j<240;j++)QMetaObject::invokeMethod(window,"tick",Q_ARG(QVariant,1./60));
          auto item=window->findChild<QObject *>("hero");
          if(item)qInfo()<<k<<item->property("pose")<<item->property("ringGeometry");
          window->grabWindow().save(QString("angle-%1.png").arg(k));
        }
        app.exit(0); return;
      }
      if (test) {
        app.exit(check(window, host, audio, catalog) ? 0 : 1);
        return;
      }
      if (plates) {
        const auto folder =
            settings ? QString("build/settings") : QString("build/collection");
        bool ok = QDir().mkpath(folder);
        for (int i = 0; i < (settings ? 6 : editions.size()) && ok; i++)
          ok = (settings ? QMetaObject::invokeMethod(window, "study",
                                                     Q_ARG(QVariant, i))
                         : apply(i)) &&
               window->grabWindow().save(folder + QString("/%1.png").arg(i));
        app.exit(ok ? 0 : 1);
        return;
      }
      if (desktop) {
        app.exit(window->grabWindow().save(
                     studio && !character.isEmpty() ? "evidence/personality.png"
                     : studio && customSpeed        ? "evidence/rotation.png"
                     : studio                       ? "evidence/studio.png"
                                                    : "evidence/desktop.png")
                     ? 0
                     : 1);
        return;
      }
      if (movie) {
        QString path = logo                  ? logoName + ".mp4"
                       : gimbalMovie         ? "evidence/Gimbal.mp4"
                       : gimbal && living    ? "evidence/Gimbal-living.mp4"
                       : gimbal && progress  ? "evidence/Gimbal-progress.mp4"
                       : progress && avatars ? "evidence/Progress-avatars.mp4"
                       : progress            ? "evidence/Progress-open.mp4"
                       : personalities       ? "evidence/Personalities.mp4"
                       : living              ? "evidence/Living.mp4"
                       : fast                ? "evidence/Rotation-fast.mp4"
                       : grid                ? "evidence/Rotation-grid.mp4"
                       : speeds              ? "evidence/Rotation-film.mp4"
                       : scenery             ? "evidence/Settings-film.mp4"
                       : film                ? "evidence/Gyro-film.mp4"
                       : ambient             ? "evidence/ambient.mp4"
                       : collection          ? "evidence/collection.mp4"
                       : states              ? "evidence/states.mp4"
                       : demo                ? "evidence/conversation.mp4"
                                             : "evidence/orb.mp4";
        if (upright || rotorUp)
          path.insert(path.size() - 4, rotorUp ? "-rotor-up" : "-vertical");
        if (demo && args.contains("--effects"))
          path.insert(path.size() - 4, "-effects");
        app.exit(captureMovie(window, path, demo, states, audio, ambient, fast)
                     ? 0
                     : 1);
        return;
      }
      app.exit(window->grabWindow().save(icon   ? "evidence/Gyro-Icon.png"
                                         : logo ? logoName + ".png"
                                                : "evidence/orb.png")
                   ? 0
                   : 1);
    });
  return app.exec();
}
