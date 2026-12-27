import QtQuick
import QtQuick.Controls as C

// Keep directional input local to the open pad. Arrow keys elsewhere still
// navigate the rail or shelf, and typing in a search never moves the graph.
C.Button {
    id: camera
    required property var host
    readonly property bool showing: pad.visible
    width: 40; height: 40; padding: 9
    Accessible.name: "Graph controls"
    C.ToolTip.text: "Graph controls (G)"
    C.ToolTip.visible: hovered && !showing
    C.ToolTip.delay: 600
    Keys.onReturnPressed: click()
    Keys.onEnterPressed: click()
    Keys.onSelectPressed: click()
    function handleKey(event) {
        if (!visible || !enabled || event.key!==Qt.Key_G || event.modifiers) return false
        event.accepted=true
        if (!event.isAutoRepeat) pad.open()
        return true
    }
    onClicked: pad.open()
    onVisibleChanged: if (!visible && showing) pad.close()
    onEnabledChanged: if (!enabled && showing) pad.close()
    background: ControlFrost {
        mood: camera.host.finishColors; bright: false; resting: true
        pressed: camera.down; keyboard: camera.visualFocus; hovered: camera.hovered
    }
    contentItem: Image {
        sourceSize.width: 48; sourceSize.height: 48
        source: "data:image/svg+xml;charset=utf-8,"+encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="none" stroke="'+camera.background.ink+'" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/></svg>')
    }

    function move(dx,dy) {
        if (turn.checked && !host.flat) host.turnCamera(dx*24,dy*24)
        else host.moveCamera(dx*36,dy*36)
    }
    component Step: C.Button {
        id: step
        width: 60; height: 44
        Keys.onReturnPressed: click()
        Keys.onEnterPressed: click()
        Keys.onSelectPressed: click()
        contentItem: Text {
            text: step.text; color: step.enabled ? step.background.ink : camera.host.mood.secondary
            font.family: camera.host.mood.family; font.pixelSize: text.length===1 ? 22 : 16
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
        }
        background: ControlFrost {
            mood: camera.host.finishColors; bright: false; resting: step.enabled
            chosen: step.checked; pressed: step.down
            keyboard: step.visualFocus; hovered: step.hovered
        }
    }
    C.Popup {
        id: pad
        // Keep the middle of the graph clear, including in a reversed Files split.
        x: camera.host.reversed ? -camera.x : camera.parent.width-camera.x-width
        y: camera.height+8; margins: 8
        modal: true; focus: true; dim: false; padding: 10
        onAboutToShow: turn.checked=false
        onOpened: fit.forceActiveFocus(Qt.TabFocusReason)
        enter: RouteTransition { entering:true; instant:camera.host.immediate }
        exit: RouteTransition { entering:false; instant:camera.host.immediate }
        background: Rectangle {
            color: camera.host.mood.panel; radius: camera.host.mood.radius
            border.color: camera.host.mood.rule
        }
        contentItem: Grid {
            columns: 3; spacing: 4
            Shortcut {
                sequences: (camera.host.navigator ? camera.host.navigation : camera.host.fileInspector)?.backKeys || [StandardKey.Back]
                enabled: pad.visible; autoRepeat: false; onActivated: pad.close()
            }
            Keys.onPressed: event=>{
                if (event.key===Qt.Key_Plus || event.key===Qt.Key_Equal) camera.host.zoomAt(1.2)
                else if (event.key===Qt.Key_Minus) camera.host.zoomAt(1/1.2)
                else return
                event.accepted=true
            }
            Step {
                text:"−"; Accessible.name:"Zoom out"; onClicked:camera.host.zoomAt(1/1.2)
                KeyNavigation.right:up; KeyNavigation.down:left
            }
            Step {
                id:up; text:"↑"; Accessible.name:turn.checked?"Turn up":"Pan up"
                onClicked:camera.move(0,-1); KeyNavigation.down:fit; KeyNavigation.right:plus
            }
            Step {
                id:plus; text:"+"; Accessible.name:"Zoom in"; onClicked:camera.host.zoomAt(1.2)
                KeyNavigation.down:right
            }
            Step {
                id:left; text:"←"; Accessible.name:turn.checked?"Turn left":"Pan left"
                onClicked:camera.move(-1,0); KeyNavigation.right:fit; KeyNavigation.down:turn
            }
            Step {
                id:fit; text:"Fit"; Accessible.name:"Fit graph"; onClicked:camera.host.fitAll()
                KeyNavigation.right:right; KeyNavigation.down:downStep
            }
            Step {
                id:right; text:"→"; Accessible.name:turn.checked?"Turn right":"Pan right"
                onClicked:camera.move(1,0); KeyNavigation.down:done
            }
            Step {
                id:turn; text:enabled ? "Turn" : "2D"; checkable:true; enabled:!camera.host.flat
                Accessible.name:enabled ? "Rotate instead of pan" : "Two-dimensional view"
                KeyNavigation.right:downStep
            }
            Step {
                id:downStep; text:"↓"; Accessible.name:turn.checked?"Turn down":"Pan down"
                onClicked:camera.move(0,1); KeyNavigation.right:done
            }
            Step { id:done; text:"Done"; onClicked:pad.close() }
        }
    }
}
