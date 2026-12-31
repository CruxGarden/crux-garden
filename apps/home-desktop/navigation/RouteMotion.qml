import QtQuick
import "Palettes.js" as Palette

// A route owns its destination. This object owns only its visual progress.
// An interrupted Behavior starts from the current frame, even on reversal.
QtObject {
    id: motion
    enum Kind { Page, Overlay, Pane }
    property int kind: RouteMotion.Overlay
    property bool presented: true
    property bool instant: systemStill
    readonly property var sky: Palette.daylight
    readonly property real enterSeconds: kind===RouteMotion.Page ? sky.tabFade : sky.chatSeconds
    readonly property real exitSeconds: kind===RouteMotion.Pane ? sky.chatSeconds : sky.tabFade
    readonly property int enterCurve: Easing.OutCubic
    readonly property int exitCurve: kind===RouteMotion.Pane ? enterCurve : Easing.InOutQuad
    // Toggling reduced motion mid-flight must take effect immediately.
    readonly property real progress: instant ? (presented ? 1 : 0) : visibility*arrival
    property real visibility: presented ? 1 : 0
    property real arrival: 1
    readonly property real offset: (1-progress)*sky.lift
    Behavior on visibility {
        enabled: !motion.instant
        NumberAnimation {
            duration: 1000*(motion.presented ? motion.enterSeconds : motion.exitSeconds)
            easing.type: motion.presented ? motion.enterCurve : motion.exitCurve
        }
    }

    // When a destination replaces the contents of a persistent panel, only
    // bring in the new contents. Search focus and the panel stay in place.
    readonly property NumberAnimation arrivalAnimation: NumberAnimation {
        target: motion; property: "arrival"; from: 0; to: 1
        duration: motion.enterSeconds*1000; easing.type: motion.enterCurve
    }
    function replay() {
        if (!instant) arrivalAnimation.restart()
    }

    // Home pages share the presentation clock with Gyro. Commit the pending
    // route only at zero, then let the caller wait for Gyro to clear the shelf.
    function advance(value, entering, dt) {
        if (instant) return entering ? 1 : 0
        return entering ? Math.min(1,value+dt/enterSeconds) : Math.max(0,value-dt/exitSeconds)
    }
}
