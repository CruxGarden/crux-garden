import QtQuick

// A trackpad supplies displacement and momentum. Never turn those events
// into another kinetic flick or let them pan the graph under the panel.
WheelHandler {
    required property Flickable view
    target: null
    acceptedDevices: PointerDevice.TouchPad
    readonly property bool scrolling: active || view.moving
    onWheel: event => {
        if (!event.pixelDelta.x && !event.pixelDelta.y && event.angleDelta.y) {
            event.accepted=false
            return
        }
        const dy=event.pixelDelta.y
        if (!dy) return
        view.cancelFlick()
        const bottom=view.originY+Math.max(0,view.contentHeight-view.height)
        view.contentY=Math.max(view.originY,Math.min(bottom,view.contentY-dy))
    }
}
