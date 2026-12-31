pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C
import "Classic.js" as Style

C.Button {
    id: tile
    required property string role
    property bool desktop:false
    padding:0; focusPolicy:Qt.StrongFocus
    implicitWidth:72; implicitHeight:66
    Keys.onReturnPressed:event=>{ if (!event.isAutoRepeat) click() }
    Keys.onEnterPressed:event=>{ if (!event.isAutoRepeat) click() }
    Keys.onSelectPressed:event=>{ if (!event.isAutoRepeat) click() }
    background: Item {}
    contentItem: Item {
        Image {
            anchors.horizontalCenter:parent.horizontalCenter
            y:tile.down?1:0; width:32; height:32
            smooth:false; source:Style.icon(tile.role)
        }
        Rectangle {
            anchors.horizontalCenter:parent.horizontalCenter; y:35
            width:Math.min(parent.width,caption.implicitWidth+6)
            height:Math.min(parent.height-35,caption.implicitHeight+2)
            color:tile.activeFocus || tile.down ? Style.title : "transparent"
            Text {
                id:caption
                anchors.centerIn:parent; width:parent.width-4
                text:tile.text; textFormat:Text.PlainText
                color:tile.desktop || tile.activeFocus || tile.down ? Style.paper : Style.ink
                font.family:outfitFamily; font.pixelSize:11
                wrapMode:Text.Wrap; maximumLineCount:2; elide:Text.ElideRight
                horizontalAlignment:Text.AlignHCenter; renderType:Text.NativeRendering
            }
        }
    }
}
