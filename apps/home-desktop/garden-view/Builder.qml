pragma ComponentBehavior: Bound
import QtQuick
import "Classic.js" as Style
import QtQuick.Controls as C
import QtQuick.Dialogs as Native

C.Popup {
    id: studio
    objectName:"homeBuilder"
    required property var host
    readonly property bool classic:!!host.finishColors.classic
    required property Item panorama
    required property var navigation
    parent:C.Overlay.overlay
    modal:true
    focus:true
    padding:Math.min(26,width/28)
    width:host.workspace?.width ?? parent.width
    height:parent.height
    x:0
    y:(parent.height-height)/2
    C.Overlay.modal:Item {}
    enter:RouteTransition { entering:true }
    exit:RouteTransition { entering:false }
    closePolicy:C.Popup.NoAutoClose
    // Reuse Home's actual live texture. Grade only the forest, keeping
    // drawings, type and controls clear even in heavy weather.
    background:Rectangle {
        color:studio.classic ? Style.desktop : studio.host.finishColors.inset
        clip:true
        MoodArt { anchors.fill:parent; art:studio.visible ? studio.host.finishColors.art || null : null }
        ForestAtmosphere {
            objectName:"builderAtmosphere"
            visible:!studio.classic && !studio.host.finishColors.art
            anchors.centerIn:parent
            width:Math.max(parent.width,parent.height*16/9)
            height:width*9/16
            panorama:studio.panorama
            weatherLight:studio.host.finishColors.light
            orbitAmount:studio.picking ? Qt.vector2d(1,1) : Qt.vector2d(0,0)
        }
        Rectangle {
            anchors.fill:parent
            color:studio.host.finishColors.inset
            visible:!studio.classic
            opacity:studio.kind ? studio.host.sky.conversationFrost : studio.host.sky.readingShade
        }
    }

    readonly property var tools:[
        {kind:"file",label:"Write"}, {kind:"website",label:"Website"}, {kind:"quiz",label:"Quiz"},
        {kind:"art",label:"Pixel art"}, {kind:"music",label:"Music"}, {kind:"app",label:"App"}
    ]
    property bool running:false
    property bool viaApps:false
    property bool revealShortcut:false
    readonly property bool picking:!kind && !running && pending!=="read"
    property string kind:""
    property var original:null
    property var creationPane:null
    property string destination:""
    property string createdId:""
    readonly property string heading:creationPane ? "New project" : "Builder"
    property var projects:[]
    property string revision:""
    property int offset:0
    property int next:-1
    property string pending:""
    property string message:""
    property bool confirming:false
    property bool editing:false
    property var seed:null
    property bool fromGyro:false
    readonly property bool grid:kind==="art" || kind==="music"
    readonly property bool dirty:!!kind && (original ? original.body!==source.text || (kind==="music" && original.voice!==canvas.voice) :
        !!name.text.trim() || (grid ? source.text!==blank(kind) : !!source.text))
    property string parentTitle:""
    readonly property var place:original ? {id:original.id,title:original.title,parentId:original.parentId,
        parentTitle:parentTitle,address:viaApps && original.pinned ?
            navigation.addressFor(original.id,original.parentId,{graftId:navigation.destinations.ids.apps}) :
            kind==="app" && !original.pinned ? navigation.addressFor(original.id,original.parentId,{}) :
            host.addressOf(original.id,original.parentId)} : host.placeFor("builder")
    readonly property string address:place?.address || ""
    readonly property string problem:!name.text.trim() ? "Give your creation a name." :
        grid ? canvas.problem : preview.problem
    function blank(type) {
        return Array(type==="music"?8:16).fill("0000000000000000").join("\n")
    }
    // Only the current pattern and instrument cross the local Connect
    // bridge. No title, project address, files or draft text are shared.
    property bool sharing:false
    property bool linked:false
    property double lastReply:0
    function endDuet() {
        if (sharing) navigation.livePattern("leave","",0)
        sharing=false
        linked=false
        canvas.beatEpoch=0
        canvas.peerBody=""
    }
    function startDuet() {
        if (kind!=="music" || canvas.problem || !host.canVisit || host.projectVisits===false || host.television) return
        lastReply=Date.now()
        sharing=navigation.livePattern("join",source.text,canvas.voice)
        message=sharing ? "In Connect, choose Build together, Music, then Use desktop project." : "Connect is unavailable."
    }
    Timer {
        interval:200; repeat:true; running:studio.sharing
        onTriggered:{
            if (Date.now()-studio.lastReply>5000 || studio.kind!=="music" || !studio.visible) {
                studio.endDuet()
                studio.message="Session disconnected."
            } else studio.navigation.livePattern("poll",source.text,canvas.voice)
        }
    }
    function reset() {
        endDuet()
        canvas.playing=false
        message=""; confirming=false; editing=false; fromGyro=false
        running=false; viaApps=false
        kind=""; original=null; name.clear(); source.clear()
    }
    function request(value) {
        if (pending) return
        message=""
        if (!navigation.builderCommand(value,revision)) {
            message="Builder is unavailable. Try again in a moment."
            return
        }
        pending=value.action
    }
    function list(start=0) {
        reset()
        offset=start
        projects=[]; next=-1
        request({action:"list",offset:start})
    }
    function present(id="",draft=null,pane=null,parentId="",play=false,fromApps=false) {
        if (visible || pending || !navigation || navigation.privateAtlas) return
        reset()
        revision=""
        running=play; viaApps=fromApps
        seed=draft
        creationPane=pane
        destination=parentId
        open()
        if (id) request({action:fromApps?"launch":"read",id})
        else list()
    }
    function create(type,draft=null) {
        reset()
        kind=type
        name.text=draft?.title || ""
        fromGyro=!!draft
        source.text=draft?.body || (grid ? blank(type) : type==="app" ?
            "# Game night\nFirst to eleven wins.\n= Home\n= Visitors\n> Next round\n\n# Next round\n[ ] Switch sides\n[ ] Pick a new captain\n> Game night" : type==="quiz" ?
            "Which planet has the most visible rings? | Saturn | Mars | Venus" : "")
        editing=true
        name.forceActiveFocus(Qt.TabFocusReason)
        name.selectAll()
    }
    function save() {
        if (pending || problem || !dirty || !revision) return
        const value={action:"save",kind,title:name.text.trim(),body:source.text}
        if (kind==="music") value.voice=canvas.voice
        if (original) value.id=original.id
        else if (creationPane) value.parentId=destination
        request(value)
    }
    function showPreview() {
        editing=false
        preview.restart()
        if (grid) canvas.takeFocus()
        else preview.takeFocus()
    }
    function back() {
        if (pending) return
        if (confirming) { confirming=false; return }
        if (dirty) { confirming=true; keep.forceActiveFocus(Qt.TabFocusReason); return }
        if (running || createdId) close()
        else if (kind) list()
        else close()
    }
    readonly property int shortcut:original?.pinned ?
        host.apps.findIndex(item=>item.role==="builderApp" && item.id===original.id) : -1
    function reveal(id,mode) {
        const via=viaApps && original?.pinned && original.id===id
        const context=via ? {graftId:navigation.destinations.ids.apps} : null
        host.revealPlace(id,()=>{ createdId=""; studio.close() },mode,context)
    }
    function locate() {
        if (!original || dirty || pending || navigation.busy) return
        reveal(original.id,0)
    }
    onClosed:{
        // Re-enabling the shelf can synthesize a hover under a stationary
        // pointer. Restore by identity after that event, even if the list moved.
        if ((revealShortcut || viaApps) && original?.pinned && !host.mapOpen) {
            const id=original.id
            Qt.callLater(()=>{
                if (!host.browsing || studio.visible) return
                const index=host.apps.findIndex(item=>item.role==="builderApp" && item.id===id)
                if (index>=0) host.appIndex=index
            })
        }
        revealShortcut=false
        if (creationPane && createdId) creationPane.projectCreated(createdId)
        creationPane=null; destination=""; createdId=""
        reset()
        projects=[]; seed=null; revision=""
        navigation?.stopSteps()
    }
    Connections {
        target:studio.navigation
        function onDuetResult(result) {
            if (!studio.sharing) return
            studio.lastReply=Date.now()
            if (result.ended || typeof result.active!=="boolean") {
                studio.endDuet()
                studio.message="Session ended. Your part is still here."
            } else if (result.active) {
                canvas.peerBody=result.peerBody
                canvas.peerVoice=result.peerVoice
                if (!studio.linked) {
                    studio.message="Playing together. Only your part is saved."
                    studio.linked=true
                }
                if (Math.abs(canvas.beatEpoch-result.beatEpoch)>20) canvas.beatEpoch=result.beatEpoch
            }
        }
        function onResettingSession() { studio.pending=""; studio.close() }
        function onChanged() {
            if (studio.visible && studio.navigation.error) {
                studio.endDuet()
                studio.pending=""
                studio.message="Home disconnected. Keep a copy of your draft before closing."
            }
        }
        function onBuilderResult(reply) {
            if (!studio.visible || !studio.pending) return
            const op=studio.pending
            studio.pending=""
            if (reply.error || !reply.revision || !(reply.projects || reply.project)) {
                studio.message=reply.error || "Builder is busy. Try again."
                return
            }
            studio.revision=reply.revision
            if (op==="list") {
                studio.projects=studio.creationPane ? [] : reply.projects
                studio.next=studio.creationPane ? -1 : (reply.next ?? -1)
                if (studio.seed) {
                    studio.create("file",studio.seed)
                    studio.seed=null
                } else studio.focusTools()
                return
            }
            if (op==="save" && !studio.original && studio.creationPane) {
                studio.createdId=reply.project.id
                if (reply.project.kind!=="app") { studio.close(); return }
            }
            if (op==="addToApps" || op==="removeFromApps") {
                studio.original=reply.project
                if (!reply.project.pinned) studio.viaApps=false
                studio.message=reply.project.pinned ? "Added to Apps" : "Removed from Apps. Saved in Library."
                return
            }
            studio.parentTitle=reply.parentTitle || "Parent"
            studio.original=reply.project
            studio.kind=reply.project.kind
            if (studio.kind==="music") canvas.voice=reply.project.voice ?? 0
            name.text=reply.project.title
            source.text=reply.project.body
            if (op==="save") studio.message="Saved in Library"
            if (reply.project.repair) {
                studio.editing=true
                studio.message="Check the app in Builder before running it."
                source.forceActiveFocus()
            } else studio.showPreview()
        }
    }
    Native.FileDialog {
        id:exporter
        fileMode:Native.FileDialog.SaveFile
        defaultSuffix:studio.kind==="website" ? "html" : "txt"
        nameFilters:studio.kind==="website" ? ["Website (*.html)"] : ["Text file (*.txt)"]
        onAccepted:studio.message=studio.navigation.exportProject(selectedFile,studio.kind,
            studio.kind==="website" ? preview.html : source.text) ? "Exported" : "Couldn’t export. Check the file type and folder."
    }
    component Caption:Text {
        font.family:outfitFamily
        font.pixelSize:studio.host.sky.railLabelSize
        color:studio.host.ink
        textFormat:Text.PlainText
        elide:Text.ElideRight
    }
    function focusTools() {
        if (classic) tools95.itemAt(0)?.forceActiveFocus(Qt.TabFocusReason)
        else start.focusTool()
    }
    component Action:C.Button {
        id:button
        property bool chosen:false
        implicitHeight:42
        horizontalPadding:16
        Keys.onReturnPressed:event=>{ if (!event.isAutoRepeat) click() }
        Keys.onEnterPressed:event=>{ if (!event.isAutoRepeat) click() }
        background:ControlFrost {
            id:surface
            bright:false; mood:studio.host.finishColors; resting:true
            chosen:button.chosen; keyboard:button.visualFocus; hovered:button.hovered; pressed:button.down
        }
        contentItem:Caption { text:button.text; color:button.enabled ? surface.ink : studio.host.quietInk
            horizontalAlignment:Text.AlignHCenter; verticalAlignment:Text.AlignVCenter }
    }
    RouteMotion { id:arrival; kind:RouteMotion.Page }
    onKindChanged:arrival.replay()
    onEditingChanged:if (kind && !grid) arrival.replay()
    contentItem:Item {
        Item {
        width:Math.min(parent.width,studio.classic && !studio.kind ? 640 : 1180)
        anchors.horizontalCenter:parent.horizontalCenter
        height:studio.classic && !studio.kind && !recent.count ? Math.min(parent.height,230) : parent.height
        ClassicBevel {
            visible:studio.classic
            anchors.fill:parent; anchors.margins:-9
            Rectangle { x:3; y:3; width:parent.width-6; height:54; color:Style.title }
        }
        opacity:arrival.progress
        y:arrival.offset+(parent.height-height)/2
        id:panel
        readonly property bool split:width>=720 && studio.editing && !studio.grid
        Keys.onEscapePressed:studio.back()
        Keys.onBackPressed:studio.back()
        Row {
            id:top; width:parent.width; spacing:10
            Action {
                id:backButton; Keys.onDownPressed:if (!studio.kind) studio.focusTools()
                objectName:"builderBack"; enabled:!studio.pending
                text:studio.running || !!studio.createdId ? "Back" : studio.kind ? "Projects" : "Close"
                onClicked:studio.back()
            }
            Item {
                width:Math.max(0,top.width-backButton.width-origin.width-top.spacing*(origin.visible?2:1)); height:42
                RouteBar {
                    id:route; host:studio.host; role:"builder"; place:studio.place
                    anchors.fill:parent
                    visible:!studio.classic && !!place && !studio.creationPane && (!studio.kind || !!studio.original)
                    enabled:!studio.pending && !studio.dirty && !studio.sharing && !studio.confirming
                    onNavigate:id=>studio.reveal(id,3)
                }
                Caption {
                    anchors.fill:parent; verticalAlignment:Text.AlignVCenter
                    visible:!route.visible && !studio.host.nerdMode && (studio.classic || !!studio.kind)
                    color:studio.classic ? Style.paper : studio.host.ink
                    font.pixelSize:studio.host.sky.topicTitle
                    text:!studio.kind ? studio.heading : name.text.trim() || studio.tools.find(t=>t.kind===studio.kind)?.label || "Builder"
                }
                LocationUrl {
                    anchors.fill:parent; finish:studio.host.finishColors
                    visible:!route.visible && studio.host.nerdMode
                    text:visible ? studio.address : ""
                }
            }
            Caption {
                id:origin; objectName:"builderConnectOrigin"
                visible:studio.original?.fromConnect === true
                width:visible?Math.min(implicitWidth,top.width*.42):0
                height:42; verticalAlignment:Text.AlignVCenter
                text:"From Connect"
                color:studio.classic ? Style.paper : studio.host.ink
            }
        }
        AtlasOrbit {
            id:start
            objectName:"builderOrbit"
            prefix:"builderNew_"; initial:1
            heading:studio.creationPane && !studio.host.nerdMode ? studio.heading : ""
            visible:studio.picking && !studio.classic
            enabled:!!studio.revision && !studio.pending
            choices:studio.tools; finish:studio.host.finishColors
            seconds:studio.host.fieldTime
            compact:studio.projects.length>0
            width:parent.width
            y:studio.classic ? 0 : top.height
            height:studio.classic ? Math.min(parent.height*.58,174) : Math.max(180,parent.height*(compact?.63:.95)-y)
            onOpened:index=>studio.create(studio.tools[index].kind)
            onUp:backButton.forceActiveFocus(Qt.TabFocusReason)
            onDown:if (recent.count) recent.forceActiveFocus(Qt.TabFocusReason)
        }
        ClassicBevel {
            id:flat
            visible:studio.classic && studio.picking
            enabled:!!studio.revision && !studio.pending
            y:62; width:parent.width; height:Math.max(76,start.height-y)
            inset:true
            Row {
                anchors.centerIn:parent
                Repeater {
                    id:tools95
                    model:studio.classic ? studio.tools : []
                    ClassicTile {
                        required property int index
                        required property var modelData
                        width:(flat.width-12)/tools95.count
                        role:modelData.kind; text:modelData.label
                        objectName:"builderNew_"+role
                        Keys.onLeftPressed:tools95.itemAt((index+tools95.count-1)%tools95.count).forceActiveFocus(Qt.TabFocusReason)
                        Keys.onRightPressed:tools95.itemAt((index+1)%tools95.count).forceActiveFocus(Qt.TabFocusReason)
                        Keys.onUpPressed:backButton.forceActiveFocus(Qt.TabFocusReason)
                        Keys.onDownPressed:if(recent.count)recent.forceActiveFocus(Qt.TabFocusReason)
                        onClicked:studio.create(role)
                    }
                }
            }
        }
        ListView {
            id:recent
            anchors.top:start.bottom; anchors.bottom:status.top; anchors.margins:10
            width:Math.min(640,panel.width); anchors.horizontalCenter:parent.horizontalCenter
            visible:studio.picking && count>0; clip:true; spacing:6
            model:studio.projects
            C.ScrollBar.vertical:C.ScrollBar {}
            keyNavigationWraps:false
            Keys.onUpPressed:if (currentIndex>0) decrementCurrentIndex(); else studio.focusTools()
            Keys.onReturnPressed:currentItem?.click()
            Keys.onEnterPressed:currentItem?.click()
            delegate:Action {
                required property var modelData
                required property int index
                objectName:"builderRecent"+index
                width:recent.width-10
                text:modelData.title
                chosen:recent.activeFocus && recent.currentIndex===index
                enabled:!studio.pending
                onClicked:studio.request({action:"read",id:modelData.id})
                contentItem:Row {
                    spacing:8
                    Caption { width:parent.width-category.width-8; text:modelData.title }
                    Caption { id:category; text:studio.tools.find(t=>t.kind===modelData.kind)?.label || "" }
                }
            }
        }
        Column {
            id:fields; enabled:!studio.pending && !studio.confirming; visible:!!studio.kind && studio.editing
            Row {
                visible:studio.fromGyro && !studio.original
                spacing:6
                Repeater {
                    model:studio.tools.slice(0,3)
                    Action {
                        required property var modelData
                        text:modelData.label; chosen:studio.kind===modelData.kind
                        onClicked:studio.kind=modelData.kind
                    }
                }
            }
            anchors.top:top.bottom; anchors.topMargin:12; width:parent.width; spacing:8
            C.TextField {
                id:name; objectName:"builderName"
                visible:!studio.original
                width:parent.width; height:44; leftPadding:16; rightPadding:16
                placeholderText:"Name"; Accessible.name:"Name"
                maximumLength:120; color:studio.host.ink; placeholderTextColor:studio.host.quietInk
                font.family:outfitFamily; font.pixelSize:studio.host.sky.chatText
                background:Rectangle { radius:studio.classic ? 0 : height/2; color:studio.host.finishColors.inset }
                onAccepted:if (studio.grid) canvas.takeFocus(); else source.forceActiveFocus()
            }
            Caption {
                visible:!!text; width:parent.width; wrapMode:Text.Wrap
                id:syntax
                text:studio.kind==="app" ? "# Page    = Counter    [ ] Task    > Link" :
                      studio.kind==="quiz" ? "Question | Answer | Alternatives" :
                      studio.kind==="website" ? "# Heading" : ""
                color:studio.host.quietInk
            }
        }
        Item {
            id:work
            width:parent.width; visible:!!studio.kind
            enabled:!studio.pending && !studio.confirming
            anchors.top:fields.visible ? fields.bottom : top.bottom
            anchors.bottom:status.top; anchors.margins:12
            C.ScrollView {
                height:parent.height
                width:panel.split ? Math.floor((parent.width-24)/2) : parent.width
                visible:studio.editing && !studio.grid
                clip:true
                C.TextArea {
                    id:source; objectName:"builderBody"
                    Accessible.name:"Content"
                    Accessible.description:studio.kind==="app" ? "One item per line. "+syntax.text :
                        studio.kind==="quiz" ? "One question per line. Put the correct answer first. Separate answers with pipes." :
                        studio.kind==="website" ? "Start headings with # and a space. Leave a blank line between paragraphs." : ""
                    padding:16
                    color:studio.host.ink; placeholderTextColor:studio.host.quietInk
                    placeholderText:"Start writing…"
                    textFormat:TextEdit.PlainText; wrapMode:TextEdit.Wrap
                    font.family:outfitFamily; font.pixelSize:studio.host.sky.chatText
                    background:Rectangle { radius:studio.host.sky.sheetRadius/2; color:studio.host.finishColors.inset }
                    onTextChanged:if (activeFocus) studio.message=""
                }
            }
            BuilderPreview {
                id:preview
                anchors.right:parent.right; height:parent.height
                width:panel.split ? Math.floor((parent.width-24)/2) : parent.width
                host:studio.host; visible:!studio.grid && (panel.split || !studio.editing)
                kind:studio.kind; title:name.text; body:studio.grid?"":source.text
            }
            BuilderCanvas {
                id:canvas; anchors.fill:parent; visible:studio.grid
                host:studio.host; navigation:studio.navigation
                kind:studio.kind; editing:studio.editing; body:source.text
                onNotice:value=>studio.message=value
                onModified:value=>{ source.text=value; studio.message="" }
            }
        }
        Caption {
            id:status; width:parent.width; horizontalAlignment:Text.AlignHCenter; anchors.bottom:actions.top; anchors.bottomMargin:8
            color:studio.host.quietInk
            text:studio.confirming ? "Discard unsaved changes?" : studio.pending ? (studio.pending==="save"?"Saving…":"Opening…") :
                 studio.message || (studio.kind ? studio.problem : "")
        }
        Flow {
            id:actions; readonly property real preferred:children.reduce((total,control)=>control.visible ? total+control.width+spacing : total,0)
            width:Math.min(parent.width,Math.max(0,preferred-spacing)); anchors.horizontalCenter:parent.horizontalCenter; anchors.bottom:parent.bottom; spacing:6
            enabled:!studio.pending
            Action {
                objectName:"builderDuet"
                visible:studio.kind==="music" && !studio.host.television && studio.host.canVisit && studio.host.projectVisits!==false && !studio.confirming
                text:studio.sharing?"Stop sharing":"Build together"
                onClicked:if (studio.sharing) { studio.endDuet(); studio.message="Stopped sharing" } else studio.startDuet()
            }
            Action {
                visible:studio.sharing && !studio.linked && !studio.confirming
                objectName:"builderConnect"
                text:"Connect"; Accessible.name:"Open Connect"
                enabled:!!studio.navigation && !studio.navigation.busy && !studio.navigation.error
                onClicked:studio.host.visitView("visit")
            }
            Action { text:"Previous"; visible:!studio.kind && studio.offset>0; onClicked:studio.list(Math.max(0,studio.offset-16)) }
            Action { text:"Next"; visible:!studio.kind && studio.next>=0; onClicked:studio.list(studio.next) }
            Action { text:"Retry"; visible:studio.picking && !!studio.message; onClicked:studio.list() }
            Action { id:keep; text:"Keep editing"; visible:studio.confirming; onClicked:studio.confirming=false }
            Action { id:discard; text:"Discard"; visible:studio.confirming; onClicked:if (studio.running || studio.createdId) studio.close(); else studio.list() }
            Action {
                objectName:"builderMode"; visible:!!studio.kind && !studio.confirming
                text:studio.editing ? (studio.kind==="quiz"?"Play":studio.kind==="app"?"Run":"Preview") : "Edit"
                Accessible.name:!studio.editing && studio.running ? "Edit in Builder" : text
                enabled:!studio.editing || !studio.problem
                onClicked:if (studio.editing) studio.showPreview(); else { studio.editing=true; studio.message=""; if (studio.grid) canvas.takeFocus(); else source.forceActiveFocus() }
            }
            Action {
                objectName:"builderSave"; visible:studio.dirty && !studio.confirming
                enabled:!studio.problem
                chosen:true; text:"Save"
                Accessible.name:studio.original?"Save changes":"Save to Library"
                onClicked:studio.save()
            }
            Action {
                objectName:"builderShelf"
                visible:studio.shortcut>=0 && !studio.running && !studio.dirty && !studio.confirming &&
                    !studio.creationPane && studio.host.activeTab===2 && !studio.host.mapOpen
                text:"Apps"; Accessible.name:"Show in Apps"
                chosen:true
                onClicked:{ studio.revealShortcut=true; studio.host.appIndex=studio.shortcut; studio.close() }
            }
            Action {
                objectName:"builderApps"
                visible:studio.kind==="app" && !!studio.original && !studio.original.fromConnect && !studio.dirty && !studio.confirming &&
                    (studio.original.pinned || !studio.problem)
                text:studio.original?.pinned ? "Remove from Apps" : "Add to Apps"
                chosen:!studio.original?.pinned
                onClicked:studio.request({action:studio.original.pinned ? "removeFromApps" : "addToApps",id:studio.original.id})
            }
            Action {
                objectName:"builderAtlas"; visible:!!studio.original && !studio.dirty
                text:"Atlas"; Accessible.name:"Show in Atlas"
                enabled:!studio.navigation?.busy
                onClicked:studio.locate()
            }
            Action {
                objectName:"builderExport"; visible:!studio.confirming && !studio.host.television &&
                    (studio.kind==="website" || studio.kind==="file")
                text:studio.kind==="website"?"Export HTML":"Export text"
                enabled:!studio.problem
                onClicked:exporter.open()
            }
        }
    }
    }
}
