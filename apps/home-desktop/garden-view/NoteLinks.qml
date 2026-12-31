import QtQuick
import "Palettes.js" as Palette
import QtQuick.Controls as C

// Only local Atlas results reach these controls. No rich text, URL handlers
// or actions based on the name authored in a document.
Column {
    id: strip
    required property var links
    required property var colors
    required property string family
    property bool removing: false
    property bool locations: false
    signal chosen(var link, int slot)
    spacing: 6
    visible: !!links?.length

    readonly property var shapes: Palette.daylight.icons.compact.links
    Repeater {
        model: strip.links || []
        C.Button {
            id: entry
            required property var modelData
            required property int index
            objectName: "noteLink" + index
            width: strip.width
            height: 44
            text: modelData.title || "Unavailable link"
            enabled: strip.removing || !!modelData.id
            Accessible.name: (strip.removing ? "Remove link to " : "") + text +
                (strip.locations && modelData.location ? ", " + modelData.location : "")
            Keys.onSelectPressed: event => { if (!event.isAutoRepeat) click() }
            Keys.onReturnPressed: event => { if (!event.isAutoRepeat) click() }
            Keys.onEnterPressed: event => { if (!event.isAutoRepeat) click() }
            onClicked: strip.chosen(modelData,index)
            background: ControlFrost {
                mood: strip.colors
                bright: false
                resting: true
                hovered: entry.hovered
                pressed: entry.down
                keyboard: entry.visualFocus
            }
            contentItem: Row {
                spacing: 8
                leftPadding: 8
                rightPadding: 8
                Image {
                    width: 20
                    height: 20
                    anchors.verticalCenter: parent.verticalCenter
                    sourceSize: Qt.size(40,40)
                    source: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
                        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="none" stroke="' +
                        entry.background.ink + '" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" d="' +
                        (strip.shapes[entry.modelData.kind] || strip.shapes.unavailable) + '"/></svg>')
                }
                Text {
                    width: Math.max(0,parent.width-72)
                    anchors.verticalCenter: parent.verticalCenter
                    text: entry.text + (strip.locations && entry.modelData.location ? "  ·  " + entry.modelData.location : "")
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    color: entry.background.ink
                    font.family: strip.family
                    font.pixelSize: 15
                }
                Text {
                    anchors.verticalCenter: parent.verticalCenter
                    text: strip.removing ? "×" : strip.locations ? "+" : entry.enabled ? "›" : ""
                    color: entry.background.ink
                    font.family: strip.family
                    font.pixelSize: 19
                }
            }
        }
    }
}
