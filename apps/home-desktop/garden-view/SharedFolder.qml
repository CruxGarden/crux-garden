pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

FocusScope {
    id: panel
    objectName: "sharedFolder"
    required property var host
    signal dismissed()
    readonly property real u: television ? Math.max(1, Math.min(width/760, height/440)) : 1
    // A narrow conversation pane can temporarily cover this workspace.
    // Retain the editor, including unsaved text, until the panel actually closes.
    readonly property bool active: ready && visible && (enabled || !!host.conversations?.covering) && host.linked
    property string ownerLocation: ""
    property bool ready: false
    property int serial: 710000
    property string pending: ""
    property string action: ""
    readonly property bool busy: !!pending
    property string notice: ""
    property string mode: "list"
    property var page: ({})
    property var picker: ({})
    property var selected: null
    property string lastQuery: ""
    property bool discard: false
    property bool reviewAgain: false
    readonly property bool editing: ["save","note","folder"].includes(mode)
    readonly property bool picking: mode==="originals"
    readonly property bool listing: mode==="list"
    readonly property bool dirty: editing && (title.text!==(page.note?.title || "") ||
                                           body.text!==(page.note?.text || ""))
    readonly property bool validTitle: !!title.text.trim() && ![".",".."].includes(title.text.trim()) &&
        !/[\u0000-\u001f\u007f/\\\u202a-\u202e\u2066-\u2069]/.test(title.text)
    readonly property var entries: picking ? picker.rows || [] : page.rows || []
    Component.onCompleted: ready=true
    onActiveChanged: {
        if (active) {
            refresh()
            backButton.forceActiveFocus(Qt.TabFocusReason)
        } else {
            ownerLocation=""
            deadline.stop()
            pending=""
            page={}
            reset()
        }
    }
    function reset() {
        mode="list"
        picker={}
        selected=null
        lastQuery=""
        discard=false
        reviewAgain=false
        notice=""
        // Clear the undo stacks as well as the rendered strings.
        title.text=""
        body.text=""
        query.text=""
    }
    function leaveEditor() {
        reset()
        page={revision:page.revision, folder:page.folder, rows:page.rows}
        backButton.forceActiveFocus(Qt.TabFocusReason)
    }
    function back() {
        if (busy) return
        if (discard) {
            discard=false
            title.forceActiveFocus()
        } else if (dirty) {
            discard=true
            keep.forceActiveFocus(Qt.TabFocusReason)
        } else if (mode==="shareFile") {
            mode="originals"
            selected=null
            notice=""
            query.forceActiveFocus()
        } else if (!listing) leaveEditor()
        else if (page.folder?.parent) send({op:"list",id:page.folder.parent})
        else dismissed()
    }
    Keys.onBackPressed: e=>{ if (!e.isAutoRepeat) back() }
    Keys.onEscapePressed: e=>{ if (!e.isAutoRepeat) back() }

    function send(value, purpose=value.op) {
        if (!active || busy) return
        notice=""
        action=purpose
        pending="household-"+serial
        serial=serial===799999 ? 710000 : serial+1
        deadline.restart()
        if (!fileSession?.household(pending,"shared",value)) failed()
    }
    function failed(message) {
        ownerLocation=""
        deadline.stop()
        pending=""
        notice=message || "Check your connection and refresh."
        reviewAgain=editing
        if (active) (editing ? title : backButton).forceActiveFocus(Qt.TabFocusReason)
    }
    function refresh() {
        send(page.folder ? {op:"list",id:page.folder.id} : {op:"list"})
    }
    function choose(start=0) {
        lastQuery=query.text.trim()
        send({op:"originals",query:lastQuery,start})
    }
    function edit(op) {
        notice=""
        mode=op
        title.text=page.note?.title || ""
        body.text=page.note?.text || ""
        body.cursorPosition=0
        title.forceActiveFocus()
    }
    function save() {
        if (reviewAgain || !saveButton.enabled || !editing || discard) return
        const value={op:mode,id:mode==="save" ? page.note.id : page.folder.id,
                     revision:page.revision,title:title.text.trim()}
        if (mode!=="folder") value.text=body.text
        send(value)
    }
    function open(row) {
        if (busy || !row) return
        if (picking || row.kind==="file") {
            selected=row
            notice=""
            mode=picking ? "shareFile" : "copyFile"
            backButton.forceActiveFocus(Qt.TabFocusReason)
        } else send({op:row.kind==="folder" ? "list" : "open",id:row.id})
    }
    function copy() {
        if (mode==="copyFile") send({op:mode,id:selected.id,revision:page.revision})
        else if (mode==="shareFile") send({op:mode,id:page.folder.id,revision:page.revision,
            privateId:selected.id,privateRevision:picker.privateRevision,title:selected.title,size:selected.size})
    }
    Timer { id:deadline; interval:30000; onTriggered:panel.failed() }
    Connections {
        target:fileSession
        function onFailed() {
            if (!panel.active) return
            panel.page={}
            panel.reset()
            panel.failed()
        }
        function onHouseholdReply(id,result) {
            if (!panel.active || !id || id!==panel.pending) return
            deadline.stop()
            panel.pending=""
            if (result.error) {
                if (result.error==="Unlock your profile.") {
                    panel.page={}
                    panel.reset()
                }
                panel.failed(result.error)
                return
            }
            panel.ownerLocation=result.ownerLocation || ""
            if (panel.action==="originals" && result.privateRevision) {
                panel.picker=result
                panel.mode="originals"
                query.forceActiveFocus()
            } else if (panel.action==="copyFile" && result.ok) {
                panel.leaveEditor()
                panel.notice="Copied to Library"
            } else if (panel.action==="review" && result.folder?.id===panel.page.folder?.id &&
                       result.rows && result.revision) {
                // Keep the draft, but never advance a stale replacement to a
                // newer revision. Only an explicit Create can save a copy.
                panel.page=result
                panel.reviewAgain=false
                if (panel.mode==="save") panel.mode="note"
                panel.notice="Check the title before creating a copy."
                title.forceActiveFocus()
            } else if (result.folder && result.revision && result.rows) {
                panel.reset()
                panel.page=result
                if (panel.action==="open" && result.note) panel.edit("save")
                else {
                    panel.leaveEditor()
                    if (panel.action==="shareFile") panel.notice="Shared"
                }
            } else panel.failed()
        }
    }
    onModeChanged: motion.replay()
    RouteMotion { id:motion; kind:RouteMotion.Page }
    // Use the Home palette with the same RouteButton contract as Library.
    QtObject {
        id: theme
        readonly property var mood: ({family:outfitFamily})
        readonly property var finishColors: panel.host.finishColors
        readonly property bool immediate: systemStill
    }
    component Label: Text {
        font.family:outfitFamily; font.pixelSize:16*panel.u
        color:panel.host.ink; textFormat:Text.PlainText
        elide:Text.ElideRight
    }
    component Field: C.TextField {
        id:field
        height:44*panel.u; padding:12*panel.u
        font.family:outfitFamily; font.pixelSize:16*panel.u
        color:fieldSurface.ink; placeholderTextColor:fieldSurface.secondary
        Accessible.name:placeholderText
        readOnly:panel.busy
        background:ControlFrost { id:fieldSurface; mood:theme.finishColors; bright:false; resting:true; keyboard:field.activeFocus }
    }
    component Action: RouteButton {
        host:theme
        implicitHeight:42*panel.u
        width:showLabel ? implicitWidth : height
        enabled:!panel.busy
    }
    function focusList(index=0) {
        if (!list.visible || !list.count) return
        list.currentIndex=index
        list.positionViewAtIndex(index,ListView.Contain)
        list.forceActiveFocus(Qt.TabFocusReason)
    }
    Rectangle {
        anchors.fill:parent
        color:theme.finishColors.panel
        radius:theme.finishColors.classic ? 0 : panel.host.sky.sheetRadius*panel.u
    }
    Column {
        id:layout
        anchors.fill:parent; anchors.margins:16*panel.u
        spacing:10*panel.u
        Row {
            id:header
            width:parent.width; spacing:6*panel.u
            function down() {
                if (panel.listing) panel.focusList()
                else if (panel.picking) query.forceActiveFocus()
                else if (panel.discard) keep.forceActiveFocus(Qt.TabFocusReason)
                else if (panel.editing) title.forceActiveFocus()
                else confirm.forceActiveFocus(Qt.TabFocusReason)
            }
            Keys.onDownPressed:header.down()
            Action {
                id:backButton; objectName:"sharedBack"
                text:panel.listing && !panel.page.folder?.parent ? "Close Shared" : "Back"
                glyph:panel.listing && !panel.page.folder?.parent ? "close" : "back"
                onClicked:panel.back()
                KeyNavigation.right:panel.listing ? refreshButton : null
            }
            Label {
                width:Math.max(0,header.width-backButton.width-header.spacing-
                    (actions.visible ? actions.width+header.spacing : 0))
                height:backButton.height; verticalAlignment:Text.AlignVCenter
                font.pixelSize:20*panel.u
                text:panel.picking ? "My Library" : panel.mode==="shareFile" ? "Share file" :
                    panel.mode==="copyFile" ? "Copy file" : panel.mode==="folder" ? "New folder" :
                    panel.mode==="note" ? "New note" : panel.mode==="save" ? "Note · "+(panel.page.note?.by || "") :
                    panel.page.folder?.title || "Shared"
            }
            Row {
                id:actions; visible:panel.listing; spacing:header.spacing
                Action {
                    id:refreshButton; objectName:"sharedRefresh"; text:"Refresh"; glyph:"spin"
                    KeyNavigation.right:newNote; onClicked:panel.refresh()
                }
                Action {
                    id:newNote; objectName:"sharedNewNote"; text:"New note"; glyph:"note"
                    enabled:!panel.busy && !!panel.page.folder
                    KeyNavigation.right:newFolder; onClicked:panel.edit("note")
                }
                Action {
                    id:newFolder; objectName:"sharedNewFolder"; text:"New folder"; glyph:"folder"
                    enabled:newNote.enabled
                    KeyNavigation.right:upload; onClicked:panel.edit("folder")
                }
                Action {
                    id:upload; objectName:"sharedChoose"; text:"Share from Library"; glyph:"upload"
                    enabled:newNote.enabled; onClicked:panel.choose()
                }
            }
        }
        Label {
            id:status; width:parent.width; visible:!!text; wrapMode:Text.Wrap
            text:panel.busy ? "Working…" : panel.notice
        }
        Item {
            id:content
            width:parent.width
            height:Math.max(0,parent.height-header.height-layout.spacing-(status.visible ? status.height+layout.spacing : 0))
            opacity:motion.progress
            Row {
                id:search; visible:panel.picking; spacing:6*panel.u; width:parent.width
                Field {
                    id:query; objectName:"sharedQuery"; maximumLength:120
                    width:parent.width-find.width-previous.width-next.width-3*search.spacing
                    placeholderText:"File name · up to 16 MiB"
                    onAccepted:panel.choose()
                    Keys.onUpPressed:backButton.forceActiveFocus(Qt.TabFocusReason)
                    Keys.onDownPressed:panel.focusList()
                    KeyNavigation.right:find
                }
                Action {
                    id:find; text:"Find"; glyph:"find"; onClicked:panel.choose()
                    KeyNavigation.right:previous
                }
                Action {
                    id:previous; text:"Previous page"; glyph:"back"
                    enabled:!panel.busy && panel.picker.start>0 && query.text.trim()===panel.lastQuery
                    onClicked:panel.choose(Math.max(0,panel.picker.start-panel.picker.limit))
                    KeyNavigation.right:next
                }
                Action {
                    id:next; text:"Next page"; glyph:"forward"
                    enabled:!panel.busy && !!panel.picker.more && query.text.trim()===panel.lastQuery
                    onClicked:panel.choose(panel.picker.start+panel.picker.limit)
                }
                Keys.onUpPressed:backButton.forceActiveFocus(Qt.TabFocusReason)
                Keys.onDownPressed:panel.focusList()
            }
            ListView {
                id:list; objectName:"sharedItems"
                visible:panel.listing || panel.picking
                anchors.fill:parent; anchors.topMargin:search.visible ? search.height+layout.spacing : 0
                clip:true; spacing:5*panel.u; model:panel.entries
                activeFocusOnTab:count>0
                C.ScrollBar.vertical:C.ScrollBar {}
                Keys.onUpPressed:{
                    if (currentIndex>0) decrementCurrentIndex()
                    else (panel.picking ? query : backButton).forceActiveFocus(Qt.TabFocusReason)
                }
                Keys.onDownPressed:incrementCurrentIndex()
                Keys.onReturnPressed:e=>{ if (!e.isAutoRepeat && currentItem) panel.open(panel.entries[currentIndex]) }
                Keys.onEnterPressed:e=>{ if (!e.isAutoRepeat && currentItem) panel.open(panel.entries[currentIndex]) }
                Keys.onSelectPressed:e=>{ if (!e.isAutoRepeat && currentItem) panel.open(panel.entries[currentIndex]) }
                delegate:C.Button {
                    id:row
                    required property var modelData
                    readonly property string detail: (modelData.kind==="folder" ? "Folder" :
                        modelData.kind==="note" ? "Note" : modelData.size+" bytes")+
                        (modelData.by ? " · "+modelData.by : "")
                    width:list.width; height:60*panel.u; horizontalPadding:22*panel.u
                    focusPolicy:Qt.NoFocus
                    Accessible.name:modelData.title+" · "+detail
                    background:ControlFrost {
                        id:rowSurface
                        bright:false; mood:theme.finishColors; resting:true
                        pressed:row.down; hovered:row.hovered; keyboard:list.activeFocus && row.ListView.isCurrentItem
                    }
                    contentItem:Column {
                        Label { width:parent.width; text:row.modelData.title; color:rowSurface.ink }
                        Label { width:parent.width; text:row.detail; color:rowSurface.secondary; font.pixelSize:14*panel.u }
                    }
                    onClicked:panel.open(modelData)
                }
                Label {
                    visible:!list.count && !panel.busy && !panel.notice && !!panel.page.folder
                    text:panel.picking ? "No eligible files on this page" : "Empty folder"
                    width:list.width; horizontalAlignment:Text.AlignHCenter
                }
            }
            Column {
                id:form; visible:panel.editing && !panel.discard
                anchors.fill:parent; spacing:layout.spacing
                Field {
                    id:title; objectName:"sharedTitle"; width:parent.width
                    placeholderText:"Title"; maximumLength:80
                    Keys.onUpPressed:backButton.forceActiveFocus(Qt.TabFocusReason)
                    KeyNavigation.down:noteArea.visible ? body : (panel.reviewAgain ? review : saveButton)
                    onAccepted:if (noteArea.visible) body.forceActiveFocus(); else panel.save()
                }
                C.ScrollView {
                    id:noteArea; visible:panel.mode!=="folder"
                    width:parent.width
                    height:Math.max(0,parent.height-title.height-saveButton.height-2*form.spacing)
                    C.TextArea {
                        id:body; objectName:"sharedText"; textFormat:TextEdit.PlainText; wrapMode:TextEdit.Wrap
                        font.family:outfitFamily; font.pixelSize:16*panel.u
                        padding:14*panel.u; placeholderText:"Note"; Accessible.name:placeholderText
                        color:noteSurface.ink; placeholderTextColor:noteSurface.secondary; readOnly:panel.busy
                        KeyNavigation.tab:saveButton
                        background:ControlFrost {
                            id:noteSurface
                            radius:theme.finishColors.classic ? 0 : panel.host.sky.sheetRadius
                            mood:theme.finishColors; keyboard:body.activeFocus; bright:false; resting:true
                        }
                        KeyNavigation.up:title
                        KeyNavigation.down:panel.reviewAgain ? review : saveButton
                    }
                }
                Row {
                    spacing:layout.spacing
                    Action {
                        id:review; objectName:"sharedReview"
                        visible:panel.reviewAgain; text:"Refresh"; glyph:"spin"; showLabel:true
                        onClicked:panel.send({op:"list",id:panel.page.folder.id},"review")
                        KeyNavigation.up:noteArea.visible ? body : title
                    }
                    Action {
                        visible:!panel.reviewAgain
                        id:saveButton; objectName:"sharedSave"
                        text:panel.mode==="save" ? "Save" : "Create"
                        enabled:!panel.busy && panel.validTitle && body.length<=16000 && panel.dirty
                        onClicked:panel.save()
                        KeyNavigation.up:noteArea.visible ? body : title
                    }
                    Label {
                        visible:body.length>16000; text:"Up to 16,000 characters"
                        anchors.verticalCenter:parent.verticalCenter
                    }
                }
            }
            Column {
                visible:panel.discard || !!panel.selected
                width:parent.width; spacing:layout.spacing
                Label {
                    width:parent.width; wrapMode:Text.Wrap
                    text:panel.discard ? "Discard changes?" : !panel.selected ? "" :
                        panel.selected.title+" · "+panel.selected.size+" bytes\n"+
                        (panel.mode==="shareFile" ? "Share with everyone on this Home?\nFolder · "+(panel.page.folder?.title || "Shared") :
                         "Copy to my Library?")
                }
                Row {
                    spacing:layout.spacing
                    Action {
                        id:keep; text:"Keep editing"; visible:panel.discard
                        onClicked:panel.back(); KeyNavigation.right:confirm; Keys.onUpPressed:backButton.forceActiveFocus(Qt.TabFocusReason)
                    }
                    Action {
                        id:confirm; objectName:"sharedConfirm"
                        text:panel.discard ? "Discard" : panel.mode==="shareFile" ? "Share" : "Copy"
                        onClicked:panel.discard ? panel.leaveEditor() : panel.copy()
                        Keys.onUpPressed:backButton.forceActiveFocus(Qt.TabFocusReason)
                    }
                }
            }
        }
    }
}
