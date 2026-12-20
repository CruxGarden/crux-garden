import QtQuick
import QtQuick.Controls as C

// A model is chosen for this session only. The built-in examples, tours
// and study preferences never become a model prompt or saved local history.
Item {
    id: chat
    objectName: "gyroChat"
    required property var host
    property string provider: ""
    property string modelId: ""
    property var choices: []
    property string warning: ""
    property int serial: 0
    property int pending: 0
    property string operation: ""
    property bool confirming: false
    readonly property bool active: !!modelId && !!fileSession?.localModel && host.linked
    readonly property bool busy: pending !== 0
    readonly property bool choosing: sheet.visible || search.visible
    readonly property bool streaming: busy && operation==="send"
    readonly property bool disabledByHost: host.args.includes("--ai-off")
    property string question: ""
    property string answer: ""
    property var savedTurns: []
    readonly property string providerName: provider==="ollama" ? "Ollama" : "LM Studio"

    function request(packet) {
        if (busy || !host.linked || disabledByHost) return false
        warning=""
        packet.id=++serial
        if (!fileSession.chat(packet)) {
            warning="Home is unavailable. Reconnect before trying again."
            return false
        }
        operation=packet.op
        pending=packet.id
        return true
    }
    function discover(name) {
        if (busy) return
        choices=[]
        provider=name
        request({op:"models",provider:name})
    }
    function choose(name) {
        if (busy || !choices.includes(name)) return
        if (!request({op:"connect",provider:provider,model:name})) return
        modelId=name
        host.resetChat(false)
        sheet.close()
    }
    function openTopic(item) {
        if (!busy && item.id) request({op:"history",topicId:item.id})
    }
    function rename(item,title) {
        if (!busy) request({op:"rename",name:title,topicId:item.id,revision:item.revision})
    }
    function send(item,text) {
        if (!active || busy) return
        const title=item.name==="New conversation" ? text.slice(0,48).replace(/[\r\n\t]/g," ") : item.name
        if (!request({op:"send",provider:provider,model:modelId,topicId:item.id || "",
                      name:title,revision:item.revision,prompt:text})) return
        question=text
        answer=""
        savedTurns=item.turns
        render()
    }
    function render() {
        if (streaming) host.showPartial(savedTurns.concat([question,answer || "…"]))
    }
    // Coalesce token bursts so the transcript is laid out once per update.
    Timer { id: paint; interval: 64; onTriggered: chat.render() }
    function cancel() {
        if (busy) fileSession.chat({id:++serial,op:"cancel",target:pending})
    }
    function disconnectModel() {
        fileSession.chat({id:++serial,op:"off"})
        reset()
        sheet.close()
    }
    function reset() {
        search.close()
        paint.stop()
        pending=0
        operation=""
        question=""
        answer=""
        savedTurns=[]
        modelId=""
        choices=[]
        provider=""
        confirming=false
        warning=""
        host.resetChat(true)
    }
    function receive(packet) {
        if (packet.id!==pending || !busy) return
        if (packet.delta!==undefined) {
            answer+=packet.delta
            if (!paint.running) paint.start()
            return
        }
        if (!packet.done) return
        paint.stop()
        const previous=operation
        pending=0
        operation=""
        if (previous==="findFiles" || previous==="openFile") { filesReply(packet); return }
        if (packet.error) {
            if (previous==="connect") reset()
            if (previous==="send") host.showPartial(savedTurns)
            warning=packet.error
            if (warning!=="Stopped." && host.engaged) sheet.open()
        } else if (previous==="models") {
            choices=packet.models
            if (!choices.length) warning="No installed models found. Load a model in "+providerName+" and retry."
        } else {
            host.acceptChat(packet,previous)
            sheet.close()
        }
        question=""
        answer=""
        savedTurns=[]
    }
    Connections {
        target: fileSession
        function onChatReply(packet) { chat.receive(packet) }
        function onFailed() {
            if (chat.active || chat.busy) {
                chat.reset()
                chat.warning="Home disconnected. Reconnect and choose a local model."
            }
        }
    }

    // File requests from the composer stay local. Never interpret a model
    // answer as a request, or copy a result into a prompt or the transcript.
    property var matches: []
    property var reader: null
    property string searchNotice: ""
    property int offerId: 0
    readonly property bool fileOperation: operation==="findFiles" || operation==="openFile"
    function offerSearch(line) {
        const match=/^(?:(?:can|could|would) you |please )?(?:find|locate|open|show me|look for|search for) (?:me )?(?:(?:my|the|a) )?(?:file|note|document|photo|song|video)(?: named| called)? (.+?)\??$/i.exec(line)
                 || /^(?:(?:can|could|would) you |please )?open (?:my |the )?(.+?)\??$/i.exec(line)
        if (!match) return false
        beginSearch(match[1].replace(/^["“]|["”]$/g,""))
        return true
    }
    function beginSearch(term) {
        host.clearInput()
        query.text=term
        searchNotice=""
        search.open()
        query.forceActiveFocus(Qt.TabFocusReason)
    }
    function searchFiles() {
        if (busy || !search.visible || !active) return
        matches=[]
        searchNotice=""
        if (request({op:"findFiles",query:query.text.trim(),confirm:true})) offerId=pending
        else searchNotice=warning
    }
    function openMatch(item) {
        if (!item || busy || !search.visible || !active) return
        const suffix=item.title.includes(".") ? item.title.split(".").pop() : ""
        if (!request({op:"openFile",token:item.token,confirm:true,mediaSuffix:suffix})) searchNotice=warning
    }
    function clearResults() {
        if (fileOperation) {
            cancel()
            pending=0
            operation=""
        }
        if (offerId) fileSession.chat({op:"cancel",id:++serial,target:offerId})
        offerId=0
        matches=[]
        reader=null
        searchNotice=""
        fileSession.releaseChatMedia()
    }
    function filesReply(packet) {
        if (!search.visible || !active || !host.engaged) { clearResults(); return }
        if (packet.error) {
            clearResults()
            searchNotice=packet.error
        } else if (packet.reader) {
            matches=[]
            reader=packet.reader
        } else {
            matches=packet.choices || []
            searchNotice=packet.indexing ? "Atlas is preparing titles. Search again shortly." :
                !matches.length ? "No matching files or notes." :
                packet.more ? "First six matches. Refine the title to narrow the list." :
                matches.length===1 ? "One match" : matches.length+" matches"
        }
    }
    Connections {
        target: chat.host
        function onEngagedChanged() { if (!chat.host.engaged) search.close() }
    }
    C.Popup {
        id:search
        objectName:"gyroFileSearch"
        parent:chat.parent
        width:chat.reader ? 888 : 500
        height:chat.reader ? 492 : 410
        Behavior on width { enabled:search.opened && !systemStill
            NumberAnimation { duration:chat.host.sky.chatSeconds*1000; easing.type:Easing.InOutCubic }
        }
        Behavior on height { enabled:search.opened && !systemStill
            NumberAnimation { duration:chat.host.sky.chatSeconds*1000; easing.type:Easing.InOutCubic }
        }
        x:(parent.width-width)/2; y:(parent.height-height)/2
        padding:chat.reader ? 0 : 22
        modal:true; focus:true
        enter:RouteTransition { entering:true; instant:systemStill }
        exit:RouteTransition { entering:false; instant:systemStill }
        background:Rectangle { color:chat.host.finishColors.panel; radius:chat.host.sky.displayRadius }
        onAboutToHide:if(chat.fileOperation) chat.clearResults()
        onClosed:{
            chat.clearResults()
            query.clear()
        }
        contentItem:Item {
            Column {
                visible:!chat.reader
                width:parent.width; spacing:10
                Text {
                    text:"Find in Files"; color:chat.host.ink
                    font.family:outfitFamily; font.pixelSize:chat.host.sky.topicTitle
                }
                Text {
                    text:"Search titles on this Home. Nothing is sent to the model."
                    width:parent.width; wrapMode:Text.Wrap; color:chat.host.mint
                    font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                }
                Row {
                    width:parent.width; spacing:8
                    C.TextField {
                        id:query; objectName:"gyroFileQuery"
                        width:parent.width-112; height:40
                        leftPadding:16; rightPadding:16
                        font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                        placeholderText:"File or note title"; placeholderTextColor:chat.host.mint
                        readOnly:chat.busy
                        color:chat.host.ink; selectByMouse:true
                        background:Rectangle { color:chat.host.finishColors.inset; radius:height/2 }
                        onAccepted:chat.searchFiles()
                        onTextEdited:chat.clearResults()
                    }
                    Choice {
                        objectName:"gyroFileConfirm"
                        text:"Search"; width:104
                        enabled:!chat.busy && !!query.text.trim()
                        onClicked:chat.searchFiles()
                    }
                }
                Text {
                    width:parent.width; wrapMode:Text.Wrap; color:chat.host.mint
                    font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                    text:chat.fileOperation ? (chat.operation==="openFile" ? "Opening…" : "Searching…") :
                        chat.searchNotice || "Use at least three characters."
                }
                ListView {
                    width:parent.width; height:142; spacing:6; clip:true
                    model:chat.matches
                    C.ScrollBar.vertical:C.ScrollBar {}
                    delegate:Row {
                        id:matchRow
                        required property var modelData
                        required property int index
                        width:ListView.view.width-10; spacing:8; height:43
                        Column {
                            width:parent.width-98
                            Text { width:parent.width; text:matchRow.modelData.title; color:chat.host.ink
                                font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                                textFormat:Text.PlainText; elide:Text.ElideMiddle }
                            Text { width:parent.width; text:matchRow.modelData.folder; color:chat.host.mint
                                font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                                textFormat:Text.PlainText; elide:Text.ElideMiddle }
                        }
                        Choice {
                            objectName:"gyroFileOpen"+matchRow.index
                            width:90; text:"Open"; enabled:!chat.busy
                            Accessible.name:"Open "+matchRow.modelData.title
                            onClicked:chat.openMatch(matchRow.modelData)
                        }
                    }
                }
            }
            Choice {
                anchors.bottom:parent.bottom; anchors.horizontalCenter:parent.horizontalCenter
                visible:!chat.reader; width:156; text:chat.busy ? "Cancel" : "Back to Gyro"
                onClicked:search.close()
            }
            Loader {
                anchors.fill:parent; active:!!chat.reader
                sourceComponent:chat.reader?.media ? movie : document
            }
        }
        Component {
            id:movie
            HomeMedia {
                host:({mood:{ink:chat.host.ink,rule:chat.host.rule,focus:chat.host.mint,
                             family:outfitFamily,type:chat.host.sky},
                       finishColors:chat.host.finishColors,current:0,rows:[{title:chat.reader?.title || ""}]})
                media:chat.reader?.media || null
                onBackRequested:search.close()
            }
        }
        Component {
            id:document
            Item {
                Choice { x:24; y:20; width:112; text:"‹  Back"; objectName:"gyroReaderBack"; onClicked:search.close() }
                Text {
                    x:154; y:20; height:40; width:parent.width-x-24
                    text:chat.reader?.title || ""; color:chat.host.ink; elide:Text.ElideMiddle
                    textFormat:Text.PlainText; verticalAlignment:Text.AlignVCenter
                    font.family:outfitFamily; font.pixelSize:chat.host.sky.topicTitle
                }
                C.ScrollView {
                    x:24; y:80; width:parent.width-48; height:parent.height-y-24
                    clip:true; contentWidth:availableWidth
                    C.TextArea {
                        text:chat.reader?.text || ""; textFormat:TextEdit.PlainText
                        color:chat.host.ink; readOnly:true; selectByMouse:true; wrapMode:TextEdit.Wrap
                        font.family:outfitFamily; font.pixelSize:chat.host.sky.chatText
                        background:Rectangle {color:chat.host.finishColors.inset; radius:chat.host.sky.displayRadius}
                        padding:22
                    }
                }
            }
        }
    }
    component Choice: C.Button {
        id: option
        height: 40
        Keys.onReturnPressed:event=>{ if (!event.isAutoRepeat) click() }
        Keys.onEnterPressed:event=>{ if (!event.isAutoRepeat) click() }
        Keys.onSelectPressed:event=>{ if (!event.isAutoRepeat) click() }
        font.family: outfitFamily
        font.pixelSize: chat.host.sky.railLabelSize
        background: ControlFrost {
            mood: chat.host.finishColors; bright:false
            resting:true; hovered:option.hovered; pressed:option.down
            keyboard:option.visualFocus; chosen:option.checked
        }
        contentItem: Text {
            text: option.text; textFormat: Text.PlainText
            font: option.font; color: chat.host.ink
            elide: Text.ElideRight; horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
        }
    }
    Choice {
        objectName:"gyroModel"
        width: 228; height:40; y:0; x:chat.active ? 40 : (parent.width-width)/2
        text: chat.streaming ? "Stop response" : chat.busy ? "Connecting…" :
              chat.active ? chat.modelId : chat.disabledByHost ? "AI off" : "Connect local AI"
        enabled: !chat.disabledByHost && (!chat.busy || chat.streaming)
        onClicked: {
            if (chat.streaming) { chat.cancel(); return }
            chat.host.clearInput()
            chat.warning=""
            sheet.open()
        }
    }
    Choice {
        visible:chat.active
        enabled:!chat.busy
        x:276; width:144; text:"Find in Files"
        onClicked:chat.beginSearch("")
    }
    C.Popup {
        id: sheet
        objectName: "gyroModelPicker"
        x:(chat.width-width)/2; y:chat.height+10
        width:420; height:body.implicitHeight+40; padding:20
        modal:true; focus:true
        enter:RouteTransition { entering:true }
        exit:RouteTransition { entering:false }
        onClosed: {
            chat.confirming=false
            if (chat.operation==="models") chat.cancel()
        }
        background:Rectangle { color:chat.host.finishColors.panel; radius:chat.host.sky.displayRadius }
        contentItem:Column {
            id:body
            spacing:12
            Text {
                width:parent.width; font.family:outfitFamily
                font.pixelSize:chat.host.sky.topicTitle; color:chat.host.ink
                text:chat.confirming ? "Delete this conversation?" : "Local AI"
            }
            Text {
                width:parent.width; wrapMode:Text.Wrap; textFormat:Text.PlainText
                color:chat.host.mint; font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                text:chat.warning || (chat.confirming ? chat.host.topic.name : chat.active ?
                    chat.providerName+" · "+chat.modelId+"\nConversations are saved in this Home." :
                    "Choose a server running on this computer. Messages go to the selected model. Use a trusted offline server for private chats.")
            }
            Row {
                visible:!chat.active; spacing:8
                Choice { width:186; text:"Ollama"; enabled:!chat.busy; onClicked:chat.discover("ollama") }
                Choice { width:186; text:"LM Studio"; enabled:!chat.busy; onClicked:chat.discover("lmstudio") }
            }
            ListView {
                width:parent.width; height:Math.min(180,contentHeight); clip:true; spacing:5
                visible:!chat.active && chat.choices.length>0
                model:chat.choices
                C.ScrollBar.vertical:C.ScrollBar {}
                delegate:Choice {
                    required property string modelData
                    width:ListView.view.width-12
                    text:modelData; onClicked:chat.choose(modelData)
                }
            }
            Choice {
                width:parent.width; visible:chat.active && !chat.confirming
                text:"Disconnect model"
                onClicked:chat.disconnectModel()
            }
            Choice {
                width:parent.width; visible:chat.active && !!chat.host.topic?.id
                text:chat.confirming ? "Delete from this Home" : "Delete conversation…"
                onClicked: {
                    if (!chat.confirming) { chat.confirming=true; chat.warning=""; return }
                    const t=chat.host.topic
                    chat.request({op:"delete",topicId:t.id,revision:t.revision})
                }
            }
            Choice {
                width:parent.width; text:chat.busy || chat.confirming ? "Cancel" : "Close"
                onClicked:sheet.close()
            }
        }
    }
}
