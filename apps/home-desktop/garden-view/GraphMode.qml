import QtQuick
import QtQuick.Controls as C

Rectangle {
    id: bar
    required property var host
    property bool atlasViews: false
    readonly property bool browse: atlasViews && !!host.selected?.garden && !host.inTopic
    readonly property int selected: atlasViews ? (host.showBrowse ? 2 : host.showPreview ? 1 : 0) : (host.dimensions===3 ? 1 : 0)
    readonly property bool compact: host.navigator && host.width-host.gutter<485
    readonly property int unit: atlasViews ? (compact ? 64 : 78) : (compact ? 45 : 54)
    width: (browse ? 3 : 2)*unit; height: 40; radius: height/2
    color: host.mood.well
    Rectangle {
        x: 3+bar.selected*bar.unit
        y: 3; width: bar.unit-6; height: bar.height-6; radius: height/2
        color: bar.host.mood.selected
        Behavior on x {
            enabled: !bar.host.immediate
            NumberAnimation { duration: bar.host.mood.graph.seconds*1000; easing.type: Easing.OutCubic }
        }
    }
    component Choice: C.Button {
        id: choice
        required property int slot
        width: bar.unit; height: bar.height
        objectName: (bar.atlasViews ? "atlas" : "graph")+text
        Accessible.name: bar.atlasViews ? text : text+" graph"
        Accessible.role: Accessible.RadioButton
        Accessible.checked: bar.selected===slot
        Keys.onReturnPressed: click()
        contentItem: Text {
            text: choice.text; color: choice.background.ink
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
            font.family: bar.host.mood.family; font.pixelSize: 16
        }
        background: ControlFrost {
            mood: bar.host.finishColors; bright: false
            keyboard: choice.visualFocus; pressed: choice.down
            hovered: choice.hovered && bar.selected!==choice.slot
        }
    }
    Row {
        Choice {
            slot: 0; text: bar.atlasViews ? "Graph" : "2D"
            onClicked: bar.host.switchView(bar.atlasViews ? bar.host.dimensions : 2)
        }
        Choice {
            slot: 1; text: bar.atlasViews ? "Meta" : "3D"
            onClicked: bar.host.switchView(bar.atlasViews ? 0 : 3)
        }
        Choice {
            slot: 2; text: "Browse"; visible:bar.browse
            onClicked: bar.host.switchView(1)
        }
    }
}
