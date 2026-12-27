// Pass a staged Home scene containing Household.qml and its QML dependencies.
// This intentionally never calls soundscape, opens an audio output or shows a
// window. Only the owner's synthetic pending-to-due transition may ring.
#include "../garden.h"
#include <QQmlComponent>
#include <QQmlEngine>
#include <QDateTime>
#include <QDir>
#include <memory>

int main(int argc,char **argv) {
    QGuiApplication app(argc,argv);
    if (argc!=2) return 2;
    QQmlEngine engine;
    QQmlComponent component(&engine);
    component.setData(R"QML(
import QtQuick
import "Palettes.js" as Palette
Window {
    id: fixture
    visible: false
    width: 960; height: 540
    property bool linked: true
    property bool television: true
    property bool systemStill: true
    property bool clientForeground: true
    property string outfitFamily: "Helvetica"
    property var sky: Palette.daylight
    property var finishColors: Palette.surfaces(Palette.solar(0),0,0,0)
    property color ink: finishColors.nightSelectedInk
    property color quietInk: finishColors.nightAccent
    property int timerChimeCount: 0
    property int pulses: 0
    property int polls: 0
    property var pending
    property var delivered
    property double deadline: pending?.reminders[0].at || 0
    signal calendarChanged()
    signal householdReply(string id,var result)
    function household(id,area,value) {
        if (area!=="agenda") return false
        if (value.op==="chime") {
            if (value.deadlines.length!==1 || value.deadlines[0].id!=="fixture" ||
                value.deadlines[0].at!==deadline) return false
            Qt.callLater(()=>householdReply(id,{play:true}))
            return true
        }
        if (value.op!=="tick") return false
        ++polls
        // A phone saves the reminder just after an empty poll. The next
        // periodic read is 15 seconds away, well past this test's deadline.
        if (polls===1) {
            Qt.callLater(()=>{
                householdReply(id,{count:0})
                calendarChanged()
            })
            return true
        }
        const snapshot=Date.now()>=deadline ? delivered : pending
        Qt.callLater(()=>householdReply(id,snapshot))
        return true
    }
    function calendarPulse() { ++pulses; panel.calendarPulse() }
    Household {
        id: panel
        host: fixture
        session: fixture
        allowTimerSounds: true
        onTimerCompleted: ++fixture.timerChimeCount
    }
}
)QML", QUrl::fromLocalFile(QDir(QString::fromLocal8Bit(argv[1])).absoluteFilePath("AlarmFixture.qml")));
    std::unique_ptr<QObject> object(component.create());
    auto *window=qobject_cast<QQuickWindow *>(object.get());
    if (!window) {
        qWarning() << component.errors();
        return 3;
    }
    const auto at=QDateTime::currentMSecsSinceEpoch()+2500;
    for (bool due : {false,true}) {
        const QVariantMap reminder{{"id","fixture"},{"at",at},{"due",due}};
        const QVariantMap reply{{"count",int(due)},{"reminders",QVariantList{reminder}}};
        window->setProperty(due?"delivered":"pending",reply);
    }
    startCalendarClock(window);
    QTimer::singleShot(3600,&app,&QCoreApplication::quit);
    app.exec();
    if (window->isVisible() || window->property("pulses").toInt()<3 ||
        window->property("polls").toInt()!=3 || window->property("timerChimeCount").toInt()!=1)
        return 4;
    return 0;
}
