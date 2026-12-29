import QtQuick
import QtQuick.Controls as C

// Use the same authorized neighborhood, ordering and paging as the rail.
// Only visible cells are instantiated, even on a large Home.
Rectangle {
    id: pane
    objectName: "atlasBrowsePanel"
    required property var host
    x: host.narrow ? 14 : host.gutter+8
    y: 66
    width: parent.width-x-14
    height: Math.max(0,(host.narrow ? host.sidePanel.y-10 : parent.height-14)-y)
    color: host.mood.panel; radius: host.mood.radius; border.color: host.mood.rule
    visible: opacity>0; enabled: host.showBrowse && host.available
    opacity: motion.progress
    transform: Translate { y:motion.offset+pane.host.routeOffset }
    RouteMotion { id:motion; kind:RouteMotion.Pane; presented:pane.host.showBrowse; instant:pane.host.immediate }
    GridView {
        id: grid
        anchors.fill:parent; anchors.margins:12
        clip:true
        cellWidth:width/Math.max(1,Math.floor(width/154)); cellHeight:112
        model:pane.visible ? pane.host.results.filter(item=>pane.host.finding || item.group==="Contents") : []
        onModelChanged:positionViewAtBeginning()
        C.ScrollBar.vertical: C.ScrollBar {}
        Keys.onReturnPressed: if(currentItem) currentItem.click()
        Keys.onSelectPressed: if(currentItem) currentItem.click()
        delegate:C.Button {
            id: tile
            required property var modelData
            readonly property var node:pane.host.rows[modelData.index]
            text:modelData.title
            width:grid.cellWidth-6; height:grid.cellHeight-6
            onClicked:pane.host.selectResult(modelData)
            background:ControlFrost {
                bright:false; mood:pane.host.finishColors; resting:true
                keyboard:tile.visualFocus || (grid.activeFocus && tile.GridView.isCurrentItem)
                hovered:tile.hovered; pressed:tile.down
            }
            contentItem:Column {
                spacing:6
                Image {
                    anchors.horizontalCenter:parent.horizontalCenter
                    width:38; height:38; sourceSize:Qt.size(96,96); mipmap:true
                    readonly property string glyph:tile.node?.garden ?
                        "M3 7Q3 5 5 5H10L12 7H19Q21 7 21 9V17Q21 19 19 19H5Q3 19 3 17Z M3 10H21" :
                        tile.node?.role ? "M4 4H10V10H4Z M14 4H20V10H14Z M4 14H10V20H4Z M14 14H20V20H14Z" :
                        "M5 3H14L19 8V21H5Z M14 3V8H19 M9 12H15 M9 16H14"
                    source:"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(
                        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="'+glyph+
                        '" fill="none" stroke="'+tile.background.ink+'" stroke-width="1.45" stroke-linejoin="round" stroke-linecap="round"/></svg>')
                }
                Text {
                    text:tile.text; width:parent.width; horizontalAlignment:Text.AlignHCenter
                    color:tile.background.ink; font.family:pane.host.mood.family; font.pixelSize:16
                    textFormat:Text.PlainText; elide:Text.ElideRight; wrapMode:Text.Wrap; maximumLineCount:2
                }
            }
        }
    }
    Text {
        anchors.centerIn:parent
        visible:grid.count===0 && pane.enabled
        text:pane.host.finding ? "No matches" : "No items yet"
        color:pane.host.mood.secondary; font.family:pane.host.mood.family; font.pixelSize:16
    }
}
