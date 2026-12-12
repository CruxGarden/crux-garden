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
#ifdef Q_OS_MACOS
bool reducedMotion();
#else
bool reducedMotion() { return false; }
#endif
int main(int argc, char **argv) {
  QGuiApplication app(argc, argv);
  QQuickStyle::setStyle("Basic");
  QFile data(":/persona.json");
  if (!data.open(QFile::ReadOnly))
    return 1;
  const auto catalog =
      QJsonDocument::fromJson(data.readAll()).object().toVariantMap();
  Soundscape audio(catalog);
  Host host(catalog);

  QQmlApplicationEngine engine;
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
  const bool states = args.contains("--states-movie");
  const bool demo = states || args.contains("--demo-movie");
  const bool movie = demo || args.contains("--movie");
  const bool desktop = args.contains("--desktop");
  const bool test = args.contains("--test");
  const bool capture =
      movie || desktop || test || app.arguments().contains("--stills");
  engine.rootContext()->setContextProperty("catalog", catalog);
  engine.rootContext()->setContextProperty("host", &host);
  engine.rootContext()->setContextProperty("audio", &audio);
  engine.rootContext()->setContextProperty("demoMovie", demo);
  engine.rootContext()->setContextProperty("statesMovie", states);
  engine.rootContext()->setContextProperty(
      "displayOnly", !desktop && (capture || args.contains("--display")));
  engine.rootContext()->setContextProperty("controlled", capture);
  engine.rootContext()->setContextProperty("systemStill",
                                           !capture && reducedMotion());
  engine.load(QUrl("qrc:/Main.qml"));
  if (engine.rootObjects().isEmpty())
    return 2;
  auto window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
  if (args.contains("--events"))
    host.listen();
  if (capture)
    QTimer::singleShot(320, window, [&] {
      qInfo() << "Metal"
              << (window->rendererInterface()->graphicsApi() ==
                  QSGRendererInterface::Metal);
      if (test) {
        app.exit(check(window, host, audio, catalog) ? 0 : 1);
        return;
      }
      if (desktop) {
        app.exit(window->grabWindow().save("evidence/desktop.png") ? 0 : 1);
        return;
      }
      if (movie) {
        const QString path = states ? "evidence/states.mp4"
                             : demo ? "evidence/conversation.mp4"
                                    : "evidence/orb.mp4";
        app.exit(captureMovie(window, path, demo, states, audio) ? 0 : 1);
        return;
      }
      app.exit(window->grabWindow().save("evidence/orb.png") ? 0 : 1);
    });
  return app.exec();
}
