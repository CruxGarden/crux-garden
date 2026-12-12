#pragma once
#include "host.h"
#include <QProcess>
#include <QQuickWindow>
#include <QTemporaryDir>

// Capture only the native view. A fixed clock makes every run reproducible.
inline bool captureMovie(QQuickWindow *window, const QString &path, bool demo,
                         Soundscape &audio) {
  constexpr int fps = 60;
  const auto size = window->grabWindow().size();
  QTemporaryDir temp;
  const auto clip = demo ? temp.filePath("scene.mp4") : path;
  QFile pcm(temp.filePath("pad.pcm"));
  if (demo && (!temp.isValid() || !pcm.open(QIODevice::WriteOnly)))
    return false;
  QString previous;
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
       "-an",          "-c:v",
       "libx264",      "-preset",
       "veryfast",     "-crf",
       "16",           "-pix_fmt",
       "yuv420p",      "-movflags",
       "+faststart",   clip});
  if (!ffmpeg.waitForStarted())
    return false;
  for (int i = 0; i < fps * (demo ? 24 : 32); ++i) {
    if (i &&
        !QMetaObject::invokeMethod(window, "tick", Q_ARG(QVariant, 1.0 / fps)))
      return false;
    if (demo) {
      auto state = window->property("mode").toString();
      if (state != previous)
        audio.chord(state, "warm", true, true);
      previous = state;
      auto samples = audio.render(48000 / fps);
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
  if (!demo)
    return true;
  pcm.close();
  return QProcess::execute(qEnvironmentVariable("FFMPEG", "ffmpeg"),
                           {"-loglevel",
                            "error",
                            "-y",
                            "-i",
                            clip,
                            "-f",
                            "s16le",
                            "-ar",
                            "48000",
                            "-ac",
                            "1",
                            "-i",
                            pcm.fileName(),
                            "-c:v",
                            "copy",
                            "-af",
                            "afade=t=out:st=22:d=2",
                            "-c:a",
                            "aac",
                            "-movflags",
                            "+faststart",
                            path}) == 0;
}
