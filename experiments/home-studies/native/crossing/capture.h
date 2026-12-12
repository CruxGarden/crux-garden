#pragma once
#include "host.h"
#include <QProcess>
#include <QQuickWindow>
#include <QTemporaryDir>

// Capture only the native view. A fixed clock makes every run reproducible.
inline bool captureMovie(QQuickWindow *window, const QString &path, bool demo,
                         bool states, Soundscape &audio, bool ambient,
                         bool fast) {
  // Render the high-speed study at four subframes per presentation frame.
  // A weighted half-frame exposure softens fast edges without retiming audio.
  const int fps = fast ? 240 : 60;
  const QString exposure =
      fast ? "tmix=frames=3:weights='1 2 1',framestep=4" : "null";
  const auto size = window->grabWindow().size();
  QTemporaryDir temp;
  const bool effects = demo && !window->property("muted").toBool();
  const auto clip = effects ? temp.filePath("scene.mp4") : path;
  QFile pcm(temp.filePath("pad.pcm"));
  if (effects && (!temp.isValid() || !pcm.open(QIODevice::WriteOnly)))
    return false;
  QString previous;
  int lastVoice = -1;
  QProcess ffmpeg;
  ffmpeg.setProcessChannelMode(QProcess::ForwardedErrorChannel);
  ffmpeg.start(
      qEnvironmentVariable("FFMPEG", "ffmpeg"),
      {"-hide_banner", "-loglevel",
       "error",        "-y",
       "-f",           "rawvideo",
       "-pix_fmt",     "rgba",
       "-s",           QString("%1x%2").arg(size.width()).arg(size.height()),
       "-framerate",   QString::number(fps),
       "-i",           "pipe:0",
       "-vf",          exposure,
       "-an",          "-c:v",
       "libx264",      "-preset",
       "veryfast",     "-crf",
       "16",           "-pix_fmt",
       "yuv420p",      "-movflags",
       "+faststart",   clip});
  if (!ffmpeg.waitForStarted())
    return false;
  const bool guide=qEnvironmentVariableIsSet("GUIDES");
  for (int j=0;j<4*fps;++j)
    if(!QMetaObject::invokeMethod(window,"tick",Q_ARG(QVariant,1./fps)))return false;
  const int duration=8;
  for (int i = 0; i < fps * duration; ++i) {
    if (i &&
        !QMetaObject::invokeMethod(window, "tick", Q_ARG(QVariant, (guide?2.0:1.0) / fps)))
      return false;
    if (effects) {
      auto state = window->property("mode").toString();
      int voice = window->property("timbre").toInt();
      if (state != previous || voice != lastVoice) {
        qInfo() << "Cue frame" << i << state;
        audio.score(voice, state, "warm", false, state != "idle", 0, .5);
        lastVoice = voice;
      }
      previous = state;
      auto samples = audio.stereo(48000 / fps);
      QMetaObject::invokeMethod(window, "discharge");
      if (pcm.write(reinterpret_cast<const char *>(samples.constData()),
                    samples.size() * 2) != samples.size() * 2)
        return false;
    }
    auto frame = window->grabWindow().convertToFormat(QImage::Format_RGBA8888);
    if (frame.size() != size ||
        ffmpeg.write(reinterpret_cast<const char *>(frame.constBits()),
                     frame.sizeInBytes()) != frame.sizeInBytes())
      return false;
    while (ffmpeg.bytesToWrite() > 2 * frame.sizeInBytes())
      if (!ffmpeg.waitForBytesWritten())
        return false;
  }
  ffmpeg.closeWriteChannel();
  if (!ffmpeg.waitForFinished() ||
      ffmpeg.exitStatus() != QProcess::NormalExit || ffmpeg.exitCode() != 0)
    return false;
  if (!effects)
    return true;
  pcm.close();
  // Small early reflections give the glass notes a tail on phone speakers.
  QString mix = QString("afade=t=out:st=%1:d=2").arg(duration - 2);
  if (states && lastVoice == 0)
    mix = "aecho=0.85:0.9:83|149|241:0.18|0.11|0.06,volume=2.5,"
          "atrim=duration=" +
          QString::number(duration) + "," + mix;
  if (lastVoice)
    mix = "afade=t=in:d=0.35," + mix +
          ",loudnorm=I=-21:LRA=10:TP=-2,aresample=48000";
  return QProcess::execute(
             qEnvironmentVariable("FFMPEG", "ffmpeg"),
             {"-loglevel", "error",     "-y",           "-i",    clip,
              "-f",        "s16le",     "-ar",          "48000", "-ac",
              "2",         "-i",        pcm.fileName(), "-c:v",  "copy",
              "-af",       mix,         "-c:a",         "aac",   "-b:a",
              "192k",      "-movflags", "+faststart",   path}) == 0;
}

// Uninterrupted listening studies, with no synthetic conversation or device
// I/O.
inline bool studies(const QVariantMap &catalog, Soundscape &audio) {
  if (!QDir().mkpath("evidence/listening"))
    return false;
  const auto names = catalog["studio"].toMap()["voices"].toStringList();
  for (int i = 0; i < names.size(); ++i) {
    audio.stop();
    audio.score(i, "idle", "warm", true, false, 0, .5);
    const int duration = names[i] == "Understory" ? 96
                         : names[i] == "Canopy"   ? 120
                                                  : 75;
    QProcess encoder;
    encoder.setProcessChannelMode(QProcess::ForwardedErrorChannel);
    encoder.start(qEnvironmentVariable("FFMPEG", "ffmpeg"),
                  {"-v",
                   "error",
                   "-y",
                   "-f",
                   "s16le",
                   "-ar",
                   "48000",
                   "-ac",
                   "2",
                   "-i",
                   "pipe:0",
                   "-af",
                   QString("afade=t=in:d=0.45,afade=t=out:st=%1:d=5,loudnorm=I="
                           "-21:LRA=10:TP=-2,aresample=48000")
                       .arg(duration - 5),
                   "-c:a",
                   "aac",
                   "-b:a",
                   "192k",
                   "-metadata",
                   "title=Gyro · " + names[i],
                   "-movflags",
                   "+faststart",
                   "evidence/listening/" + names[i] + ".m4a"});
    if (!encoder.waitForStarted())
      return false;
    for (int frame = 0; frame < duration * 60; frame++) {
      double a = frame * (6.28318530718 / 1920.);
      audio.orbit(a, -a, a);
      const auto samples = audio.stereo(800);
      if (encoder.write(reinterpret_cast<const char *>(samples.constData()),
                        3200) != 3200)
        return false;
      if (encoder.bytesToWrite() > 384000 && !encoder.waitForBytesWritten())
        return false;
    }
    encoder.closeWriteChannel();
    if (!encoder.waitForFinished() ||
        encoder.exitStatus() != QProcess::NormalExit || encoder.exitCode())
      return false;
    qInfo() << "Rendered" << names[i];
  }
  return names.size() == 8;
}
