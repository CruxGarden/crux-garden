pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C
import QtQuick.Layouts

Item {
    id: dock
    objectName: "conversations"
    required property var host
    required property var identity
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
    readonly property string preview: messages.filter(m=>picks.includes(m.id)).map(m=>m.text).join("\n\n")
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
        if (!expanded || !active || !queue.length) { clearReview(); return }
        const id=queue[0]
        queue=queue.slice(1)
        request({op:"ask",agent:id,messageIds:picks,to:to,confirm:true,requestId:identity.requestId()})
    }
    required property string location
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
    readonly property bool sending: !!pending && (operation==="send" || operation==="ask")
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
    component Action: RouteButton { host: theme }
    component Label: Text {
        font.family:outfitFamily; font.pixelSize:16
        color:dock.host.ink; textFormat:Text.PlainText
        elide:Text.ElideRight; verticalAlignment:Text.AlignVCenter
    }
    function browse(id="",label="") {
        if (!active || sending) return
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
        expanded=false
        if (!sending) pending=""
        if (previous && previous.visible && previous.enabled) previous.forceActiveFocus()
        else handle.forceActiveFocus()
        previous=null
    }
    onActiveChanged: if (!active && expanded) close()
    function start(recipient,name) { go("chat",recipient,name,"",true) }
    function go(next,recipient=null,name="",thread="",create=false) {
        if (sending) return
        pending=""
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
        title=name
        input.text=drafts[key]?.text || ""
        change.replay()
        refresh()
        if (writing && input.visible) input.forceActiveFocus()
        else closeAction.forceActiveFocus()
    }
    function back() {
        if (picking && !sending) clearReview()
        else if (mode==="inbox" || sending) close()
        else go("inbox")
    }
    function request(value) {
        if (pending || !expanded || !active) return
        if (value.op!=="agents") {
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
        clearReview()
        warning=reason || qsTr("Try again")
    }
    function refresh() {
        if (!expanded || !active || pending || picking) return
        if (mode==="inbox" || mode==="new") request(inboxPage ? {op:"list",page:inboxPage} : {op:"list"})
        else if (mode==="chat" && !fresh) request({op:"read",to:to})
        else if (gyro && !agent.disabledByHost && !history.topics) request({op:"list"})
    }
    function send() {
        if (!input.text.trim() || sending || !active || !expanded) return
        if (gyro) {
            if (pending || !history.session || agent.disabledByHost || (history.cloud && !consent)) return
            request({op:"send",session:history.session,topicId:topic?.id || "",
                     revision:topic?.revision || "",text:input.text,share:consent})
            consent=false
            return
        }
        if (mode!=="chat") return
        if (!drafts[key]?.id) drafts[key]={text:input.text,id:identity.requestId()}
        pending="" // supersede a refresh, never a send
        request({op:"send",to:to,text:input.text,requestId:drafts[key].id})
    }
    Timer { id:timeout; interval:dock.gyro || dock.operation==="ask" ? 120000 : 15000; onTriggered:if (dock.pending) dock.failed() }
    Timer { running:dock.expanded && dock.host.active && !dock.gyro; repeat:true; interval:4000; onTriggered:dock.refresh() }
    Connections {
        target: fileSession
        function onHouseholdReply(id,result) {
            if (!id || id!==dock.pending) return
            timeout.stop()
            dock.pending=""
            if (result.error) { dock.failed(result.error); return }
            dock.warning=""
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
        enabled:dock.expanded; visible:slide.progress>0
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
        ColumnLayout {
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
                    visible:dock.mode==="inbox"; glyph:"add"; text:qsTr("New conversation")
                    onClicked:dock.go("new")
                }
                Action {
                    visible:dock.mode==="chat" && !dock.fresh && !dock.agent.disabledByHost && !television
                    enabled:!dock.pending; glyph:"orbit"; text:qsTr("Ask agents")
                    chosen:dock.picking
                    onClicked:{
                        if (dock.picking) dock.clearReview()
                        else { dock.picking=true; dock.request({op:"agents"}) }
                    }
                }
                Action { id:closeAction; text:qsTr("Close"); glyph:"close"; onClicked:dock.close() }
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
                visible:!dock.writing && dock.mode!=="lock"
                Layout.fillWidth:true; Layout.fillHeight:true
                contentWidth:availableWidth; clip:true
                opacity:change.progress
                Column {
                    width:parent.width; spacing:8
                    Action {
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
                        visible:dock.mode==="inbox"; width:parent.width; text:qsTr("Home"); glyph:"home"; showLabel:true
                        onClicked:dock.start("home",text)
                    }
                    Action {
                        visible:dock.mode==="inbox" && !dock.modalTool && dock.host.canVisit
                        width:parent.width; text:qsTr("Visit"); glyph:"visit"; showLabel:true
                        onClicked:{ dock.close(); dock.host.openFamily() }
                    }
                    Repeater {
                        model:dock.mode==="new" ? dock.peers : dock.roster.threads || []
                        delegate: Action {
                            required property var modelData
                            width:parent.width; chosen:dock.selected.includes(modelData.id) || !!modelData.unread
                            text:modelData.name+(!dock.scope && modelData.scopeTitle ? " · "+modelData.scopeTitle : "")+(modelData.subject ? " · "+modelData.subject.slice(0,32) : "")+(modelData.unread ? "  ·  "+modelData.unread : "")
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
                    Layout.fillWidth:true; text:dock.identity?.name || ""; glyph:"account"; showLabel:true
                    hint:qsTr("Switch profile"); onClicked:dock.go("lock",null,text)
                }
                Action {
                    objectName:"sharedAction"
                    Layout.fillWidth:true; text:qsTr("Shared"); glyph:"folder"; showLabel:true
                    onClicked:{ dock.close(); dock.showShared() }
                }
            }
            Item { visible:dock.mode==="lock"; Layout.fillHeight:true }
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
                        visible:dock.picking; width:parent.width; enabled:!dock.pending
                        chosen:dock.picks.includes(parent.modelData.id)
                        text:chosen ? qsTr("Selected") : qsTr("Select")
                        onClicked:{
                            const id=parent.modelData.id
                            dock.picks=chosen ? dock.picks.filter(m=>m!==id) : [...dock.picks,id]
                        }
                    }
                    Label { width:parent.width; text:parent.modelData.text; wrapMode:Text.Wrap }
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
                enabled:!dock.pending && dock.picks.length>0 && dock.targets.length>0 && dock.preview.length<=2000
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
                id:composer
                visible:dock.writing && !dock.picking && (!dock.gyro || !!dock.history.session)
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
                    onAccepted:dock.send()
                }
                Action {
                    glyph:"forward"; text:qsTr("Send")
                    enabled:!!input.text.trim() && !dock.sending && (!dock.gyro || (!dock.pending && (!dock.history.cloud || dock.consent)))
                    onClicked:dock.send()
                }
            }
        }
    }
}
