pragma ComponentBehavior: Bound
import QtQuick

// No keyboard service, profile database or personal suggestions are
// needed for a new console. Keep the controller on the selected key.
FocusScope {
    id:pad
    required property var host
    required property var entry
    required property bool letters
    signal done(bool accepted)
    implicitWidth:keys.width
    implicitHeight:keys.height
    readonly property var labels:letters ?
        "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").concat(["-","Space","Delete","OK"]) :
        ["1","2","3","4","5","6","7","8","9","Delete","0","OK"]
    function focusAt(index) {
        const key=buttons.itemAt(index)
        if (key) key.forceActiveFocus(Qt.TabFocusReason)
    }
    function leave() { done(false) }
    function choose(label) {
        const field=entry
        if (!field) return
        if (label==="OK") {
            done(!!field.length)
        } else if (label==="Delete") {
            if (field.length) field.remove(field.length-1,field.length)
        } else if (field.length<field.maximumLength) {
            const value=label==="Space" ? " " : letters && field.length ? label.toLowerCase() : label
            field.insert(field.length,value)
        }
    }
    Keys.onEscapePressed:pad.leave()
    Keys.onBackPressed:pad.leave()
    Grid {
        id:keys; columns:pad.letters ? 6 : 3; spacing:4
        Repeater {
            id:buttons; model:pad.visible ? pad.labels : []
            delegate:RouteButton {
                required property int index
                required property string modelData
                host:pad.host; text:modelData
                width:pad.letters ? 46 : 96; height:44
                onClicked:pad.choose(modelData)
                Keys.onUpPressed:pad.focusAt(index-keys.columns)
                Keys.onDownPressed:pad.focusAt(index+keys.columns)
                Keys.onLeftPressed:if (index%keys.columns) pad.focusAt(index-1); else pad.leave()
                Keys.onRightPressed:if ((index+1)%keys.columns) pad.focusAt(index+1)
            }
        }
    }
}
