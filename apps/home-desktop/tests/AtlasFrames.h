#pragma once
#include <algorithm>
#include <memory>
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
    QObject listener;
public:
    explicit AtlasFrames(QQuickWindow *window) {
        data->clock.start();
        QObject::connect(window,&QQuickWindow::frameSwapped,&listener,[samples=data]{
            QMutexLocker guard(&samples->mutex);
            samples->swaps.push_back(samples->clock.nsecsElapsed()/1.e6);
        },Qt::DirectConnection);
    }
    void reset() { QMutexLocker guard(&data->mutex); data->swaps.clear(); }
    bool report(const char *label) {
        QVector<double> swaps;
        {
            QMutexLocker guard(&data->mutex);
            swaps=data->swaps;
        }
        if (swaps.size()<2) return false;
        QVector<double> gaps;
        for (int i=1;i<swaps.size();++i) gaps.push_back(swaps[i]-swaps[i-1]);
        std::sort(gaps.begin(),gaps.end());
        qInfo()<<label<<"FPS"<<gaps.size()*1000./(swaps.last()-swaps.first())
               <<"median"<<gaps[gaps.size()/2]<<"p95"<<gaps[int(.95*gaps.size())]<<"p99"<<gaps[int(.99*gaps.size())]
               <<"max"<<gaps.last()<<"over 16.67"
               <<std::count_if(gaps.begin(),gaps.end(),[](double x){return x>1000./60;})<<"of"<<gaps.size();
        return true;
    }
};
