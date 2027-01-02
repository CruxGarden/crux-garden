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
    background: Rectangle {
        color: mood.host.finishColors.panel
        radius: mood.host.sky.sheetRadius
        ClassicBevel { visible:mood.host.classic; anchors.fill:parent }
    }
    onOpened: { scroll.contentY=0; rows.itemAt(host.custom?4:0).forceActiveFocus(Qt.TabFocusReason) }

    MoodGallery {
        id: gallery
        host:mood.host
        onChosen:key=>{ mood.host.setInterface(key); close(); mood.close() }
    }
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
            RouteBar {
                id:route; role:"mood"; host:mood.host
                visible:!!place; width:parent.width
                onNavigate:id=>host.revealPlace(id,()=>mood.close())
            }
            Text {
                visible:!route.visible
                text: "Mood"
                leftPadding: 12
                bottomPadding: 8
                color: mood.host.ink
                font.family: outfitFamily
                font.pixelSize: mood.host.sky.topicTitle
            }
            Repeater {
                id: rows
                model: ["Light","Weather","Icons","Ambient sound","Interface","Templates","Air","Water","Leaves","Rain","Wildlife","Motion","Detail","Idle garden","Gyro pace","Shimmer","Bird calls","Done"]
                delegate: C.Button {
                    id: row
                    required property string modelData
                    required property int index
                    objectName:"mood"+modelData
                    readonly property int category: [2,4,3][index] ?? -1
                    enabled: index===16 ? !mood.host.custom && !mood.host.muted :
                             index===14 ? !mood.host.custom && !mood.host.frozen && !systemStill :
                             index===15 ? !mood.host.custom :
                             index>=11 && index<14 ? !mood.host.custom && (index===12 || !systemStill) :
                             index>=6 && index<11 ? !mood.host.muted && !mood.host.custom :
                             index===5 ? localMoodGallery.length>0 : !mood.host.custom || category<0
                    readonly property string value: category>=0 ?
                        mood.host.settingsRows[category][mood.host.settingsValues[category]] :
                        index===3 ? (mood.host.muted ? "Off" : "On") :
                        index===4 ? (mood.host.art?.name || (mood.host.classic ? "Classic" : "Plasma")) :
                        index===5 ? String(localMoodGallery.length) :
                        index<11 ? mood.host.forestTrims[index-6]+"%" :
                        index===11 ? (mood.host.frozen ? "Still" : "Live") :
                        index===12 ? (mood.host.softerForest ? "Soft" : "Full") :
                        index===13 ? (mood.host.idleGarden ? "On" : "Off") :
                        index===14 ? (mood.host.slowGyro ? "Slow" : "Normal") :
                        index===15 ? (mood.host.pearl ? "Pearl" : "Prism") :
                        index===16 ? (mood.host.rareCalls ? "Rare" : "Occasional") : ""
                    function step(direction) {
                        if (category<0) {
                            if (index===3 && !mood.host.args.includes("--silent")) mood.host.muted=!mood.host.muted
                            if (index>=6 && index<11) mood.host.adjustChannel(index-6,direction)
                            if (index===11) mood.host.frozen=!mood.host.frozen
                            if (index===12) mood.host.changeDetail()
                            if (index===13) mood.host.changeIdle()
                            if (index===14) mood.host.changePace()
                            if (index===15) mood.host.changeSheen()
                            if (index===16) mood.host.changeCalls()
                            if (index===4) mood.host.setInterface(mood.host.custom ? "Plasma" : "Classic")
                            if (index===5) gallery.open()
                            return
                        }
                        const count=mood.host.settingsRows[category].length
                        const next=(mood.host.settingsValues[category]+direction+count)%count
                        mood.host.choose(category,next)
                    }
                    function move(delta) {
                        let cursor=index
                        do { cursor=(cursor+delta+rows.count)%rows.count } while(!rows.itemAt(cursor).enabled)
                        rows.itemAt(cursor).forceActiveFocus(Qt.TabFocusReason)
                    }
                    width: body.width
                    height: visible ? 50 : 0
                    visible:enabled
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
                    Keys.onReturnPressed:event=>{if(!event.isAutoRepeat) click()}
                    Keys.onEnterPressed:event=>{if(!event.isAutoRepeat) click()}
                    Keys.onSelectPressed:event=>{if(!event.isAutoRepeat) click()}
                    onClicked: if (index===rows.count-1) mood.close(); else step(1)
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
