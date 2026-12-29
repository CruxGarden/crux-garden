import QtQuick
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

    readonly property var shapes: ({
        home:"M3 10L12 3L21 10V21H15V14H9V21H3Z",
        folder:"M3 5H10L12 8H21V20H3Z",
        note:"M5 3H19V16L14 21H5ZM14 21V16H19M9 8H15M9 12H15",
        app:"M3 3H10V10H3ZM14 3H21V10H14ZM3 14H10V21H3ZM14 14H21V21H14Z",
        settings:"M3 7H8M12 7H21M3 17H13M17 17H21M8 4H12V10H8ZM13 14H17V20H13Z",
        version:"M3 4V10H9M3 10A9 9 0 1 1 5 18M12 7V12L15 14",
        file:"M5 3H14L19 8V21H5ZM14 3V8H19",
        unavailable:"M5 5L19 19M5 19L19 5"
    })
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
