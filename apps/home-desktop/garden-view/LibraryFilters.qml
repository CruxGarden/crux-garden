import QtQuick
import QtQuick.Controls as C

// Both views edit one visible, removable search string. The owner evaluates
// the filters against reachable identities, including unloaded folders.
C.Button {
    id: button
    required property var host
    required property var field
    width:36; height:36
    property bool filtering: /(?:^|\s)(?:type:|before:|after:|text:|#[a-z0-9-]+(?=\s))|\s#[a-z0-9-]+$/i.test(field.text.trim())
    Accessible.name:"Search filters"
    C.ToolTip.text:"Search filters"; C.ToolTip.visible:hovered; C.ToolTip.delay:620
    readonly property bool showing:panel.visible
    onClicked:panel.open()
    Keys.onReturnPressed:click()
    padding:8
    background:ControlFrost {
        mood:button.host.finishColors; bright:false; hovered:button.hovered
        pressed:button.down; keyboard:button.visualFocus; chosen:button.filtering
    }
    contentItem:Image {
        source:"data:image/svg+xml;charset=utf-8,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M3 6h18M6 12h12M10 18h4" stroke="'+button.host.mood.ink+'" stroke-width="2" stroke-linecap="round"/></svg>')
        sourceSize.width:48; sourceSize.height:48
    }
    function insert(value) {
        const input=field.text.trim()
        const pos=input.search(/(?:^|\s)text:/i)
        const content=value==="text:"
        const start=pos<0 || content ? input : input.slice(0,pos).trim()
        const end=pos<0 || content ? "" : " "+input.slice(pos).trim()
        const prefix=start ? start+" " : ""
        const tip=prefix+value
        panel.close()
        field.text=!value ? "" : content && pos>=0 ? input : tip+end
        field.forceActiveFocus(Qt.OtherFocusReason)
        field.cursorPosition=content ? field.text.length : Math.min(tip.length,field.text.length)
        if (value.includes("-")) field.select(prefix.length+value.indexOf(":")+1,tip.length)
    }
    C.Popup {
        id:panel
        parent:C.Overlay.overlay
        anchors.centerIn:parent
        width:Math.min(348,parent.width-24); height:Math.min(body.implicitHeight+32,parent.height-24)
        padding:16; modal:true; focus:true
        background:Rectangle {
            color:button.host.mood.panel; radius:button.host.mood.radius
            border.color:button.host.mood.rule
        }
        enter:RouteTransition { entering:true; instant:button.host.immediate }
        exit:RouteTransition { entering:false; instant:button.host.immediate }
        contentItem:Flickable {
            clip:true; contentWidth:width; contentHeight:body.implicitHeight
            boundsBehavior:Flickable.StopAtBounds
            Column {
                id:body; width:parent.width; spacing:4
                Repeater {
                    model:[["Notes","type:note"],["Folders","type:folder"],["Imported files","type:file"],
                           ["File extension","type:"],["Tag","#"],
                           ["Modified since","after:"+Qt.formatDate(new Date(),"yyyy-MM-dd")],
                           ["Modified before","before:"+Qt.formatDate(new Date(),"yyyy-MM-dd")],
                           ["Text inside files","text:"],["Clear search",""]]
                    delegate:C.Button {
                        id:option
                        required property var modelData
                        width:body.width; height:40; horizontalPadding:14
                        Accessible.name:modelData[0]
                        onClicked:button.insert(modelData[1])
                        Keys.onReturnPressed:click()
                        background:ControlFrost {
                            mood:button.host.finishColors; bright:false; hovered:option.hovered
                            pressed:option.down; keyboard:option.visualFocus
                        }
                        contentItem:Text {
                            text:option.modelData[0]; verticalAlignment:Text.AlignVCenter
                            font.family:button.host.mood.family; font.pixelSize:16
                            color:button.host.mood.ink
                            Text {
                                anchors.right:parent.right; anchors.verticalCenter:parent.verticalCenter
                                text:option.modelData[1].replace(/\d{4}-\d{2}-\d{2}$/,""); font:parent.font
                                color:button.host.mood.secondary
                            }
                        }
                    }
                }
            }
        }
    }
}
