import QtQuick
import QtQuick.Controls as C

Rectangle {
    id: bar
    required property var host
    readonly property int mode: host.showPreview ? 0 : host.dimensions
    readonly property int unit: host.navigator && host.width<440 ? 45 : 54
    width: 2*unit+(host.navigator ? 90 : 0); height: 40; radius: height/2
    color: host.mood.well
    Rectangle {
        x: 3+(bar.mode===2?0:bar.mode===3?bar.unit:2*bar.unit)
        y: 3; width: (bar.mode===0?90:bar.unit)-6; height: bar.height-6; radius: height/2
        color: bar.host.mood.selected
        Behavior on width {
            enabled: !bar.host.immediate
            NumberAnimation { duration: bar.host.mood.graph.seconds*1000; easing.type: Easing.OutCubic }
        }
        Behavior on x {
            enabled: !bar.host.immediate
            NumberAnimation { duration: bar.host.mood.graph.seconds*1000; easing.type: Easing.OutCubic }
        }
    }
    Row {
        Repeater {
            model: bar.host.navigator ? [2,3,0] : [2,3]
            delegate: C.Button {
                id: choice
                required property int modelData
                width: modelData===0 ? 90 : bar.unit; height: bar.height
                text: modelData===0 ? "Preview" : modelData+"D"
                objectName: "graph"+text
                Accessible.name: modelData===0 ? text : text+" graph"
                Accessible.role: Accessible.RadioButton
                Accessible.checked: bar.mode===modelData
                onClicked: bar.host.switchView(modelData)
                Keys.onReturnPressed: click()
                contentItem: Text {
                    text: choice.text; color: bar.host.mood.ink
                    horizontalAlignment: Text.AlignHCenter
                    verticalAlignment: Text.AlignVCenter
                    font.family: bar.host.mood.family; font.pixelSize: 16
                }
                background: ControlFrost {
                    mood: bar.host.finishColors; bright: false
                    keyboard: choice.visualFocus; pressed: choice.down
                    hovered: choice.hovered && bar.mode!==choice.modelData
                }
            }
        }
    }
}
