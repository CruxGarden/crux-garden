pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

// Back belongs to the surrounding tool. The globe reveals the current
// Crux in 3D and the parent button reveals its containing Garden.
Item {
    id: bar
    required property var host
    required property string role
    property var place: host?.placeFor?.(role) || null
    readonly property bool urls: !!host?.nerdMode && !!place?.address
    readonly property var type:host.sky || host.mood.type
    readonly property color ink:host.ink || host.finishColors.nightSelectedInk
    signal navigate(string identity)
    implicitHeight:42
    Shortcut {
        sequence:"Alt+Up"; enabled:bar.visible && bar.enabled && !!bar.place?.parentId
        onActivated:bar.navigate(bar.place.parentId)
    }
    component Link: C.Button {
        id:button
        height:bar.height; padding:0
        hoverEnabled:true
        Keys.onReturnPressed:click()
        Keys.onEnterPressed:click()
        C.ToolTip.text:Accessible.name
        C.ToolTip.visible:hovered
        C.ToolTip.delay:600
        background:ControlFrost {
            mood:bar.host.finishColors; bright:false; resting:true
            hovered:button.hovered; pressed:button.down; keyboard:button.visualFocus
        }
    }
    Link {
        id:graph; objectName:bar.role+"Graph"
        width:height
        Accessible.name:"Show "+(bar.place?.title || "")+" in 3D"
        onClicked:bar.navigate(bar.place.id)
        contentItem:Item {
            Image {
                anchors.centerIn:parent; width:21; height:21
                sourceSize:Qt.size(96,96); mipmap:true
                source:"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(
                    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0 M2.5 12h19 M12 2.5C6.6 7 6.6 17 12 21.5C17.4 17 17.4 7 12 2.5Z" fill="none" stroke="'+bar.ink+'" stroke-width="1.8"/></svg>')
            }
        }
    }
    LocationUrl {
        objectName:bar.role+"Url"
        visible:bar.urls
        x:graph.width+6; height:bar.height; width:Math.max(0,bar.width-x)
        finish:bar.host.finishColors
        text:visible ? bar.place.address : ""
    }
    component Name: Text {
        font.family:outfitFamily; font.pixelSize:bar.type.railLabelSize
        textFormat:Text.PlainText; color:bar.ink
        verticalAlignment:Text.AlignVCenter; elide:Text.ElideRight
    }
    Link {
        id:up; objectName:bar.role+"Parent"
        visible:!bar.urls && !!bar.place?.parentId
        x:graph.width+6; width:Math.max(0,Math.min(label.implicitWidth+20,(bar.width-x)*.48))
        Accessible.name:"Up to "+label.text
        contentItem:Name { id:label; horizontalAlignment:Text.AlignHCenter; text:bar.place?.parentTitle || "" }
        onClicked:bar.navigate(bar.place.parentId)
    }
    Name {
        visible:up.visible
        x:up.x+up.width; width:18; height:bar.height
        horizontalAlignment:Text.AlignHCenter; text:"›"
    }
    Name {
        objectName:bar.role+"Current"
        visible:!bar.urls
        x:up.visible ? up.x+up.width+18 : graph.width+8
        height:bar.height; width:Math.max(0,bar.width-x)
        text:bar.place?.title || ""
        font.pixelSize:bar.type.topicTitle
        fontSizeMode:Text.HorizontalFit; minimumPixelSize:14
    }
}
