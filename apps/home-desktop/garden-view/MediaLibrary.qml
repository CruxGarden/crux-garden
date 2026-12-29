pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

C.Popup {
    id: panel
    objectName: "mediaLibrary"
    signal importHere()
    property string app:"jellyfin"
    readonly property bool jellyfin:app==="jellyfin"
    readonly property string destination:destinations[app]
    readonly property var destinations:({jellyfin:"Jellyfin", player:"Other player", kiwix:"Kiwix", retroarch:"RetroArch"})
    readonly property string instructions:app==="kiwix" ? "Open a ZIM file from Archives in Kiwix. For search in Gyro, load the edition in Kiwix Serve." :
        app==="retroarch" ? "In RetroArch, choose Load Content and open a game in Games with a compatible core." :
        "In Jellyfin, add each folder as a library. "+
        (status?.folders?.includes("Videos") ? "Use Home Videos and Photos for Videos. " : "")+
        "Set a scan interval in Dashboard → Scheduled Tasks → Scan Media Library."
    required property var owner
    readonly property var theme:owner.theme
    property string version:""
    property int folderIndex:0
    property string title:""
    property string problem:""
    property var status:null
    property var selected:[]
    property bool copied:false
    property bool checking:false
    property bool cancelled:false
    property string cursor:""
    property var preview:null
    onSelectedChanged:preview=null
    readonly property string summary:{
        const p=preview
        if (!p) return ""
        if (p.failed) return "Couldn’t check matches. Try again."
        const counts=Object.keys(p.counts).map(k=>k+" "+p.counts[k]).join(" · ")
        const excluded=p.excluded.length ? " (including "+p.excluded.join(", ")+")" : ""
        const skipped=p.skipped ? "\n"+p.skipped+" skipped. Check file formats"+((status?.folders || selected).includes("Subtitles") ? " and subtitle matches" : "")+"." : ""
        return (p.total ? counts : "No matching files yet.")+skipped+
            (p.other ? "\n"+p.other+" outside the selected types"+excluded+"." : "")
    }
    readonly property bool active:!!status?.folders
    readonly property bool stale:owner.externalChange || version!==owner.revision || owner.offline
    readonly property bool ready:!!status && !stale && (!owner.busy || checking) && !owner.importing && !problem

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
        if (owner.busy || checking || stale) return
        app=key
        status=null
        selected=[]
        problem=""
        copied=false
        owner.apply("mediaLibrary",folderIndex,{app:app,action:"status"})
    }
    function cancelCheck() {
        cancelled=true
        if (owner.busy) return
        if (!stale && cursor) {
            cursor=""
            owner.apply("mediaLibrary",folderIndex,{app:app,action:"cancelPreview"})
        } else checking=false
    }
    function checkFiles() {
        if (!ready || owner.busy || (!active && !selected.length)) return
        if (!checking) cursor=""
        checking=true
        cancelled=false
        preview=null
        const value={app:app,action:"preview"}
        if (cursor) value.cursor=cursor
        else if (!active) value.folders=selected
        owner.apply("mediaLibrary",folderIndex,value)
    }
    function received(reply) {
        if (!visible) return
        if (checking) {
            const result=reply.mediaLibrary?.preview
            cursor=result?.cursor || ""
            if (cancelled) { cancelCheck(); return }
            if (cursor && !stale) {
                Qt.callLater(function(){
                    if (!panel.checking || panel.cancelled) return
                    if (panel.visible && panel.ready) panel.checkFiles()
                    else panel.checking=false
                })
                return
            }
            checking=false
            preview=result?.counts ? result : {failed:true}
            return
        }
        copied=false
        preview=null
        status=reply.mediaLibrary || null
        if (!status) problem=reply.error || "Reopen Library and check the folder."
        if (opened) done.forceActiveFocus(Qt.TabFocusReason)
    }
    function change(action) {
        if (!ready || checking || owner.busy) return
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
    closePolicy:owner.busy || checking ? C.Popup.NoAutoClose : C.Popup.CloseOnEscape
    enter:RouteTransition { entering:true; instant:panel.owner.host.immediate }
    exit:RouteTransition { entering:false; instant:panel.owner.host.immediate }
    background:Rectangle { color:panel.theme.panel; radius:panel.theme.radius }
    onOpened:done.forceActiveFocus(Qt.TabFocusReason)
    onClosed:{status=null; copied=false; selected=[]; checking=false; preview=null; cursor=""}
    component CopyText: Text {
        color:panel.theme.ink
        font.family:panel.theme.family; font.pixelSize:16
        wrapMode:Text.Wrap; textFormat:Text.PlainText
    }
    component Choice:C.Button {
        id:item
        property string service:""
        enabled:!panel.checking
        implicitHeight:44
        background:ControlFrost {
            bright:false; mood:panel.owner.host.finishColors
            pressed:item.down; keyboard:item.visualFocus; hovered:item.hovered
            chosen:item.highlighted; resting:true
        }
        contentItem:ServiceLabel {
            service:item.service
            font.family:panel.theme.family; font.pixelSize:16
            horizontalAlignment:Text.AlignHCenter
            verticalAlignment:Text.AlignVCenter
            text:item.text; color:item.background.ink
            fontSizeMode:Text.HorizontalFit; minimumPixelSize:12
        }
        onActiveFocusChanged:if (activeFocus && panel.opened) {
            const top=mapToItem(body,0,0).y
            if (top<view.contentY) view.contentY=top
            if (top+height>view.contentY+view.height) view.contentY=top+height-view.height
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
            Grid {
                width:parent.width; spacing:8; columns:2
                Repeater {
                    model:["jellyfin","player","kiwix","retroarch"]
                    delegate:Choice {
                        required property string modelData
                        objectName:modelData==="player" ? "otherPlayer" : "library_"+modelData
                        width:(body.width-parent.spacing)/2
                        service:modelData==="player" ? "" : modelData
                        text:panel.destinations[modelData]; highlighted:panel.app===modelData
                        onClicked:if (!highlighted) panel.selectApp(modelData)
                    }
                }
            }
            CopyText {
                width:parent.width
                text:panel.problem || (panel.stale ? "Files changed. Reopen library access." :
                    panel.owner.busy && !panel.checking ? "Checking library access…" :
                    panel.active ? (panel.status?.title ? panel.status?.folders.join(" and ")+" from “"+panel.status?.title+"”" :
                        "The shared folder is unavailable.") :
                    "Share matching files now and in the future in “"+panel.title+"” and its subfolders. The library is read-only. No second collection is stored.")
            }
            CopyText {
                width:parent.width; visible:panel.ready
                color:panel.theme.secondary
                text:!panel.active ? (panel.app==="kiwix" ? "Single-file ZIM archives. " :
                        panel.app==="retroarch" ? "Uncompressed NES, Game Boy and Game Boy Color files. " :
                        panel.selected.includes("Subtitles") ? "Matching SRT and WebVTT subtitles only. " : "") +
                        "Anyone with the private address on this computer can read these files." :
                    panel.app==="player" && panel.status?.url ? "Connect a WebDAV player on this computer with the private address. Keep Home open during playback." :
                    panel.status?.mountFailed ? "Couldn’t mount the folder. Retry or use the private WebDAV address below." :
                    panel.status?.path ? panel.instructions+" Keep Home open." :
                    !panel.status?.url ? "Restore the folder or stop sharing and connect again." :
                    panel.status?.canMount ? "Mount this folder for "+panel.destination+". Home will remount it at startup." :
                    "Mount the private WebDAV address on this computer. "+panel.instructions+" Keep Home open."
            }
            Repeater {
                model:panel.ready && !panel.active ? panel.status?.available : []
                delegate:Choice {
                    required property string modelData
                    objectName:"share"+modelData
                    visible:modelData!=="Subtitles" || panel.selected.includes("Videos")
                    width:body.width
                    highlighted:panel.selected.includes(modelData)
                    text:(highlighted ? "✓  " : "")+modelData
                    onClicked:panel.selected=highlighted ? panel.selected.filter(f=>f!==modelData && !(modelData==="Videos" && f==="Subtitles")) : panel.selected.concat([modelData])
                }
            }
            Choice {
                id:checkButton
                objectName:"previewLibrary"
                visible:panel.ready && (panel.active ? !!panel.status?.title : panel.selected.length>0)
                width:parent.width
                enabled:!panel.checking || !panel.cancelled
                text:panel.checking ? "Cancel check" : panel.preview ? "Check again" :
                    panel.active ? "Check shared files" : "Preview matches"
                onClicked:panel.checking ? panel.cancelCheck() : panel.checkFiles()
            }
            CopyText {
                objectName:"librarySummary"
                width:parent.width
                visible:checkButton.visible && (!!panel.preview || panel.checking)
                text:panel.checking ? "Checking files…" : panel.summary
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
