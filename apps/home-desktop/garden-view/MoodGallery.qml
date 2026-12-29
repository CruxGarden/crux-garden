pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

C.Popup {
    id: gallery
    required property var host
    signal chosen(string key)
    parent:C.Overlay.overlay
    width:Math.min(parent.width-20,980); height:Math.min(parent.height-20,640)
    x:(parent.width-width)/2; y:(parent.height-height)/2
    focus:true; modal:true; padding:12
    enter: RouteTransition { entering:true }
    exit: RouteTransition { entering:false }
    background:Rectangle { color:gallery.host.fieldTint; radius:gallery.host.sky.sheetRadius }
    onOpened:{
        list.currentIndex=Math.max(0,localMoodGallery.findIndex(t=>t.id===host.interfaceId))
        list.positionViewAtIndex(list.currentIndex,GridView.Contain)
        list.forceActiveFocus(Qt.TabFocusReason)
    }
    contentItem: Item {
        Text {
            x:8; text:"Mood templates"; color:gallery.host.ink
            font.family:outfitFamily; font.pixelSize:20; height:42; verticalAlignment:Text.AlignVCenter
        }
        C.Button {
            anchors.right:parent.right; width:84; height:40; text:"Back"; onClicked:gallery.close()
            background:ControlFrost { bright:false; resting:true; mood:gallery.host.finishColors; keyboard:parent.activeFocus; hovered:parent.hovered }
            contentItem:Text { text:parent.text; color:parent.background.ink; font.family:outfitFamily; font.pixelSize:16; horizontalAlignment:Text.AlignHCenter; verticalAlignment:Text.AlignVCenter }
        }
        GridView {
            id:list; objectName:"artGallery"
            anchors.fill:parent; anchors.topMargin:50; clip:true
            cellWidth:width/Math.max(1,Math.floor(width/185)); cellHeight:cellWidth*.62
            model:localMoodGallery
            Keys.onReturnPressed:gallery.chosen(model[currentIndex].id)
            Keys.onEnterPressed:gallery.chosen(model[currentIndex].id)
            Keys.onSelectPressed:gallery.chosen(model[currentIndex].id)
            Keys.onBackPressed:gallery.close()
            C.ScrollBar.vertical:C.ScrollBar {}
            delegate:C.Button {
                required property var modelData
                required property int index
                objectName:"art_"+modelData.id
                width:list.cellWidth-8; height:list.cellHeight-8
                text:modelData.name; padding:4
                onClicked:gallery.chosen(modelData.id)
                background:Rectangle { color:parent.hovered || parent.index===list.currentIndex ? gallery.host.ink : gallery.host.fieldTint }
                contentItem: Rectangle {
                    color:parent.modelData.base; clip:true
                    Image { anchors.fill:parent; fillMode:Image.PreserveAspectCrop; source:parent.parent.modelData.thumb || parent.parent.modelData.image || ""; sourceSize.width:440; asynchronous:true; retainWhileLoading:true }
                    Rectangle {
                        width:parent.width; height:30; anchors.bottom:parent.bottom
                        color:parent.color
                        Text {
                            x:7; width:parent.width-14; anchors.verticalCenter:parent.verticalCenter
                            text:parent.parent.parent.text; color:parent.parent.parent.modelData.accent
                            font.family:outfitFamily; font.pixelSize:15; elide:Text.ElideRight; textFormat:Text.PlainText
                        }
                    }
                }
            }
        }
    }
}
