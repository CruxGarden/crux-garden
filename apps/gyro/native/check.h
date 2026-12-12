#pragma once
#include "host.h"
#include <QCryptographicHash>
#include <QQmlComponent>
#include <QQmlEngine>
#include <QQuickItem>
#include <QQuickWindow>
#include <QSet>
#include <QTemporaryDir>
#include <QVector4D>
#include <functional>
#include <memory>

inline bool checkGestures(QQuickWindow *w, Host &host,
                          const QVariantMap &catalog,
                          const std::function<void(int)> &advance) {
  auto *driver = w->findChild<QObject *>("presence");
  auto *body = driver ? driver->findChild<QObject *>("gestures") : nullptr;
  if (!body)
    return false;
  const auto defaults = catalog["mood"].toMap();
  const auto reset = [&] { QMetaObject::invokeMethod(driver, "reset"); };
  const auto pose = [&] { return body->property("pose").value<QVector4D>(); };
  const auto action = [&] { return body->property("action").toString(); };
  w->setProperty("mood", defaults);
  host.consume("{\"state\":\"idle\"}\n");

  // Compare the actual gimbal poses at the same point in each greeting.
  QList<QVector4D> greetings;
  for (const auto &name :
       catalog["studio"].toMap()["personalities"].toStringList()) {
    reset();
    host.consume(
        QJsonDocument(QJsonObject{{"temperament", name}, {"gesture", "greet"}})
            .toJson(QJsonDocument::Compact) +
        "\n");
    advance(18);
    if (action() != "greet" || pose().length() < .05)
      return false;
    for (const auto &previous : greetings)
      if ((previous - pose()).length() < .05) {
        qWarning() << "Indistinct greeting" << name;
        return false;
      }
    greetings.append(pose());
  }
  if (greetings.size() != 5)
    return false;

  w->setProperty("mood", defaults);
  reset();
  // Repeated state packets cannot restart the listening gesture. One
  // sustained phrase followed by a real pause elicits one acknowledgement.
  for (int i = 0; i < 42; ++i) {
    host.consume("{\"state\":\"listening\",\"level\":0.65}\n");
    advance(1);
  }
  if (action() != "listening" || body->property("age").toDouble() < 1.5)
    return false;
  advance(20);
  if (action() != "nod" || pose().isNull())
    return false;
  const auto nod = pose();
  driver->setProperty("paused", true);
  advance(5);
  if (pose() != nod)
    return false;
  driver->setProperty("paused", false);
  host.consume("{\"state\":\"thinking\",\"gesture\":\"recall\"}\n"
               "{\"gesture\":\"unknown\"}\n");
  if (action() != "recall" || pose() != nod)
    return false;
  advance(6);
  if (pose() == nod)
    return false;
  driver->setProperty("reduced", true);
  host.consume("{\"gesture\":\"discover\"}\n");
  advance(5);
  if (!pose().isNull() || !action().isEmpty())
    return false;
  driver->setProperty("reduced", false);
  host.consume("{\"state\":\"idle\",\"sleep\":true,\"gesture\":\"nod\"}\n");
  advance(5);
  if (!pose().isNull() || !action().isEmpty())
    return false;
  host.consume("{\"sleep\":false}\n");
  if (action() != "greet")
    return false;

  // Advance the idle timer without waiting through an entire quiet turn.
  for (auto autonomy : {"on", "off"}) {
    auto mood = defaults;
    mood["personaAutonomy"] = autonomy;
    w->setProperty("mood", mood);
    reset();
    body->setProperty("quiet", 57.);
    advance(1);
    if (action() != (QString(autonomy) == "on" ? "glance" : ""))
      return false;
  }
  // Disabling spontaneous movement still allows a turn toward a tap.
  for (double x : {-.8, .8}) {
    reset();
    if (!QMetaObject::invokeMethod(body, "orient", Q_ARG(QVariant, x),
                                   Q_ARG(QVariant, 0.)))
      return false;
    advance(18);
    if (action() != "touch" || pose().x() * x >= 0)
      return false;
  }
  const auto turned = w->grabWindow();
  auto noGestures = defaults;
  noGestures["personaExpression"] = "0";
  w->setProperty("mood", noGestures);
  host.consume("{\"gesture\":\"greet\"}\n");
  if (!pose().isNull() || !action().isEmpty() || turned == w->grabWindow())
    return false;
  w->setProperty("mood", defaults);
  reset();
  return true;
}

// Instantiate the reusable item in the engine's root context. It must work
// without the studio window's QML ids, input stream or audio callbacks.
inline bool checkIndicator(QQuickWindow *w) {
  QQmlComponent component(qmlEngine(w), QUrl("qrc:/GyroIndicator.qml"));
  std::unique_ptr<QObject> instance(component.createWithInitialProperties(
      {{"reducedMotion", true}, {"progress", "busy"}}));
  auto *item = qobject_cast<QQuickItem *>(instance.get());
  if (!item || !item->property("indeterminate").toBool()) {
    qWarning() << component.errors();
    return false;
  }
  const auto empty = w->grabWindow();
  item->setParentItem(w->contentItem());
  item->setZ(10);
  for (int size : {32, 48, 64}) {
    item->setSize(QSizeF(size, size));
    item->setProperty("progress", "busy");
    const auto busy = w->grabWindow();
    item->setProperty("progress", .25);
    const auto quarter = w->grabWindow();
    item->setProperty("progress", .75);
    if (busy == empty || quarter == busy || quarter == w->grabWindow())
      return false;
    item->setProperty("progress", 1.);
    if (item->property("active").toBool() || w->grabWindow() != empty)
      return false;
  }
  return true;
}

inline bool checkProgress(QQuickWindow *w, Host &host,
                          const std::function<void(int)> &advance,
                          bool linked) {
  host.consume(linked ? "{\"mechanism\":\"Gimbal\"}\n"
                      : "{\"mechanism\":\"Orbit\"}\n");
  auto *driver = w->findChild<QObject *>("presence");
  auto *hero = w->findChild<QObject *>("hero");
  auto *body = w->findChild<QObject *>("gestures");
  auto *icon = w->findChild<QObject *>("taskIcon");
  if (!driver || !hero || !body || !icon)
    return false;
  const auto view = [&](const char *key) {
    return hero->property(key).value<QVector4D>();
  };
  QMetaObject::invokeMethod(driver, "reset");
  if (hero->property("linked").toBool() != linked)
    return false;
  const auto busy = [&] { return driver->property("working").toBool(); };
  const auto rings = view("ringGeometry");
  const float scale = view("viewport").w();
  const auto original = view("pose");
  host.consume("{\"progress\":\"busy\"}\n");
  if (!busy() || !icon->property("indeterminate").toBool() ||
      view("pose") != original || view("ringGeometry") != rings)
    return false;
  for (int i = 0; i < 60; ++i) {
    const auto before = view("pose");
    advance(1);
    const auto step = view("pose") - before;
    if (!(step.x() > 0 && step.y() < 0 && step.z() > 0))
      return false;
    auto r = view("ringGeometry");
    if (std::min(r.y() - r.x(), r.z() - r.y()) <= 2 * r.w() ||
        view("viewport").w() != scale || r.z() != rings.z())
      return false;
  }
  auto start = view("pose");
  advance(50);
  auto turn = view("pose") - start;
  if (std::abs(turn.x() - 6.283185) > .001 ||
      std::abs(turn.y() + turn.x()) > .001 || view("ringGeometry").y() > .62 ||
      view("activity").y() > .001)
    return false;
  // Both mounts hand off to the same task geometry, including a
  // front-facing full-size rim and two smaller counter-rotating rings.
  const auto work = view("ringGeometry");
  if (work.x() >= rings.x() || work.y() >= rings.y() || work.z() != rings.z() ||
      view("axle").w() != 0 || view("viewport").w() != scale ||
      view("activity").x() < .999)
    return false;
  host.consume("{\"progress\":0.64}\n{\"progress\":-1}\n"
               "{\"progress\":1.1}\n{\"progress\":\"slow\"}\n");
  advance(40);
  if (std::abs(view("activity").z() - .64) > .001 ||
      view("activity").y() < .99 ||
      std::abs(icon->property("value").toDouble() - .64) > .001 ||
      icon->property("indeterminate").toBool())
    return false;
  driver->setProperty("paused", true);
  const auto frozen = view("pose");
  host.consume("{\"progress\":1}\n");
  advance(30);
  if (!busy() || view("pose") != frozen)
    return false;
  driver->setProperty("paused", false);
  for (int i = 0; i < 30; i++) {
    host.consume("{\"progress\":1}\n");
    advance(1);
  }
  if (busy() || body->property("action") != "discover")
    return false;
  for (int i = 0; i < 80; ++i) {
    advance(1);
    if (view("ringGeometry").z() != rings.z() || view("viewport").w() != scale)
      return false;
  }
  if (hero->property("linked").toBool() != linked ||
      (view("ringGeometry") - rings).length() > .001)
    return false;
  host.consume("{\"progress\":\"busy\"}\n{\"progress\":null}\n");
  if (busy() || body->property("action") == "discover")
    return false;
  host.consume("{\"progress\":0.6}\n{\"state\":\"error\"}\n");
  if (busy())
    return false;
  host.consume("{\"state\":\"idle\",\"progress\":0.4}\n{\"sleep\":true}\n");
  if (busy())
    return false;
  host.consume("{\"sleep\":false}\n");
  driver->setProperty("reduced", true);
  host.consume("{\"progress\":0.25}\n");
  auto quarter = w->grabWindow();
  advance(10);
  if (!busy() || view("activity").z() != .25 || quarter != w->grabWindow())
    return false;
  host.consume("{\"progress\":0.75}\n");
  if (quarter == w->grabWindow())
    return false;
  host.consume("{\"progress\":1}\n");
  if (busy() || icon->property("active").toBool() ||
      view("ringGeometry") != rings)
    return false;
  driver->setProperty("reduced", false);
  return true;
}

inline bool checkGimbal(QQuickWindow *w, Host &host) {
  auto *driver = w->findChild<QObject *>("presence");
  auto *hero = w->findChild<QObject *>("hero");
  if (!driver || !hero)
    return false;
  const auto get = [&](const char *k) {
    return hero->property(k).value<QVector3D>();
  };
  const auto view = [&](const char *k) {
    return hero->property(k).value<QVector4D>();
  };
  const auto reset = [&] { QMetaObject::invokeMethod(driver, "reset"); };
  constexpr int fps = 30, period = 32 * fps;
  const auto tick = [&] {
    QMetaObject::invokeMethod(w, "tick", Q_ARG(QVariant, 1. / fps));
  };
  const auto original = w->property("mood").toMap();
  const auto dot = QVector3D::dotProduct;
  const double tau = 2 * std::acos(-1.);
  double error = 0;
  const auto record = [&](double residual) {
    error = std::max(error, std::abs(residual));
  };
  host.consume("{\"mechanism\":\"Gimbal\"}\n");
  if (!driver->property("linked").toBool())
    return false;
  host.consume("{\"mechanism\":\"Orbital\"}\n");
  if (driver->property("linked").toBool() ||
      w->property("mood").toMap()["personaMechanism"] != "Orbit")
    return false;
  QImage orbit;
  for (const QString &mount : QStringList{"Orbit", "Horizontal pivot",
                                          "Vertical pivot", "Vertical rotor"}) {
    const bool linked = mount != "Orbit", rotorUp = mount == "Vertical rotor";
    host.consume(
        QJsonDocument(QJsonObject{{"state", "idle"},
                                  {"mechanism", linked ? "Gimbal" : "Orbit"},
                                  {"axis", mount}})
            .toJson(QJsonDocument::Compact) +
        "\n{\"axis\":\"unknown\"}\n");
    reset();
    if (driver->property("linked").toBool() != linked ||
        (linked && w->property("mood").toMap()["personaAxis"] != mount))
      return false;
    if (!linked)
      orbit = w->grabWindow();
    else if (w->grabWindow() == orbit)
      return false;

    const double elevation = rotorUp ? tau / 12 : .8;
    const QVector3D up(0, std::cos(elevation), std::sin(elevation)), x(1, 0, 0);
    const auto forward = QVector3D::crossProduct(x, up);
    const auto radii = view("ringGeometry");
    double last[3]{}, travel[3]{};
    for (int i = 0; i <= period + 4 * fps; ++i) {
      if (i == period)
        host.consume("{\"state\":\"listening\"}\n");
      if (i == period + fps)
        host.consume("{\"state\":\"thinking\",\"gesture\":\"recall\"}\n");
      if (i == period + 3 * fps)
        host.consume("{\"state\":\"idle\"}\n");
      const auto axle = view("axle");
      if (view("ringGeometry") != radii || (axle.w() > .5) != linked)
        return false;
      record(view("pose").w() - (mount == "Horizontal pivot" ? tau / 4 : 0));
      // Read the shader inputs. Recover each signed bearing in its parent's
      // frame so a rocking projection cannot pass a full-revolution test.
      const auto bearings = view("bearings");
      double angles[] = {bearings.x(), bearings.y(), bearings.z()};
      if (linked) {
        const auto n = axle.toVector3D(), cage = get("cage"),
                   outer = get("carrier"), mark = get("marker");
        const auto hinge = QVector3D::crossProduct(n, cage);
        for (auto v : {n, cage, outer, mark, hinge}) {
          if (!std::isfinite(v.length()))
            return false;
          record(v.length() - 1.);
        }
        record(dot(n, cage));
        record(dot(n, mark));
        record(dot(hinge, outer));
        angles[0] = std::atan2(-dot(mark, cage), dot(mark, hinge));
        if (rotorUp) {
          record((n - up).length());
          angles[1] = std::atan2(dot(outer, n), dot(outer, cage));
          angles[2] = std::atan2(-dot(hinge, forward), dot(hinge, x));
        } else {
          record(dot(up, outer));
          record((QVector3D::crossProduct(up, outer) - hinge).length());
          angles[1] = std::atan2(dot(n, outer), dot(n, up));
          angles[2] = std::atan2(dot(outer, x), dot(outer, forward));
        }
      }
      for (int j = 0; j < 3; ++j) {
        const double delta = std::remainder(angles[j] - last[j], tau);
        last[j] = angles[j];
        if (!i)
          continue;
        const double signedStep = j == 1 ? -delta : delta;
        if (!(signedStep > 0 && signedStep < tau / 8)) {
          qWarning() << mount << "bearing" << j << "frame" << i << delta;
          return false;
        }
        travel[j] += signedStep;
        if (i <= period)
          record(travel[j] - tau * i / period);
      }
      tick();
    }
  }
  // Lock both supporting joints. In eight seconds the wheel must turn
  // exactly a quarter circle while its axle and the support stay fixed.
  host.consume("{\"axis\":\"Vertical pivot\"}\n");
  auto fixed = w->property("mood").toMap();
  fixed["personaIdleMiddleSpeed"] = "0";
  fixed["personaIdleOuterSpeed"] = "0";
  w->setProperty("mood", fixed);
  reset();
  const auto axle = view("axle");
  const auto mark = get("marker"), carrier = get("carrier");
  for (int i = 0; i < period / 4; ++i)
    tick();
  record((axle - view("axle")).length());
  record((carrier - get("carrier")).length());
  record(dot(mark, get("marker")));
  w->setProperty("mood", original);
  reset();
  qInfo() << "Orbit and three gimbal mounts, full turns, interruptions and "
             "isolated rotor, maximum residual"
          << error;
  return error < .00001;
}

inline bool checkCrossings(QQuickWindow *w, Host &host) {
  auto *driver = w->findChild<QObject *>("presence");
  if (!driver)
    return false;
  const auto original = w->property("mood").toMap();
  host.consume("{\"state\":\"idle\",\"mechanism\":\"Orbit\"}\n");
  // Give each hoop a distinct flat shade so the actual center pixel tells
  // us which surface is in front, independently of animated reflections.
  auto mood = w->property("mood").toMap();
  mood["personaRenderStyle"] = "flat";
  mood["personaIdleColor"] = "#ffffff";
  mood["personaIdleIridescence"] = "0";
  mood["personaRingInnerShade"] = "0.05";
  mood["personaRingMiddleShade"] = "0.4";
  bool ok = true;
  for (int depth : {0, 1}) {
    mood["personaOrbitDepth"] = QString::number(depth);
    w->setProperty("mood", mood);
    QMetaObject::invokeMethod(driver, "reset");
    for (int second = 0; second < 32; second += 4) {
      host.consume("{\"phase\":" + QByteArray::number(second) + "}\n");
      const auto frame = w->grabWindow();
      const int green =
          frame.isNull()
              ? -1
              : qGreen(frame.pixel(frame.width() / 2, frame.height() / 2));
      const int visible = green < 0 ? -1 : green < 50 ? 1 : green < 180 ? 2 : 0;
      const int expected = depth && second % 8 ? 1 + (second / 8) % 2 : 0;
      if (visible != expected) {
        qWarning() << "Orbit center at depth" << depth << "second" << second
                   << "expected surface" << expected << "green" << green;
        ok = false;
      }
    }
  }
  // A second either side of the first crossing, the two projected arcs
  // lie on opposite sides of the pearl. Only the near arc can be visible.
  for (int second : {3, 5}) {
    host.consume("{\"phase\":" + QByteArray::number(second) + "}\n");
    const auto frame = w->grabWindow();
    if (frame.isNull()) {
      ok = false;
      break;
    }
    const int x = frame.width() / 2, y = frame.height() / 2;
    const int offset = qRound(std::min(x, y) * .07) * (4 - second);
    if (qGreen(frame.pixel(x + offset, y)) >= 50 ||
        qGreen(frame.pixel(x - offset, y)) < 180) {
      qWarning() << "Near and far arc depth at second" << second;
      ok = false;
    }
  }
  w->setProperty("mood", original);
  QMetaObject::invokeMethod(driver, "reset");
  return ok;
}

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
  mood["personaOrbitDepth"] = "0.72";
  mood["personaTemperament"] = "Curious";
  mood["personaAutonomy"] = "off";
  mood["personaExpression"] = "0.77";
  mood["personaCompactness"] = "0.63";
  mood["personaWorkPeriod"] = "3.5";
  mood["personaMechanism"] = "Gimbal";
  mood["personaAxis"] = "Vertical rotor";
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
  for (const auto &invalid : QVariantMap{{"personaExpression", "1.26"},
                                         {"personaOrbitDepth", "1.1"},
                                         {"personaCompactness", "1.1"},
                                         {"personaCompactness", "0"},
                                         {"personaWorkPeriod", "0.9"},
                                         {"personaMechanism", "unknown"},
                                         {"personaAxis", "unknown"},
                                         {"personaAutonomy", "sometimes"},
                                         {"personaTemperament", "unknown"}}
                                 .asKeyValueRange()) {
    if (!host.save(path, {{invalid.first, invalid.second}}) ||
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
  if (!checkGestures(w, host, catalog, advance)) {
    qWarning() << "Gesture regression";
    return false;
  }
  qInfo() << "Five greetings, listening, interruption, motion controls and "
             "taps passed";
  if (!checkProgress(w, host, advance, false) ||
      !checkProgress(w, host, advance, true)) {
    qWarning() << "Progress regression";
    return false;
  }
  qInfo() << "Orbit and Gimbal progress geometry, two-second turn, completion, "
             "cancellation and "
             "static arc passed";
  if (!checkIndicator(w)) {
    qWarning() << "Standalone indicator regression";
    return false;
  }
  qInfo() << "Standalone progress indicator rendered at 32, 48 and 64 px";
  if (!checkGimbal(w, host)) {
    qWarning() << "Gimbal regression";
    return false;
  }
  if (!checkCrossings(w, host))
    return false;
  qInfo() << "Orbit rendered four alternating crossings and a clear center at "
             "zero depth";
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
  if (!w->property("muted").toBool())
    return false;
  for (int i = 0; i < count; ++i) {
    audio.stop();
    audio.score(i, "idle", "warm", false, false, 0, .5);
    const auto quiet = audio.stereo(48000);
    if (std::any_of(quiet.begin(), quiet.end(), [](auto v) { return v != 0; }))
      return false;
    audio.score(i, "listening", "warm", false, true, 0, .5);
    const auto cue = audio.stereo(12000);
    if (std::none_of(cue.begin(), cue.end(), [](auto v) { return v != 0; }))
      return false;
  }
  qInfo() << "Silent idle and opt-in effects checked for" << count << "voices";
  qInfo() << "Distinct new stereo scores" << scores.size();
  return scores.size() == count - 1;
}
