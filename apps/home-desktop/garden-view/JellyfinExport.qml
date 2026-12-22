pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C
import QtQuick.Dialogs as Native

// A copy is independent of the original. Selecting the Jellyfin launcher
// never grants access, and future imports are never part of this selection.
C.Popup {
    id: panel
    objectName: "jellyfinExport"
    required property var owner
    readonly property var theme:owner.theme
    property var files:[]
    property string version:""
    property string folder:""
    property string problem:""
    property var receipt:null
    readonly property bool copying:owner.busy && owner.command==="jellyfinExport"
    readonly property bool stale:owner.externalChange || version!==owner.revision || owner.offline
    readonly property bool done:!!receipt || !!problem || stale
    function eligible(indexes) {
        if (!indexes.length || indexes.length>128) return false
        const videos=indexes.map(i=>owner.rows[i]).filter(r=>r && /\.(mp4|mov|webm|mkv)$/i.test(r.title))
        return indexes.every(i=>{
            const r=owner.rows[i]
            if (r?.file!=="original" || r.trashed || r.modifiable===false) return false
            if (/\.(mp3|aac|m4a|wav|flac|opus|ogg|oga|mp4|mov|webm|mkv)$/i.test(r.title)) return true
            const name=r.title.normalize().toLowerCase()
            return videos.filter(v=>{
                const base=v.title.slice(0,v.title.lastIndexOf(".")).normalize().toLowerCase()
                return v.parent===r.parent && name.startsWith(base) &&
                    /^(?:\.[a-z]{2,3})?(?:\.(?:forced|sdh))?\.(srt|vtt)$/.test(name.slice(base.length))
            }).length===1
        })
    }
    function review(indexes) {
        if (visible || !eligible(indexes) || owner.busy || owner.importing || owner.offline) return
        files=indexes.map(i=>({id:owner.rows[i].id, title:owner.rows[i].title}))
        version=owner.revision
        folder=""
        problem=""
        receipt=null
        open()
    }
    function received(reply) {
        receipt=reply.copiedMedia || null
        if (!receipt) problem=reply.error || "Couldn’t save these files. Check the folder and try again."
        if (opened) cancel.forceActiveFocus(Qt.TabFocusReason)
    }
    parent:C.Overlay.overlay
    anchors.centerIn:parent
    width:Math.min(500,parent.width-24)
    height:Math.min(parent.height-24,body.implicitHeight+2*padding)
    padding:width<380 ? 14 : 24
    focus:true; modal:true
    closePolicy:copying ? C.Popup.NoAutoClose : C.Popup.CloseOnEscape
    enter:RouteTransition { entering:true; instant:panel.owner.host.immediate }
    exit:RouteTransition { entering:false; instant:panel.owner.host.immediate }
    background:Rectangle { color:panel.theme.panel; radius:panel.theme.radius }
    onOpened:cancel.forceActiveFocus(Qt.TabFocusReason)
    onClosed:{ files=[]; folder=""; receipt=null; problem="" }
    Native.FolderDialog {
        id:destination
        title:"Choose where to save a new media folder"
        onAccepted:if (panel.opened && !panel.stale) panel.folder=selectedFolder.toString()
    }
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
                color:panel.theme.ink; service:"jellyfin"
                text:panel.receipt ? "Media copied" : "Copy for Jellyfin"
            }
            CopyText {
                width:parent.width
                text:panel.receipt ? "In Jellyfin, add the "+panel.receipt.folders.join(" and ")+
                    " folder"+(panel.receipt.folders.length>1?"s":"")+" inside "+panel.receipt.name+
                    ". Check server permissions and viewer access before scanning." :
                    panel.problem || (panel.copying ? "Copying and verifying…" :
                    panel.stale ? "Files changed. Reopen the selection to try again." :
                    "This creates a separate copy. Changes and deletions won’t sync. Anyone with access to the destination can read the copies.")
            }
            ListView {
                id:titles
                clip:true; width:parent.width
                visible:!panel.done
                height:Math.min(4,count)*30
                model:panel.files
                C.ScrollBar.vertical:C.ScrollBar {}
                delegate:CopyText {
                    required property var modelData
                    width:titles.width-10; height:30
                    text:modelData.title; color:panel.theme.secondary
                    elide:Text.ElideMiddle; wrapMode:Text.NoWrap
                }
            }
            CopyText {
                width:parent.width; visible:!!panel.folder
                color:panel.theme.secondary
                text:panel.folder
            }
            Choice {
                width:parent.width; visible:!panel.done && !panel.copying
                text:panel.folder ? "Change folder" : "Choose folder"
                onClicked:destination.open()
            }
            Choice {
                objectName:"confirmMediaCopy"
                visible:!panel.done && !panel.copying && !!panel.folder
                width:parent.width; highlighted:true
                text:"Copy "+panel.files.length+(panel.files.length===1 ? " file" : " files")
                onClicked:{
                    if (panel.stale || panel.owner.busy || panel.owner.importing || !panel.folder) return
                    panel.owner.apply("jellyfinExport",0,{
                        consent:"copy-once",url:panel.folder,ids:panel.files.map(r=>r.id)
                    })
                }
            }
            Choice {
                id:cancel; visible:!panel.copying
                width:parent.width
                text:panel.done ? "Done" : "Cancel"
                onClicked:panel.close()
            }
        }
    }
}
