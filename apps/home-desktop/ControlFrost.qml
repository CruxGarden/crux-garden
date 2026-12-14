import QtQuick
import "Palettes.js" as Palette

// Home supplies continuously tinted pairs. The Installer uses the default pairs.
// Only the keyboard or remote target gets an outline. Selection can persist without it.
Rectangle {
    required property bool bright
    property bool chosen: false
    property bool hovered: false
    property bool pressed: false
    property bool keyboard: false
    property bool resting: false
    property var mood: Palette.daylight
    readonly property color ink: bright ? mood.ink : mood.nightSelectedInk
    radius: height / 2
    border.width: keyboard ? mood.focusStroke : 0
    border.color: bright ? mood.accent : mood.nightAccent
    color: pressed || keyboard ? (bright ? mood.controlDayFocus : mood.controlNightFocus)
         : hovered && chosen ? (bright ? mood.chatSelection : mood.controlNightHover)
         : chosen ? (bright ? mood.selected : mood.nightSelection)
         : hovered ? (bright ? mood.controlDayHover : mood.controlNightHover)
         : resting ? (bright ? mood.controlDayRest : mood.controlNightRest)
         : "transparent"
}
