#include <QEventLoop>
#include <QQuickItem>
#include <QQuickItemGrabResult>
static int exportLogo(QQuickWindow *window, const QStringList &args) {
  auto *plate = window->findChild<QQuickItem *>("plate");
  if (!plate)
    return 3;
  bool wide = args.contains("--wide"), film = args.contains("--film");
  int size = args.contains("--proof") ? 720
             : film                   ? (wide ? 720 : 1080)
             : wide                   ? 1440
                                      : 2400;
  QSize target(size * (wide ? 3 : 1), size);
  const double start = args.contains("--at")
                           ? args.value(args.indexOf("--at") + 1).toDouble()
                           : 0.;
  QFile sink;
  if (film && !sink.open(stdout, QIODevice::WriteOnly))
    return 4;
  QCoreApplication::processEvents();
  for (int i = -3; i < (film ? 720 : 1); i++) {
    const double t = start + std::max(0, i) / 30.;
    if (!QMetaObject::invokeMethod(window, "seek",
                                   Q_ARG(QVariant, QVariant(t))))
      return 5;
    auto grab = plate->grabToImage(target / window->devicePixelRatio());
    if (!grab)
      return 6;
    QEventLoop wait;
    QObject::connect(grab.data(), &QQuickItemGrabResult::ready, &wait,
                     &QEventLoop::quit);
    QTimer::singleShot(15000, &wait, &QEventLoop::quit);
    wait.exec();
    if (i < 0)
      continue;
    auto img = grab->image();
    if (img.size() != target) {
      qWarning() << "Unexpected resolution" << img.size();
      return 7;
    }
    if (!film)
      return img.save("mark.png") ? 0 : 8;
    auto frame = img.convertToFormat(QImage::Format_RGBA8888);
    if (sink.write((const char *)frame.bits(), frame.sizeInBytes()) !=
        frame.sizeInBytes())
      return 9;
  }
  return 0;
}
