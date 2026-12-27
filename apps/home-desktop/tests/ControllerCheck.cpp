#include <QtGlobal>
#include "../navigation/LinuxGamepad.h"
#ifdef Q_OS_LINUX
#include <QTemporaryDir>

// Plain files stand in for event nodes. Never touch a real device or udev.
static bool discovery() {
    QTemporaryDir temp;
    if (!temp.isValid()) return false;
    QDir input(temp.path()),data(input.filePath("udev"));
    if (!input.mkdir("by-id") || !input.mkdir("by-path") || !input.mkdir("udev")) return false;
    auto write=[](const QString &path,const QByteArray &bytes={}) {
        QFile file(path);
        return file.open(QIODevice::WriteOnly) && file.write(bytes)==bytes.size();
    };
    const QString pad=input.filePath("event4"),usb=input.filePath("event5");
    const QString metadata=data.filePath("c13:68");
    if (!write(pad) || !write(usb) || !write(input.filePath("event4junk")) ||
        !QFile::link(usb,input.filePath("by-id/wired-event-joystick")) ||
        !QFile::link(usb,input.filePath("by-path/second-event-joystick")) ||
        !QFile::link(pad,input.filePath("event6"))) return false;
    auto node=[](const char *path,struct stat *info) {
        if (::lstat(path,info)<0) return -1;
        if (S_ISREG(info->st_mode)) {
            info->st_mode=S_IFCHR;
            info->st_rdev=makedev(INPUT_MAJOR,QByteArray(path).endsWith("event5") ? 69 : 68);
        }
        return 0;
    };
    auto scan=[&]{return HomePad::devices(input,data,node);};
    if (!HomePad::devices(input,data).isEmpty() || scan().keys()!=QStringList{usb}) return false;
    if (!write(metadata,"E:ID_INPUT_JOYSTICK=10\n") || scan().contains(pad)) return false;
    if (!write(metadata,"E:ID_INPUT_JOYSTICK=1\nE:ID_INPUT_KEYBOARD=1\n") ||
        !write(data.filePath("c13:69"),"E:ID_INPUT_KEYBOARD=1\n") || !scan().isEmpty()) return false;
    if (!write(metadata,"E:ID_INPUT=1\nE:ID_INPUT_JOYSTICK=1\n")) return false;
    if (scan().keys()!=QStringList{pad}) return false;
    // The same event number and device number can be reused on reconnect.
    QFile old(pad);
    struct stat info{};
    if (!old.open(QIODevice::ReadOnly) || ::lstat(QFile::encodeName(pad).constData(),&info)<0 ||
        !HomePad::matches(old.handle(),info)) return false;
    if (!QFile::rename(pad,input.filePath("unplugged")) || !scan().isEmpty() || !write(pad)) return false;
    return scan().contains(pad) && ::lstat(QFile::encodeName(pad).constData(),&info)==0 &&
        !HomePad::matches(old.handle(),info);
}
#endif
int main(int argc,char **argv) {
#ifdef Q_OS_LINUX
    qputenv("QT_QPA_PLATFORM","offscreen");
    QGuiApplication app(argc,argv);
    if (!discovery()) return 13;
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
    using HomePad::Source;
    bool testing=true;
    QList<quint64> devices;
    QList<int> keys;
    QList<Source> sources;
    const HomePad::Input::Test test=[&](quint64 device,int key,Source source) {
        if (!testing) return false;
        devices.append(device);
        keys.append(key);
        sources.append(source);
        return true;
    };
    auto event=start;
    for (int code:{BTN_START,BTN_DPAD_UP,BTN_SOUTH,BTN_TL,BTN_TR,KEY_A,BTN_MODE}) {
        event.code=code;
        for (int value:{1,2,0}) {
            event.value=value;
            pad.dispatch(&home,event,guide,test,1);
        }
    }
    if (requests!=QList<bool>{false} || !home.events.isEmpty() || !other.events.isEmpty() ||
        !keys.isEmpty()) return 11;
    home.requestActivate();
    QCoreApplication::processEvents();
    // A focused controller test consumes even Guide, without invoking the
    // client switcher or synthesizing any key events. Only fresh input counts.
    HomePad::Input second;
    auto send=[&](int type,int code,int value) {
        input_event press{};
        press.type=type; press.code=code; press.value=value;
        second.dispatch(&home,press,guide,test,2);
    };
    pad.dispatch(&home,start,guide,test,1);
    send(EV_KEY,BTN_MODE,1);
    send(EV_KEY,BTN_MODE,2);
    send(EV_KEY,BTN_MODE,0);
    send(EV_KEY,KEY_A,1);
    send(EV_SYN,SYN_DROPPED,0);
    send(EV_KEY,BTN_START,1);
    send(EV_KEY,BTN_TL,1);
    send(EV_SYN,SYN_REPORT,0);
    send(EV_KEY,BTN_SOUTH,1);
    send(EV_KEY,BTN_EAST,1);
    send(EV_KEY,BTN_DPAD_UP,1);
    send(EV_ABS,ABS_HAT0X,-1);
    send(EV_ABS,ABS_HAT0X,0);
    axis.value=127;
    second.stick.configure(axis,axis);
    send(EV_ABS,ABS_Y,255);
    send(EV_SYN,SYN_REPORT,0);
    send(EV_SYN,SYN_REPORT,0);
    if (devices!=QList<quint64>{1,2,2,2,2,2,2} ||
        keys!=QList<int>{Qt::Key_HomePage,Qt::Key_HomePage,Qt::Key_Return,Qt::Key_Escape,
                         Qt::Key_Up,Qt::Key_Left,Qt::Key_Down} ||
        sources!=QList<Source>{Source::Start,Source::Guide,Source::Face,Source::Face,
                                Source::Dpad,Source::Dpad,Source::Stick} ||
        requests!=QList<bool>{false} || !home.events.isEmpty() || !other.events.isEmpty()) return 14;
    // The upper shoulders page once per press. Neither digital nor
    // analog triggers count, even while the controller test is visible.
    const auto shoulders=[&] {
        for (int button:{BTN_TL,BTN_TR,BTN_TL2,BTN_TR2})
            for (int value:{1,2,0}) send(EV_KEY,button,value);
        send(EV_ABS,ABS_Z,255);
        send(EV_ABS,ABS_RZ,255);
        send(EV_SYN,SYN_REPORT,0);
    };
    devices.clear();
    keys.clear();
    sources.clear();
    shoulders();
    if (devices!=QList<quint64>{2,2} || keys!=QList<int>{Qt::Key_PageUp,Qt::Key_PageDown} ||
        sources!=QList<Source>{Source::Shoulder,Source::Shoulder} || !home.events.isEmpty() ||
        requests!=QList<bool>{false}) return 15;
    testing=false;
    shoulders();
    if (home.events!=QList<int>{Qt::Key_PageUp,-Qt::Key_PageUp,Qt::Key_PageDown,-Qt::Key_PageDown} ||
        !other.events.isEmpty() || requests!=QList<bool>{false}) return 16;
    home.events.clear();
    event.value=1;
    pad.dispatch(&home,event,guide,test,1);
    if (requests!=QList<bool>{false,true} || !home.events.isEmpty()) return 12;
    pad.dispatch(&home,start,guide,test,1);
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
