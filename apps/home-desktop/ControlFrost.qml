import QtQuick
import "Palettes.js" as Palette

// Home and the Installer supply continuously tinted pairs.
// A single brighter surface marks the keyboard or remote target. Saved choices stay muted.
Rectangle {
    id: surface
    required property bool bright
    property bool chosen: false
    property bool hovered: false
    property bool pressed: false
    property bool keyboard: false
    property bool resting: false
    property var mood: Palette.daylight
    readonly property bool classic: mood.classic===true
    readonly property bool highlighted: keyboard || pressed || chosen
    readonly property color ink: classic ? (highlighted ? mood.controlActiveInk : mood.nightSelectedInk) : bright ? mood.ink : keyboard ? mood.controlActiveInk : mood.nightSelectedInk
    readonly property color secondary: classic || keyboard || bright ? ink : mood.nightAccent
    radius: classic ? 0 : mood.art ? Math.min(height/2,mood.corner) : height/2
    border.width: 0
    // A recessed edge identifies a pressed or selected Classic control.
    Loader {
        active:surface.classic
        anchors.fill:parent
        sourceComponent:Rectangle {
            color:"transparent"
            border.color:surface.mood.nightSelectedInk
            Rectangle {
                width:parent.width-1; height:1
                color:surface.highlighted ? surface.mood.shadow : surface.mood.inset
            }
            Rectangle {
                width:1; height:parent.height-1
                color:surface.highlighted ? surface.mood.shadow : surface.mood.inset
            }
        }
    }
    color: classic ? (highlighted ? mood.controlActive : hovered ? mood.inset : mood.panel)
         : keyboard ? (bright ? mood.controlDayFocus : mood.controlActive)
         : pressed ? (bright ? mood.controlDayFocus : mood.controlNightFocus)
         : hovered && chosen ? (bright ? mood.chatSelection : mood.controlNightHover)
         : chosen ? (bright ? mood.selected : mood.nightSelection)
         : hovered ? (bright ? mood.controlDayHover : mood.controlNightHover)
         : resting ? (bright ? mood.controlDayRest : mood.controlNightRest)
         : "transparent"
}
