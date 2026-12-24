import QtQuick
import "Palettes.js" as Palette

// Only the test binary contains this stage. The call panel, input
// handling, session gate and video surface are the ones used on the TV.
Item {
    id: root
    width: 960
    height: 540
    property bool systemStill: true
    property bool active: true
    property string outfitFamily: "Helvetica"
    readonly property var sky: Palette.daylight
    readonly property var finishColors: Palette.surfaces(Palette.solar(12.5),0,0,0)
    readonly property color ink: finishColors.nightSelectedInk
    readonly property color quietInk: finishColors.nightAccent
    readonly property bool ready: panel.opened && panel.activeFocus
    readonly property bool closed: !panel.visible
    property alias stage: controls.stage
    function openPanel() { panel.open() }
    QtObject {
        id: controls
        property string stage: "liveVideo"
        property bool busy: false
        function leave() { stage="closed" }
    }
    VisitDisplay {
        id: panel
        host: root
        session: controls
        link: testLink
    }
    Component.onCompleted: panel.open()
}
