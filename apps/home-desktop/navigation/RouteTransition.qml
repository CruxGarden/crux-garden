import QtQuick

// Popup owns focus and lifetime. Use its native enter/exit hooks so closing
// a sheet never needs a timer or a second copy of the content.
Transition {
    id: transition
    required property bool entering
    property bool instant: systemStill
    readonly property RouteMotion motion: RouteMotion {}
    NumberAnimation {
        property: "opacity"
        from: transition.entering ? 0 : 1
        to: transition.entering ? 1 : 0
        duration: transition.instant ? 0 : 1000*(transition.entering ?
            transition.motion.enterSeconds : transition.motion.exitSeconds)
        easing.type: transition.entering ? transition.motion.enterCurve : transition.motion.exitCurve
    }
}
