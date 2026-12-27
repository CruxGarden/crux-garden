#pragma once
#include <algorithm>
#include <atomic>
#include <QEventLoop>
#include <QTimer>
#include <memory>
#include <QCoreApplication>
#include <QDateTime>
#include <QElapsedTimer>
#include <QMutex>
#include <QQuickWindow>

// Record actual window swaps on the render thread, outside screenshot capture.
class AtlasFrames {
    // A direct render-thread callback may still be completing when the
    // GUI destroys the listener. Keep the sample storage alive through it.
    struct Samples {
        QElapsedTimer clock;
        QMutex mutex;
        QVector<double> swaps;
    };
    std::shared_ptr<Samples> data=std::make_shared<Samples>();
    // Qt can throttle an inactive window. Record any loss of focus across
    // the whole interval, even if the window is active again at report time.
    QQuickWindow *window;
    bool activeThroughout;
    QObject listener;
public:
    explicit AtlasFrames(QQuickWindow *window):window(window),activeThroughout(window->isActive()) {
        QObject::connect(window,&QWindow::activeChanged,&listener,[this] {
            if (!this->window->isActive()) activeThroughout=false;
        });
        data->clock.start();
        QObject::connect(window,&QQuickWindow::frameSwapped,&listener,[samples=data]{
            QMutexLocker guard(&samples->mutex);
            samples->swaps.push_back(samples->clock.nsecsElapsed()/1.e6);
        },Qt::DirectConnection);
    }
    // The GUI observes the requested content after animation. Count the
    // next synchronized swap, excluding a frame already in flight.
    template<class Trigger, class Ready>
    double timeToSwap(Trigger trigger, Ready ready) {
        QEventLoop loop;
        struct Probe {
            std::atomic<int> stage{0};
            std::atomic<qint64> swap{0};
            QElapsedTimer time;
        };
        const auto probe=std::make_shared<Probe>();
        QObject::connect(window,&QQuickWindow::afterAnimating,&loop,[&] {
            if (!probe->stage.load() && ready(probe->time.nsecsElapsed()/1.e6))
                probe->stage=1;
        });
        QObject::connect(window,&QQuickWindow::afterSynchronizing,&loop,[probe] {
            if (probe->stage.load()==1) probe->stage=2;
        },Qt::DirectConnection);
        QObject::connect(window,&QQuickWindow::frameSwapped,&loop,[probe] {
            if (probe->stage.load()==2) {
                probe->swap=probe->time.nsecsElapsed();
                probe->stage=3;
            }
        },Qt::DirectConnection);
        QObject::connect(window,&QQuickWindow::frameSwapped,&loop,[&] {
            if (probe->stage.load()==3) loop.quit();
        },Qt::QueuedConnection);
        QTimer::singleShot(5000,&loop,&QEventLoop::quit);
        probe->time.start();
        trigger();
        loop.exec();
        return probe->swap.load()/1.e6;
    }
    void reset() {
        activeThroughout=window->isActive();
        QMutexLocker guard(&data->mutex);
        data->swaps.clear();
    }
    bool report(const char *label) {
        QVector<double> swaps;
        {
            QMutexLocker guard(&data->mutex);
            swaps=data->swaps;
        }
        if (swaps.size()<2) return false;
        QVector<double> gaps;
        for (int i=1;i<swaps.size();++i) gaps.push_back(swaps[i]-swaps[i-1]);
        // Correlate pauses with owner traces without logging on the render thread.
        if (QCoreApplication::arguments().contains("--atlas-trace-frames")) {
            const auto origin=QDateTime::currentMSecsSinceEpoch()-data->clock.elapsed();
            qInfo()<<"Atlas sample UTC ms"<<origin+qRound64(swaps.first())<<origin+qRound64(swaps.last());
            for (int i=0;i<gaps.size();++i)
                if (gaps[i]>1000./60)
                    qInfo()<<"Atlas gap UTC ms"<<origin+qRound64(swaps[i])<<gaps[i];
        }
        std::sort(gaps.begin(),gaps.end());
        qInfo()<<label<<"FPS"<<gaps.size()*1000./(swaps.last()-swaps.first())
               <<"median"<<gaps[gaps.size()/2]<<"p95"<<gaps[int(.95*gaps.size())]<<"p99"<<gaps[int(.99*gaps.size())]
               <<"max"<<gaps.last()<<"over 16.67"
               <<std::count_if(gaps.begin(),gaps.end(),[](double x){return x>1000./60;})<<"of"<<gaps.size()
               <<"active throughout"<<activeThroughout;
        return true;
    }
};
