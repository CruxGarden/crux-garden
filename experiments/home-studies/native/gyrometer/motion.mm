#import <AppKit/AppKit.h>
bool reducedMotion() {
  return [[NSWorkspace sharedWorkspace] accessibilityDisplayShouldReduceMotion];
}
#import <Metal/Metal.h>
#include <QQuickWindow>
#include <QTimer>
#include <QCoreApplication>
#include <rhi/qrhi.h>
#include <rhi/qrhi_platform.h>
#include <atomic>
#include <time.h>
static double cpuMs(){
  struct timespec t;
  clock_gettime(CLOCK_PROCESS_CPUTIME_ID, &t);
  return t.tv_sec*1.e3+t.tv_nsec/1.e6;
}
struct Data {double t=0,cpu=0,gpu=0; int w=0,h=0;};
static Data records[5000];
static std::atomic<int> count(0);
#include <QChronoTimer>
#include <QElapsedTimer>
void measureGyro(QQuickWindow *w){
 const int fps=qEnvironmentVariableIntValue("FPS");
 const int side=qEnvironmentVariableIntValue("SIDE");
 const int duration=qEnvironmentVariableIntValue("DURATION");
 if (fps <= 0 || side <= 0 || duration <= 0)
    qFatal("Set positive FPS, SIDE (pixels) and DURATION (ms) for the Metal measurement.");
 auto driver=new QChronoTimer(w);
 driver->setTimerType(Qt::PreciseTimer);
 driver->setInterval(std::chrono::nanoseconds(1000000000/fps));
 QElapsedTimer last;
 last.start();
 QObject::connect(driver,&QChronoTimer::timeout,w,[w,last]() mutable {
    double dt=last.nsecsElapsed()/1e9;
    last.restart();
    QMetaObject::invokeMethod(w,"tick",Q_ARG(QVariant,dt));
 });
 driver->start();

 int logical=qRound(side/w->devicePixelRatio());
 w->resize(logical,logical);
 w->setTitle("Gyro • local frame test");
 QObject::connect(w,&QQuickWindow::afterRendering,w,[w]{
   if(w->rendererInterface()->graphicsApi()!=QSGRendererInterface::Metal || !w->swapChain())return;
   auto sc=w->swapChain();
   auto native=static_cast<const QRhiMetalCommandBufferNativeHandles *>(sc->currentFrameCommandBuffer()->nativeHandles());
   id<MTLCommandBuffer> cmd=(id<MTLCommandBuffer>)native->commandBuffer;
   int i=count++;
   if(i>=5000)return;
   auto s=sc->currentPixelSize();
   records[i]={clock_gettime_nsec_np(CLOCK_UPTIME_RAW)/1e6,cpuMs(),0,s.width(),s.height()};
   [cmd addCompletedHandler:^(id<MTLCommandBuffer> b){records[i].gpu=(b.GPUEndTime-b.GPUStartTime)*1000.;}];
 },Qt::DirectConnection);
 if(qEnvironmentVariableIsSet("TALK")){
    QTimer::singleShot(700,w,[w]{QMetaObject::invokeMethod(w,"receive",Q_ARG(QVariant,QVariantMap({{"state","speaking"},{"level",0.8}})));});
 }
 QTimer::singleShot(duration,w,[w]{
   qInfo()<<w->property("mode")<<w->property("systemStill")<<count.load();
   int n=qMin(count.load()-3,4999);
   for(int i=0;i<n;i++) printf("%.5f,%.5f,%.6f,%d,%d\n",records[i].t,records[i].cpu,records[i].gpu,records[i].w,records[i].h);
   QCoreApplication::quit();
 });
}
