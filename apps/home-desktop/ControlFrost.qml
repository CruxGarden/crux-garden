import QtQuick
import "Palettes.js" as Palette

// Home supplies continuously tinted pairs. The Installer uses the default pairs.
// A single brighter surface marks the keyboard or remote target. Saved choices stay muted.
Rectangle {
    required property bool bright
    property bool chosen: false
    property bool hovered: false
    property bool pressed: false
    property bool keyboard: false
    property bool resting: false
    property var mood: Palette.daylight
    readonly property color ink: bright ? mood.ink : keyboard ? mood.controlActiveInk : mood.nightSelectedInk
    readonly property color secondary: keyboard || bright ? ink : mood.nightAccent
    radius: height / 2
    border.width: 0
    color: keyboard ? (bright ? mood.controlDayFocus : mood.controlActive)
         : pressed ? (bright ? mood.controlDayFocus : mood.controlNightFocus)
         : hovered && chosen ? (bright ? mood.chatSelection : mood.controlNightHover)
         : chosen ? (bright ? mood.selected : mood.nightSelection)
         : hovered ? (bright ? mood.controlDayHover : mood.controlNightHover)
         : resting ? (bright ? mood.controlDayRest : mood.controlNightRest)
         : "transparent"
}
