pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C
import "Classic.js" as Style

C.Button {
    id: control
    implicitWidth:114; implicitHeight:23
    property string glyph:""
    property bool selected:false
    property bool strong:false
    property bool alignLeft:false
    focusPolicy: Qt.StrongFocus
    padding: 3
    Keys.onReturnPressed:event=>{ if (!event.isAutoRepeat) click() }
    Keys.onEnterPressed:event=>{ if (!event.isAutoRepeat) click() }
    Keys.onSelectPressed:event=>{ if (!event.isAutoRepeat) click() }
    background: ClassicBevel {
        inset: control.down || control.selected
        fill: Style.face
        Rectangle {
            anchors.fill: parent; anchors.margins: -1
            visible: control.visualFocus
            border.color: Style.ink; color: "transparent"
        }
        Canvas {
            anchors.fill: parent; anchors.margins: 3
            visible: control.visualFocus
            onPaint: {
                const ctx=getContext("2d")
                ctx.clearRect(0,0,width,height)
                ctx.fillStyle=Style.ink
                for(let i=0;i<width;i+=2) {
                    ctx.fillRect(i,0,1,1)
                    ctx.fillRect(i,height-1,1,1)
                }
                for(let j=0;j<height;j+=2) {
                    ctx.fillRect(0,j,1,1)
                    ctx.fillRect(width-1,j,1,1)
                }
            }
        }
    }
    contentItem: Item {
        Image {
            id: mark
            visible: !!control.glyph
            source: visible ? Style.icon(control.glyph) : ""
            width:visible ? 16 : 0; height:width; smooth:false
            x:control.down ? 1 : 0; anchors.verticalCenter:parent.verticalCenter
        }
        Text {
            anchors.fill:parent
            anchors.leftMargin:mark.width+(control.alignLeft?3:0)
            anchors.rightMargin:control.alignLeft?3:0
            text:control.text; textFormat:Text.PlainText
            font.family:outfitFamily; font.pixelSize:11
            font.bold:control.strong; renderType:Text.NativeRendering
            color:control.enabled ? Style.ink : Style.shadow
            horizontalAlignment:control.alignLeft ? Text.AlignLeft : Text.AlignHCenter
            verticalAlignment:Text.AlignVCenter; elide:Text.ElideRight
            transform: Translate { x:control.down?1:0; y:x }
        }
    }
}
