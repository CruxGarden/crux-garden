import QtQuick
import QtQuick.Controls as C

// Both views edit one visible, removable search string. The owner evaluates
// the filters against reachable identities, including unloaded folders.
C.Button {
    id: button
    required property var host
    required property var field
    width:36; height:36
    property bool filtering: /(?:^|\s)(?:type:|year:|captured:|before:|after:|text:|#[a-z0-9-]+(?=\s))|\s#[a-z0-9-]+$/i.test(field.text.trim())
    property bool atlasSearch:false
    readonly property string year: /^(?:year:|captured:)?[0-9]{4}$/i.test(field.text.trim()) ? field.text.trim().slice(-4) : ""
    readonly property var yearOptions: {
        if (!year) {
            const now=new Date().getFullYear()
            return [["Modified year","year:"+now],["Capture year","captured:"+now]]
        }
        const input=field.text.trim().toLowerCase()
        const choices=[]
        if (input!==year) choices.push(["Title contains "+year,"@title"])
        if (!input.startsWith("year:")) choices.push(["Modified in "+year,"@year"])
        if (!input.startsWith("captured:")) choices.push(["Captured in "+year,"@captured"])
        return choices
    }
    Accessible.name:"Search filters"
    C.ToolTip.text:"Search filters"; C.ToolTip.visible:hovered; C.ToolTip.delay:620
    readonly property bool showing:panel.visible
    function discard() { if (panel.visible) panel.close() }
    onClicked:{
        if (atlasSearch) host.beginSearch()
        panel.open()
    }
    KeyNavigation.left:field
    Keys.onReturnPressed:event=>{if (!event.isAutoRepeat) click()}
    Keys.onEnterPressed:event=>{if (!event.isAutoRepeat) click()}
    Keys.onSelectPressed:event=>{if (!event.isAutoRepeat) click()}
    padding:8
    background:ControlFrost {
        mood:button.host.finishColors; bright:false; hovered:button.hovered
        pressed:button.down; keyboard:button.visualFocus; chosen:button.filtering
    }
    contentItem:Image {
        source:"data:image/svg+xml;charset=utf-8,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M3 6h18M6 12h12M10 18h4" stroke="'+button.background.ink+'" stroke-width="2" stroke-linecap="round"/></svg>')
        sourceSize.width:48; sourceSize.height:48
    }
    function insert(value) {
        const input=field.text.trim()
        if (atlasSearch && !value) {
            panel.close()
            host.clearSearch()
            field.forceActiveFocus(Qt.OtherFocusReason)
            return
        }
        if (value==="@all" || value==="@here") {
            panel.close()
            host.changeScope(value==="@here" ? host.searchFolder.id : "")
            field.forceActiveFocus(Qt.OtherFocusReason)
            return
        }
        if (value==="@year" || value==="@captured" || value==="@title") {
            panel.close()
            field.text=(value==="@title" ? "" : value.slice(1)+":")+year
            field.forceActiveFocus(Qt.OtherFocusReason)
            return
        }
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
        if (/^(?:year|captured|before|after):/.test(value))
            field.select(prefix.length+value.indexOf(":")+1,tip.length)
    }
    C.Popup {
        id:panel
        parent:C.Overlay.overlay
        anchors.centerIn:parent
        width:Math.min(348,parent.width-24); height:Math.min(body.implicitHeight+32,parent.height-24)
        padding:16; modal:true; focus:true
        onOpened:options.itemAt(0)?.forceActiveFocus(Qt.TabFocusReason)
        background:Rectangle {
            color:button.host.mood.panel; radius:button.host.mood.radius
            border.color:button.host.mood.rule
        }
        enter:RouteTransition { entering:true; instant:button.host.immediate }
        exit:RouteTransition { entering:false; instant:button.host.immediate }
        contentItem:Flickable {
            id:view
            Keys.onBackPressed:event=>{if (!event.isAutoRepeat) panel.close()}
            Shortcut {
                sequences:(button.atlasSearch ? button.host.navigation : button.host.fileInspector)?.backKeys || [StandardKey.Back]
                enabled:panel.visible
                autoRepeat:false
                onActivated:panel.close()
            }
            clip:true; contentWidth:width; contentHeight:body.implicitHeight
            boundsBehavior:Flickable.StopAtBounds
            Column {
                id:body; width:parent.width; spacing:4
                Repeater {
                    id:options
                    model:(button.atlasSearch && !button.host.awaitingRevision && button.host.searchFolder?.id ?
                          [["Here in "+button.host.searchFolder.title,"@here"],["Everywhere I can access","@all"]] : [])
                          .concat(button.yearOptions)
                          .concat([["Notes","type:note"],["Folders","type:folder"],["Imported files","type:file"],
                           ["File extension","type:"],["Tag","#"],
                           ["Modified since","after:"+Qt.formatDate(new Date(),"yyyy-MM-dd")],
                           ["Modified before","before:"+Qt.formatDate(new Date(),"yyyy-MM-dd")],
                           ["Text inside files","text:"],["Clear search",""]])
                    delegate:C.Button {
                        id:option
                        required property var modelData
                        required property int index
                        objectName:modelData[1]==="@captured" ? "captureYearChoice" : ""
                        width:body.width; height:40; horizontalPadding:14
                        readonly property bool scopeChoice:modelData[1]==="@here" || modelData[1]==="@all"
                        readonly property bool current:scopeChoice && (modelData[1]==="@here")===!!button.host.within
                        Accessible.name:modelData[0]
                        Accessible.checked:current
                        onClicked:button.insert(modelData[1])
                        Keys.onReturnPressed:event=>{if (!event.isAutoRepeat) click()}
                        Keys.onEnterPressed:event=>{if (!event.isAutoRepeat) click()}
                        Keys.onSelectPressed:event=>{if (!event.isAutoRepeat) click()}
                        Keys.onUpPressed:options.itemAt(index-1)?.forceActiveFocus(Qt.BacktabFocusReason)
                        Keys.onDownPressed:options.itemAt(index+1)?.forceActiveFocus(Qt.TabFocusReason)
                        onActiveFocusChanged:if (activeFocus) {
                            if (y<view.contentY) view.contentY=y
                            else if (y+height>view.contentY+view.height) view.contentY=y+height-view.height
                        }
                        background:ControlFrost {
                            mood:button.host.finishColors; bright:false; hovered:option.hovered
                            pressed:option.down; keyboard:option.visualFocus; chosen:option.current
                        }
                        contentItem:Text {
                            text:option.modelData[0]; textFormat:Text.PlainText; elide:Text.ElideRight; verticalAlignment:Text.AlignVCenter
                            font.family:button.host.mood.family; font.pixelSize:16
                            color:option.background.ink
                            Text {
                                anchors.right:parent.right; anchors.verticalCenter:parent.verticalCenter
                                text:option.modelData[1].startsWith("@") ? "" : option.modelData[1].replace(/\d{4}-\d{2}-\d{2}$/,""); font:parent.font
                                color:option.background.secondary
                            }
                        }
                    }
                }
            }
        }
    }
}
