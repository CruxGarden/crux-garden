pragma ComponentBehavior: Bound
import QtQuick
import "Classic.js" as Style

ClassicBevel {
    id: frame
    required property string title
    property bool canClose:true
    signal dismissed()
    Rectangle {
        x:3; y:3; width:parent.width-6; height:18; color:Style.title
        Text {
            x:3; width:parent.width-26; height:parent.height
            text:frame.title; textFormat:Text.PlainText; elide:Text.ElideRight
            font.family:outfitFamily; font.bold:true; font.pixelSize:11
            renderType:Text.NativeRendering
            color:Style.paper; verticalAlignment:Text.AlignVCenter
        }
        ClassicButton {
            visible:frame.canClose; objectName:"classicClose"
            width:16; height:14; x:parent.width-width-2; y:2
            Accessible.name:"Close"
            onClicked:frame.dismissed()
            contentItem:Canvas {
                onPaint:{
                    const ctx=getContext("2d")
                    ctx.fillStyle=Style.ink
                    for(let i=0;i<7;i++){
                        ctx.fillRect(1+i,i,2,1)
                        ctx.fillRect(7-i,i,2,1)
                    }
                }
            }
        }
    }
}
