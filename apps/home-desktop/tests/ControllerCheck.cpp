#include <QtGlobal>
#include "../navigation/LinuxGamepad.h"
int main(int argc,char **argv) {
#ifdef Q_OS_LINUX
    qputenv("QT_QPA_PLATFORM","offscreen");
    QGuiApplication app(argc,argv);
    HomePad::Input pad;
    if (pad.key(EV_KEY,BTN_SOUTH,1)!=Qt::Key_Return || pad.key(EV_KEY,BTN_EAST,1)!=Qt::Key_Escape ||
        pad.key(EV_KEY,BTN_MODE,1)!=Qt::Key_HomePage || pad.key(EV_KEY,BTN_START,1)!=Qt::Key_HomePage) return 1;
    if (pad.key(EV_KEY,BTN_SOUTH,0) || pad.key(EV_KEY,BTN_SOUTH,2) || pad.key(EV_KEY,KEY_A,1)) return 2;
    if (pad.key(EV_ABS,ABS_HAT0Y,-1)!=Qt::Key_Up || pad.key(EV_ABS,ABS_HAT0Y,-1) ||
        pad.key(EV_ABS,ABS_HAT0Y,0) || pad.key(EV_ABS,ABS_HAT0X,1)!=Qt::Key_Right) return 3;
    if (pad.key(EV_SYN,SYN_DROPPED,0) || pad.key(EV_KEY,BTN_EAST,1) ||
        pad.key(EV_SYN,SYN_REPORT,0) || pad.key(EV_KEY,BTN_DPAD_LEFT,1)!=Qt::Key_Left) return 4;
    input_absinfo axis{};
    axis.minimum=-32768; axis.maximum=32767;
    pad.stick.configure(axis,axis);
    const auto tilt=[&](int x,int y) {
        pad.key(EV_ABS,ABS_X,x);
        pad.key(EV_ABS,ABS_Y,y);
        return pad.key(EV_SYN,SYN_REPORT,0);
    };
    if (tilt(400,2000) || tilt(14000,0) || tilt(23000,-30000)!=Qt::Key_Up ||
        tilt(32000,0) || tilt(12000,0) || tilt(26000,0) || tilt(0,0) ||
        tilt(-32000,0)!=Qt::Key_Left) return 5;
    axis.minimum=0; axis.maximum=255; axis.value=255;
    pad.stick.configure(axis,axis);
    if (tilt(255,127) || tilt(127,127) || tilt(255,127)!=Qt::Key_Right ||
        tilt(127,127) || tilt(127,255)!=Qt::Key_Down) return 6;
    // The stick was held down before input overflowed. Its release was
    // lost. The next horizontal tilt produces only an X event.
    int held=255,hat=0;
    HomePad::Input recovered([&](int code) {
        input_absinfo info{};
        info.maximum=255;
        info.value=code==ABS_X ? 127 : code==ABS_Y ? held : code==ABS_HAT0X ? hat : 0;
        return info;
    });
    held=127; hat=1;
    if (recovered.key(EV_SYN,SYN_DROPPED,0) || recovered.key(EV_ABS,ABS_Y,127) ||
        recovered.key(EV_KEY,BTN_MODE,1) || recovered.key(EV_SYN,SYN_REPORT,0) ||
        recovered.key(EV_ABS,ABS_HAT0X,1) || recovered.key(EV_ABS,ABS_X,255) ||
        recovered.key(EV_SYN,SYN_REPORT,0)!=Qt::Key_Right) return 9;
    // An already held direction is never a fresh navigation command.
    held=255;
    if (recovered.key(EV_SYN,SYN_DROPPED,0) || recovered.key(EV_SYN,SYN_REPORT,0) ||
        recovered.key(EV_SYN,SYN_REPORT,0) || recovered.key(EV_ABS,ABS_Y,127) ||
        recovered.key(EV_SYN,SYN_REPORT,0) || recovered.key(EV_ABS,ABS_Y,0) ||
        recovered.key(EV_SYN,SYN_REPORT,0)!=Qt::Key_Up) return 10;
    struct Window : QWindow {
        QList<int> events;
        void keyPressEvent(QKeyEvent *e) override { events.append(e->key()); }
        void keyReleaseEvent(QKeyEvent *e) override { events.append(-e->key()); }
    } home,other;
    home.show();
    other.show();
    other.requestActivate();
    QCoreApplication::processEvents();
    input_event start{};
    start.type=EV_KEY; start.code=BTN_START; start.value=1;
    pad.dispatch(&home,start);
    if (!home.events.isEmpty() || !other.events.isEmpty() || !other.isActive()) return 7;
    // Only a fresh Guide press can request Home while another client
    // has focus. Nothing is synthesized into the game or a text control.
    QList<bool> requests;
    const auto guide=[&](bool active){requests.append(active);return true;};
    auto event=start;
    for (int code:{BTN_START,BTN_DPAD_UP,BTN_SOUTH,KEY_A,BTN_MODE}) {
        event.code=code;
        for (int value:{1,2,0}) {
            event.value=value;
            pad.dispatch(&home,event,guide);
        }
    }
    if (requests!=QList<bool>{false} || !home.events.isEmpty() || !other.events.isEmpty()) return 11;
    home.requestActivate();
    QCoreApplication::processEvents();
    event.value=1;
    pad.dispatch(&home,event,guide);
    if (requests!=QList<bool>{false,true} || !home.events.isEmpty()) return 12;
    pad.dispatch(&home,start);
    start.value=2;
    pad.dispatch(&home,start);
    start.value=0;
    pad.dispatch(&home,start);
    if (home.events!=QList<int>{Qt::Key_HomePage,-Qt::Key_HomePage}) return 8;
#else
    Q_UNUSED(argc)
    Q_UNUSED(argv)
#endif
    return 0;
}
