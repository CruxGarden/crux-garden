#pragma once
#include "instrument.h"
#include <QAudioSink>
#include <QColor>
#include <QFile>
#include <QImageReader>
#include <QJsonDocument>
#include <QJsonObject>
#include <QRegularExpression>
#include <QSaveFile>
#include <QSocketNotifier>
#include <QTimer>
#include <QUrl>
#include <cmath>
#ifdef Q_OS_UNIX
#include <unistd.h>
#endif

// A small polyphonic pad. Retiring voices release while the next chord attacks.
class Soundscape : public QObject {
  Q_OBJECT
  Instrument instrument;
  int selection = 0;
  struct Voice {
    double hz, volume, tone, phase = 0, amplitude = 0, wait = 0, decay = 0;
  };
  QList<Voice> voices;
  QAudioSink *sink = nullptr;
  QIODevice *out = nullptr;
  QTimer timer;
  static constexpr double rate = 48000;
  const QVariantMap catalog;
  void fill() {
    if (!out)
      return;
    const int n = qMin<int>(2400, sink->bytesFree() / 4);
    if (n <= 0)
      return;
    const auto samples = stereo(n);
    out->write(reinterpret_cast<const char *>(samples.constData()), n * 4);
  }

public:
  explicit Soundscape(const QVariantMap &data) : catalog(data) {
    connect(&timer, &QTimer::timeout, this, &Soundscape::fill);
  }
  QVector<qint16> render(int count) {
    QVector<qint16> samples(count);
    for (auto &s : samples) {
      double y = 0;
      for (auto &v : voices) {
        if (v.wait > 0) {
          v.wait -= 1 / rate;
          continue;
        }
        v.amplitude += (v.volume - v.amplitude) * (v.decay ? .003 : .00014);
        y += v.amplitude * (sin(v.phase) + v.tone * sin(2 * v.phase));
        v.phase += 6.283185307 * v.hz / rate;
        v.volume *= 1 - v.decay / rate;
      }
      s = qint16(32000 * std::tanh(y));
    }
    voices.removeIf(
        [](const Voice &v) { return v.amplitude + v.volume < .00001; });
    return samples;
  }
  void chord(const QString &mode, const QString &style, bool pad, bool cue,
             bool glass = false) {
    for (auto &v : voices) {
      v.volume = 0;
      v.wait = 0;
      v.decay = 0;
    }
    const auto profile = catalog["soundProfiles"].toMap()[mode].toMap();
    const auto settings = catalog["padStyles"].toMap()[style].toMap();
    const auto notes = profile["chord"].toList();
    const auto reg = settings["register"].toDouble();
    const double harmonic = style == "analog" ? .24
                            : style == "airy" ? .025
                                              : .09;
    if (pad)
      for (auto &note : notes) {
        double hz = note.toDouble() * reg;
        double amp = (glass ? .012 : .019) * settings["level"].toDouble();
        voices.append({hz, amp, harmonic});
        voices.append(
            {hz + .31 * settings["detune"].toDouble(), amp * .7, harmonic});
      }
    double delay = 0;
    if (cue)
      for (auto &i : profile["cue"].toList()) {
        const double note =
            notes.value(i.toInt()).toDouble() * profile["octave"].toDouble();
        voices.append({note, .078, .19, 0, 0, delay, 3.3});
        if (glass) {
          // A lingering octave and a short inharmonic partial for the attack.
          voices.append({note * 2.002, .026, .04, 0, 0, delay + .009, 1.9});
          voices.append({note * 3.97, .013, .02, 0, 0, delay, 11.0});
        }
        delay += .125;
      }
    while (voices.size() > 64)
      voices.removeFirst();
  }
  QVector<qint16> stereo(int n) {
    if (selection)
      return instrument.render(n);
    QVector<qint16> out;
    out.reserve(n * 2);
    for (auto value : render(n))
      out << value << value;
    return out;
  }
  void score(int timbre, const QString &mode, const QString &style, bool pad,
             bool cue, int seed, double resonance) {
    if (!timbre)
      chord(mode, style, pad, cue, true);
    else {
      if (!selection)
        instrument.silence();
      instrument.configure(timbre, pad, seed, resonance, style);
      if (cue)
        instrument.cue(mode);
    }
    selection = timbre;
  }
  Q_INVOKABLE void pluck(int ring) {
    // Offline films send notes to the same mixer without a playback device.
    if (ring < 0 || ring > 2)
      return;
    if (selection)
      instrument.pluck(ring);
    else if (voices.size() < 64)
      voices.append({440. * std::exp2(ring * 4. / 12.), .08, .14, 0, 0, 0, 3});
  }
  Q_INVOKABLE double discharge() const {
    return selection >= 6 ? instrument.discharge() : 0.;
  }
  Q_INVOKABLE void orbit(double x, double y, double z) {
    instrument.orbit(x, y, z);
  }
  Q_INVOKABLE void play(QString mode, QString style, bool cue, int timbre,
                        int seed, double resonance) {
    if (!sink) {
      QAudioFormat format;
      format.setSampleRate(rate);
      format.setChannelCount(2);
      format.setSampleFormat(QAudioFormat::Int16);
      sink = new QAudioSink(format, this);
      sink->setBufferSize(11520);
      out = sink->start();
      if (!out) {
        stop();
        return;
      }
      timer.start(12);
    }
    score(timbre, mode, style, false, cue, seed, resonance);
    fill();
  }
  Q_INVOKABLE void stop() {
    timer.stop();
    instrument.silence();
    voices.clear();
    if (sink) {
      sink->stop();
      delete sink;
    }
    sink = nullptr;
    out = nullptr;
  }
};

class Host : public QObject {
  Q_OBJECT
  const QVariantMap defaults;
  const QVariantMap studio;
  QByteArray pending;
  bool discard = false;

public:
  explicit Host(const QVariantMap &data)
      : defaults(data["mood"].toMap()), studio(data["studio"].toMap()) {}
  Q_INVOKABLE bool validRotationRate(double rate) const {
    const auto range = studio["rotation"].toMap();
    return rate >= range["minimum"].toDouble() &&
           rate <= range["maximum"].toDouble();
  }
  // Decode only an explicitly chosen local image. Keep colors, never a path.
  Q_INVOKABLE QVariantMap sample(const QUrl &url) const {
    if (!url.isLocalFile())
      return {};
    QImageReader image(url.toLocalFile());
    auto size = image.size();
    if (!size.isValid() || size.isEmpty() || size.width() > 16384 ||
        size.height() > 16384)
      return {};
    image.setScaledSize(
        size.scaled(72, 72, Qt::KeepAspectRatio).expandedTo({1, 1}));
    const auto pixels = image.read();
    if (pixels.isNull())
      return {};
    struct Bin {
      double r = 0, g = 0, b = 0, count = 0;
    };
    std::array<Bin, 24> bins{};
    double peak = 0;
    Bin selected;
    for (int y = 0; y < pixels.height(); ++y)
      for (int x = 0; x < pixels.width(); ++x) {
        auto color = pixels.pixelColor(x, y);
        if (color.alpha() < 100)
          continue;
        auto &bin = bins[std::max(0, color.hue()) / 15];
        bin.r += color.redF();
        bin.g += color.greenF();
        bin.b += color.blueF();
        bin.count += 1;
      }
    for (auto bin : bins)
      if (bin.count > 0) {
        const auto mean = QColor::fromRgbF(bin.r / bin.count, bin.g / bin.count,
                                           bin.b / bin.count);
        double score = std::sqrt(bin.count) * (.12 + mean.saturationF()) *
                       (.24 + mean.valueF());
        if (score > peak) {
          selected = bin;
          peak = score;
        }
      }
    if (peak == 0)
      return {};
    auto pigment = QColor::fromRgbF(selected.r / selected.count,
                                    selected.g / selected.count,
                                    selected.b / selected.count);
    auto tone = [&](double sat, double light) {
      return QColor::fromHsvF(std::max(0.f, pigment.hueF()),
                              pigment.saturationF() * sat, light)
          .name();
    };
    return {{"plasmaField",
             tone(.73, .068) + " " + tone(.95, .39) + " " + tone(.76, .83)},
            {"personaIdleColor", tone(.53, 1.)},
            {"accent", tone(.53, 1.)},
            {"plasmaTint", tone(.86, .16)}};
  }
  Q_INVOKABLE bool save(const QUrl &url, const QVariantMap &mood) {
    QSaveFile file(url.toLocalFile());
    auto bytes = QJsonDocument(QJsonObject::fromVariantMap(mood)).toJson();
    return file.open(QIODevice::WriteOnly) &&
           file.write(bytes) == bytes.size() && file.commit();
  }
  Q_INVOKABLE QVariantMap load(const QUrl &url) {
    QFile file(url.toLocalFile());
    if (!file.open(QIODevice::ReadOnly) || file.size() > 1024 * 1024)
      return {};
    auto doc = QJsonDocument::fromJson(file.readAll());
    if (!doc.isObject())
      return {};
    auto mood = defaults;
    static const QMap<QString, QString> options = {
        {"personaMaterial", "materials"},
        {"personaMechanism", "mechanisms"},
        {"personaAxis", "axes"},
        {"personaEnvironment", "places"},
        {"personaAtmosphere", "layers"},
        {"personaNucleus", "nuclei"},
        {"personaVoice", "voices"},
        {"personaTemperament", "personalities"}};
    const auto tokens = doc.object();
    for (auto i = tokens.begin(); i != tokens.end(); ++i) {
      auto k = i.key();
      auto s = i.value().toString();
      if (!defaults.contains(k) || !i.value().isString() || s.size() > 2000)
        return {};
      if (k == "plasmaField" &&
          !QRegularExpression("^#[0-9a-fA-F]{6}(?:\\s+#[0-9a-fA-F]{6}){2}$")
               .match(s)
               .hasMatch())
        return {};
      if (k == "plasmaTint" && s.startsWith("#") &&
          !QColor::fromString(s).isValid())
        return {};
      if (options.contains(k) && !studio[options[k]].toStringList().contains(s))
        return {};
      if ((k == "personaDaylight" || k == "personaRituals" ||
           k == "personaAutonomy") &&
          s != "on" && s != "off")
        return {};
      bool numeric = false;
      defaults[k].toString().toDouble(&numeric);
      if (numeric &&
          (k.startsWith("persona") ||
           QStringList{"plasmaOpacity", "plasmaRim", "plasmaEdgeLine",
                       "plasmaRimWidth"}
               .contains(k) ||
           k == "motionScale" || k == "fontScale" || k == "filmGrain")) {
        bool ok = false;
        double x = s.toDouble(&ok);
        if (!ok || !std::isfinite(x) || x < 0 ||
            x > (k == "personaSignature" ? 9999 : 10) ||
            (k == "personaSignature" && std::floor(x) != x) ||
            (k == "personaOrbitCount" &&
             (x < 1 || x > 3 || std::floor(x) != x)) ||
            (k == "personaSpacing" && (x < .8 || x > 1.65)) ||
            (k == "personaThickness" && (x < .5 || x > 1.2)) ||
            (k == "personaCoreScale" && (x < .45 || x > 1.55)) ||
            (k == "personaRotationRate" && !validRotationRate(x)) ||
            (k == "personaOrbitDepth" && x > 1) ||
            (k == "personaCompactness" && (x < .4 || x > 1)) ||
            (k == "personaWorkPeriod" && (x < 1 || x > 8)) ||
            (k == "personaTrail" && x > 2) ||
            (k == "personaTrailLength" && (x < .5 || x > 7)) ||
            (k == "personaExpression" && x > 1.25) ||
            (k == "personaDensity" && x > 2) ||
            (k == "personaDetail" && x > 1.5) ||
            (k == "personaRelief" && x > 2) ||
            (k == "personaResonance" && x > 1) ||
            (k.endsWith("Size") && x < .1) ||
            ((k == "personaPlasma" || k == "personaPearlescence" ||
              k == "plasmaOpacity") &&
             x > 1))
          return {};
      }
      if (k == "personaRenderStyle" &&
          !QStringList{"glow", "metal", "flat", "cartoon"}.contains(s))
        return {};
      if ((k.startsWith("persona") && k.endsWith("Color")) ||
          QStringList{"panel", "text", "bg", "surface", "border", "accent",
                      "textMuted"}
              .contains(k))
        if (!QColor::fromString(s).isValid())
          return {};
      if (k == "motionDurationSlow" &&
          !QRegularExpression("^[0-9]{1,5}ms$").match(s).hasMatch())
        return {};
      mood[k] = s;
    }
    return mood;
  }
  // Optional, local-only newline-delimited events. Never interpret commands,
  // paths, or rich text from the producer.
  void consume(const QByteArray &chunk) {
    for (char ch : chunk) {
      if (ch == '\n') {
        const auto event = QJsonDocument::fromJson(pending);
        if (!discard && event.isObject())
          emit received(event.object().toVariantMap());
        discard = false;
        pending.clear();
      } else if (pending.size() >= 8192)
        discard = true;
      else
        pending += ch;
    }
  }
  void listen() {
#ifdef Q_OS_UNIX
    auto reader =
        new QSocketNotifier(STDIN_FILENO, QSocketNotifier::Read, this);
    connect(reader, &QSocketNotifier::activated, this, [this, reader] {
      char buffer[4096];
      const auto n = read(STDIN_FILENO, buffer, sizeof buffer);
      if (n <= 0)
        reader->setEnabled(false);
      else
        consume(QByteArray(buffer, n));
    });
#endif
  }
signals:
  void received(QVariantMap event);
};
