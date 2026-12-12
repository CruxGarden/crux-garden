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
  if (!QMetaObject::invokeMethod(w, "checkRotation",
                                 Q_RETURN_ARG(QVariant, result)) ||
      !result.toBool() ||
      w->grabWindow().convertToFormat(QImage::Format_RGB32) != original) {
    qWarning()
        << "Rotation rate, counter-rotation, timing, trails or reset failed";
    return false;
  }
  qInfo() << "Rotation presets, extremes and continuous speed changes passed";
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
  mood["personaRotationRate"] = "1.37";
  mood["plasmaField"] = "#07121e #10624c #35a885";
  mood["plasmaRim"] = "1.12";
  if (!host.save(path, mood) || host.load(path) != mood ||
      !host.save(path, {{"plasmaField", "#ffffff"}}) ||
      !host.load(path).isEmpty() ||
      !host.save(path, {{"personaIdleSpeed", "NaN"}}) ||
      !host.load(path).isEmpty())
    return false;
  for (const auto &rate : {"0", "0.249", "2.501", "NaN", "Inf", "slow"}) {
    if (!host.save(path, {{"personaRotationRate", rate}}) ||
        !host.load(path).isEmpty())
      return false;
  }
  host.consume(
      "{\"speed\":1.37}\n{\"speed\":-1}\n{\"speed\":3}\n{\"speed\":\"2\"}\n");
  if (w->property("rotationRate").toDouble() != 1.37 ||
      w->property("mode") != "speaking")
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
  if (frames.size() != 28 || peak <= 200 || peak >= 32000)
    return false;
  const auto studio = catalog["studio"].toMap();
  auto editions = studio["editions"].toList();
  QSet<QByteArray> plates;
  host.consume("{\"state\":\"idle\"}\n");
  w->setProperty("mood", defaults);
  for (int i = 0; i < editions.size(); i++) {
    if (!QMetaObject::invokeMethod(w, "applyEdition", Q_ARG(QVariant, i),
                                   Q_ARG(QVariant, false)))
      return false;
    const auto preset = w->property("mood").toMap();
    if (preset["personaEdition"] != editions[i].toMap()["personaEdition"] ||
        !host.save(path, preset) || host.load(path) != preset)
      return false;
    auto shot = w->grabWindow();
    auto bytes = QByteArrayView(
        reinterpret_cast<const char *>(shot.constBits()), shot.sizeInBytes());
    plates.insert(QCryptographicHash::hash(bytes, QCryptographicHash::Sha256));
  }
  qInfo() << "Distinct studio editions" << plates.size();
  if (plates.size() != editions.size())
    return false;
  w->setProperty("mood", defaults);
  if (!QMetaObject::invokeMethod(w, "applyEdition", Q_ARG(QVariant, 0),
                                 Q_ARG(QVariant, false)))
    return false;
  auto baseline = w->grabWindow().convertToFormat(QImage::Format_RGB32);
  if (baseline != original) {
    qWarning() << "Failed to restore Genesis";
    return false;
  }
  for (auto layer : studio["layers"].toStringList()) {
    auto adjusted = defaults;
    adjusted["personaAtmosphere"] = layer;
    adjusted["personaDensity"] = "1.4";
    w->setProperty("mood", adjusted);
    if (!host.save(path, adjusted) || host.load(path) != adjusted ||
        (w->grabWindow().convertToFormat(QImage::Format_RGB32) == baseline) !=
            (layer == "Still")) {
      qWarning() << "Layer failed" << layer;
      return false;
    }
  }
  for (auto key :
       {"personaTrail", "personaDetail", "personaSpacing", "personaThickness",
        "personaCoreScale", "personaOrbitCount", "personaSignature"}) {
    auto adjusted = defaults;
    adjusted[key] = QString(key) == "personaOrbitCount"  ? "2"
                    : QString(key) == "personaSignature" ? "4379"
                                                         : "0.85";
    w->setProperty("mood", adjusted);
    if (!host.save(path, adjusted) || host.load(path) != adjusted ||
        w->grabWindow().convertToFormat(QImage::Format_RGB32) == original) {
      qWarning() << "Studio control failed" << key;
      return false;
    }
  }
  if (!host.save(path, {{"personaMaterial", "bad"}}) ||
      !host.load(path).isEmpty() ||
      !host.save(path, {{"personaTrailLength", "12"}}) ||
      !host.load(path).isEmpty() ||
      !host.save(path, {{"personaOrbitCount", "2.5"}}) ||
      !host.load(path).isEmpty())
    return false;
  auto artwork = dir.filePath("swatch.png");
  QImage image(40, 30, QImage::Format_RGB32);
  image.fill(QColor("#cc4488"));
  if (!image.save(artwork) ||
      host.sample(QUrl::fromLocalFile(artwork))["plasmaField"]
              .toString()
              .split(' ')
              .size() != 3)
    return false;
  QMetaObject::invokeMethod(
      w, "describe", Q_ARG(QVariant, QString("curious glass in deep water")));
  auto matched = w->property("mood").toMap();
  if (matched["personaTemperament"] != "Curious" ||
      matched["personaMaterial"] != "Clear glass" ||
      matched["personaEnvironment"] != "Deep water")
    return false;
  host.consume(
      "{\"edition\":\"Prism\",\"phase\":8,\"light\":0.6,\"sleep\":true}\n");
  advance(60);
  if (w->property("mood").toMap()["personaEdition"] != "Prism" ||
      w->property("dissolve").toDouble() > 0)
    return false;
  host.consume("{\"sleep\":false,\"ring\":2}\n");
  QSet<QByteArray> scores;
  const int count = studio["voices"].toStringList().size();
  for (int i = 1; i < count; ++i) {
    audio.stop();
    audio.score(i, "listening", "warm", true, true, 0, .5);
    QByteArray bytes;
    int maximum = 0;
    long long energy = 0, width = 0;
    for (int frame = 0; frame < 180; frame++) {
      const auto block = audio.stereo(800);
      if (block.size() != 1600)
        return false;
      bytes.append(reinterpret_cast<const char *>(block.constData()), 3200);
      for (int j = 0; j < 1600; j += 2) {
        int l = block[j], r = block[j + 1];
        maximum = std::max({maximum, std::abs(l), std::abs(r)});
        energy += std::abs(l) + std::abs(r);
        width += std::abs(l - r);
      }
    }
    if (maximum >= 30720 || energy < 5000000 || width < 100000)
      return false;
    scores.insert(QCryptographicHash::hash(bytes, QCryptographicHash::Sha256));
  }
  audio.stop();
  audio.score(count - 1, "idle", "warm", false, false, 0, .5);
  const auto silent = audio.stereo(4096);
  if (std::any_of(silent.begin(), silent.end(), [](auto v) { return v != 0; }))
    return false;
  qInfo() << "Distinct new stereo scores" << scores.size();
  return scores.size() == count - 1;
}
