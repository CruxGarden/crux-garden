pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

// These are the same live choices used by Home, including automatic lighting.
// No duplicate preference store or independent audio player.
C.Popup {
    id: mood
    objectName: "homeMoodPanel"
    required property var host
    parent: C.Overlay.overlay
    modal: true
    focus: true
    clip: true
    padding: 18
    width: Math.min(parent.width-24, 420)
    height: Math.min(parent.height-24, body.implicitHeight+padding*2)
    x: (parent.width-width)/2
    y: (parent.height-height)/2
    C.Overlay.modal: Item {}
    enter: RouteTransition { entering:true }
    exit: RouteTransition { entering:false }
    closePolicy: C.Popup.CloseOnEscape | C.Popup.CloseOnPressOutside
    background: Rectangle { color: mood.host.finishColors.panel; radius: mood.host.sky.sheetRadius }
    onOpened: { scroll.contentY=0; rows.itemAt(0).forceActiveFocus(Qt.TabFocusReason) }

    contentItem: Flickable {
        id: scroll
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        contentHeight: body.implicitHeight
        contentWidth: width
        C.ScrollBar.vertical: C.ScrollBar {}
        Column {
            id: body
            width: scroll.width
            spacing: 6
            Text {
                text: "Mood"
                leftPadding: 12
                bottomPadding: 8
                color: mood.host.ink
                font.family: outfitFamily
                font.pixelSize: mood.host.sky.topicTitle
            }
            Repeater {
                id: rows
                model: ["Light","Weather","Icons","Garden sound","Done"]
                delegate: C.Button {
                    id: row
                    required property string modelData
                    required property int index
                    readonly property int category: [2,4,3,-1,-1][index]
                    readonly property string value: category>=0 ?
                        mood.host.settingsRows[category][mood.host.settingsValues[category]] :
                        index===3 ? (mood.host.muted ? "Off" : "On") : ""
                    function step(direction) {
                        if (category<0) {
                            if (index===3) mood.host.muted=!mood.host.muted
                            return
                        }
                        const count=mood.host.settingsRows[category].length
                        const next=(mood.host.settingsValues[category]+direction+count)%count
                        mood.host.choose(category,next)
                    }
                    function move(delta) {
                        rows.itemAt((index+delta+rows.count)%rows.count).forceActiveFocus(Qt.TabFocusReason)
                    }
                    width: body.width
                    height: 50
                    horizontalPadding: 14
                    text: modelData
                    Accessible.name: modelData+(value ? ", "+value : "")
                    onActiveFocusChanged: if (activeFocus) {
                        if (y<scroll.contentY) scroll.contentY=y
                        else if (y+height>scroll.contentY+scroll.height)
                            scroll.contentY=y+height-scroll.height
                    }
                    Keys.onUpPressed: move(-1)
                    Keys.onDownPressed: move(1)
                    Keys.onLeftPressed: step(-1)
                    Keys.onRightPressed: step(1)
                    Keys.onReturnPressed: click()
                    Keys.onEnterPressed: click()
                    onClicked: if (index===4) mood.close(); else step(1)
                    background: ControlFrost {
                        id: surface
                        bright: false
                        mood: row.panelColors
                        keyboard: row.visualFocus
                        hovered: row.hovered
                        pressed: row.down
                    }
                    readonly property var panelColors: mood.host.finishColors
                    contentItem: Item {
                        Text {
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width
                            text: row.modelData
                            color: surface.ink
                            font.family: outfitFamily
                            font.pixelSize: mood.host.sky.chatText
                        }
                        Text {
                            anchors.verticalCenter: parent.verticalCenter
                            anchors.right: parent.right
                            width: parent.width*.5
                            horizontalAlignment: Text.AlignRight
                            text: row.value
                            elide: Text.ElideRight
                            color: surface.secondary
                            font.family: outfitFamily
                            font.pixelSize: mood.host.sky.railLabelSize
                        }
                    }
                }
            }
        }
    }
}
