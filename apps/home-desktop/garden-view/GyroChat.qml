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
    readonly property bool active: !!modelId && host.linked
    readonly property bool busy: pending !== 0
    readonly property bool choosing: sheet.visible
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
        if (packet.error) {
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

    component Choice: C.Button {
        id: option
        height: 40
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
        width: 228; height:40; anchors.centerIn:parent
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
