pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C
import QtQuick.Dialogs as Native
import QtQuick.Layouts

Item {
    id: dock
    objectName: "conversations"
    required property var host
    required property var identity
    readonly property var person: identity?.profile || {}
    readonly property string homeName: person.homeName || qsTr("Home")
    required property var agent
    required property bool active
    required property string place
    required property bool visitVisible
    readonly property real visitWidth:television ? Math.min(width,Math.max(panel.width,width*.4)) : panel.width
    required property bool modalTool
    required property bool canLock
    signal showShared()
    signal chooseAgent()
    property bool expanded: false
    readonly property bool covering: expanded && width<920
    readonly property real reserved: width>=920 ? Math.round(visitVisible ? visitWidth : panel.width*slide.progress) : 0
    readonly property bool settled:slide.progress===(expanded ? 1 : 0)
    readonly property bool typing: panel.activeFocus
    property var previous: null
    property string mode: "inbox"
    property var to: null
    property string scope: ""
    property string scopeTitle: ""
    property string room: ""
    property bool fresh: false
    property var history: ({})
    property var topic: null
    property bool consent: false
    property bool picking: false
    property var picks: []
    property var choices: []
    property var targets: []
    property var queue: []
    readonly property var excerpts: messages.filter(m=>m.text?.trim() && picks.includes(m.id))
    readonly property string preview: excerpts.map(m=>m.text).join("\n\n")
    readonly property bool remote: choices.some(a=>a.remote && targets.includes(a.id))
    function clearReview() {
        picking=false
        choices=[]
        picks=[]
        targets=[]
        queue=[]
        consent=false
    }
    function askNext() {
        if (!expanded || !active || !queue.length || !excerpts.length || !picking) { clearReview(); return }
        const id=queue[0]
        queue=queue.slice(1)
        request({op:"ask",agent:id,messageIds:excerpts.map(m=>m.id),to:to,confirm:true,requestId:identity.requestId()})
    }
    required property string location
    // An explicit discussion belongs only to the chosen location. Never
    // retarget a draft, upload, queued agent request or late room reply.
    onLocationChanged: {
        if (!scope || scope===location) return
        timeout.stop()
        pending=""
        releaseMedia(true)
        clearReview()
        scope=""
        scopeTitle=""
        roster={}
        messages=[]
        selected=[]
        history={}
        topic=null
        room=""
        to=null
        title=""
        fresh=false
        input.clear()
        warning=""
        inboxPage=0
        mode="inbox"
        refresh()
    }
    readonly property string audience: scope ? scopeTitle : qsTr("Conversations")
    property string title: ""
    property var roster: ({})
    property var selected: []
    property var messages: []
    property var drafts: ({})
    property int inboxPage: 0
    function turnPage(delta) {
        if (pending || inboxPage+delta<0) return
        inboxPage+=delta
        inbox.contentItem.contentY=0
        refresh()
    }
    property int serial: 810000
    property string pending: ""
    property string operation: ""
    property string warning: ""
    readonly property bool sending: !!pending && ["send","ask","upload","download"].includes(operation)
    property string pickerKey: ""
    property var attachment: null
    property int uploaded: 0
    property var opening: null
    property int received: 0
    property var media: null
    function mediaName(type) {
        return type==="image" ? qsTr("Photo") : type==="audio" ? qsTr("Audio") : qsTr("Video")
    }
    function releaseMedia(selection) {
        if (operation==="download" || (selection && operation==="upload")) pending=""
        media=null
        opening=null
        received=0
        if (selection) {
            pickerKey=""
            attachment=null
            uploaded=0
        }
        fileSession?.releaseConversationMedia(selection)
    }
    function chooseFile(url) {
        const current=pickerKey
        if (!current || current!==key || !expanded || !active || mode!=="chat" || picking || sending) {
            pickerKey=""
            return
        }
        // selectedFile refers to the live dialog. Read it before unloading it.
        const file=fileSession.chooseConversationFile(url)
        pickerKey=""
        attachment=file.upload ? file : null
        uploaded=0
        drafts[key]={text:input.text}
        warning=attachment ? "" : qsTr("Choose a photo, audio or video up to 16 MiB")
        input.forceActiveFocus()
    }
    function openFile(row) {
        if (!expanded || !active || mode!=="chat" || sending || picking || !row.attachment || !row.id) return
        pending="" // supersede the read
        releaseMedia(false)
        opening=row
        request({op:"download",message:row.id,offset:0})
    }
    function nextChunk(result) {
        const uploading=operation==="upload"
        const size=uploading ? attachment?.bytes : opening?.attachment?.bytes
        const offset=uploading ? uploaded : received
        if (!active || !expanded || mode!=="chat" || !size ||
                result.offset!==Math.min(offset+49152,size)) { failed(); return }
        if (uploading) {
            uploaded=result.offset
            send()
            return
        }
        const part=fileSession.receiveConversationFile(opening.attachment.mime,size,received,result.data)
        if (part.offset!==result.offset || (part.offset===size && !part.media)) { failed(); return }
        received=part.offset
        if (received<size) request({op:"download",message:opening.id,offset:received})
        else {
            opening=null
            media=part.media
        }
    }
    readonly property bool gyro: mode==="gyro"
    readonly property bool writing: gyro || mode==="chat"
    readonly property string key: gyro ? JSON.stringify(["agent",scope,topic?.id || "new"]) : JSON.stringify([room || scope,to,fresh])
    readonly property var peers: (roster.people || []).filter(p=>p.id!==roster.me?.id)
    readonly property var lines: gyro ? (history.session ? (topic?.turns || []).map(
        (text,i)=>({name:i%2 ? "Gyro" : identity?.name || "",text:text})) : []) : messages
    z: 20000

    QtObject {
        id: theme
        readonly property var mood: ({family:outfitFamily})
        readonly property var finishColors: dock.host.finishColors
        readonly property bool immediate: systemStill
    }
    function moveFocus(item,forward,event) {
        event.accepted=television && expanded && ["inbox","new","lock"].includes(mode)
        if (!event.accepted) return
        // A TV remote must reach every action even if the platform's
        // keyboard Tab policy skips buttons or includes scroll containers.
        // Use panel layout order, including the live thread delegates.
        const stops=[]
        function collect(parent) {
            for (const child of parent.visibleChildren) {
                if (!child.enabled) continue
                if (child.remoteStop) stops.push(child)
                else collect(child)
            }
        }
        collect(controls)
        const index=stops.indexOf(item)
        if (index<0) return
        const next=(index+(forward ? 1 : -1)+stops.length)%stops.length
        stops[next].forceActiveFocus(Qt.TabFocusReason)
    }
    component Action: RouteButton {
        id:action
        readonly property bool remoteStop:true
        host:theme
        Keys.onDownPressed:e=>dock.moveFocus(action,true,e)
        Keys.onUpPressed:e=>dock.moveFocus(action,false,e)
    }
    component Label: Text {
        font.family:outfitFamily; font.pixelSize:16
        color:dock.host.ink; textFormat:Text.PlainText
        elide:Text.ElideRight; verticalAlignment:Text.AlignVCenter
    }
    component Entry: C.TextField {
        id:field
        readonly property bool remoteStop:true
        width:parent.width; height:40; font.pixelSize:16; font.family:outfitFamily
        color:surface.ink; placeholderTextColor:surface.secondary
        Accessible.name:placeholderText
        Keys.onDownPressed:e=>dock.moveFocus(field,true,e)
        Keys.onUpPressed:e=>dock.moveFocus(field,false,e)
        background:ControlFrost {
            id:surface; mood:dock.host.finishColors
            bright:false; resting:true; keyboard:field.activeFocus
        }
    }
    component Option: C.CheckBox {
        id:option
        readonly property bool remoteStop:true
        width:parent.width
        Keys.onSelectPressed:e=>{ if (!e.isAutoRepeat) click() }
        Keys.onReturnPressed:e=>{ if (!e.isAutoRepeat) click() }
        Keys.onDownPressed:e=>dock.moveFocus(option,true,e)
        Keys.onUpPressed:e=>dock.moveFocus(option,false,e)
        contentItem:Label { leftPadding:parent.indicator.width+parent.spacing; text:parent.text }
    }
    component ProfileSettings: C.ScrollView {
        id:settings
        objectName:"profileSettings"
        clip:true; contentWidth:availableWidth
        readonly property bool admin:dock.person.role==="admin"
        function edit(field,event) {
            event.accepted=television
            if (event.accepted && !event.isAutoRepeat) {
                pad.entry=field
                keypad.open()
            }
        }
        C.Popup {
            id:keypad
            objectName:"profileKeypad"
            parent:C.Overlay.overlay
            anchors.centerIn:parent
            focus:true; modal:true; padding:10
            onOpened:pad.focusAt(0)
            onClosed:{
                if (pad.entry) pad.entry.forceActiveFocus(Qt.TabFocusReason)
                pad.entry=null
            }
            background:Rectangle { color:theme.finishColors.inset; radius:dock.host.sky.sheetRadius }
            contentItem:Column {
                spacing:8
                Label {
                    width:pad.width; height:32
                    horizontalAlignment:Text.AlignHCenter
                    text:!pad.entry?.length ? pad.entry?.placeholderText || "" :
                         pad.letters ? pad.entry.text : "•".repeat(pad.entry.length)
                }
                ProfilePad {
                    id:pad
                    objectName:"profilePad"
                    entry:null; host:theme; letters:entry===homeName
                    onDone:accepted=>{
                        const name=letters
                        keypad.close()
                        if (!accepted) return
                        if (name) { if (save.enabled) save.click() }
                        else settings.manage()
                    }
                }
            }
        }
        property var others:[]
        property string target:""
        readonly property var selected:others.find(p=>p.id===target)
        readonly property var roles:["member","child","admin"]
        readonly property var roleLabels:[qsTr("Member"),qsTr("Child"),qsTr("Admin")]
        property string role:""
        function select(person) {
            password.clear()
            target=person?.id || ""
            role=person?.role || ""
            resetRights()
        }
        function resetRights() {
            const current=selected?.role==="child" && role==="child"
            shared.checked=current && selected.shared
            chat.checked=current && selected.homeChat
            ai.checked=current && selected.ai
        }
        function manage() {
            if (!admin || password.length<6) return
            const update={op:"manage",pin:password.text}
            password.clear()
            if (selected) {
                update.target=target
                update.role=role
                if (role==="child") {
                    update.shared=shared.checked
                    update.homeChat=chat.checked
                    update.ai=ai.checked
                }
            }
            const result=dock.identity.transact(update)
            dock.warning=result.error || ""
            if (result.error) return
            others=result.profiles.filter(p=>p.id!==dock.person.id)
            if (!others.length) dock.warning=qsTr("No other profiles")
            if (update.target) dock.warning=qsTr("Saved")
            const index=Math.max(0,others.findIndex(p=>p.id===target))
            people.currentIndex=index
            select(others[index])
        }
        Column {
            width:settings.availableWidth; spacing:8
            Label {
                text:settings.roleLabels[settings.roles.indexOf(dock.person.role)] || ""
                color:dock.host.quietInk
            }
            RowLayout {
                width:parent.width
                Entry {
                    id:homeName; objectName:"profileHomeName"
                    Layout.fillWidth:true; maximumLength:40
                    placeholderText:qsTr("Home name")
                    text:dock.homeName
                    Keys.onReturnPressed:e=>settings.edit(homeName,e)
                    Keys.onSelectPressed:e=>settings.edit(homeName,e)
                    onAccepted:if (save.enabled) save.click()
                }
                Action {
                    id:save; objectName:"saveHomeName"
                    text:qsTr("Save"); hint:qsTr("Save Home name")
                    enabled:!!homeName.text.trim() && homeName.text.trim()!==dock.homeName
                    onClicked:{
                        const result=dock.identity.transact({op:"preferences",homeName:homeName.text.trim()})
                        dock.warning=result.error || ""
                        if (!result.error) homeName.text=result.profile.homeName
                    }
                }
            }
            Action {
                visible:settings.admin && !television && !!fileSession?.backupAvailable
                width:parent.width; text:qsTr("Account"); glyph:"account"; showLabel:true
                onClicked:if (!fileSession.openAccount()) dock.warning=qsTr("Couldn’t open the browser.")
            }
            C.ComboBox {
                id:people; objectName:"managePerson"; width:parent.width
                readonly property bool remoteStop:true
                model:settings.others; textRole:"name"
                visible:!!settings.others.length; Accessible.name:qsTr("Profile")
                onActivated:index=>settings.select(settings.others[index])
                Keys.onDownPressed:e=>{ if (popup.visible) e.accepted=false; else dock.moveFocus(people,true,e) }
                Keys.onUpPressed:e=>{ if (popup.visible) e.accepted=false; else dock.moveFocus(people,false,e) }
                Keys.onReturnPressed:e=>{ if (popup.visible || !television) e.accepted=false; else popup.open() }
            }
            RowLayout {
                width:parent.width; visible:!!settings.selected
                Repeater {
                    model:settings.roles
                    delegate:Action {
                        required property int index
                        required property string modelData
                        objectName:"manage-"+modelData
                        text:settings.roleLabels[index]; Layout.fillWidth:true
                        chosen:modelData===settings.role
                        onClicked:if (!chosen) {
                            password.clear()
                            settings.role=modelData
                            settings.resetRights()
                        }
                    }
                }
            }
            Column {
                visible:settings.role==="child"; width:parent.width
                Option { id:shared; objectName:"grantShared"; text:qsTr("Shared folder and existing files") }
                Option { id:chat; objectName:"grantHomeChat"; text:qsTr("Home chat and history") }
                Option { id:ai; objectName:"grantAI"; text:qsTr("Allow AI") }
            }
            Label {
                width:parent.width; visible:!!settings.selected && settings.selected.role!==settings.role
                wrapMode:Text.Wrap
                text:settings.role==="admin" ? qsTr("Can manage profiles and billing.") :
                    settings.role==="member" ? qsTr("Allows Shared, Home history, AI and Visits.") :
                    qsTr("Visits require approved contacts.")
            }
            Entry {
                id:password; objectName:"managePIN"; visible:settings.admin
                placeholderText:qsTr("Admin PIN")
                maximumLength:12; echoMode:TextInput.Password; passwordMaskDelay:0
                inputMethodHints:Qt.ImhDigitsOnly | Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
                validator:RegularExpressionValidator { regularExpression:/[0-9]{0,12}/ }
                Keys.onReturnPressed:e=>settings.edit(password,e)
                Keys.onSelectPressed:e=>settings.edit(password,e)
                onAccepted:settings.manage()
            }
            Action {
                objectName:"manageProfiles"
                width:parent.width; visible:settings.admin
                text:settings.selected ? qsTr("Save permissions") : qsTr("Manage profiles")
                enabled:password.length>=6
                onClicked:settings.manage()
            }
        }
    }
    function browse(id="",label="") {
        if (!active || sending || (id && id!==location)) return
        scope=id
        scopeTitle=label
        roster={}
        inboxPage=0
        go("inbox")
        open()
    }
    function open() {
        if (!active || expanded) return
        previous=host.activeFocusItem
        expanded=true
        refresh()
        if (writing && input.visible) input.forceActiveFocus()
        else closeAction.forceActiveFocus()
    }
    function close() {
        clearReview()
        releaseMedia(true)
        expanded=false
        if (!sending) pending=""
        if (previous && previous.visible && previous.enabled) previous.forceActiveFocus()
        else handle.forceActiveFocus()
        previous=null
    }
    onActiveChanged: if (!active && expanded) close()
    // Names are free text. Keep a person called Home distinct from broadcasts.
    function audienceName(recipient,name) {
        if (recipient==="home") return qsTr("Everyone at %1").arg(homeName)
        if (Array.isArray(recipient)) return qsTr("Group · %1").arg(name)
        return name
    }
    function start(recipient,name) { go("chat",recipient,name,"",true) }
    function go(next,recipient=null,name="",thread="",create=false) {
        if (sending) return
        pending=""
        releaseMedia(true)
        warning=""
        clearReview()
        messages=[]
        selected=[]
        if (next==="new") inboxPage=0
        mode=next
        fresh=create
        topic=null
        history={}
        consent=false
        room=thread
        to=recipient
        title=next==="chat" ? audienceName(recipient,name) : name
        input.text=drafts[key]?.text || ""
        change.replay()
        refresh()
        if (writing && input.visible) input.forceActiveFocus()
        else closeAction.forceActiveFocus()
    }
    function back() {
        if (media || opening) { releaseMedia(false); input.forceActiveFocus() }
        else if (picking && !sending) clearReview()
        else if (mode==="inbox" || sending) close()
        else go("inbox")
    }
    function request(value) {
        if (pending || !expanded || !active) return
        if (!["agents","upload","download"].includes(value.op)) {
            if (room && value.op!=="list") value.room=room
            else if (scope && value.op!=="ask") value.scope=scope
        }
        if (fresh && value.op==="send") value.start=true
        operation=value.op
        serial=serial>=899999 ? 810000 : serial+1
        pending="household-"+serial
        timeout.restart()
        if (!fileSession?.household(pending,gyro ? "scopedGyro" : "people",value)) failed()
    }
    function failed(reason="") {
        pending=""
        if (opening || media) releaseMedia(false)
        clearReview()
        warning=reason || qsTr("Try again")
    }
    function refresh() {
        // Continue checking the room grant while the reader is open.
        if (!expanded || !active || pending || picking || opening) return
        if (mode==="inbox" || mode==="new") request(inboxPage ? {op:"list",page:inboxPage} : {op:"list"})
        else if (mode==="chat" && !fresh) request({op:"read",to:to})
        else if (gyro && !agent.disabledByHost && !history.topics) request({op:"list"})
    }
    function send() {
        if ((!input.text.trim() && !attachment) || sending || !active || !expanded || picking || media) return
        if (gyro) {
            if (pending || !history.session || agent.disabledByHost || (history.cloud && !consent)) return
            request({op:"send",session:history.session,topicId:topic?.id || "",
                     revision:topic?.revision || "",text:input.text,share:consent})
            consent=false
            return
        }
        if (mode!=="chat") return
        // Retry only this exact message. Removing a file, editing its caption
        // or choosing another file must not replay a previous send.
        const upload=attachment?.upload
        if (!drafts[key]?.id || drafts[key].text!==input.text || drafts[key].upload!==upload)
            drafts[key]={text:input.text,id:identity.requestId(),upload:upload}
        pending="" // supersede a refresh, never a send
        if (attachment && uploaded<attachment.bytes) {
            request({op:"upload",upload:attachment.upload,offset:uploaded})
            return
        }
        const value={op:"send",to:to,text:input.text,requestId:drafts[key].id}
        if (attachment) value.attachment=attachment.upload
        request(value)
    }
    Timer { id:timeout; interval:dock.gyro || dock.operation==="ask" ? 120000 : 15000; onTriggered:if (dock.pending) dock.failed() }
    Timer { running:dock.expanded && dock.host.active && !dock.gyro; repeat:true; interval:4000; onTriggered:dock.refresh() }
    Connections {
        target: fileSession
        function onFailed() {
            dock.pending=""
            dock.releaseMedia(true)
            dock.clearReview()
            dock.messages=[]
        }
        function onHouseholdReply(id,result) {
            if (!id || id!==dock.pending) return
            timeout.stop()
            dock.pending=""
            if (result.error) {
                // A refusal is different from an unacknowledged transfer.
                // Discard pending media on denial. A timeout keeps its replay IDs.
                if (!dock.gyro && !["agents","ask"].includes(dock.operation)) {
                    dock.releaseMedia(true)
                    dock.messages=[]
                    dock.roster={}
                }
                dock.failed(result.error)
                return
            }
            dock.warning=""
            if (dock.operation==="upload" || dock.operation==="download") {
                dock.nextChunk(result)
                return
            }
            if (dock.operation==="agents") {
                dock.choices=result.agents || []
                if (!dock.choices.length) dock.failed(qsTr("No connected agents"))
                return
            }
            if (dock.gyro) {
                if (dock.operation==="list") dock.history=result
                else if (result.topic) {
                    if (dock.operation==="send") delete dock.drafts[dock.key]
                    dock.consent=false
                    dock.topic=result.topic
                    input.text=dock.drafts[dock.key]?.text || ""
                    input.forceActiveFocus()
                } else dock.failed()
                return
            }
            if (dock.operation==="list") {
                dock.roster=result
                return
            }
            if ((dock.room && result.room!==dock.room) || (dock.fresh && !result.room)) { dock.failed(); return }
            if (dock.operation==="send") {
                dock.releaseMedia(true)
                input.clear()
                delete dock.drafts[dock.key]
                if (result.room) dock.room=result.room
                dock.fresh=false
            }
            if (dock.operation==="ask" && dock.queue.length && dock.expanded) {
                dock.askNext()
                return
            }
            if (dock.operation==="ask") dock.clearReview()
            const rows=result.messages || []
            if (rows.length!==dock.messages.length || rows[rows.length-1]?.id!==dock.messages[dock.messages.length-1]?.id) {
                const follow=log.atYEnd || !dock.messages.length || dock.operation==="send"
                dock.messages=rows
                if (follow) Qt.callLater(()=>log.positionViewAtEnd())
            }
        }
    }
    Loader {
        active:!!dock.pickerKey
        onLoaded:item.open()
        sourceComponent:Component {
            Native.FileDialog {
                objectName:"conversationFilePicker"
                title:qsTr("Attach media")
                fileMode:Native.FileDialog.OpenFile
                nameFilters:[qsTr("Media (*.jpg *.jpeg *.png *.mp3 *.wav *.m4a *.weba *.webm *.mp4 *.m4v *.mov)")]
                onAccepted:dock.chooseFile(selectedFile)
                onRejected:dock.pickerKey=""
            }
        }
    }
    // On TV, the controller's right shoulder opens the same dock as the rail.
    Shortcut {
        sequence:"PgDown"; autoRepeat:false
        enabled:television && dock.active && !dock.expanded && !dock.visitVisible &&
                !dock.modalTool && !!dock.host.headerEnabled && !dock.host.editingText
        onActivated:dock.browse()
    }
    Shortcut { sequence:"Ctrl+Shift+G"; enabled:dock.active && !dock.visitVisible; onActivated:dock.expanded ? dock.close() : dock.scope ? dock.browse() : dock.open() }
    RouteMotion { id:slide; kind:RouteMotion.Pane; presented:dock.expanded }
    RouteMotion { id:change; kind:RouteMotion.Page }
    Action {
        id:handle
        objectName:"openConversations"
        text:qsTr("Conversations"); glyph:"visit"
        anchors.right:parent.right; anchors.rightMargin:8
        anchors.verticalCenter:parent.verticalCenter
        visible:dock.active && !dock.expanded && !dock.visitVisible
        onClicked:dock.scope ? dock.browse() : dock.open()
    }
    MouseArea { anchors.fill:parent; visible:dock.covering; onClicked:dock.close() }
    FocusScope {
        id:panel
        objectName:"conversationPanel"
        x:dock.width-width*slide.progress
        height:dock.height
        width:Math.min(dock.width,Math.max(332,Math.min(410,dock.width*.29)))
        enabled:dock.expanded; visible:dock.expanded || slide.progress>0
        clip:true
        // Keep Home's single-letter and Atlas navigation shortcuts out of drafts.
        Keys.onShortcutOverride:event=>{
            if (!(event.modifiers & (Qt.ControlModifier | Qt.MetaModifier | Qt.AltModifier)))
                event.accepted=true
        }
        Keys.onEscapePressed:dock.back()
        Keys.onBackPressed:dock.back()
        Rectangle { anchors.fill:parent; color:theme.finishColors.inset }
        MouseArea { anchors.fill:parent; onWheel:event=>event.accepted=true }
        Loader {
            anchors.fill:parent
            active:!!dock.media && dock.expanded
            sourceComponent:Component {
                HomeMedia {
                    host:({mood:{ink:dock.host.ink,rule:dock.host.rule,focus:dock.host.mint,
                                 family:outfitFamily,type:dock.host.sky},
                           finishColors:dock.host.finishColors,current:0,rows:[{title:dock.mediaName(dock.media?.kind)}]})
                    media:dock.media
                    privateView:true
                    onBackRequested:dock.back()
                }
            }
        }
        ColumnLayout {
            id:controls
            visible:!dock.media
            anchors.fill:parent; anchors.margins:14; spacing:10
            RowLayout {
                Layout.fillWidth:true
                Action {
                    visible:dock.mode!=="inbox" || !!dock.scope; glyph:"back"; text:qsTr("Back")
                    enabled:!dock.sending; onClicked:dock.mode==="inbox" ? dock.browse() : dock.back()
                }
                Label {
                    Layout.fillWidth:true; font.pixelSize:20
                    text:dock.mode==="inbox" ? dock.audience : dock.mode==="new" ? qsTr("People") : dock.title
                    maximumLineCount:2; wrapMode:Text.Wrap
                }
                Action {
                    visible:dock.mode==="inbox"; glyph:"add"; text:qsTr("People")
                    hint:qsTr("People · New conversation"); showLabel:dock.mode==="inbox" && panel.width>=380
                    onClicked:dock.go("new")
                }
                Action {
                    visible:dock.mode==="chat" && !dock.fresh && !dock.agent.disabledByHost && !television &&
                        !dock.attachment && dock.messages.some(m=>m.text?.trim())
                    enabled:!dock.pending; glyph:"orbit"; text:qsTr("Ask agents")
                    chosen:dock.picking
                    onClicked:{
                        if (dock.picking) dock.clearReview()
                        else { dock.picking=true; dock.request({op:"agents"}) }
                    }
                }
                Action { id:closeAction; objectName:"closeConversations"; text:qsTr("Close"); glyph:"close"; onClicked:dock.close() }
            }
            Label {
                Layout.fillWidth:true; font.pixelSize:14; color:dock.host.quietInk
                visible:!!dock.scope && dock.mode!=="inbox"; text:dock.scopeTitle
            }
            Label {
                Layout.fillWidth:true
                visible:!!text
                text:dock.gyro ? dock.agent.warning || "" : dock.warning
                wrapMode:Text.Wrap
            }
            C.ScrollView {
                id:inbox
                objectName:"conversationInbox"
                visible:!dock.writing && dock.mode!=="lock"
                Layout.fillWidth:true; Layout.fillHeight:true
                contentWidth:availableWidth; clip:true
                opacity:change.progress
                Column {
                    width:parent.width; spacing:8
                    Action {
                        objectName:"locationConversation"
                        visible:dock.mode==="inbox" && !dock.scope && !!dock.location && !!dock.place && dock.place!=="Home"
                        width:parent.width; glyph:"atlas"; text:dock.place; showLabel:true
                        onClicked:dock.browse(dock.location,dock.place)
                    }
                    Action {
                        objectName:"gyroConversation"
                        visible:dock.mode==="inbox"; width:parent.width; text:"Gyro"; glyph:"orbit"; showLabel:true
                        onClicked:dock.go("gyro",null,"Gyro")
                    }
                    Action {
                        objectName:"homeConversation"
                        visible:dock.mode==="inbox" && !!dock.person.homeChat
                        width:parent.width; text:dock.homeName; glyph:"home"; showLabel:true
                        hint:dock.audienceName("home",text)
                        onClicked:dock.start("home",text)
                    }
                    Action {
                        objectName:"profileConnections"
                        visible:(dock.mode==="inbox" || dock.mode==="new") && !dock.modalTool && dock.host.canVisit
                        width:parent.width; text:qsTr("Connections"); glyph:"visit"; showLabel:true
                        onClicked:{ dock.close(); dock.host.openFamily() }
                    }
                    Repeater {
                        model:dock.mode==="new" ? dock.peers : dock.roster.threads || []
                        delegate: Action {
                            required property var modelData
                            width:parent.width; chosen:dock.selected.includes(modelData.id) || !!modelData.unread
                            text:dock.audienceName(modelData.to,modelData.name)+(!dock.scope && modelData.scopeTitle ? " · "+modelData.scopeTitle : "")+(modelData.subject ? " · "+modelData.subject.slice(0,32) : "")+(modelData.unread ? "  ·  "+modelData.unread : "")
                            onClicked:{
                                const id=modelData.id
                                if (dock.mode!=="new") dock.go("chat",modelData.to,modelData.name,modelData.room || "")
                                else dock.selected=chosen ? dock.selected.filter(i=>i!==id) : [...dock.selected,id]
                            }
                        }
                    }
                    Label {
                        width:parent.width; visible:dock.mode==="new" && !dock.peers.length
                        text:qsTr("No other profiles"); horizontalAlignment:Text.AlignHCenter
                    }
                }
            }
            RowLayout {
                visible:dock.mode==="inbox" && (dock.inboxPage>0 || !!dock.roster.more)
                Layout.alignment:Qt.AlignHCenter
                Action { text:qsTr("Newer conversations"); glyph:"back"; enabled:!dock.pending && dock.inboxPage>0; onClicked:dock.turnPage(-1) }
                Action { text:qsTr("Older conversations"); glyph:"forward"; enabled:!dock.pending && !!dock.roster.more; onClicked:dock.turnPage(1) }
            }
            RowLayout {
                visible:dock.mode==="inbox" && !dock.modalTool && !dock.scope
                Action {
                    objectName:"profileAction"
                    Layout.fillWidth:true; Layout.minimumWidth:0; glyph:"account"; showLabel:true
                    text:[dock.identity?.name,dock.homeName].filter(Boolean).join(" · ")
                    hint:qsTr("%1 · Profile settings").arg(text)
                    onClicked:dock.go("lock",null,dock.identity.name)
                }
                Action {
                    objectName:"sharedAction"; visible:!!dock.person.shared
                    Layout.fillWidth:true; text:qsTr("Shared"); glyph:"folder"; showLabel:true
                    onClicked:{ dock.close(); dock.showShared() }
                }
            }
            // Destroy the PIN, access list and pending edits on Back, close or lock.
            Loader {
                Layout.fillWidth:true; Layout.fillHeight:true
                visible:dock.mode==="lock"
                active:visible && dock.expanded && dock.active
                sourceComponent:Component { ProfileSettings {} }
            }
            Action {
                visible:dock.mode==="lock"; Layout.fillWidth:true
                enabled:dock.canLock
                text:enabled ? qsTr("Lock and switch") : qsTr("Finish editing first")
                onClicked:dock.identity.lockHome()
            }
            Action {
                visible:dock.mode==="new"; Layout.fillWidth:true
                text:qsTr("Message"); enabled:!!dock.selected.length
                onClicked:{
                    const ids=dock.selected.slice().sort()
                    dock.start(ids.length>1 ? ids : ids[0],dock.peers.filter(p=>ids.includes(p.id)).map(p=>p.name).join(", "))
                }
            }
            Label {
                visible:dock.gyro && !!text; Layout.fillWidth:true; color:dock.host.quietInk
                text:dock.agent.disabledByHost ? qsTr("AI Off") : dock.history.session ?
                     (dock.history.cloud ? qsTr("Remote") : qsTr("Local"))+" · "+dock.history.model : ""
            }
            Action {
                visible:dock.gyro && !!dock.topic; enabled:!dock.pending
                text:qsTr("New conversation"); glyph:"add"; showLabel:true
                onClicked:dock.go("gyro",null,"Gyro")
            }
            ListView {
                visible:dock.gyro && !dock.topic && count>0
                Layout.fillWidth:true; Layout.fillHeight:true; clip:true; spacing:6
                model:dock.history.topics || []
                delegate:Action {
                    required property var modelData
                    width:ListView.view.width; text:modelData.name; enabled:!dock.pending
                    onClicked:dock.request({op:"topic",topicId:modelData.id,revision:modelData.revision})
                }
            }
            ListView {
                id:log
                visible:dock.writing && !(dock.gyro && !dock.topic && dock.history.topics?.length); Layout.fillWidth:true; Layout.fillHeight:true
                model:dock.lines; spacing:14; clip:true; opacity:change.progress
                onCountChanged:if (dock.gyro) Qt.callLater(()=>log.positionViewAtEnd())
                delegate: Column {
                    required property var modelData
                    width:log.width; spacing:4
                    Label {
                        width:parent.width; color:dock.host.quietInk; font.pixelSize:14
                        text:(parent.modelData.agent ? qsTr("Agent")+" · " : "")+parent.modelData.name
                    }
                    Action {
                        visible:dock.picking && !!parent.modelData.text?.trim()
                        width:parent.width; enabled:!dock.pending
                        chosen:dock.picks.includes(parent.modelData.id)
                        text:chosen ? qsTr("Selected") : qsTr("Select")
                        onClicked:{
                            const id=parent.modelData.id
                            dock.picks=chosen ? dock.picks.filter(m=>m!==id) : [...dock.picks,id]
                        }
                    }
                    Action {
                        objectName:"openMessageMedia"
                        visible:!dock.picking && !!parent.modelData.attachment
                        enabled:!dock.sending
                        glyph:"open"; showLabel:true
                        text:visible ? dock.mediaName(parent.modelData.attachment.mime.split("/")[0]) : ""
                        onClicked:dock.openFile(parent.modelData)
                    }
                    Label { width:parent.width; visible:!!text; text:parent.modelData.text; wrapMode:Text.Wrap }
                }
            }
            C.ScrollView {
                visible:dock.picking && !!dock.choices.length
                Layout.fillWidth:true; Layout.preferredHeight:Math.min(agents.height,panel.height*.39)
                clip:true; contentWidth:availableWidth
                Column {
                    id:agents; width:parent.width; spacing:6
                    Label {
                        width:parent.width; text:dock.preview || qsTr("Select messages")
                        wrapMode:Text.Wrap
                    }
                    Repeater {
                        model:dock.choices
                        delegate:Action {
                            required property var modelData
                            width:parent.width; enabled:!dock.pending
                            chosen:dock.targets.includes(modelData.id)
                            text:(modelData.remote ? qsTr("Remote") : qsTr("Local"))+" · "+modelData.name
                            onClicked:dock.targets=chosen ? dock.targets.filter(a=>a!==modelData.id) :
                                [...dock.targets,modelData.id]
                        }
                    }
                    Label {
                        visible:dock.remote
                        text:qsTr("Provider charges may apply"); width:parent.width; wrapMode:Text.Wrap
                    }
                }
            }
            Action {
                visible:dock.picking; Layout.fillWidth:true
                enabled:!dock.pending && dock.excerpts.length>0 && dock.targets.length>0 && dock.preview.length<=2000
                text:dock.preview.length>2000 ? qsTr("Select less text") : qsTr("Send to selected agents")
                onClicked:{ dock.queue=dock.targets.slice(); dock.askNext() }
            }
            Action {
                visible:dock.gyro && !dock.history.session && !dock.agent.disabledByHost && !dock.modalTool
                text:qsTr("Open Gyro"); Layout.fillWidth:true
                onClicked:{ dock.close(); dock.chooseAgent() }
            }
            Action {
                visible:composer.visible && !!dock.place
                Layout.maximumWidth:panel.width-28
                glyph:"add"; showLabel:true; text:dock.scopeTitle || dock.place; hint:qsTr("Add title")
                enabled:!dock.sending
                onClicked:{
                    input.insert(input.cursorPosition,"“"+text+"” ")
                    dock.consent=false
                    dock.drafts[dock.key]={text:input.text}
                    input.forceActiveFocus()
                }
            }
            Action {
                visible:dock.gyro && !!dock.history.cloud
                text:qsTr("Share with ")+ (dock.history.provider || "")
                chosen:dock.consent; enabled:!dock.pending
                Accessible.checkable:true; Accessible.checked:dock.consent
                onClicked:dock.consent=!dock.consent
            }
            RowLayout {
                visible:!!dock.attachment || !!dock.opening
                Layout.fillWidth:true
                Label {
                    Layout.fillWidth:true
                    text:dock.opening ? qsTr("Opening…") : dock.attachment ?
                        dock.mediaName(dock.attachment.kind)+(dock.sending ?
                            " · "+Math.floor(100*dock.uploaded/dock.attachment.bytes)+"%" : "") : ""
                }
                Action {
                    glyph:"close"; text:dock.opening ? qsTr("Cancel download") : qsTr("Remove attachment")
                    enabled:!dock.sending || !!dock.opening || dock.operation==="upload"
                    onClicked:{ dock.releaseMedia(!dock.opening); input.forceActiveFocus() }
                }
            }
            RowLayout {
                id:composer
                visible:dock.writing && !dock.picking && (!dock.gyro || !!dock.history.session)
                Action {
                    objectName:"attachMessageMedia"
                    visible:!television && dock.mode==="chat" && !dock.attachment
                    text:qsTr("Attach media"); glyph:"upload"
                    enabled:!dock.sending && !dock.pickerKey
                    onClicked:dock.pickerKey=dock.key
                }
                C.TextField {
                    id: input
                    objectName:"conversationInput"
                    Layout.fillWidth:true; Layout.minimumWidth:0; implicitHeight:44
                    placeholderText:qsTr("Message"); maximumLength:2000
                    readOnly:dock.sending
                    font.family:outfitFamily; font.pixelSize:16
                    color:surface.ink; placeholderTextColor:surface.secondary
                    background:ControlFrost { id:surface; mood:theme.finishColors; bright:false; resting:true; keyboard:input.activeFocus }
                    onTextEdited:{ dock.consent=false; dock.drafts[dock.key]={text:text} }
                    onAccepted:if (!dock.attachment) dock.send()
                }
                Action {
                    glyph:"forward"; text:qsTr("Send")
                    enabled:(!!input.text.trim() || !!dock.attachment) && !dock.sending && (!dock.gyro || (!dock.pending && (!dock.history.cloud || dock.consent)))
                    onClicked:dock.send()
                }
            }
        }
    }
}
