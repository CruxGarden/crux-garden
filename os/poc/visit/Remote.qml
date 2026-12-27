import QtQuick
import "Palettes.js" as Palette

// Offscreen host for the same chooser used by Home. Count rings silently.
Item {
    id: root
    width: 960
    height: 540
    readonly property bool systemStill: true
    readonly property bool active: true
    readonly property string outfitFamily: Qt.application.font.family
    readonly property var sky: Palette.daylight
    readonly property var finishColors: Palette.surfaces(Palette.solar(12.5), 0, 0, 0)
    readonly property color ink: finishColors.nightSelectedInk
    readonly property color quietInk: finishColors.nightAccent
    readonly property bool ready: panel.opened && panel.activeFocus
    property int rings: 0
    VisitLink {
        id: panel
        host: root
        link: testLink
        onRing: ++root.rings
    }
    readonly property bool visitOnTV: true
    readonly property bool frozen: false
    readonly property int activeTab: 0
    readonly property int arrangement: 0
    QuickStart {
        id: guide
        host: root
        device: true
        aiEnabled: false
        onChosen: route => { if (route === "visit") panel.open() }
    }
    Component.onCompleted: guide.open()
}
