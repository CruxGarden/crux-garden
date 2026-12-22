#include <QtGlobal>
#include "../navigation/LinuxGamepad.h"
int main() {
#ifdef Q_OS_LINUX
    HomePad::Input pad;
    if (pad.key(EV_KEY,BTN_SOUTH,1)!=Qt::Key_Return || pad.key(EV_KEY,BTN_EAST,1)!=Qt::Key_Escape ||
        pad.key(EV_KEY,BTN_MODE,1)!=Qt::Key_HomePage || pad.key(EV_KEY,BTN_START,1)!=Qt::Key_HomePage) return 1;
    if (pad.key(EV_KEY,BTN_SOUTH,0) || pad.key(EV_KEY,BTN_SOUTH,2) || pad.key(EV_KEY,KEY_A,1)) return 2;
    if (pad.key(EV_ABS,ABS_HAT0Y,-1)!=Qt::Key_Up || pad.key(EV_ABS,ABS_HAT0Y,-1) ||
        pad.key(EV_ABS,ABS_HAT0Y,0) || pad.key(EV_ABS,ABS_HAT0X,1)!=Qt::Key_Right) return 3;
    if (pad.key(EV_SYN,SYN_DROPPED,0) || pad.key(EV_KEY,BTN_EAST,1) ||
        pad.key(EV_SYN,SYN_REPORT,0) || pad.key(EV_KEY,BTN_DPAD_LEFT,1)!=Qt::Key_Left) return 4;
#endif
    return 0;
}
