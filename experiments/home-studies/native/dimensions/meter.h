#include <rhi/qrhi.h>
#include <QScreen>
#include <QChronoTimer>
#include <OpenGL/gl3.h>
#include <QElapsedTimer>
#include <QOpenGLContext>
#include <QOpenGLFunctions>
#include <mach/mach.h>
#include <time.h>
#include <atomic>
#include <IOKit/IOKitLib.h>
#include <CoreFoundation/CoreFoundation.h>

void preventNap();
inline void measure(QQuickWindow *w) {
    preventNap();
    if (int fps=qEnvironmentVariableIntValue("FPS")) {
        auto driver=new QChronoTimer(w);
        driver->setTimerType(Qt::PreciseTimer);
        driver->setInterval(std::chrono::nanoseconds(1000000000/fps));
        QObject::connect(driver,&QChronoTimer::timeout,w,[w](){
            static auto prev=clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
            auto now=clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
            double dt=std::min(0.05,double(now-prev)*1e-9);
            prev=now;
            QMetaObject::invokeMethod(w,"tick",Q_ARG(QVariant,dt));
        });
        driver->start();
    }
    static const bool timerGPU=qEnvironmentVariableIsSet("QUERY");
    static GLuint ids[16]={};
    static int cur=0;
    static GLuint64 ns=0;
    if(timerGPU) QObject::connect(w,&QQuickWindow::beforeRendering,w,[]{
        if(cur==0)glGenQueries(16,ids);
        int id=ids[cur%16];
        if(cur>=16) glGetQueryObjectui64v(id,GL_QUERY_RESULT,&ns);
        glBeginQuery(GL_TIME_ELAPSED,id);
    },Qt::DirectConnection);
    static QElapsedTimer t;
    static int phase=0;
    static double elapsed=0, shot=0, tick=0;
    static std::atomic<int> frames=0;
    static bool report=false;
    static const bool sync=qEnvironmentVariableIsSet("FINISH");
    static const int loops=qMax(1,qEnvironmentVariableIntValue("LOOPS"));
    static int stage=0;
    static double start=0;
    if(qEnvironmentVariableIsSet("WIDE"))w->resize(1440,900);
    qInfo()<<"screen"<<w->screen()->refreshRate()<<w->size()<<w->devicePixelRatio()<<sync;
    t.start();
    printf("wall,cpu,taskgpu,phase,elapsed,shot,glwait\n");
    QObject::connect(w,&QQuickWindow::beforeSynchronizing,w,[w]{
        elapsed=w->property("elapsed").toDouble();
        shot=w->property("shot").toDouble();
        phase=shot==0?0:shot==1?2:w->property("engaged").toBool()?1:3;
    },Qt::DirectConnection);
    QObject::connect(w,&QQuickWindow::afterRendering,w,[w]{
        if(timerGPU) {
            glEndQuery(GL_TIME_ELAPSED);
            cur++;
            if (cur==21)qInfo()<<"GPU timer error"<<glGetError()<<ns;
        }
        if(!report || frames==200 || frames==480 || frames==710){
            report=true;
            auto gl=QOpenGLContext::currentContext();
            int port[4];
            gl->functions()->glGetIntegerv(GL_VIEWPORT,port);
            qInfo()<<frames.load()<<w->swapChain()->currentPixelSize()<<"port"<<port[2]<<port[3]<<"timer"<<gl->hasExtension("GL_ARB_timer_query")<<gl->hasExtension("GL_EXT_timer_query");
        }
        double now=t.nsecsElapsed()/1e9;
        if(sync)QOpenGLContext::currentContext()->functions()->glFinish();
        tick=t.nsecsElapsed()/1e9-now;
    },Qt::DirectConnection);
    QObject::connect(w,&QQuickWindow::frameSwapped,w,[]{
        auto now=t.nsecsElapsed()/1e9;
        task_power_info_v2_data_t info={};
        mach_msg_type_number_t count=TASK_POWER_INFO_V2_COUNT;
        task_info(mach_task_self(),TASK_POWER_INFO_V2,(task_info_t)&info,&count);
        auto cpu=clock_gettime_nsec_np(CLOCK_PROCESS_CPUTIME_ID);
        printf("%.7f,%.7f,%llu,%d,%.6f,%.6f,%.7f\n",now,cpu/1e9,ns,phase,elapsed,shot,tick);
        ++frames;
    },Qt::DirectConnection);
    static auto acc=IOServiceGetMatchingService(kIOMainPortDefault,IOServiceMatching("IOAccelerator"));
    auto timer=new QTimer(w);
    QObject::connect(timer,&QTimer::timeout,w,[w]{
        double now=t.nsecsElapsed()/1e9;
        auto stats=(CFDictionaryRef)IORegistryEntryCreateCFProperty(acc,CFSTR("PerformanceStatistics"),kCFAllocatorDefault,0);
        if(stats){
            int util=-1;
            if(auto v=(CFNumberRef)CFDictionaryGetValue(stats,CFSTR("Device Utilization %")))CFNumberGetValue(v,kCFNumberIntType,&util);
            fprintf(stderr,"gpu %.5f %d\n",now,util);
            CFRelease(stats);
        }
        if(frames==0 && now>4){qWarning()<<"No swaps"<<w->isExposed();QCoreApplication::exit(4);return;}
        if((stage==0 && now>=3) || (stage>0 && now-start>=((stage%2)?15.3:5.5))){
           qInfo()<<"stage"<<stage<<frames<<w->isExposed()<<w->property("elapsed")<<w->property("shot")<<w->property("rendering")<<w->property("issue");
           if(stage==2*loops){QCoreApplication::quit();return;}
           QMetaObject::invokeMethod(w,(stage%2)?"leave":"enter");
           start=now;
           ++stage;
        }
        if (qEnvironmentVariableIsSet("PROBE") && now>7)QCoreApplication::quit();
    });
    timer->setTimerType(Qt::PreciseTimer);timer->start(100);
}
