#pragma once
// Device Home only. Use already accessible gamepads, never grab input or
// require a privileged helper. Only Guide can request Home from a running client.
#ifdef Q_OS_LINUX
#include <QCoreApplication>
#include <QGuiApplication>
#include <QDir>
#include <QFile>
#include <QKeyEvent>
#include <QMap>
#include <QRegularExpression>
#include <QSet>
#include <QSocketNotifier>
#include <QTimer>
#include <QWindow>
#include <linux/input.h>
#include <linux/major.h>
#include <sys/stat.h>
#include <sys/sysmacros.h>
#include <cmath>
#include <fcntl.h>
#include <functional>
#include <utility>
#include <unistd.h>

namespace HomePad {
enum class Source { Dpad, Stick, Face, Start, Guide, Shoulder };

// Use the ranges reported by this device, including unsigned HID axes.
// Wait for a centered stick before accepting a new press. A diagonal issues
// only its dominant direction, after both axes in a report have arrived.
struct Stick {
    struct Axis {
        int minimum=0, maximum=0;
        double position=0;
        void update(int value) {
            if (maximum>minimum)
                position=2.0*(double(value)-minimum)/(double(maximum)-minimum)-1.0;
        }
        void configure(const input_absinfo &axis) {
            minimum=axis.minimum;
            maximum=axis.maximum;
            update(axis.value);
        }
    } x,y;
    bool armed=false;
    bool centered() const { return std::abs(x.position)<0.30 && std::abs(y.position)<0.30; }
    void configure(const input_absinfo &a,const input_absinfo &b) {
        x.configure(a); y.configure(b);
        armed=centered();
    }
    int report() {
        if (centered()) { armed=true; return 0; }
        if (!armed || (std::abs(x.position)<0.65 && std::abs(y.position)<0.65)) return 0;
        armed=false;
        if (std::abs(x.position)>std::abs(y.position))
            return x.position<0 ? Qt::Key_Left : Qt::Key_Right;
        return y.position<0 ? Qt::Key_Up : Qt::Key_Down;
    }
};
struct Input {
    using ReadAxis=std::function<input_absinfo(int)>;
    ReadAxis readAxis;
    Stick stick;
    int horizontal=0, vertical=0;
    bool dropped=false;

    explicit Input(ReadAxis read={}) : readAxis(std::move(read)) { synchronize(); }
    // evdev reports changes only. After an overrun a missed release can
    // otherwise leave a stale axis blocking travel in the other direction.
    void synchronize() {
        stick={};
        horizontal=vertical=0;
        if (!readAxis) return;
        const auto x=readAxis(ABS_X),y=readAxis(ABS_Y);
        if (x.maximum>x.minimum && y.maximum>y.minimum) stick.configure(x,y);
        horizontal=readAxis(ABS_HAT0X).value;
        vertical=readAxis(ABS_HAT0Y).value;
    }
    int key(int type, int code, int value) {
        if (type==EV_SYN && code==SYN_DROPPED) { dropped=true; horizontal=vertical=0; }
        if (type==EV_SYN && code==SYN_REPORT) {
            if (dropped) { dropped=false; synchronize(); return 0; }
            return stick.report();
        }
        if (dropped) return 0;
        if (type==EV_ABS && code==ABS_X) stick.x.update(value);
        if (type==EV_ABS && code==ABS_Y) stick.y.update(value);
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
        case BTN_TL: return Qt::Key_PageUp;
        case BTN_TR: return Qt::Key_PageDown;
        case BTN_MODE: case BTN_START: return Qt::Key_HomePage;
        default: return 0;
        }
    }
    using Guide = std::function<bool(bool)>;
    using Test = std::function<bool(quint64,int,Source)>;
    // Called only for a mapped press. Hats and directional buttons are both D-pad input.
    static Source source(const input_event &event) {
        if (event.type==EV_SYN) return Source::Stick;
        if (event.type==EV_KEY) {
            if (event.code==BTN_MODE) return Source::Guide;
            if (event.code==BTN_START) return Source::Start;
            if (event.code==BTN_SOUTH || event.code==BTN_EAST) return Source::Face;
            if (event.code==BTN_TL || event.code==BTN_TR) return Source::Shoulder;
        }
        return Source::Dpad;
    }
    void dispatch(QWindow *window,const input_event &event,const Guide &guide={},
                  const Test &test={},quint64 device=0) {
        const int code=key(event.type,event.code,event.value);
        if (!code) return;
        const bool foreground=window->isActive() && QGuiApplication::focusWindow()==window;
        // The focused test can consume a press before it switches clients or navigates Home.
        if (foreground && test && test(device,code,source(event))) return;
        // Guide alone can change focus in a TV client. Never forward Start,
        // sticks, keyboard input, a held button or a dropped event to Home.
        if (event.type==EV_KEY && event.code==BTN_MODE && guide && guide(foreground)) return;
        if (!foreground) return;
        for (auto type:{QEvent::KeyPress,QEvent::KeyRelease}) {
            QKeyEvent keyEvent(type,code,Qt::NoModifier);
            QCoreApplication::sendEvent(window,&keyEvent);
        }
    }
};

// Bluetooth pads can lack both joystick links. Classify the event node by
// its udev record before opening it. A keyboard tag overrides either source.
inline QMap<QString,struct stat> devices(const QDir &input,const QDir &data,
                                        int (*inspect)(const char *,struct stat *)=::lstat) {
    QSet<QString> links;
    for (const auto &sub:{"by-id","by-path"}) {
        const QDir dir(input.filePath(sub));
        for (const auto &name:dir.entryList({"*-event-joystick"},QDir::Files|QDir::System))
            links.insert(QFileInfo(dir.filePath(name)).canonicalFilePath());
    }
    QMap<QString,struct stat> result;
    static const QRegularExpression event("^event[0-9]+\\z");
    for (const auto &name:input.entryList({"event*"},QDir::Files|QDir::System|QDir::NoSymLinks)) {
        if (!event.match(name).hasMatch()) continue;
        const QString path=input.filePath(name);
        struct stat node{};
        if (inspect(QFile::encodeName(path).constData(),&node)<0 ||
            !S_ISCHR(node.st_mode) || major(node.st_rdev)!=INPUT_MAJOR) continue;
        QFile record(data.filePath(QString("c%1:%2").arg(major(node.st_rdev)).arg(minor(node.st_rdev))));
        const auto flags=record.open(QIODevice::ReadOnly) ? record.readAll().split('\n') : QList<QByteArray>{};
        if (flags.contains("E:ID_INPUT_KEYBOARD=1")) continue;
        if (links.contains(path) || flags.contains("E:ID_INPUT_JOYSTICK=1")) result.insert(path,node);
    }
    return result;
}
inline bool matches(int fd,const struct stat &node) {
    struct stat current{};
    return ::fstat(fd,&current)==0 && current.st_dev==node.st_dev &&
        current.st_ino==node.st_ino && current.st_rdev==node.st_rdev;
}

class Reader final : public QObject {
    QWindow *window;
    Input::Guide guide;
    Input::Test test;
    quint64 nextDevice=0;
    QMap<QString,QSocketNotifier *> watches;
    static bool gamepad(int fd) {
        unsigned char bits[KEY_MAX/8+1]={};
        return ioctl(fd,EVIOCGBIT(EV_KEY,sizeof(bits)),bits)>0 &&
            (bits[BTN_GAMEPAD/8] & (1<<(BTN_GAMEPAD%8))) &&
            !(bits[KEY_A/8] & (1<<(KEY_A%8)));
    }
    void remove(const QString &path) {
        auto *watch=watches.take(path);
        watch->setEnabled(false);
        watch->deleteLater();
    }
    void scan() {
        if (!window->isActive() && !guide) return;
        const auto pads=devices(QDir("/dev/input"),QDir("/run/udev/data"));
        // A reconnect can reuse eventN before the old descriptor signals EOF.
        for (const auto &path:watches.keys()) {
            if (!pads.contains(path) || !matches(watches[path]->socket(),pads[path])) remove(path);
        }
        for (auto it=pads.cbegin();it!=pads.cend();++it) {
            if (watches.size()>=8) break;
            const auto &path=it.key();
            if (watches.contains(path)) continue;
            const int fd=::open(QFile::encodeName(path).constData(),O_RDONLY|O_CLOEXEC|O_NONBLOCK|O_NOFOLLOW);
            if (fd<0) continue;
            if (!matches(fd,it.value()) || !gamepad(fd)) { ::close(fd); continue; }
            Input input([fd](int code) {
                input_absinfo state{};
                if (ioctl(fd,EVIOCGABS(code),&state)<0) return input_absinfo{};
                return state;
            });
            auto *watch=new QSocketNotifier(fd,QSocketNotifier::Read,this);
            watches.insert(path,watch);
            connect(watch,&QObject::destroyed,[fd]{::close(fd);});
            // IDs belong only to this reader and connection, even when eventN is reused.
            const quint64 device=++nextDevice;
            connect(watch,&QSocketNotifier::activated,this,[this,fd,path,device,state=input]() mutable {
                input_event events[32];
                const auto count=::read(fd,events,sizeof(events));
                if (count<0 && (errno==EAGAIN || errno==EINTR)) return;
                if (count<=0 || count%sizeof(input_event)) { remove(path); return; }
                for (size_t i=0;i<size_t(count)/sizeof(input_event);++i)
                    state.dispatch(window,events[i],guide,test,device);
            });
        }
    }
public:
    explicit Reader(QWindow *target,Input::Guide onGuide,Input::Test onTest={})
        : QObject(target),window(target),guide(std::move(onGuide)),test(std::move(onTest)) {
        auto *timer=new QTimer(this);
        connect(timer,&QTimer::timeout,this,[this]{scan();});
        connect(window,&QWindow::activeChanged,this,[this]{scan();});
        timer->start(3000);
        scan();
    }
};
} // namespace HomePad
#endif
