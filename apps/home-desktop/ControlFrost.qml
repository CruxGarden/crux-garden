import QtQuick
import "Palettes.js" as Palette

// Keep text and its backing on the same side of the sunrise switch.
// The bottom notch distinguishes keyboard focus from a saved choice.
Rectangle {
    id: frost
    required property bool bright
    property bool chosen: false
    property bool hovered: false
    property bool pressed: false
    property bool keyboard: false
    property bool resting: false
    readonly property var mood: Palette.daylight
    readonly property color ink: bright ? mood.ink : mood.nightSelectedInk
    radius: height / 2
    border.width: 0
    color: pressed || keyboard ? (bright ? mood.controlDayFocus : mood.controlNightFocus)
         : hovered && chosen ? (bright ? mood.chatSelection : mood.controlNightHover)
         : chosen ? (bright ? mood.selected : mood.nightSelection)
         : hovered ? (bright ? mood.controlDayHover : mood.controlNightHover)
         : resting ? (bright ? mood.controlDayRest : mood.controlNightRest)
         : "transparent"
    Rectangle {
        anchors.horizontalCenter: parent.horizontalCenter
        anchors.bottom: parent.bottom
        anchors.bottomMargin: frost.mood.focusInset
        width: frost.mood.focusWidth
        height: frost.mood.focusHeight
        radius: height / 2
        visible: frost.keyboard
        color: frost.ink
    }
}
