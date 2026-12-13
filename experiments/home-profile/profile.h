#pragma once
#include <ctime>
#include <vector>

// Included only in disposable copies. Observe the running scene without
// grabbing pixels or forcing updates. QSG_RENDER_LOOP=basic keeps one thread.
static int profileHome(QQuickWindow *window, const QStringList &args) {
    const int width = args.contains("--uhd") ? 3840 : 1920;
    const QSize target(width, width * 9 / 16);
    if (QGuiApplication::platformName() == "xcb")
        window->setFlags(Qt::BypassWindowManagerHint | Qt::FramelessWindowHint);
    else
        window->setFlags(Qt::WindowDoesNotAcceptFocus | Qt::FramelessWindowHint);
    window->resize(target / window->devicePixelRatio());

    QElapsedTimer elapsed;
    std::vector<double> frames;
    std::clock_t cpu = 0;
    double previous = 0;
    bool started = false;
    QObject lifetime;
    QObject::connect(window, &QQuickWindow::afterRendering, &lifetime, [&] {
        if (!elapsed.isValid()) {
            const auto gl = QOpenGLContext::currentContext();
            if (!gl) qFatal("Expected an OpenGL context");
            std::fprintf(stderr, "Renderer %s\n", gl->functions()->glGetString(GL_RENDERER));
            elapsed.start();
        }
        const double now = elapsed.nsecsElapsed() / 1.e6;
        if (!started) {
            if (now >= 1500) {
                started = true;
                cpu = std::clock();
                elapsed.restart();
            }
            return;
        }
        frames.push_back(now - previous);
        previous = now;
        if (now < 12000) return;
        const auto used = std::clock() - cpu;
        if (window->size() * window->devicePixelRatio() != target ||
            !window->property("rendering").toBool() ||
            !window->property("issue").toString().isEmpty()) {
            std::fprintf(stderr, "Check framebuffer dimensions and Plasma support\n");
            QCoreApplication::exit(10);
            return;
        }
        std::sort(frames.begin(), frames.end());
        std::fprintf(stderr, "%dx%d frames=%zu fps=%.2f cpu_core_pct=%.2f frame_ms_p50=%.3f frame_ms_p95=%.3f\n",
                     width, target.height(), frames.size(), 1000 * frames.size() / now,
                     100000. * used / CLOCKS_PER_SEC / now,
                     frames[frames.size()/2], frames[frames.size()*95/100]);
        QCoreApplication::exit(0);
    }, Qt::DirectConnection);
    QTimer::singleShot(26000, &lifetime, [] { QCoreApplication::exit(11); });
    return QCoreApplication::exec();
}
