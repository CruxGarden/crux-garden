pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

C.Popup {
    id: panel
    objectName: "mediaLibrary"
    signal importHere()
    property string app:"jellyfin"
    readonly property bool jellyfin:app==="jellyfin"
    readonly property string destination:jellyfin ? "Jellyfin" : "another player"
    required property var owner
    readonly property var theme:owner.theme
    property string version:""
    property int folderIndex:0
    property string title:""
    property string problem:""
    property var status:null
    property var selected:[]
    property bool copied:false
    readonly property bool active:!!status?.folders
    readonly property bool stale:owner.externalChange || version!==owner.revision || owner.offline
    readonly property bool ready:!!status && !stale && !owner.busy && !owner.importing && !problem

    function review(index) {
        if (visible || owner.busy || owner.importing || owner.offline || !owner.rows[index]?.garden) return
        version=owner.revision
        title=owner.rows[index].title
        folderIndex=index
        problem=""
        selected=[]
        status=null
        open()
        selectApp("jellyfin")
    }
    function selectApp(key) {
        if (owner.busy || stale) return
        app=key
        status=null
        selected=[]
        problem=""
        copied=false
        owner.apply("mediaLibrary",folderIndex,{app:app,action:"status"})
    }
    function received(reply) {
        if (!visible) return
        copied=false
        status=reply.mediaLibrary || null
        if (!status) problem=reply.error || "Reopen Files and check the folder."
        if (opened) done.forceActiveFocus(Qt.TabFocusReason)
    }
    function change(action) {
        if (!ready) return
        const value={app:app,action:action}
        if (action==="share") {
            if (active || !selected.length) return
            value.folders=selected
            value.consent="current-and-future"
        }
        owner.apply("mediaLibrary",folderIndex,value)
    }
    parent:C.Overlay.overlay
    anchors.centerIn:parent
    width:Math.min(500,parent.width-24)
    height:Math.min(parent.height-24,body.implicitHeight+2*padding)
    padding:width<380 ? 14 : 24
    focus:true; modal:true
    closePolicy:owner.busy ? C.Popup.NoAutoClose : C.Popup.CloseOnEscape
    enter:RouteTransition { entering:true; instant:panel.owner.host.immediate }
    exit:RouteTransition { entering:false; instant:panel.owner.host.immediate }
    background:Rectangle { color:panel.theme.panel; radius:panel.theme.radius }
    onOpened:done.forceActiveFocus(Qt.TabFocusReason)
    onClosed:{status=null; copied=false; selected=[]}
    component CopyText: Text {
        color:panel.theme.ink
        font.family:panel.theme.family; font.pixelSize:16
        wrapMode:Text.Wrap; textFormat:Text.PlainText
    }
    component Choice:C.Button {
        id:item
        implicitHeight:44
        background:ControlFrost {
            bright:false; mood:panel.owner.host.finishColors
            pressed:item.down; keyboard:item.visualFocus; hovered:item.hovered
            chosen:item.highlighted; resting:true
        }
        contentItem:CopyText {
            horizontalAlignment:Text.AlignHCenter
            verticalAlignment:Text.AlignVCenter
            text:item.text; color:item.background.ink
            fontSizeMode:Text.HorizontalFit; minimumPixelSize:12
        }
        onActiveFocusChanged:if (activeFocus && panel.opened) {
            if (y<view.contentY) view.contentY=y
            if (y+height>view.contentY+view.height) view.contentY=y+height-view.height
        }
        Keys.onReturnPressed:e=>{if (!e.isAutoRepeat) click()}
    }
    contentItem:Flickable {
        id:view
        clip:true
        contentWidth:width; contentHeight:body.implicitHeight
        boundsBehavior:Flickable.StopAtBounds
        C.ScrollBar.vertical:C.ScrollBar {}
        Column {
            id:body
            width:view.width; spacing:12
            ServiceLabel {
                width:parent.width; font.family:panel.theme.family
                font.pixelSize:panel.theme.type.topicTitle
                color:panel.theme.ink
                text:"Library access"
            }
            Row {
                width:parent.width; spacing:8
                Choice {
                    width:(body.width-parent.spacing)/2
                    text:"Jellyfin"; highlighted:panel.jellyfin
                    onClicked:if (!highlighted) panel.selectApp("jellyfin")
                }
                Choice {
                    objectName:"otherPlayer"
                    width:(body.width-parent.spacing)/2
                    text:"Other player"; highlighted:!panel.jellyfin
                    onClicked:if (!highlighted) panel.selectApp("player")
                }
            }
            CopyText {
                width:parent.width
                text:panel.problem || (panel.stale ? "Files changed. Reopen library access." :
                    panel.owner.busy ? "Checking library access…" :
                    panel.active ? (panel.status?.title ? panel.status?.folders.join(" and ")+" from “"+panel.status?.title+"”" :
                        "The shared folder is unavailable.") :
                    "Share existing and future media in “"+panel.title+"” and its subfolders. The library is read-only. No second collection is stored.")
            }
            CopyText {
                width:parent.width; visible:panel.ready
                color:panel.theme.secondary
                text:!panel.active ? "Anyone with the private address on this computer can read these files." :
                    !panel.jellyfin && panel.status?.url ? "Connect a WebDAV player on this computer with the private address. Keep Home open during playback." :
                    panel.status?.mountFailed ? "Couldn’t mount the folder. Retry or use the private WebDAV address below." :
                    panel.status?.path ? "Add the shared subfolders below as libraries in Jellyfin. Keep Home open. New imports appear on the next scan." :
                    !panel.status?.url ? "Restore the folder or stop sharing and connect again." :
                    panel.status?.canMount ? "Mount this folder, then add it in Jellyfin. Home will remount it at startup." :
                    "Mount the private WebDAV address on this computer. Add its subfolders to Jellyfin and enable regular scans. Keep Home open."
            }
            Repeater {
                model:panel.ready && !panel.active ? panel.status?.available : []
                delegate:Choice {
                    required property string modelData
                    objectName:"share"+modelData
                    width:body.width
                    highlighted:panel.selected.includes(modelData)
                    text:(highlighted ? "✓  " : "")+modelData
                    onClicked:panel.selected=highlighted ? panel.selected.filter(f=>f!==modelData) : panel.selected.concat([modelData])
                }
            }
            Choice {
                objectName:"confirmLibrary"
                visible:panel.ready && !panel.active && panel.selected.length>0
                width:parent.width; highlighted:true
                text:"Share with "+panel.destination
                onClicked:panel.change("share")
            }
            Choice {
                objectName:"mountLibrary"
                visible:panel.ready && panel.active && !!panel.status?.canMount && !panel.status?.path && !!panel.status?.url
                width:parent.width; highlighted:true
                text:"Mount folder"
                onClicked:panel.change("mount")
            }
            CopyText {
                visible:panel.ready && !!panel.status?.path
                width:parent.width
                text:panel.status?.path || ""
                wrapMode:Text.WrapAnywhere
            }
            TextInput {
                id:address
                visible:false; readOnly:true
                text:panel.status?.path || panel.status?.url || ""
            }
            Choice {
                visible:panel.ready && !!panel.status?.url && (!!panel.status?.path || !panel.status?.canMount || !!panel.status?.mountFailed)
                width:parent.width
                text:panel.copied ? "Copied" : panel.status?.path ? "Copy folder path" : "Copy private WebDAV address"
                onClicked:{address.selectAll(); address.copy(); address.deselect(); panel.copied=true}
            }
            Choice {
                objectName:"importToLibrary"
                visible:panel.ready && panel.active && !!panel.status?.here && !!panel.status?.url
                width:parent.width
                text:"Import files here"
                onClicked:{
                    if (panel.folderIndex!==panel.owner.folder) return
                    panel.close()
                    panel.importHere()
                }
            }
            Choice {
                objectName:"revokeLibrary"
                visible:panel.ready && panel.active
                width:parent.width
                text:"Stop sharing"
                onClicked:panel.change("revoke")
            }
            Choice {
                id:done; width:parent.width
                text:panel.active || panel.problem ? "Done" : "Cancel"
                onClicked:if (!panel.owner.busy) panel.close()
            }
        }
    }
}
