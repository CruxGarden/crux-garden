#pragma once
#include "host.h"
#include <QCryptographicHash>
#include <QQuickWindow>
#include <QSet>
#include <QTemporaryDir>

inline bool check(QQuickWindow *w, Host &host, Soundscape &audio,
                  const QVariantMap &catalog) {
  const auto original = w->grabWindow().convertToFormat(QImage::Format_RGB32);
  QVariant result;
  if (original.isNull() ||
      !QMetaObject::invokeMethod(w, "checkMotion",
                                 Q_RETURN_ARG(QVariant, result)) ||
      !result.toBool())
    return false;
  auto last = w->grabWindow().convertToFormat(QImage::Format_RGB32);
  if (last.size() != original.size())
    return false;
  double diff = 0;
  for (int y = 0; y < last.height(); ++y) {
    for (int x = 0; x < last.width(); ++x) {
      auto a = original.pixel(x, y), b = last.pixel(x, y);
      diff += std::abs(qRed(a) - qRed(b)) + std::abs(qGreen(a) - qGreen(b)) +
              std::abs(qBlue(a) - qBlue(b));
    }
  }
  diff /= 3. * last.width() * last.height();
  qInfo() << "Loop boundary mean channel error (0-255)" << diff;
  if (diff > .1 ||
      !QMetaObject::invokeMethod(w, "checkPause",
                                 Q_RETURN_ARG(QVariant, result)) ||
      !result.toBool())
    return false;
  if (!QMetaObject::invokeMethod(w, "checkFraming",
                                 Q_RETURN_ARG(QVariant, result)) ||
      !result.toBool()) {
    qWarning() << "Automatic framing changed or manual zoom failed";
    return false;
  }
  auto defaults = catalog["mood"].toMap();
  for (auto key : {"personaPearlescence", "personaPlasma", "plasmaRim",
                   "plasmaOpacity", "plasmaEdgeLine"}) {
    auto adjusted = defaults;
    adjusted[key] = "0";
    w->setProperty("mood", adjusted);
    if (w->grabWindow().convertToFormat(QImage::Format_RGB32) == original)
      return false;
    w->setProperty("mood", defaults);
    if (w->grabWindow().convertToFormat(QImage::Format_RGB32) != original)
      return false;
  }
  host.consume("{\"state\":\"spea");
  host.consume(
      "king\",\"level\":1,\"text\":\"hello\"}\n{\"state\":\"unknown\"}\n");
  if (w->property("mode") != "speaking" || w->property("caption") != "hello")
    return false;
  auto advance = [w](int n) {
    for (int i = 0; i < n; i++)
      QMetaObject::invokeMethod(w, "tick", Q_ARG(QVariant, .04));
  };
  advance(2);
  if (w->property("level").toDouble() < .4)
    return false;
  advance(30);
  if (std::abs(w->property("level").toDouble()) > .001)
    return false;
  QTemporaryDir dir;
  QUrl path = QUrl::fromLocalFile(dir.filePath("test.json"));
  auto mood = catalog["mood"].toMap();
  mood["personaPearlescence"] = "0.79";
  mood["personaPlasma"] = "0.45";
  mood["plasmaField"] = "#07121e #10624c #35a885";
  mood["plasmaRim"] = "1.12";
  if (!host.save(path, mood) || host.load(path) != mood ||
      !host.save(path, {{"plasmaField", "#ffffff"}}) ||
      !host.load(path).isEmpty() ||
      !host.save(path, {{"personaIdleSpeed", "NaN"}}) ||
      !host.load(path).isEmpty())
    return false;
  QSet<QByteArray> frames;
  for (auto style : catalog["renderStyles"].toList()) {
    mood["personaRenderStyle"] = style.toMap()["key"];
    w->setProperty("mood", mood);
    for (auto state : catalog["stateKeys"].toStringList()) {
      host.consume(QJsonDocument(QJsonObject{{"state", state}})
                       .toJson(QJsonDocument::Compact) +
                   "\n");
      advance(40);
      if (w->property("mode").toString() != state ||
          !QMetaObject::invokeMethod(w, "checkClearance",
                                     Q_RETURN_ARG(QVariant, result)) ||
          !result.toBool())
        return false;
      auto image = w->grabWindow();
      auto data =
          QByteArrayView(reinterpret_cast<const char *>(image.constBits()),
                         image.sizeInBytes());
      frames.insert(QCryptographicHash::hash(data, QCryptographicHash::Sha256));
    }
  }
  audio.chord("listening", "warm", true, true);
  auto samples = audio.render(48000);
  const int peak = *std::max_element(samples.begin(), samples.end());
  qInfo() << "Distinct images" << frames.size() << "audio peak" << peak;
  return frames.size() == 28 && peak > 200 && peak < 32000;
}
