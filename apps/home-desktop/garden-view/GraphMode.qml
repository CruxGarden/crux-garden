import QtQuick
import QtQuick.Controls as C

Rectangle {
    id: bar
    required property var host
    width: 108; height: 40; radius: height/2
    color: host.mood.well
    Rectangle {
        x: bar.host.flat ? 3 : bar.width/2
        y: 3; width: bar.width/2-3; height: bar.height-6; radius: height/2
        color: bar.host.mood.selected
        Behavior on x {
            enabled: !bar.host.immediate
            NumberAnimation { duration: bar.host.mood.graph.seconds*1000; easing.type: Easing.OutCubic }
        }
    }
    Row {
        Repeater {
            model: [2,3]
            delegate: C.Button {
                id: choice
                required property int modelData
                width: bar.width/2; height: bar.height
                text: modelData+"D"
                objectName: "graph"+text
                Accessible.name: text+" graph"
                Accessible.role: Accessible.RadioButton
                Accessible.checked: bar.host.dimensions===modelData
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
                    hovered: choice.hovered && bar.host.dimensions!==choice.modelData
                }
            }
        }
    }
}
