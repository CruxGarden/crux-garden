#pragma once
// Device Home only. Use already accessible gamepads, never grab input or
// require a privileged helper. Ignore inactive windows and repeat events.
#ifdef Q_OS_LINUX
#include <QCoreApplication>
#include <QGuiApplication>
#include <QDir>
#include <QKeyEvent>
#include <QSet>
#include <QSocketNotifier>
#include <QTimer>
#include <QWindow>
#include <linux/input.h>
#include <fcntl.h>
#include <unistd.h>

namespace HomePad {
struct Input {
    int horizontal=0, vertical=0;
    bool dropped=false;
    int key(int type, int code, int value) {
        if (type==EV_SYN && code==SYN_DROPPED) { dropped=true; horizontal=vertical=0; }
        if (type==EV_SYN && code==SYN_REPORT) dropped=false;
        if (dropped) return 0;
        if (type==EV_ABS && (code==ABS_HAT0X || code==ABS_HAT0Y)) {
            int &axis=code==ABS_HAT0X ? horizontal : vertical;
            if (axis==value || value< -1 || value>1) return 0;
            axis=value;
            if (!value) return 0;
            if (code==ABS_HAT0X) return value<0 ? Qt::Key_Left : Qt::Key_Right;
            return value<0 ? Qt::Key_Up : Qt::Key_Down;
        }
        if (type!=EV_KEY || value!=1) return 0;
        switch (code) {
        case BTN_DPAD_UP: return Qt::Key_Up;
        case BTN_DPAD_DOWN: return Qt::Key_Down;
        case BTN_DPAD_LEFT: return Qt::Key_Left;
        case BTN_DPAD_RIGHT: return Qt::Key_Right;
        case BTN_SOUTH: return Qt::Key_Return;
        case BTN_EAST: return Qt::Key_Escape;
        case BTN_MODE: case BTN_START: return Qt::Key_HomePage;
        default: return 0;
        }
    }
};

class Reader final : public QObject {
    QWindow *window;
    QSet<QString> paths;
    static bool gamepad(int fd) {
        unsigned char bits[KEY_MAX/8+1]={};
        return ioctl(fd,EVIOCGBIT(EV_KEY,sizeof(bits)),bits)>0 &&
            (bits[BTN_GAMEPAD/8] & (1<<(BTN_GAMEPAD%8))) &&
            !(bits[KEY_A/8] & (1<<(KEY_A%8)));
    }
    void scan() {
        if (!window->isActive()) return;
        const QDir dir("/dev/input");
        for (const auto &sub:{"by-id","by-path"}) {
            const QDir devices(dir.filePath(sub));
            for (const auto &name:devices.entryList({"*-event-joystick"},QDir::Files|QDir::System)) {
                const QString path=QFileInfo(devices.filePath(name)).canonicalFilePath();
                if (paths.size()>=8 || paths.contains(path) ||
                    !path.startsWith("/dev/input/event") || path.lastIndexOf('/')!=10) continue;
                const int fd=::open(QFile::encodeName(path).constData(),O_RDONLY|O_CLOEXEC|O_NONBLOCK|O_NOFOLLOW);
                if (fd<0) continue;
                if (!gamepad(fd)) { ::close(fd); continue; }
                paths.insert(path);
                auto *watch=new QSocketNotifier(fd,QSocketNotifier::Read,this);
                connect(watch,&QObject::destroyed,[fd]{::close(fd);});
                connect(watch,&QSocketNotifier::activated,this,[this,fd,path,watch,state=Input{}]() mutable {
                    input_event events[32];
                    const auto count=::read(fd,events,sizeof(events));
                    if (count<0 && (errno==EAGAIN || errno==EINTR)) return;
                    if (count<=0 || count%sizeof(input_event)) {
                        watch->setEnabled(false);
                        paths.remove(path);
                        watch->deleteLater();
                        return;
                    }
                    for (size_t i=0;i<size_t(count)/sizeof(input_event);++i) {
                        const auto &e=events[i];
                        const int code=state.key(e.type,e.code,e.value);
                        if (!code || !window->isActive() || QGuiApplication::focusWindow()!=window) continue;
                        for (auto type:{QEvent::KeyPress,QEvent::KeyRelease}) {
                            QKeyEvent key(type,code,Qt::NoModifier);
                            QCoreApplication::sendEvent(window,&key);
                        }
                    }
                });
            }
        }
    }
public:
    explicit Reader(QWindow *target) : QObject(target),window(target) {
        auto *timer=new QTimer(this);
        connect(timer,&QTimer::timeout,this,[this]{scan();});
        connect(window,&QWindow::activeChanged,this,[this]{scan();});
        timer->start(3000);
        scan();
    }
};
} // namespace HomePad
#endif
