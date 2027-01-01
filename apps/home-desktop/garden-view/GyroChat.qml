import QtQuick
import QtQuick.Controls as C
import QtQuick.Dialogs as Native
import "GyroRequests.js" as GyroRequests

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
    property var trashTarget:null
    property var trashPage:null
    readonly property bool confirming:active && !!trashTarget
    readonly property bool viewingTrash:active && !!trashPage
    readonly property bool changingTopic:busy && (operation==="delete" || operation==="restoreTopic")
    readonly property bool cloudAvailable: !disabledByHost && !!fileSession?.cloudAvailable
    readonly property bool deviceCloud: cloudAvailable && !!fileSession?.deviceCloud
    readonly property bool deviceLocal: !disabledByHost && !!fileSession?.deviceLocal
    readonly property bool included: provider==="garden"
    readonly property bool cloud: included || provider==="chatgpt" || provider==="openai"
    readonly property bool deviceSession: deviceCloud && cloud
    readonly property bool inGyro: !!host.engaged
    property bool openingNote:false
    property string idleNotice:""
    onInGyroChanged:if (!inGyro) {
        wiki.close()
        requestHelp.close()
        voice.close()
        saved.close()
        if (settingUpLocal) sheet.close()
        if (operation==="proposeAction") discardRequest()
        if (review.visible && !changingFiles) review.close()
        if (deviceSession && !openingNote) disconnectModel()
    }
    onDeviceSessionChanged: {
        if (deviceSession) deviceIdle.restart()
        else deviceIdle.stop()
    }
    Timer {
        id:deviceIdle; objectName:"gyroDeviceIdle"
        interval:5*60*1000
        onTriggered:if (chat.deviceSession) {
            chat.disconnectModel()
            chat.idleNotice="Project key disconnected after five minutes without a request."
        }
    }
    readonly property bool active: !!modelId && host.linked && !disabledByHost &&
        (cloud ? cloudAvailable && !!fileSession?.cloudModel : !!fileSession?.localModel)
    property string account:""
    property var accounts:[]
    property int registration:0
    property int disconnectId:0
    property var modelNames:[]
    property var sharedTopics:({})
    property var sharing:null
    property bool welcome:false
    readonly property bool settingUp:cloud && !active
    readonly property string modelName:modelNames[choices.indexOf(modelId)] || modelId
    readonly property string billing:included ? "Included AI" : provider==="chatgpt" ? "Using ChatGPT plan" : "OpenAI API billing"
    onCloudAvailableChanged:if (!cloudAvailable && cloud) disconnectModel()
    readonly property bool busy: pending !== 0
    readonly property bool choosing: voice.visible || requestHelp.visible || wiki.visible || sheet.visible || search.visible || review.visible || saved.visible
    readonly property bool streaming: busy && operation==="send"
    readonly property bool managesAccount: typeof profiles==="undefined" || !profiles || profiles.profile.role==="admin"
    readonly property bool disabledByHost: host.args.includes("--ai-off") ||
        (typeof profiles!=="undefined" && !!profiles && !profiles.profile.ai)
    property string question: ""
    property string answer: ""
    property var savedTurns: []
    readonly property string providerName: included ? "Included AI" : provider==="chatgpt" ? "ChatGPT" : provider==="openai" ? "OpenAI API" :
        provider==="managed" ? "On this device" : provider==="ollama" ? "Ollama" : "LM Studio"

    function request(packet) {
        if (busy || !host.linked || disabledByHost || (cloud && !cloudAvailable)) return false
        warning=""
        packet.id=++serial
        if (!fileSession.chat(packet)) {
            warning="Home is unavailable. Reconnect before trying again."
            return false
        }
        operation=packet.op
        pending=packet.id
        if (deviceSession) deviceIdle.restart()
        return true
    }
    // Setup reads the device inventory. Only a model button can authorize
    // a download, and a late reply cannot select a model after dismissal.
    property bool settingUpLocal:false
    property var localInventory:null
    property var localRepair:null
    onLocalInventoryChanged:localRepair=null
    onDeviceLocalChanged:if (!deviceLocal && settingUpLocal) sheet.close()
    property var preparing:null
    property var localProgress:null
    function localSize(bytes) {
        if (!Number.isFinite(bytes) || bytes<0) return "Unknown"
        if (bytes>=1e9) return (bytes/1e9).toFixed(2)+" GB"
        if (bytes>=1e6) return (bytes/1e6).toFixed(1)+" MB"
        if (bytes>=1e3) return (bytes/1e3).toFixed(1)+" KB"
        return bytes+" bytes"
    }
    function clearLocalSetup() {
        settingUpLocal=false
        localInventory=null
        preparing=null
        localProgress=null
    }
    function setupLocal() {
        if (!deviceLocal || !inGyro || !sheet.visible || busy || active || cloud) return
        choices=[]
        modelNames=[]
        provider=""
        settingUpLocal=true
        localInventory=null
        localProgress=null
        preparing=null
        request({op:"localSetup"})
        picker.contentY=0
        Qt.callLater(picker.focusSetup)
    }
    function prepareLocal(index) {
        if (!deviceLocal || !settingUpLocal || !inGyro || !sheet.opened || busy || localRepair) return
        const item=localInventory?.models[index]
        if (!item?.id) return
        if (item.repair) {
            localRepair={index,id:item.id,name:item.name,repair:item.repair}
            picker.focusSetup()
            return
        }
        if (!(item.installed || item.recoverable || item.canInstall)) return
        preparing=item
        localProgress=null
        if (!request({op:"prepareLocal",model:item.id,confirm:true,download:!(item.installed || item.recoverable)}))
            preparing=null
        picker.contentY=0
        Qt.callLater(picker.focusSetup)
    }
    function removeDamaged() {
        if (!deviceLocal || !settingUpLocal || !inGyro || !sheet.opened || busy || !localRepair) return
        const item=localInventory?.models[localRepair.index]
        if (!item?.repair || item.id!==localRepair.id || item.repair!==localRepair.repair) return
        // Consume the review before sending. Only a fresh inventory can
        // offer another removal or a separately approved download.
        localInventory=null
        preparing=item
        localProgress=null
        if (!request({op:"removeDamaged",model:item.id,repair:item.repair,confirm:true}))
            preparing=null
        picker.contentY=0
        Qt.callLater(picker.focusSetup)
    }
    function localReply(packet,previous) {
        if (!settingUpLocal || !deviceLocal || !inGyro || !sheet.visible || sheet.exit.running) return
        if (packet.error) warning=packet.error
        else if (previous==="localSetup" || previous==="removeDamaged") {
            if (packet.setup?.models?.length) localInventory=packet.setup
            else warning="No models are available for this device."
        } else if (preparing && packet.models?.length===1 && packet.models[0]===preparing.id) {
            provider="managed"
            choices=packet.models
            modelNames=packet.names || [preparing.name]
            clearLocalSetup()
            choose(choices[0])
            return
        } else warning="Couldn’t verify the selected model. Check setup and try again."
        preparing=null
        localProgress=null
        if (warning) localInventory=null
        picker.contentY=0
        Qt.callLater(picker.focusSetup)
    }
    function reviewCloud(name) {
        if (!cloudAvailable || busy || active || !["garden","chatgpt","openai"].includes(name)) return
        if (deviceCloud && (name!=="openai" || !inGyro)) return
        choices=[]
        modelNames=[]
        warning=""
        provider=name
        if (name==="openai") {
            body.forceLayout()
            picker.contentY=0
            apiKey.forceActiveFocus(Qt.TabFocusReason)
        }
        else if (included) {
            body.forceLayout()
            picker.contentY=0
            cancelConnection.forceActiveFocus(Qt.TabFocusReason)
        }
        else request({op:"accounts"})
    }
    function selectAccount(index) {
        if (!busy && accounts[index]) registration=index
    }
    function connectCloud(another=false) {
        if (!settingUp || !cloudAvailable || busy || !sheet.visible) return
        const packet={op:"models",provider:provider,confirm:true}
        if (provider==="openai") {
            packet.apiKey=apiKey.text.trim()
            apiKey.text=""
            if (!packet.apiKey) return
            if (deviceCloud) {
                if (!inGyro) return
                if (!packet.apiKey.startsWith("sk-proj-")) {
                    warning="Use a separate OpenAI project key starting with sk-proj-."
                    return
                }
                packet.confirmDevice=true
            }
        } else if (provider==="chatgpt") {
            if (another) packet.another=true
            else if (accounts[registration]) packet.registrationId=accounts[registration].id
        }
        account=""
        choices=[]
        modelNames=[]
        welcome=false
        request(packet)
    }
    function acknowledgePlan() { welcome=false }
    function discover(name) {
        if (busy || cloud || !["ollama","lmstudio"].includes(name)) return
        choices=[]
        modelNames=[]
        provider=name
        request({op:"models",provider:name})
    }
    function choose(name) {
        if (busy || welcome || !choices.includes(name)) return
        if (!request({op:"connect",provider:provider,model:name})) return
        modelId=name
        host.resetChat(false)
        if (!cloud) sheet.close()
    }
    function openTopic(item) {
        if (!busy && item.id) request({op:"history",topicId:item.id})
    }
    function clearTrash() {
        if (operation==="trashed") discardRequest()
        trashTarget=null
        trashPage=null
    }
    function reviewTrash() {
        const t=host.topic
        if (!body.manage || !sheet.opened || !inGyro || busy || !t?.id || !t.revision) return
        warning=""
        trashTarget={id:t.id,revision:t.revision,name:t.name}
        picker.contentY=0
        cancelConnection.forceActiveFocus(Qt.TabFocusReason)
    }
    function confirmTrash() {
        if (!confirming || !sheet.opened || !inGyro || busy) return
        if (host.topic?.id!==trashTarget.id || host.topic?.revision!==trashTarget.revision) {
            picker.leaveTrash()
            warning="The conversation changed. Review it again."
            return
        }
        changeTopic("delete",trashTarget)
    }
    function readTrash(offset) {
        if (!active || !inGyro || !sheet.opened || busy || (!body.manage && !viewingTrash)) return
        if (!request({op:"trashed",offset:offset})) return
        trashPage={items:[],offset:offset,more:false}
        picker.contentY=0
        trashBack.forceActiveFocus(Qt.TabFocusReason)
    }
    function restoreTopic(index) {
        if (!viewingTrash || !sheet.opened || !inGyro || busy) return
        const item=trashPage.items[index]
        if (item?.id && item.revision) changeTopic("restoreTopic",item)
    }
    function changeTopic(op,item) {
        // Moving or restoring a local conversation never grants consent to
        // send its history to a cloud provider on the next turn.
        if (request({op:op,topicId:item.id,revision:item.revision,confirm:true}))
            delete sharedTopics[item.id]
    }
    function trashReply(packet,previous) {
        if (!active) return
        if (packet.error) {
            picker.leaveTrash()
            warning=packet.error
            picker.contentY=0
            return
        }
        if (previous==="trashed") {
            if (!viewingTrash || !sheet.visible || !inGyro) return
            trashPage={items:packet.trashed.map(t=>({id:t.id,name:t.name,revision:t.revision,removed:t.removed})),
                       offset:packet.offset,more:packet.more}
            picker.contentY=0
            trashBack.forceActiveFocus(Qt.TabFocusReason)
            return
        }
        clearTrash()
        clearOutputs()
        if (deviceSession && previous==="delete") showProjectHistory(packet.topics)
        else host.acceptChat(packet,previous==="restoreTopic" ? "history" : previous)
        sheet.close()
    }
    function rename(item,title) {
        if (!busy) request({op:"rename",name:title,topicId:item.id,revision:item.revision})
    }
    // An answer can offer downloads, never an instruction to open or save
    // anything. Keep both consent and file handles out of saved chat history.
    readonly property bool apiSession:active && provider==="openai" && !deviceCloud
    readonly property string topicKey:(host.topic?.id || "")+"/"+(host.topic?.revision || "")
    readonly property bool completed:!!host.topic?.id && !!host.topic.revision &&
        host.topic.turns?.length>=2 && host.topic.turns.length%2===0
    readonly property string lastAnswer:completed ? host.topic.turns[host.topic.turns.length-1] : ""
    readonly property bool canSaveAnswer:active && !!lastAnswer.trim() && lastAnswer.length<=12000
    property string exportExtension:""
    property string exportedName:""
    property bool createNext:false
    property bool requestedFiles:false
    property var generatedFiles:[]
    property bool reviewingFiles:false
    property string savingToken:""
    property string savedFile:""
    onTopicKeyChanged:clearOutputs()
    onActiveChanged:if (!active) { clearOutputs(); clearTrash() }
    function clearOutputs() {
        draftTarget=null
        clearExport()
        createNext=false
        generatedFiles=[]
        reviewingFiles=false
        savingToken=""
        savedFile=""
    }
    function clearExport() {
        if (operation==="exportReply") cancel()
        exportExtension=""
        exportedName=""
        if (exportStem) exportStem.text=""
    }
    function prepareExport(extension) {
        if (busy || !canSaveAnswer || ![".pdf",".pptx"].includes(extension)) return
        warning=""
        exportExtension=extension
        exportStem.text="Gyro answer"
        picker.contentY=0
        exportStem.forceActiveFocus(Qt.TabFocusReason)
        exportStem.selectAll()
    }
    function exportReply() {
        if (busy || !canSaveAnswer || !exportExtension || exportedName || !exportStem.valid) return
        const topic=host.topic
        const packet={op:"exportReply",topicId:topic.id,revision:topic.revision,
                      filename:exportStem.text.trim()+exportExtension,confirm:true}
        if (exportExtension===".pdf") {
            packet.pdf=fileSession.replyPdf(topic.name,lastAnswer)
            if (!packet.pdf) {
                warning="Couldn’t create this PDF. Try again or save the answer as a Note."
                return
            }
        }
        request(packet)
    }
    // Both destinations need the owner's fresh revision and draft permission.
    // Keep the user's choice local and discard it if they leave this answer.
    property var draftTarget:null
    function draftReply(builder=false) {
        if (busy || !inGyro || !sheet.opened || !canSaveAnswer) return
        if (request({op:"draftReply",topicId:host.topic.id,revision:host.topic.revision,confirm:true}))
            draftTarget={topic:topicKey,builder}
    }
    function reviewFiles() {
        if (!apiSession || !completed || busy || !generatedFiles.length) return
        warning=""
        savedFile=""
        reviewingFiles=true
        picker.contentY=0
        sheet.open()
    }
    function saveFile(item) {
        if (!reviewingFiles || !apiSession || !completed || busy ||
                !generatedFiles.some(file=>file.token===item.token)) return
        savedFile=""
        if (request({op:"saveFile",topicId:host.topic.id,revision:host.topic.revision,token:item.token,confirm:true}))
            savingToken=item.token
    }
    function send(item,text) {
        if (!active || busy || sharing) return
        const create=apiSession && createNext
        createNext=false
        if (deviceSession || (cloud && item.id && sharedTopics[item.id]!==item.revision)) {
            sharing={id:item.id,revision:item.revision,name:item.name,text:text,create:create}
            warning=""
            sheet.open()
            return
        }
        sendMessage(item,text,false,create)
    }
    function confirmTopic(asNew) {
        const draft=sharing
        if (!draft || !active || !cloud || busy) return
        if (host.topic.id!==draft.id || host.topic.revision!==draft.revision) {
            sheet.close()
            return
        }
        sharing=null
        sheet.close()
        if (asNew && draft.id) host.startCloudTopic()
        sendMessage(host.topic,draft.text,!asNew && !!draft.id,draft.create,deviceSession)
    }
    function sendMessage(item,text,share=false,create=false,confirmedDevice=false) {
        if (deviceSession && (!inGyro || !confirmedDevice)) return
        const title=item.name==="New conversation" ? text.slice(0,48).replace(/[\r\n\t]/g," ") : item.name
        const packet={op:"send",provider:provider,model:modelId,topicId:item.id || "",
                      name:title,revision:item.revision,prompt:text}
        if (cloud) {
            packet.confirm=true
            if (deviceSession) packet.confirmDevice=true
            if (share) packet.shareHistory=true
        }
        if (create && apiSession) packet.createFiles=true
        if (!request(packet)) return
        clearOutputs()
        requestedFiles=!!packet.createFiles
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
        if (!busy || operation==="stopping") return
        const sent=fileSession.chat({id:++serial,op:"cancel",target:pending})
        if (streaming) {
            // Drop queued text immediately. Keep the request occupied until
            // Home settles it so a retry cannot race the pending cancellation.
            paint.stop()
            operation=sent ? "stopping" : ""
            if (!sent) pending=0
            host.showPartial(savedTurns)
            savedTurns=[]
            question=""
            answer=""
            requestedFiles=false
        }
    }
    function releaseModel(keepNote=false) {
        if (busy) cancel()
        disconnectId=++serial
        const packet={id:disconnectId,op:"off"}
        if (deviceSession && keepNote) packet.keepNote=true
        fileSession?.chat(packet)
        reset()
    }
    function disconnectModel() {
        releaseModel()
        sheet.close()
    }
    function reset() {
        const wasConnected=!!modelId
        clearOutputs()
        clearLocalSetup()
        requestedFiles=false
        dismissFiles()
        review.close()
        paint.stop()
        pending=0
        operation=""
        question=""
        answer=""
        savedTurns=[]
        apiKey.text=""
        account=""
        accounts=[]
        registration=0
        modelNames=[]
        sharedTopics=({})
        sharing=null
        welcome=false
        modelId=""
        choices=[]
        provider=""
        clearTrash()
        warning=""
        idleNotice=""
        if (wasConnected) host.resetChat(true)
    }
    function receive(packet) {
        if (disconnectId && packet.id===disconnectId) {
            disconnectId=0
            if (packet.warning) {
                warning=packet.warning
                if (host.engaged) sheet.open()
            }
            return
        }
        if (packet.id!==pending || !busy) return
        if ((operation==="prepareLocal" || operation==="removeDamaged") && packet.progress && !packet.done) {
            localProgress=packet.progress
            return
        }
        if (packet.delta!==undefined) {
            if (!streaming) return
            answer+=packet.delta
            if (!paint.running) paint.start()
            return
        }
        if (!packet.done) return
        paint.stop()
        const previous=operation
        const offered=previous==="send" && requestedFiles
        requestedFiles=false
        pending=0
        operation=""
        if (previous==="savedTopics" || previous==="savedTopic") {
            if (saved.visible && inGyro && !active && !disabledByHost)
                saved.receive(packet,previous)
            return
        }
        // Expiry can arrive during any operation. Retire the native connection
        // and all outstanding UI choices before routing an ordinary reply.
        if (included && packet.gardenSessionEnded===true) {
            releaseModel()
            warning=packet.error
            picker.contentY=0
            if (inGyro) sheet.open()
            return
        }
        if (deviceSession && packet.deviceSessionEnded===true) {
            releaseModel()
            warning=packet.error || "Device session ended. Reconnect to use cloud AI."
            picker.contentY=0
            if (inGyro) {
                if (sheet.opened) localSetup.forceActiveFocus(Qt.TabFocusReason)
                else sheet.open()
            }
            return
        }
        if (previous==="stopping") {
            // Stop can arrive after Home has committed a complete answer.
            // Keep the saved revision usable without accepting late chunks.
            if (active && inGyro && !packet.error && packet.topic?.id && packet.topic.revision &&
                    (!host.topic?.id || packet.topic.id===host.topic.id))
                host.acceptChat(packet,"send")
            return
        }
        if (["delete","trashed","restoreTopic"].includes(previous)) {
            trashReply(packet,previous)
            return
        }
        if (previous==="localSetup" || previous==="prepareLocal" || previous==="removeDamaged") {
            localReply(packet,previous)
            return
        }
        if (["proposeAction","assistAction","chooseAction","confirmAction"].includes(previous)) {
            if (!host.engaged || !active ||
                    (previous==="assistAction" && (!review.planning || !review.visible)) ||
                    (previous==="chooseAction" && (!actionChoice || !review.visible))) {
                if (packet.choice || packet.proposal) fileSession.chat({id:++serial,op:"cancel",target:packet.id})
                return
            }
            actionChoice=packet.choice || null
            if (actionChoice) {
                proposal=null
                actionStatus=""
                review.planning=false
                planInput.clear()
                if (previous==="proposeAction") host.clearInput()
                if (review.opened) Qt.callLater(review.firstMatch)
                else review.open()
                return
            }
            if (packet.destination) {
                if (previous==="chooseAction") review.close()
                host.clearInput()
                const area=packet.destination
                const tab=["home","library","apps"].indexOf(area)
                // A deliberate destination replaces Gyro. Only closing it
                // without a destination should reveal its covered pane.
                host.coveredAtlas=null
                host.leave()
                if (area==="atlas") host.openMap(false,packet.focusId || "",!!packet.focusId)
                else if (tab>=0) host.showSection(tab)
                else if (["settings","files","migrate","photos","music","films","books","calendar","games"].includes(area)) host.visitView(area)
                return
            }
            proposal=packet.proposal || null
            actionStatus=changeStatus(packet)
            if (previous==="assistAction") {
                if (proposal) {
                    review.planning=false
                    planInput.clear()
                    scroll.contentY=0
                    decline.forceActiveFocus(Qt.TabFocusReason)
                } else planInput.forceActiveFocus(Qt.TabFocusReason)
            }
            if (previous==="proposeAction" && proposal) host.clearInput()
            if (previous==="chooseAction" || previous==="confirmAction") {
                scroll.contentY=0
                decline.forceActiveFocus(Qt.TabFocusReason)
            }
            if (previous==="proposeAction") review.open()
            return
        }
        if (previous==="findFiles" || previous==="openFile") { filesReply(packet); return }
        if (previous==="exportReply") {
            if (!exportExtension || !active || !host.engaged) return
            if (packet.error) warning=packet.error
            else if (typeof packet.savedFile==="string" && packet.savedFile) exportedName=packet.savedFile
            else warning="Couldn’t confirm this save. Check Library before trying again."
            picker.contentY=0
            return
        }
        if (previous==="draftReply" || previous==="saveFile") {
            const token=savingToken
            const target=draftTarget
            draftTarget=null
            savingToken=""
            if (!active || !host.engaged) return
            if (packet.error) warning=packet.error
            else if (previous==="saveFile" && token && packet.savedFile) {
                generatedFiles=generatedFiles.filter(file=>file.token!==token)
                savedFile=packet.savedFile
                picker.contentY=0
            } else if (previous==="draftReply" && sheet.opened && target?.topic===topicKey && canSaveAnswer &&
                       typeof packet.draftIntent==="string" && packet.draftIntent) {
                sheet.close()
                if (target.builder) {
                    host.buildAnswer(host.topic.name,lastAnswer)
                    return
                }
                openingNote=deviceSession
                try {
                    host.leave()
                    host.visitView("files",packet.draftIntent)
                } finally {
                    if (openingNote) releaseModel(true)
                    openingNote=false
                }
            }
            return
        }
        if (packet.error) {
            if (previous==="connect") {
                if (cloud) releaseModel()
                else reset()
            }
            if (previous==="send") host.showPartial(savedTurns)
            warning=packet.error
            if (warning!=="Stopped." && host.engaged) sheet.open()
            if (deviceLocal && previous==="models") Qt.callLater(picker.focusDiscovery)
        } else if (previous==="accounts") {
            accounts=packet.accounts || []
            registration=0
        } else if (previous==="models") {
            choices=packet.models
            modelNames=packet.names || []
            account=packet.account || ""
            welcome=provider==="chatgpt" && !!packet.firstUse
            if (!choices.length) warning=cloud ? "No models are available for this account." :
                "No installed models found. Load a model in "+providerName+" and retry."
            if (included && choices.length===1 && sheet.visible) choose(choices[0])
            if (deviceLocal) Qt.callLater(picker.focusDiscovery)
        } else {
            if (cloud && previous==="send" && packet.topic?.id)
                sharedTopics[packet.topic.id]=packet.topic.revision
            if (deviceSession && previous==="connect") showProjectHistory(packet.topics)
            else {
                host.acceptChat(packet,previous)
                if (cloud && previous==="connect" && packet.topic?.id) host.startCloudTopic()
            }
            if (offered && apiSession && completed && packet.files?.length &&
                    packet.topic?.id===host.topic.id && packet.topic.revision===host.topic.revision) {
                generatedFiles=packet.files
                if (host.engaged) reviewFiles()
            } else sheet.close()
        }
        question=""
        answer=""
        savedTurns=[]
    }
    function showProjectHistory(titles) {
        host.startCloudTopic(titles.map(t=>({id:t.id,name:t.name,revision:t.revision,turns:[]})))
    }
    Connections {
        target: fileSession
        function onChatReply(packet) { chat.receive(packet) }
        function onChanged() {
            chat.dismissFiles()
            // Home also sends this notification just before acknowledging
            // our own confirmed change. Let its receipt finish normally.
            if (!chat.changingFiles) chat.retireChoices()
        }
        function onGyroFilesRevoked() {
            chat.dismissFiles()
            chat.retireChoices()
        }
        function onGyroDraftsRevoked() { chat.retireChoices() }
        function onFailed() {
            wiki.close()
            saved.close()
            if (chat.active || chat.busy || chat.cloud || chat.modelId || chat.settingUpLocal) {
                const lostSetup=chat.settingUpLocal
                chat.reset()
                chat.warning="Home disconnected. Reconnect and choose a model."
                // A modal setup screen would hide Home's Retry action.
                // Clear the pending selection before the exit animation.
                if (lostSetup) {
                    sheet.close()
                    if (chat.inGyro) chat.host.leave()
                }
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
    property var proposal:null
    property var actionChoice:null
    property string actionStatus:""
    function changeStatus(packet) {
        if (packet.checkFailed)
            return (packet.undone ? "Undo saved" : "Change saved")+
                ", but Atlas could not verify the result. Check Library before retrying."
        if (packet.error) return packet.error
        if (!packet.fileChanged && !packet.undone) return ""
        const checked=Number.isInteger(packet.checkedCount) && packet.checkedCount>0 ?
            " Atlas verified "+packet.checkedCount+(packet.checkedCount===1 ? " item." : " items.") : ""
        return packet.undone ? "Change undone."+checked+" You can redo it in Library." :
            "Change saved."+checked+" Ask Gyro to undo or use Undo in Library."
    }
    function discardRequest() {
        cancel()
        // Ignore a reply already queued before the owner saw Cancel.
        pending=0
        operation=""
    }
    function retireChoices() {
        if (["proposeAction","chooseAction","assistAction"].includes(operation))
            discardRequest()
        if (!review.visible && !actionChoice && !proposal) return
        review.close()
        actionChoice=null
        proposal=null
        actionStatus=""
        planInput.clear()
    }
    // Long titles may take several remote presses. Show both the name
    // and its folder before moving focus to the next matching item.
    function scrollMatch(view,button,step) {
        const edge=step>0 ? button.y+button.height-view.height : button.y
        if (step*(edge-view.contentY)<=1) return false
        view.contentY+=step*Math.min(Math.abs(edge-view.contentY),view.height*0.8)
        return true
    }
    readonly property bool changingFiles:busy && operation==="confirmAction"
    function beginPlan() { review.start() }
    function offerSearch(line) {
        if (!active || disabledByHost) return false
        const route=GyroRequests.route(line,cloud)
        if (route.kind==="review") {
            if (!request({op:"proposeAction",text:line})) {
                actionStatus=warning || "Reconnect to Home to review this request."
                review.open()
            }
            return true
        }
        if (route.kind==="files") {
            host.leave()
            host.visitView("files",route.words)
            return true
        }
        if (route.kind!=="search") return false
        beginSearch(route.term)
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
        if (request({op:"findFiles",query:query.text.trim(),confirm:true})) {
            offerId=pending
            searchBack.forceActiveFocus(Qt.TabFocusReason)
        }
        else searchNotice=warning
    }
    function openMatch(item) {
        if (!item || busy || !search.visible || !active) return
        const suffix=item.title.includes(".") ? item.title.split(".").pop() : ""
        if (request({op:"openFile",token:item.token,confirm:true,mediaSuffix:suffix}))
            searchBack.forceActiveFocus(Qt.TabFocusReason)
        else searchNotice=warning
    }
    function dismissFiles() {
        // Stop playback and retire the request before the exit animation.
        // A queued answer must never restore the old preview or selection.
        if (!search.visible && !reader && !fileOperation && !offerId) return
        clearResults()
        query.clear()
        search.close()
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
            query.forceActiveFocus(Qt.TabFocusReason)
        } else if (packet.reader) {
            matches=[]
            reader=packet.reader
        } else {
            matches=packet.choices || []
            searchNotice=packet.indexing ? "Atlas is preparing titles. Search again shortly." :
                !matches.length ? "No matching files or notes." :
                packet.more ? "First six matches. Refine the title to narrow the list." :
                matches.length===1 ? "One match" : matches.length+" matches"
            if (matches.length) search.focusResult(0)
            else query.forceActiveFocus(Qt.TabFocusReason)
        }
    }
    Connections {
        target: chat.host
        function onEngagedChanged() {
            if (!chat.host.engaged) {
                chat.createNext=false
                review.close()
                search.close()
                sheet.close()
            }
        }
    }
    C.Popup {
        id:review; objectName:"gyroActionReview"
        parent:chat.parent
        width:Math.min(480,parent.width-24); height:Math.min(430,parent.height-24,details.implicitHeight+124)
        x:(parent.width-width)/2; y:(parent.height-height)/2
        padding:24; modal:true; focus:true
        closePolicy:chat.changingFiles ? C.Popup.NoAutoClose : C.Popup.CloseOnEscape
        enter:RouteTransition { entering:true; instant:systemStill }
        exit:RouteTransition { entering:false; instant:systemStill }
        background:Rectangle { color:chat.host.finishColors.panel; radius:chat.host.sky.displayRadius }
        readonly property var item:chat.proposal
        property bool planning:false
        function start() {
            if (chat.busy || !chat.active || chat.cloud || !chat.inGyro) return
            sheet.close()
            chat.actionStatus=""
            chat.proposal=null
            chat.actionChoice=null
            planning=true
            open()
        }
        function suggest() {
            if (!planning || !opened || chat.busy || !chat.active || chat.cloud || !chat.inGyro || !planInput.text.trim()) return
            chat.actionStatus=""
            if (!chat.request({op:"assistAction",confirm:true,provider:chat.provider,model:chat.modelId,text:planInput.text.trim()}))
                chat.actionStatus=chat.warning || "Reconnect to Home to plan this change."
            else decline.forceActiveFocus(Qt.TabFocusReason)
        }
        function choose(index) {
            if (!opened || !chat.actionChoice || chat.busy || !chat.inGyro || !chat.active) return
            chat.actionStatus=""
            decline.forceActiveFocus(Qt.TabFocusReason)
            if (!chat.request({op:"chooseAction",token:chat.actionChoice.token,index:index})) {
                chat.actionStatus=chat.warning || "Reconnect to Home and try again."
                scroll.contentY=0
            }
        }
        function firstMatch() {
            if (!opened || !chat.actionChoice || chat.busy) return
            scroll.contentY=0
            focusMatch(0)
        }
        function focusMatch(index) {
            if (chat.busy) return
            const button=index>=0 && index<actionMatches.count ? actionMatches.itemAt(index) : null
            if (button) button.forceActiveFocus(Qt.TabFocusReason)
            else decline.forceActiveFocus(Qt.TabFocusReason)
        }
        function stepMatch(button,step) {
            if (!chat.scrollMatch(scroll,button,step)) focusMatch(button.index+step)
        }
        readonly property bool undoBatch:item?.action==="undo" && item.previous==="batch"
        readonly property bool batch:item?.action==="batch" || undoBatch
        readonly property string batchLabel:{
            if (!batch || !item?.names) return ""
            const count=item.names.length+" files"
            if (item.operation==="trash") return (undoBatch ? "Restore " : "Trash ")+count
            if (item.operation==="duplicate") return undoBatch ? "Undo copy" : "Copy "+count
            return undoBatch ? "Undo move" : "Move "+count
        }
        readonly property string batchDetails:{
            if (!batch || !item?.names) return ""
            const source="“"+item.folder+"”"
            const destination=item.operation==="trash" ? "Trash" :
                "“"+item.value+"”"+(item.destinationParent ? " in “"+item.destinationParent+"”" : "")
            const names=item.names.map(name=>"“"+name+"”").join("\n")
            if (item.operation==="duplicate") {
                // Match copyTree's top-level title limit and literal suffix.
                const copies=item.names.map(name=>"“"+name.slice(0,114)+" copy”").join("\n")
                const originals="Originals stay in "+source+"\n"+names
                if (undoBatch) return "Move these copies from "+destination+" to Trash\n"+copies+"\n\n"+originals
                return originals+"\n\nCopies go to "+destination+"\n"+copies
            }
            const from=undoBatch ? destination : source
            const to=undoBatch ? source : destination
            return "From "+from+"\nTo "+to+"\n\n"+names
        }
        readonly property string undoDetail:{
            if (item?.action!=="undo") return ""
            const value=item.value || ""
            const destination="“"+value+"”"+(item.destinationParent ? " in “"+item.destinationParent+"”" : "")
            switch (item.previous) {
            case "newFolder":case "newNote":return "Move the new item to Trash."
            case "duplicate":return "Move the copy in "+destination+" to Trash. Keep the original."
            case "editNote":return "Restore the previous note text."
            case "tag":return "Remove #"+value+"."
            case "untag":return "Restore #"+value+"."
            case "rename":return "Change “"+value+"” back to “"+item.name+"”."
            case "move":return "Move back from "+destination+" to “"+item.folder+"”."
            case "star":return "Remove from favorites."
            case "unstar":return "Add back to favorites."
            case "trash":return "Restore from Trash."
            case "restore":return "Return this item to Trash."
            default:return ""
            }
        }
        readonly property string label:planning ? "Plan a change" : batch ? batchLabel : ({undo:"Undo",rename:"Rename",tag:"Add tag",untag:"Remove tag",newFolder:"Create folder",
            newNote:"Create note",editNote:"Replace note text",duplicate:"Copy",star:"Add favorite",unstar:"Remove favorite",trash:"Move to Trash",restore:"Restore",move:"Move"})[item?.action] || "Files"
        // Let remote and keyboard users inspect the full request before approving.
        function scrollDetails(step) {
            scroll.contentY=Math.max(0,Math.min(scroll.contentHeight-scroll.height,scroll.contentY+step*scroll.height*0.8))
        }
        onOpened:{
            scroll.contentY=0
            if (chat.actionChoice) { firstMatch(); return }
            const target=planning ? planInput : decline
            target.forceActiveFocus(Qt.TabFocusReason)
        }
        onAboutToHide:{
            planning=false
            if (chat.operation==="assistAction" || chat.operation==="chooseAction") chat.discardRequest()
            else if ((item || chat.actionChoice) && !chat.busy) fileSession.chat({id:++chat.serial,op:"cancel",target:0})
            chat.actionChoice=null
        }
        onClosed:{ planInput.clear(); chat.proposal=null; chat.actionStatus="" }
        contentItem:Item {
            Keys.onPressed:event=>{
                if (!chat.changingFiles && (event.key===Qt.Key_Back || event.key===Qt.Key_Escape ||
                        (event.key===Qt.Key_Backspace && !review.planning))) {
                    event.accepted=true
                    if (!event.isAutoRepeat) review.close()
                }
            }
            Flickable {
                id:scroll; width:parent.width; height:parent.height-62
                clip:true; contentHeight:details.implicitHeight; boundsBehavior:Flickable.StopAtBounds
                C.ScrollBar.vertical:C.ScrollBar {}
                Column {
                    id:details; width:parent.width-12; spacing:10
                    Note {
                        objectName:"gyroActionChoiceTitle"
                        text:!chat.actionChoice ? review.label :
                            chat.actionChoice.role==="destination" ? "Which destination folder?" : "Which item do you mean?"
                        color:chat.host.ink; font.pixelSize:chat.host.sky.topicTitle
                    }
                    Note { visible:!!chat.actionStatus; text:chat.actionStatus; objectName:"gyroActionStatus" }
                    Repeater {
                        id:actionMatches
                        model:chat.actionChoice?.options ?? []
                        delegate:Choice {
                            id:matchButton
                            required property int index
                            required property var modelData
                            objectName:"gyroActionChoice"+index
                            width:parent.width; height:Math.max(52,contentItem.implicitHeight+20)
                            enabled:!chat.busy
                            text:modelData.title+"\n"+(modelData.garden ? "Folder" : "File")+" in “"+modelData.folder+"”"
                            Accessible.name:text
                            contentItem:Text {
                                text:matchButton.text; textFormat:Text.PlainText; wrapMode:Text.Wrap
                                font:matchButton.font; color:matchButton.background.ink
                                verticalAlignment:Text.AlignVCenter; horizontalAlignment:Text.AlignHCenter
                            }
                            onActiveFocusChanged:if (activeFocus) {
                                scroll.contentY=Math.min(y,Math.max(scroll.contentY,y+height-scroll.height))
                            }
                            Keys.onUpPressed:review.stepMatch(matchButton,-1)
                            Keys.onDownPressed:review.stepMatch(matchButton,1)
                            onClicked:review.choose(index)
                        }
                    }
                    Note {
                        visible:review.planning
                        text:"Describe one file change using exact names. Your local model receives only this request and instructions. Review the result before saving."
                    }
                    C.TextField {
                        id:planInput; objectName:"gyroPlanInput"; visible:review.planning
                        width:parent.width; height:42; maximumLength:2000; readOnly:chat.busy
                        font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                        leftPadding:16; rightPadding:16; color:chat.host.ink
                        placeholderText:"Put Iris inside Pond"; placeholderTextColor:chat.host.mint
                        Accessible.name:"Describe one change"
                        background:Rectangle {color:chat.host.finishColors.inset; radius:height/2}
                        onAccepted:review.suggest()
                        KeyNavigation.down:decline
                    }
                    Note { visible:!!review.item?.assisted; text:"Suggested by your local model. Check both the action and the names." }
                    Note {
                        objectName:"gyroBatchNames"; visible:review.batch
                        color:chat.host.ink; textFormat:Text.PlainText; wrapMode:Text.Wrap; elide:Text.ElideNone
                        text:review.batchDetails
                    }
                    Note {
                        visible:!!review.item && !review.batch; wrapMode:Text.Wrap; elide:Text.ElideNone
                        text:!review.item || review.batch ? "" : review.item.action==="undo" ?
                            "“"+(review.item.previous==="rename" ? review.item.value : review.item.name)+"”"+
                            (["move","trash"].includes(review.item.previous) ? "" : " in “"+review.item.folder+"”") :
                            "“"+review.item.name+"” in “"+review.item.folder+"”"
                    }
                    Note {
                        visible:!!review.item?.value && !review.batch && review.item?.action!=="undo"; color:chat.host.ink; wrapMode:Text.Wrap; elide:Text.ElideNone
                        text:!review.item?.value || review.batch ? "" : ["tag","untag"].includes(review.item.action) ? "#"+review.item.value :
                            review.item.action==="rename" ? "New name · "+review.item.value :
                            ["move","duplicate"].includes(review.item.action) ? "To “"+review.item.value+"” in “"+review.item.destinationParent+"”" : review.item.value
                    }
                    Note { visible:!!review.item && !review.batch; elide:Text.ElideNone; text:review.undoDetail || (review.item?.action==="editNote" ? "This replaces all text in the Note. You can undo it in Library." :
                        review.item?.garden && review.item.action==="duplicate" ? "This copies the folder and its contents." :
                        review.item?.garden && review.item.action==="trash" ?
                        "This moves the folder and its contents to Trash." : "Only this Home will make the change.") }
                }
            }
            Row {
                anchors.bottom:parent.bottom; width:parent.width; spacing:10
                Choice {
                    id:decline; objectName:"gyroActionCancel"
                    Keys.onDownPressed:chat.actionChoice ? review.focusMatch(0) : review.scrollDetails(1)
                    Keys.onUpPressed:chat.actionChoice ? review.focusMatch(actionMatches.count-1) :
                        review.planning ? planInput.forceActiveFocus(Qt.TabFocusReason) : review.scrollDetails(-1)
                    text:review.item || review.planning || chat.actionChoice ? "Cancel" : "Back to Gyro"
                    width:review.item || review.planning ? 180 : parent.width; enabled:!chat.busy || review.planning || !!chat.actionChoice
                    KeyNavigation.right:applyAction.visible ? applyAction : null
                    onClicked:review.close()
                }
                Choice {
                    id:applyAction; objectName:review.planning?"gyroPlanSubmit":"gyroActionConfirm"; visible:!!review.item || review.planning
                    Keys.onDownPressed:review.scrollDetails(1)
                    Keys.onUpPressed:review.planning ? planInput.forceActiveFocus(Qt.TabFocusReason) : review.scrollDetails(-1)
                    width:parent.width-decline.width-parent.spacing
                    text:review.planning ? (chat.busy ? "Planning…" : "Suggest change") : chat.changingFiles ? "Saving…" : review.label
                    enabled:!chat.busy && (review.planning ? !!planInput.text.trim() : !!review.item)
                    KeyNavigation.left:decline
                    onClicked:review.planning ? review.suggest() : chat.request({op:"confirmAction",token:review.item.token,confirm:true})
                }
            }
        }
    }
    // A manual request stays local even with AI off. Household owns the
    // connected devices and requires confirmation before any change.
    property var speech: null
    signal requestTimer(int seconds)
    function offerTimer(line) {
        const timer=GyroRequests.timerRequest(line)
        if (!timer) return false
        voice.typed=true
        voice.transcript=line
        if (timer.invalid) voice.problem="Use one duration between one second and 24 hours. Try “Set a one-hour timer”."
        voice.open()
        return true
    }
    Shortcut {
        sequence:"Ctrl+Shift+M"; autoRepeat:false
        enabled:!!chat.speech && !chat.busy && !chat.choosing
        onActivated:chat.openSpeech()
    }
    Connections {
        target:chat.speech
        function onRequested() { chat.openSpeech() }
    }
    function openSpeech() {
        if (busy || choosing || !speech || !inGyro || !host.linked) return
        voice.source=speech
        voice.open()
    }
    onSpeechChanged: if (voice.visible && !voice.typed && voice.source!==speech) voice.close()
    onVisibleChanged: if (!visible && voice.visible) voice.close()
    C.Popup {
        id:voice; objectName:"gyroSpeech"
        parent:chat.parent
        width:Math.min(parent.width-24,460)
        x:(parent.width-width)/2; y:(parent.height-height)/2
        padding:22; modal:true; focus:true
        enter:RouteTransition { entering:true }
        exit:RouteTransition { entering:false }
        background:Rectangle { color:chat.host.finishColors.panel; radius:chat.host.sky.displayRadius }
        property var source:null
        property bool typed:false
        property string transcript:""
        readonly property var timer:GyroRequests.timerRequest(transcript)
        readonly property var light:GyroRequests.lightRequest(transcript)
        property string problem:""
        readonly property bool listening:!!source && source.busy
        onOpened:(typed ? voiceBack : speak).forceActiveFocus(Qt.TabFocusReason)
        onAboutToHide:{
            const current=source
            source=null
            if (current) current.cancel()
            transcript=""
            problem=""
            typed=false
        }
        Connections {
            target:voice.source
            function onCompleted(text,error) {
                if (!voice.visible || !voice.source) return
                voice.transcript=text
                const proposal=voice.timer || voice.light || GyroRequests.temperature(text)
                voice.problem=error || (!proposal || proposal.invalid ? voice.light ?
                    "Name one light. Try “Turn on the Study light”." :
                    "Try “Set a one-hour timer” or “Set the temperature to 70 degrees”." : "")
                // Keep focus away from confirmation. A repeated remote key must never set a target.
                voiceBack.forceActiveFocus(Qt.TabFocusReason)
            }
        }
        contentItem:Column {
            spacing:14
            Note { text:voice.typed ? "Timer" : "Speak to Gyro"; font.pixelSize:chat.host.sky.chatText }
            Note {
                text:voice.listening ? voice.source.status :
                    voice.transcript ? "“"+voice.transcript+"”" :
                    "Ask for a timer, a temperature or one light in English. Try “Turn on the Study light”. "+
                    (Qt.platform.os==="linux" ? "Type unusual names. " : "")+
                    "Speech stays on this device. Review before confirming."
                maximumLineCount:5; elide:Text.ElideRight
            }
            Note { visible:!!voice.problem; text:voice.problem }
            Choice {
                id:speak; objectName:"speechStart"; width:parent.width; visible:!voice.typed
                KeyNavigation.down:voiceReview.visible ? voiceReview : voiceBack
                text:voice.listening ? "Stop listening" : voice.transcript || voice.problem ? "Try again" : "Speak"
                Keys.onBackPressed:voice.close()
                onClicked:{
                    if (!voice.source) return
                    voice.problem=""
                    voice.transcript=""
                    if (voice.listening) voice.source.cancel()
                    else voice.source.start()
                }
            }
            Choice {
                id:voiceReview; objectName:"speechReview"; width:parent.width
                KeyNavigation.down:voiceBack
                KeyNavigation.up:speak.visible ? speak : voiceBack
                visible:!voice.listening && !!voice.transcript && !voice.problem
                text:voice.timer && !voice.timer.invalid ? "Start timer · "+voice.timer.label : voice.light ? "Review light" : "Review temperature"
                Keys.onBackPressed:voice.close()
                onClicked:{
                    const text=voice.transcript
                    const timer=voice.timer
                    voice.close()
                    if (timer && !timer.invalid) chat.requestTimer(timer.seconds)
                    else if (!chat.offerLight(text)) chat.offerTemperature(text)
                }
            }
            Choice {
                id:voiceBack; objectName:"speechBack"; width:parent.width
                KeyNavigation.up:voiceReview.visible ? voiceReview : speak.visible ? speak : null
                text:"Back to Gyro"
                Keys.onBackPressed:voice.close()
                onClicked:voice.close()
            }
        }
    }
    signal requestLight(var request)
    function offerLight(line) {
        const request=GyroRequests.lightRequest(line)
        if (!request) return false
        if (request.invalid) requestHelp.show("Name one light. Try “Turn on the Study light”. You’ll review the change first.")
        else requestLight(request)
        return true
    }
    signal requestTemperature(real target, string unit, string name)
    function offerTemperature(line) {
        const request=GyroRequests.temperature(line)
        if (!request) return false
        if (request.invalid) requestHelp.show("Try “Set the temperature to 70 degrees” or “Set the bedroom thermostat to 21°C”. You’ll review the change first.")
        else requestTemperature(request.target,request.unit,request.name)
        return true
    }
    C.Popup {
        id:requestHelp; objectName:"gyroTemperatureHelp"
        property string message:""
        function show(text) { message=text; open() }
        parent:chat.parent
        width:Math.min(parent.width-24,440)
        x:(parent.width-width)/2; y:(parent.height-height)/2
        padding:22; modal:true; focus:true
        enter:RouteTransition { entering:true }
        exit:RouteTransition { entering:false }
        background:Rectangle { color:chat.host.finishColors.panel; radius:chat.host.sky.displayRadius }
        onOpened:requestBack.forceActiveFocus(Qt.TabFocusReason)
        contentItem:Column {
            spacing:16
            Note { text:requestHelp.message }
            Choice {
                id:requestBack
                width:parent.width; text:"Back to Gyro"
                Keys.onBackPressed:requestHelp.close()
                onClicked:requestHelp.close()
            }
        }
    }
    // Intercept an explicit offline lookup before either the demo or a
    // connected model handles the composer. Results never join the transcript.
    readonly property var reference:typeof kiwixSearch==="undefined" ? null : kiwixSearch
    readonly property bool offlineOpen: wiki.visible
    readonly property bool shelfReading: wiki.visible && !!wiki.shelf
    function readFromShelf(source) {
        if (!reference || wiki.visible) return
        wiki.shelf=source
        wiki.present("")
    }
    function closeReader() { wiki.dismiss() }
    function offerWikipedia(line) {
        const words=line.trim().replace(/\s+/g," ").replace(/^(?:gyro,? )?(?:(?:can|could|would) you )?(?:please )?/i,"")
        const match=/^(?:(?:search(?: in)?|look up(?: in)?|open) (?:offline )?wikipedia|(?:offline )?wikipedia:)(?: for|:)?(?: (.*)|[.?!])?$/i.exec(words)
                 || /^(?:search for|look up|find) (.+?) (?:on|in) (?:offline )?wikipedia[.?!]?$/i.exec(words)
        if (!match) return false
        wiki.present((match[1] || "").replace(/[.?!]$/,""))
        return true
    }
    C.Popup {
        id:wiki; objectName:"gyroWikipedia"
        property Item shelf:null
        property bool typing:false
        parent:television ? C.Overlay.overlay : chat.parent
        transformOrigin:television ? Item.TopLeft : Item.Center
        scale:television ? Math.max(1,Math.min(parent.width/960,parent.height/540)) : 1
        width:Math.min(parent.width/scale-24,600); height:Math.min(parent.height/scale-24,446)
        x:(parent.width-width*scale)/2; y:(parent.height-height*scale)/2
        padding:22; modal:true; focus:true
        enter:RouteTransition { entering:true }
        exit:RouteTransition { entering:false }
        background:Rectangle { color:chat.host.finishColors.panel; radius:chat.host.sky.displayRadius }
        closePolicy:C.Popup.CloseOnPressOutside
        property bool choosingEdition:false
        property bool configuring:false
        readonly property bool serving:!!chat.reference?.running
        onServingChanged:if (serving && configuring) {
            configuring=false
            wikiMotion.replay()
            wikiQuery.forceActiveFocus(Qt.TabFocusReason)
        }
        Loader {
            id:wikiPicker
            active:wiki.configuring && !!chat.reference?.canOpen && !!chat.reference?.serverInstalled
            sourceComponent:Component {
                Native.FileDialog {
                    title:"Choose a Wikipedia archive"
                    fileMode:Native.FileDialog.OpenFile
                    nameFilters:["Kiwix archives (*.zim *.ZIM)"]
                    onAccepted:if (wiki.opened && wiki.configuring) {
                        chat.reference.chooseArchive(selectedFile)
                        wikiStart.forceActiveFocus(Qt.TabFocusReason)
                    }
                }
            }
        }
        readonly property int articleIndex:chat.reference?.reading ?? -1
        readonly property bool reading:articleIndex>=0
        RouteMotion { id:wikiMotion; kind:RouteMotion.Pane }
        onReadingChanged:{
            pageScroll.stop()
            if (opened) wikiMotion.replay()
            if (reading) {
                page.positionViewAtBeginning()
                page.forceActiveFocus(Qt.TabFocusReason)
            }
        }
        readonly property bool multipleEditions:(chat.reference?.choices.length || 0)>1
        onMultipleEditionsChanged:if (!multipleEditions) choosingEdition=false
        function editWithRemote() {
            choosingEdition=false
            typing=true
            keypad.keyAt(0)
        }
        function dismiss() {
            if (typing) {
                typing=false
                wikiQuery.forceActiveFocus(Qt.TabFocusReason)
                return
            }
            if (configuring) {
                configuring=false
                chat.reference.clear()
                wikiMotion.replay()
                wikiQuery.forceActiveFocus(Qt.TabFocusReason)
                return
            }
            if (reading) {
                const prior=articleIndex
                chat.reference.closeArticle()
                focusRow(prior)
                return
            }
            if (!choosingEdition) { close(); return }
            choosingEdition=false
            editionButton.forceActiveFocus(Qt.TabFocusReason)
        }
        function pick(index) {
            choosingEdition=false
            wikiScroll.contentY=0
            wikiQuery.forceActiveFocus(Qt.TabFocusReason)
            chat.reference.selectEdition(index,wikiQuery.text)
        }
        function present(term) {
            wikiQuery.text=term
            open()
            if (term) submit()
        }
        function submit() {
            choosingEdition=false
            wikiScroll.contentY=0
            if (chat.reference && wikiQuery.text.trim()) chat.reference.search(wikiQuery.text)
        }
        function focusRow(index) {
            if (index<0) (editionButton.visible && editionButton.enabled ? editionButton : wikiQuery).forceActiveFocus(Qt.TabFocusReason)
            else if (index>=entries.count) wikiBack.forceActiveFocus(Qt.TabFocusReason)
            else entries.itemAt(index)?.forceActiveFocus(Qt.TabFocusReason)
        }
        onOpened:wikiQuery.forceActiveFocus(Qt.TabFocusReason)
        onAboutToHide:{ configuring=false; choosingEdition=false; chat.reference?.clear() }
        onClosed:{
            typing=false
            wikiQuery.clear()
            if (shelf?.visible && shelf.enabled) shelf.forceActiveFocus(Qt.BacktabFocusReason)
            shelf=null
        }
        contentItem:Item {
            Keys.onBackPressed:event=>{if (!event.isAutoRepeat) wiki.dismiss()}
            Keys.onEscapePressed:event=>{if (!event.isAutoRepeat) wiki.dismiss()}
            Column {
                visible:wiki.configuring
                opacity:wikiMotion.progress; y:wikiMotion.offset
                width:parent.width; spacing:12
                Item {
                    width:parent.width; height:40
                    ServiceLabel {
                        anchors.verticalCenter:parent.verticalCenter
                        text:"Kiwix Serve"; service:"kiwix"
                        color:chat.host.ink; font.family:outfitFamily; font.pixelSize:chat.host.sky.topicTitle
                        width:parent.width-100
                    }
                    Choice {
                        id:wikiCancel; objectName:"wikiCancel"
                        anchors.right:parent.right
                        text:chat.reference?.preparing ? "Cancel" : "Back"; width:92
                        onClicked:wiki.dismiss()
                        Keys.onDownPressed:{
                            if (wikiBrowse.visible && wikiBrowse.enabled) wikiBrowse.forceActiveFocus(Qt.TabFocusReason)
                            else if (wikiStart.enabled) wikiStart.forceActiveFocus(Qt.TabFocusReason)
                            else wikiArchives.focusArchive(0)
                        }
                    }
                }
                Text {
                    width:parent.width; textFormat:Text.PlainText; wrapMode:Text.Wrap
                    color:chat.host.ink; font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                    text:!chat.reference?.canOpen ?
                        "Anyone on this TV can read the archive until you stop it or close Wikipedia." :
                        chat.reference?.serverInstalled ?
                        "Start an indexed Wikipedia archive. Other users of this computer can access it until you stop it or close Wikipedia." :
                        "Home couldn’t find Kiwix Serve. Install Kiwix Tools, then reopen Home. If you already run a server on this computer, return to search."
                }
                Text {
                    width:parent.width; textFormat:Text.PlainText; wrapMode:Text.Wrap
                    color:chat.host.mint; font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                    maximumLineCount:3; elide:Text.ElideMiddle
                    text:chat.reference?.preparing ? "Checking your archive…" : chat.reference?.notice || chat.reference?.archive ||
                        !chat.reference?.canOpen ? "Choose an archive below." :
                        (chat.reference?.mounted?.length ? "Choose a mounted archive or browse this computer." :
                        chat.reference?.serverInstalled ? "Choose a Wikipedia .zim file on this computer." :
                        "Home checks port 8080 for an existing server.")
                }
                Row {
                    width:parent.width; spacing:8; visible:!!chat.reference?.serverInstalled
                    Choice {
                        id:wikiBrowse; objectName:"wikiBrowse"
                        visible:!!chat.reference?.canOpen
                        text:"Choose file"; width:wikiStart.visible ? (parent.width-parent.spacing)/2 : parent.width
                        enabled:!chat.reference?.preparing
                        onClicked:wikiPicker.item?.open()
                        KeyNavigation.right:wikiStart
                        KeyNavigation.up:wikiCancel
                    }
                    Choice {
                        id:wikiStart; objectName:"wikiStart"
                        text:chat.reference?.preparing ? "Starting…" : "Start archive"; width:wikiBrowse.visible ? wikiBrowse.width : parent.width
                        visible:!!chat.reference?.archive
                        enabled:visible && !chat.reference?.preparing
                        onClicked:{
                            if (!chat.reference.canOpen) wikiCancel.forceActiveFocus(Qt.TabFocusReason)
                            chat.reference.startArchive()
                        }
                        Keys.onDownPressed:wikiArchives.focusArchive(wikiArchives.currentIndex)
                        KeyNavigation.up:wikiCancel
                    }
                }
                ListView {
                    id:wikiArchives
                    function focusArchive(index) {
                        if (chat.reference?.preparing || !count) return
                        if (index<0) {
                            const target=wikiStart.enabled ? wikiStart : wikiBrowse.visible ? wikiBrowse : wikiCancel
                            target.forceActiveFocus(Qt.BacktabFocusReason)
                            return
                        }
                        if (index>=count) return
                        currentIndex=index
                        positionViewAtIndex(index,ListView.Contain)
                        currentItem?.forceActiveFocus(Qt.TabFocusReason)
                    }
                    width:parent.width; height:Math.max(0,wiki.availableHeight-y)
                    spacing:6; clip:true; boundsBehavior:Flickable.StopAtBounds
                    model:chat.reference?.mounted || []
                    C.ScrollBar.vertical:C.ScrollBar {}
                    delegate:Choice {
                        required property int index
                        required property string modelData
                        objectName:"wikiArchive"+index
                        width:wikiArchives.width-12; text:modelData
                        enabled:!chat.reference?.preparing
                        checked:!chat.reference?.canOpen && chat.reference?.archive===modelData
                        Keys.onUpPressed:wikiArchives.focusArchive(index-1)
                        Keys.onDownPressed:wikiArchives.focusArchive(index+1)
                        onActiveFocusChanged:if (activeFocus) wikiArchives.currentIndex=index
                        onClicked:{
                            chat.reference.chooseMounted(index)
                            wikiStart.forceActiveFocus(Qt.TabFocusReason)
                        }
                    }
                }
            }
            Column {
                visible:!wiki.reading && !wiki.configuring
                opacity:wikiMotion.progress; y:wikiMotion.offset
                width:parent.width; spacing:10
                Item {
                    width:parent.width; height:40
                    ServiceLabel {
                        anchors.verticalCenter:parent.verticalCenter
                        text:"Offline Wikipedia"; service:"kiwix"
                        color:chat.host.ink; font.family:outfitFamily; font.pixelSize:chat.host.sky.topicTitle
                        width:parent.width-wikiBack.width-8-(wikiSetup.visible ? wikiSetup.width+8 : 0)
                    }
                    Choice {
                        id:wikiSetup; objectName:"wikiSetup"
                        anchors.right:wikiBack.left; anchors.rightMargin:8
                        visible:!!chat.reference?.canOpen || !!chat.reference?.serverInstalled
                        text:wiki.serving ? "Stop" : "Set up"; width:92
                        KeyNavigation.right:wikiBack
                        KeyNavigation.down:wikiQuery
                        onClicked:{
                            wiki.choosingEdition=false
                            if (wiki.serving) {
                                chat.reference.clear()
                                wikiQuery.forceActiveFocus(Qt.TabFocusReason)
                                return
                            }
                            chat.reference.setup()
                            wiki.configuring=true
                            wikiMotion.replay()
                            const target=wikiBrowse.visible ? wikiBrowse : wikiCancel
                            target.forceActiveFocus(Qt.TabFocusReason)
                        }
                    }
                    Choice {
                        id:wikiBack; objectName:"wikiBack"
                        anchors.right:parent.right
                        text:wiki.choosingEdition ? "Cancel" : "Back"; width:92
                        KeyNavigation.left:wikiSetup.visible ? wikiSetup : null
                        onClicked:wiki.dismiss()
                        Keys.onDownPressed:wikiQuery.forceActiveFocus(Qt.TabFocusReason)
                        Keys.onUpPressed:wiki.focusRow(entries.count-1)
                    }
                }
                Row {
                    width:parent.width; spacing:8
                    C.TextField {
                        id:wikiQuery; objectName:"wikiQuery"
                        width:parent.width-(television ? 206 : 112); height:40
                        leftPadding:16; rightPadding:16
                        font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                        placeholderText:television ? "OK to type" : "Search this computer"; placeholderTextColor:chat.host.mint
                        color:chat.host.ink; selectByMouse:true
                        background:Rectangle { color:chat.host.finishColors.inset; radius:height/2 }
                        function acceptQuery() {
                            if (television && !text.trim()) wiki.editWithRemote()
                            else wiki.submit()
                        }
                        onAccepted:acceptQuery()
                        onTextEdited:{ wiki.choosingEdition=false; chat.reference?.edit() }
                        Keys.onSelectPressed:event=>{if (!event.isAutoRepeat) acceptQuery()}
                        Keys.onDownPressed:wiki.focusRow(editionButton.visible && editionButton.enabled ? -1 : 0)
                        KeyNavigation.up:wikiBack
                        KeyNavigation.right:television ? typeButton : wikiSubmit
                    }
                    Choice {
                        id:typeButton; visible:television; width:86
                        text:wiki.typing ? "Done" : "Keys"
                        onClicked:wiki.typing ? wiki.dismiss() : wiki.editWithRemote()
                        KeyNavigation.up:wikiBack
                        KeyNavigation.left:wikiQuery
                        KeyNavigation.right:wikiSubmit
                        Keys.onDownPressed:wiki.typing ? keypad.keyAt(0) : wiki.focusRow(0)
                    }
                    Choice {
                        id:wikiSubmit; objectName:"wikiSubmit"
                        text:"Search"; width:104
                        enabled:!!chat.reference && !chat.reference.busy && !!wikiQuery.text.trim()
                        onClicked:{ wiki.typing=false; wiki.submit() }
                        Keys.onDownPressed:wiki.focusRow(editionButton.visible && editionButton.enabled ? -1 : 0)
                        KeyNavigation.up:wikiBack
                        KeyNavigation.left:television ? typeButton : wikiQuery
                    }
                }
                Grid {
                    id:keypad
                    visible:wiki.typing
                    columns:10; spacing:4
                    width:parent.width
                    function keyAt(n) { letters.itemAt(n)?.forceActiveFocus(Qt.TabFocusReason) }
                    Repeater {
                        id:letters
                        model:wiki.typing ? "abcdefghijklmnopqrstuvwxyz0123456789".split("").concat(["_","⌫","×","OK"]) : []
                        Choice {
                            required property string modelData
                            required property int index
                            width:(keypad.width-36)/10
                            text:modelData.toUpperCase()
                            Accessible.name:index===36 ? "Space" : index===37 ? "Delete" : index===38 ? "Clear" : index===39 ? "Done" : text
                            Keys.onLeftPressed:keypad.keyAt(index%10===0 ? index+9 : index-1)
                            Keys.onRightPressed:keypad.keyAt(index%10===9 ? index-9 : index+1)
                            Keys.onUpPressed:keypad.keyAt((index+30)%40)
                            Keys.onDownPressed:keypad.keyAt((index+10)%40)
                            onClicked:{
                                if (index===39) { wiki.dismiss(); return }
                                if (index===38) wikiQuery.clear()
                                else if (index===37) wikiQuery.text=wikiQuery.text.slice(0,-1)
                                else wikiQuery.text+=index===36 ? " " : modelData
                                chat.reference?.edit()
                            }
                        }
                    }
                }
                Item {
                    width:parent.width; visible:!wiki.typing && !!editionName.text
                    height:editionButton.visible ? editionButton.height : editionName.implicitHeight
                    Text {
                        id:editionName
                        anchors.verticalCenter:parent.verticalCenter
                        width:parent.width-(editionButton.visible ? editionButton.width+8 : 0)
                        textFormat:Text.PlainText; elide:Text.ElideRight
                        text:chat.reference?.edition || ""
                        color:chat.host.mint; font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                    }
                    Choice {
                        id:editionButton; objectName:"wikiEditions"
                        anchors.right:parent.right
                        visible:wiki.multipleEditions
                        enabled:!chat.reference?.busy
                        text:wiki.choosingEdition ? "Results" : "Editions"
                        width:104
                        Keys.onUpPressed:wikiQuery.forceActiveFocus(Qt.TabFocusReason)
                        Keys.onDownPressed:wiki.focusRow(0)
                        onClicked:{
                            wiki.choosingEdition=!wiki.choosingEdition
                            wikiScroll.contentY=0
                            if (wiki.choosingEdition) wiki.focusRow(0)
                        }
                    }
                }
                Text {
                    width:parent.width; textFormat:Text.PlainText; wrapMode:Text.Wrap
                    color:chat.host.mint; font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                    text:wiki.typing ? "Back to finish typing. Press OK in the search field to search." : !chat.reference ? "Reconnect to Home to search." : chat.reference.busy ? "Checking Kiwix…" :
                        wiki.choosingEdition ? "Choose a local Wikipedia edition." : chat.reference.notice ||
                        (television && !wiki.serving && chat.reference.serverInstalled && !chat.reference.edition ?
                        "Choose Set up to start an archive, or search a library already running on this TV." :
                        !entries.count ? "Only your local Kiwix library receives this search." :
                        "Select an article to read offline.")
                }
                Flickable {
                    id:wikiScroll; visible:!wiki.typing
                    width:parent.width; height:Math.max(0,wiki.availableHeight-y)
                    contentHeight:articleRows.implicitHeight; clip:true
                    boundsBehavior:Flickable.StopAtBounds
                    C.ScrollBar.vertical:C.ScrollBar {}
                    Column {
                        id:articleRows
                        width:parent.width-12; spacing:6
                        Repeater {
                            id:entries; model:wiki.choosingEdition ? chat.reference.choices : chat.reference?.results || []
                            Choice {
                                id:article
                                required property int index
                                required property var modelData
                                objectName:(wiki.choosingEdition ? "wikiEdition" : "wikiArticle")+index
                                width:articleRows.width; height:detail.implicitHeight+20
                                padding:10; horizontalPadding:16
                                Accessible.name:modelData.title
                                Accessible.description:modelData.excerpt
                                background:ControlFrost {
                                    mood:chat.host.finishColors; bright:false; radius:chat.host.sky.tileRadius
                                    resting:true; hovered:article.hovered; pressed:article.down; keyboard:article.visualFocus
                                }
                                contentItem:Column {
                                    id:detail; spacing:4
                                    Text {
                                        text:article.modelData.title; textFormat:Text.PlainText
                                        color:article.background.ink; width:parent.width; elide:Text.ElideRight
                                        font.family:outfitFamily; font.pixelSize:chat.host.sky.chatText
                                    }
                                    Text {
                                        text:article.modelData.excerpt; textFormat:Text.PlainText
                                        visible:!!text; color:article.background.secondary; width:parent.width
                                        elide:Text.ElideRight; wrapMode:Text.Wrap; maximumLineCount:3
                                        font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                                    }
                                }
                                onActiveFocusChanged:if (activeFocus) {
                                    if (y<wikiScroll.contentY) wikiScroll.contentY=y
                                    else if (y+height>wikiScroll.contentY+wikiScroll.height)
                                        wikiScroll.contentY=y+height-wikiScroll.height
                                }
                                Keys.onUpPressed:wiki.focusRow(index-1)
                                Keys.onDownPressed:wiki.focusRow(index+1)
                                onClicked:{
                                    if (wiki.choosingEdition) wiki.pick(index)
                                    else chat.reference.readArticle(index)
                                }
                            }
                        }
                    }
                }
            }
            Column {
                visible:wiki.reading
                opacity:wikiMotion.progress; y:wikiMotion.offset
                width:parent.width; spacing:10
                Item {
                    width:parent.width; height:40
                    Choice {
                        id:toResults; objectName:"wikiResults"
                        width:104; text:"Results"
                        onClicked:wiki.dismiss()
                        KeyNavigation.down:page
                        KeyNavigation.right:browserLink.visible ? browserLink : null
                    }
                    Text {
                        anchors.verticalCenter:parent.verticalCenter
                        x:toResults.width+10
                        width:parent.width-x-(browserLink.visible ? browserLink.width+10 : 0)
                        text:chat.reference?.edition || ""
                        font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                        textFormat:Text.PlainText; color:chat.host.mint; elide:Text.ElideRight
                    }
                    Choice {
                        id:browserLink; objectName:"wikiOpenBrowser"
                        visible:!!chat.reference?.canOpen
                        enabled:!chat.reference?.busy
                        anchors.right:parent.right
                        width:164; text:"Open in browser"
                        onClicked:chat.reference.openArticle(wiki.articleIndex)
                        KeyNavigation.down:page
                    }
                }
                Item {
                    width:parent.width; height:articleName.implicitHeight
                    Text {
                        id:articleName
                        width:parent.width-proseLabel.width-10; elide:Text.ElideRight
                        text:chat.reference?.results[wiki.articleIndex]?.title || ""
                        textFormat:Text.PlainText; color:chat.host.ink
                        font.family:outfitFamily; font.pixelSize:chat.host.sky.topicTitle
                    }
                    Text {
                        id:proseLabel
                        text:"Text only"; color:chat.host.mint
                        anchors.right:parent.right; anchors.baseline:articleName.baseline
                        font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                    }
                }
                Text {
                    width:parent.width; visible:!!text; wrapMode:Text.Wrap
                    text:chat.reference?.busy ? "Opening…" : chat.reference?.notice || ""
                    textFormat:Text.PlainText; color:chat.host.mint
                    font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                }
                ListView {
                    id:page; objectName:"wikiText"
                    width:parent.width; height:Math.max(0,wiki.availableHeight-y)
                    clip:true; spacing:14; currentIndex:-1
                    boundsBehavior:Flickable.StopAtBounds
                    keyNavigationEnabled:false
                    C.ScrollBar.vertical:C.ScrollBar {}
                    model:chat.reference?.paragraphs || []
                    delegate:Text {
                        required property var modelData
                        width:page.width-16
                        text:modelData.text
                        textFormat:Text.PlainText; wrapMode:Text.Wrap
                        font.family:outfitFamily; font.pixelSize:modelData.heading ? chat.host.sky.topicTitle : chat.host.sky.chatText
                        color:modelData.heading ? chat.host.mint : chat.host.ink
                        lineHeight:1.3
                    }
                    NumberAnimation {
                        id:pageScroll; target:page; property:"contentY"
                        duration:systemStill ? 0 : chat.host.sky.tabFade*1000
                        easing.type:Easing.OutCubic
                    }
                    onMovementStarted:pageScroll.stop()
                    function scroll(delta) {
                        const from=pageScroll.running ? pageScroll.to : contentY
                        pageScroll.stop()
                        const bottom=originY+Math.max(0,contentHeight-height)
                        pageScroll.to=Math.max(originY,Math.min(bottom,from+delta))
                        pageScroll.start()
                    }
                    Keys.onUpPressed:if (page.atYBeginning) toResults.forceActiveFocus(Qt.TabFocusReason); else page.scroll(-page.height/3)
                    Keys.onDownPressed:page.scroll(page.height/3)
                    Keys.onPressed:event=>{
                        if (event.key===Qt.Key_PageUp) page.scroll(-page.height*0.85)
                        else if (event.key===Qt.Key_PageDown) page.scroll(page.height*0.85)
                        else if (event.key===Qt.Key_Home) { pageScroll.stop(); page.positionViewAtBeginning() }
                        else if (event.key===Qt.Key_End) { pageScroll.stop(); page.positionViewAtEnd() }
                        else return
                        event.accepted=true
                    }
                    KeyNavigation.left:toResults
                    KeyNavigation.right:browserLink.visible ? browserLink : null
                }
            }
        }
    }
    C.Popup {
        id:search
        objectName:"gyroFileSearch"
        parent:chat.parent
        readonly property real readerWidth:Math.min(parent.width-24,888)
        width:chat.reader ? readerWidth : Math.min(parent.width-24,500)
        height:Math.min(parent.height-24,chat.reader ? 492 : 410)
        function focusResult(index) {
            if (!visible || chat.reader || chat.busy) return
            const target=index<0 ? query : index<fileMatches.count ? fileMatches.itemAt(index) : searchBack
            if (target) target.forceActiveFocus(Qt.TabFocusReason)
        }
        function stepResult(button,step) {
            if (!chat.scrollMatch(resultScroll,button,step)) focusResult(button.index+step)
        }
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
        onAboutToHide:{
            chat.clearResults()
            query.clear()
        }

        contentItem:Item {
            Keys.onPressed:event=>{
                if (event.key!==Qt.Key_Back && event.key!==Qt.Key_Escape) return
                event.accepted=true
                if (!event.isAutoRepeat) search.close()
            }
            Column {
                visible:!chat.reader && !search.exit.running
                width:parent.width; height:parent.height; spacing:10
                Text {
                    text:"Find in Library"; color:chat.host.ink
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
                        Keys.onSelectPressed:event=>{ if (!event.isAutoRepeat) chat.searchFiles() }
                        Keys.onDownPressed:search.focusResult(0)
                        KeyNavigation.right:searchButton
                    }
                    Choice {
                        id:searchButton; objectName:"gyroFileConfirm"
                        text:"Search"; width:104
                        enabled:!chat.busy && !!query.text.trim()
                        onClicked:chat.searchFiles()
                        Keys.onDownPressed:search.focusResult(0)
                        KeyNavigation.left:query
                    }
                }
                Text {
                    width:parent.width; wrapMode:Text.Wrap; color:chat.host.mint
                    font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                    text:chat.fileOperation ? (chat.operation==="openFile" ? "Opening…" : "Searching…") :
                        chat.searchNotice || "Use at least three characters."
                }
                Flickable {
                    id:resultScroll
                    objectName:"gyroFileResults"
                    width:parent.width; height:Math.max(0,searchBack.y-y-10)
                    contentHeight:resultColumn.implicitHeight
                    boundsBehavior:Flickable.StopAtBounds; clip:true
                    C.ScrollBar.vertical:C.ScrollBar {}
                    Column {
                        id:resultColumn
                        width:parent.width-12; spacing:6
                        // The owner returns at most six choices. Keep them
                        // mounted so a remote can focus an offscreen result.
                        Repeater {
                            id:fileMatches
                            model:chat.matches
                            delegate:Choice {
                                id:openResult
                                required property var modelData
                                required property int index
                                objectName:"gyroFileOpen"+index
                                width:parent.width; height:Math.max(52,contentItem.implicitHeight+18)
                                enabled:!chat.busy
                                text:modelData.title+"\n"+modelData.folder
                                Accessible.name:"Open "+modelData.title+" in "+modelData.folder
                                contentItem:Text {
                                    text:openResult.text; textFormat:Text.PlainText; wrapMode:Text.Wrap
                                    font:openResult.font; color:openResult.background.ink
                                    verticalAlignment:Text.AlignVCenter; horizontalAlignment:Text.AlignHCenter
                                }
                                onActiveFocusChanged:if (activeFocus) {
                                    resultScroll.contentY=Math.min(y,Math.max(resultScroll.contentY,y+height-resultScroll.height))
                                }
                                Keys.onUpPressed:search.stepResult(openResult,-1)
                                Keys.onDownPressed:search.stepResult(openResult,1)
                                onClicked:chat.openMatch(modelData)
                            }
                        }
                    }
                }
            }
            Choice {
                id:searchBack; objectName:"gyroFileBack"
                anchors.bottom:parent.bottom; anchors.horizontalCenter:parent.horizontalCenter
                visible:!chat.reader && !search.exit.running; width:156; text:chat.busy ? "Cancel" : "Back to Gyro"
                Keys.onUpPressed:search.focusResult(fileMatches.count-1)
                Keys.onDownPressed:search.focusResult(-1)
                onClicked:search.close()
            }
            Loader {
                anchors.fill:parent; active:!!chat.reader
                focus:true
                sourceComponent:chat.reader?.media?.document ? pageReader : chat.reader?.media ? movie : document
            }
        }
        Component {
            id:pageReader
            HomeDocument {
                session:fileSession; media:chat.reader?.media ?? null
                targetWidth:search.readerWidth
                title:chat.reader?.title ?? ""
                mood:({ink:chat.host.ink,secondary:chat.host.mint,family:outfitFamily,type:chat.host.sky})
                finishColors:chat.host.finishColors
                onBackRequested:search.close()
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
                HomeText {
                    x:24; y:80; width:parent.width-48; height:parent.height-y-24
                    text:chat.reader?.text || ""
                    ink:chat.host.ink; family:outfitFamily; textSize:chat.host.sky.chatText
                    background:Rectangle {color:chat.host.finishColors.inset; radius:chat.host.sky.displayRadius}
                    onBackRequested:search.close()
                }
            }
        }
    }
    component Choice: C.Button {
        id: option
        property string service:""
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
        contentItem: ServiceLabel {
            service: option.service; text: option.text
            font: option.font; color: option.background.ink
            horizontalAlignment: Text.AlignHCenter
        }
    }
    // The TV Back key is distinct from Escape and the text editing keys.
    // Stop an unfinished reply before moving back through the conversation.
    readonly property bool remoteConversation: television && visible && enabled && inGyro &&
        !choosing && !host.filesOpen && !host.mapOpen && !host.menuOpen
    Shortcut {
        sequence:"Back"; autoRepeat:false
        enabled:chat.remoteConversation
        onActivated:{
            if (chat.streaming) chat.cancel()
            else if (!chat.busy) chat.host.backHome()
        }
    }
    // Keep cursor movement and history navigation with their own controls.
    Shortcut {
        sequence:"Left"; autoRepeat:false
        enabled:chat.remoteConversation && chat.deviceLocal && !chat.busy &&
            !chat.host.editingText && !chat.host.historyOpen
        onActivated:connectModel.click()
    }
    Choice {
        id:connectModel; objectName:"gyroModel"
        service:chat.active && !chat.busy && !chat.included && chat.provider!=="managed" ? chat.provider : ""
        width: wikiButton.visible ? 200 : 228; height:40; y:0
        x:wikiButton.visible ? (chat.active || savedButton.visible ? -20 : 62) :
            chat.active || savedButton.visible ? 40 : (parent.width-width)/2
        text: chat.streaming ? "Stop response" : chat.operation==="stopping" ? "Stopping…" :
              chat.busy ? "Connecting…" :
              chat.createNext ? "Files on · API billing" :
              chat.active ? (chat.cloud ? chat.billing : chat.modelName) :
              chat.disabledByHost ? "AI off" : chat.cloudAvailable ? "Connect AI" : "Connect local AI"
        enabled: !chat.disabledByHost && (!chat.busy || chat.streaming)
        onClicked: {
            if (chat.streaming) { chat.cancel(); return }
            chat.host.clearInput()
            chat.warning=chat.idleNotice
            chat.idleNotice=""
            sheet.open()
        }
    }
    Choice {
        visible:chat.active
        enabled:!chat.busy
        objectName:chat.createNext?"gyroCancelFiles":""
        x:wikiButton.visible ? 188 : 276; width:144; text:chat.createNext?"Cancel files":"Find in Library"
        onClicked:{
            if (chat.createNext) chat.createNext=false
            else chat.beginSearch("")
        }
    }
    Choice {
        id:savedButton; objectName:"gyroSavedChats"
        visible:!chat.active && !chat.disabledByHost && !chat.host.showingDemo
        enabled:!chat.busy && !chat.choosing
        x:wikiButton.visible ? 188 : 276; width:144; text:"Saved chats"
        onClicked:{
            chat.host.clearInput()
            saved.open()
            if (!chat.request({op:"savedTopics"})) saved.notice="Home is unavailable."
        }
    }
    Choice {
        id:wikiButton; objectName:"gyroWikipediaButton"
        visible:!!chat.reference && !chat.host.showingDemo
        enabled:!chat.busy && !chat.choosing
        x:chat.active || savedButton.visible ? 340 : 270; width:132
        text:"Wikipedia"; service:"kiwix"
        onClicked:wiki.present("")
    }
    Shortcut {
        sequence:"Right"; autoRepeat:false
        enabled:chat.remoteConversation && !chat.busy && (chat.active || savedButton.visible || wikiButton.visible) &&
            !chat.host.editingText && !chat.host.historyOpen
        onActivated:{
            if (!chat.active) {
                if (savedButton.visible) savedButton.click()
                else wikiButton.click()
                return
            }
            if (!chat.host.reading) chat.host.changeView(true)
            chat.host.showHistory(true)
        }
    }
    Shortcut {
        sequence:"Select"; autoRepeat:false
        enabled:chat.remoteConversation && chat.active && !chat.busy &&
            !chat.host.editingText && chat.host.historyOpen
        onActivated:chat.host.selectTopic(chat.host.historyCursor)
    }
    // Keep this read-only surface separate from the demo, model composer
    // and per-topic sharing decisions. Never restore a selection on entry.
    C.Popup {
        id:saved; objectName:"gyroSavedReader"
        property var titles:[]
        property var selected:null
        property string notice:""
        x:(chat.width-width)/2; y:chat.height+10
        width:Math.min(580,chat.parent.width-24)
        height:Math.min(420,chat.parent.height-chat.y-y-12); padding:20
        modal:true; focus:true
        closePolicy:C.Popup.CloseOnPressOutside
        enter:RouteTransition { entering:true }
        exit:RouteTransition { entering:false }
        background:Rectangle { color:chat.host.finishColors.panel; radius:chat.host.sky.displayRadius }
        function focusList() {
            if (selected) savedText.reset()
            else if (titles.length) savedList.forceActiveFocus(Qt.TabFocusReason)
            else returnButton.forceActiveFocus(Qt.TabFocusReason)
        }
        function receive(packet,op) {
            if (packet.error) notice="Reopen Saved chats to check this conversation."
            else if (op==="savedTopics") {
                titles=packet.topics
                savedList.currentIndex=titles.length ? 0 : -1
                if (!titles.length) notice="No saved conversations yet."
            } else selected=packet.topic
            if (opened) focusList()
        }
        function back() {
            if (!selected) { close(); return }
            selected=null
            focusList()
        }
        function read(index) {
            const item=titles[index]
            if (!item || chat.busy || selected) return
            savedList.currentIndex=index
            notice=""
            if (!chat.request({op:"savedTopic",topicId:item.id,revision:item.revision}))
                notice="Home is unavailable."
        }
        onOpened:focusList()
        onAboutToHide:{
            if (chat.operation==="savedTopic" || chat.operation==="savedTopics") chat.discardRequest()
            selected=null
            titles=[]
            notice=""
        }
        contentItem:Item {
            Keys.onPressed:event=>{
                if ([Qt.Key_Back,Qt.Key_Escape,Qt.Key_Backspace].includes(event.key)) {
                    event.accepted=true
                    if (!event.isAutoRepeat) saved.back()
                }
            }
            Note {
                x:0; y:6; width:parent.width-122; maximumLineCount:1
                color:chat.host.ink; font.pixelSize:chat.host.sky.topicTitle
                text:saved.selected?.name || "Saved chats"
            }
            Choice {
                id:returnButton; x:parent.width-width; width:110
                text:saved.selected ? "Back" : "Close"
                onClicked:saved.back()
            }
            Note {
                visible:!saved.selected
                y:54; text:saved.notice || (chat.busy ? "Opening…" : "Saved on this Home. No AI connection needed.")
            }
            ListView {
                id:savedList; objectName:"gyroSavedTitles"
                visible:!saved.selected
                y:96; width:parent.width; height:parent.height-y
                clip:true; spacing:6; boundsBehavior:Flickable.StopAtBounds
                model:saved.titles
                Keys.onPressed:event=>{
                    if ([Qt.Key_Select,Qt.Key_Return,Qt.Key_Enter].includes(event.key)) {
                        event.accepted=true
                        if (!event.isAutoRepeat) saved.read(currentIndex)
                    }
                }
                delegate:Choice {
                    required property var modelData
                    required property int index
                    width:savedList.width
                    focusPolicy:Qt.NoFocus
                    checked:savedList.currentIndex===index
                    text:modelData.name
                    onClicked:saved.read(index)
                }
                C.ScrollBar.vertical:C.ScrollBar {}
            }
            HomeText {
                id:savedText; objectName:"gyroSavedText"
                visible:!!saved.selected
                y:56; width:parent.width; height:parent.height-y
                text:saved.selected ? saved.selected.turns.map((line,i)=>(i%2 ? "Gyro" : "You")+"\n"+line).join("\n\n") : ""
                ink:chat.host.ink; family:outfitFamily; textSize:chat.host.sky.chatText
                background:Rectangle { color:chat.host.finishColors.inset; radius:chat.host.sky.displayRadius }
                onBackRequested:saved.back()
            }
        }
    }
    component Note: ServiceLabel {
        width:parent.width
        color:chat.host.mint; font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
        textFormat:Text.PlainText; wrapMode:Text.Wrap
    }
    C.Popup {
        id: sheet
        objectName: "gyroModelPicker"
        x:(chat.width-width)/2; y:chat.height+10
        width:Math.min(420,chat.parent.width-24)
        height:Math.min(body.implicitHeight+40,Math.max(160,chat.parent.height-chat.y-y-12)); padding:20
        modal:true; focus:true
        enter:RouteTransition { entering:true }
        exit:RouteTransition { entering:false }
        onAboutToShow:picker.contentY=0
        closePolicy:chat.changingTopic ? C.Popup.NoAutoClose : C.Popup.CloseOnEscape | C.Popup.CloseOnPressOutside
        onOpened:{
            // With reduced motion the popup opens before the next layout pass.
            // Don't navigate using the previous page's button positions.
            body.forceLayout()
            if (localSetup.visible) localSetup.forceActiveFocus(Qt.TabFocusReason)
            else if (chat.sharing) cancelConnection.forceActiveFocus(Qt.TabFocusReason)
            else if (body.manage) picker.managementControls()[0]?.forceActiveFocus(Qt.TabFocusReason)
        }
        onAboutToHide: {
            apiKey.text=""
            chat.sharing=null
            chat.clearTrash()
            chat.reviewingFiles=false
            chat.draftTarget=null
            chat.clearExport()
            if (chat.operation==="draftReply" || chat.operation==="saveFile") chat.cancel()
            if (chat.settingUp || chat.settingUpLocal) chat.releaseModel()
            else if (chat.operation==="models") chat.cancel()
        }
        background:Rectangle { color:chat.host.finishColors.panel; radius:chat.host.sky.displayRadius }
        contentItem:Flickable {
            id:picker
            function showControl(button) {
                const top=button.mapToItem(body,0,0).y
                contentY=Math.max(0,Math.min(top,Math.max(contentY,top+button.height-height)))
            }
            function focusDiscovery() {
                if (!sheet.opened || !chat.inGyro || chat.busy || chat.active || !chat.deviceLocal) return
                body.forceLayout()
                if (modelList.visible && modelList.count) focusModel(0)
                else {
                    const retry=apiKey.visible ? apiKey : chat.provider==="lmstudio" ? lmStudio : ollama
                    if (retry.visible) retry.forceActiveFocus(Qt.TabFocusReason)
                    contentY=0
                }
            }
            function focusModel(index) {
                modelList.currentIndex=index
                modelList.positionViewAtIndex(index,ListView.Contain)
                modelList.forceActiveFocus(Qt.TabFocusReason)
                showControl(modelList.currentItem || modelList)
            }
            function focusSetup() {
                if (!chat.settingUpLocal || !sheet.visible) return
                const button=chat.busy ? cancelConnection : localBack
                button.forceActiveFocus(Qt.TabFocusReason)
                contentY=0
            }
            function leaveSetup() {
                if (chat.busy) { sheet.close(); return }
                if (chat.localRepair) {
                    const option=localModels.itemAt(chat.localRepair.index)
                    chat.localRepair=null
                    localOptions.forceLayout()
                    if (option?.button.enabled) {
                        option.button.forceActiveFocus(Qt.TabFocusReason)
                        showControl(option.button)
                    } else focusSetup()
                    return
                }
                chat.clearLocalSetup()
                chat.warning=""
                contentY=0
                localSetup.forceActiveFocus(Qt.TabFocusReason)
            }
            function leaveTrash() {
                if (chat.changingTopic) return
                const button=chat.confirming ? moveTopic : conversationTrash
                chat.clearTrash()
                chat.warning=""
                Qt.callLater(()=>{
                    if (!sheet.opened || !button.visible) return
                    body.forceLayout()
                    if (chat.warning) {
                        managementControls()[0]?.forceActiveFocus(Qt.TabFocusReason)
                        contentY=0
                    } else {
                        button.forceActiveFocus(Qt.TabFocusReason)
                        showControl(button)
                    }
                })
            }
            function managementControls() {
                const buttons=[]
                function addButtons(group) {
                    for (const item of group.children) {
                        if (!item.visible || !item.enabled) continue
                        if (item instanceof C.Button) buttons.push(item)
                        else if (item instanceof Column || item instanceof Row) addButtons(item)
                    }
                }
                addButtons(body)
                return buttons
            }
            Keys.onPressed:event=>{
                const trash=chat.confirming || chat.viewingTrash
                if (trash && [Qt.Key_Escape,Qt.Key_Back,Qt.Key_Backspace].includes(event.key)) {
                    event.accepted=true
                    if (!event.isAutoRepeat) leaveTrash()
                    return
                }
                if (chat.settingUpLocal && [Qt.Key_Escape,Qt.Key_Back,Qt.Key_Backspace].includes(event.key)) {
                    event.accepted=true
                    if (!event.isAutoRepeat) leaveSetup()
                    return
                }
                if (chat.deviceLocal && event.key===Qt.Key_Back) {
                    event.accepted=true
                    if (!event.isAutoRepeat && !chat.changingTopic) sheet.close()
                    return
                }
                const reviewButtons=trash || body.manage || !!chat.sharing
                if (!reviewButtons && (!chat.deviceLocal || (!chat.settingUpLocal && !body.start && !chat.settingUp))) return
                const step=event.key===Qt.Key_Up ? -1 : event.key===Qt.Key_Down ? 1 : 0
                if (!step) return
                event.accepted=true
                // Only rendered delegates exist. Step by model index inside the
                // list, then return to the surrounding controls at either end.
                if (modelList.activeFocus && modelList.visible) {
                    const row=modelList.currentIndex+step
                    if (row>=0 && row<modelList.count) { focusModel(row); return }
                    if (step>0) {
                        cancelConnection.forceActiveFocus(Qt.TabFocusReason)
                        showControl(cancelConnection)
                        return
                    }
                }
                let controls=[]
                if (reviewButtons) controls=managementControls()
                else if (chat.settingUpLocal) {
                    controls.push(localBack,confirmRemoval)
                    for (let i=0;i<localModels.count;i++) {
                        const option=localModels.itemAt(i)
                        controls.push(option?.button)
                    }
                    controls.push(localRetry)
                } else controls=[localSetup,ollama,lmStudio,openAI,apiKey,submitKey,modelList]
                if (!reviewButtons) controls.push(cancelConnection)
                controls=controls.filter(button=>button?.visible && button.enabled)
                const index=controls.findIndex(button=>button.activeFocus)
                const next=controls[index+step]
                // Keep all consent text and disabled models readable on a short screen.
                const limit=Math.max(0,contentHeight-height)
                const destination=next ? next.mapToItem(body,0,0).y : step>0 ? contentHeight : 0
                if (step>0 && destination>contentY+height || step<0 && destination<contentY-height*0.7)
                    contentY=Math.max(0,Math.min(limit,contentY+step*height*0.7))
                else if (next===modelList) focusModel(step>0 ? 0 : modelList.count-1)
                else if (next) {
                    next.forceActiveFocus(Qt.TabFocusReason)
                    showControl(next)
                } else contentY=step>0 ? limit : 0
            }
            contentHeight:body.implicitHeight; clip:true; boundsBehavior:Flickable.StopAtBounds
            C.ScrollBar.vertical:C.ScrollBar {}
            Column {
                id:body
                width:parent.width; spacing:12
                onPositioningComplete:{
                    if (chat.confirming && cancelConnection.activeFocus) picker.showControl(cancelConnection)
                    else if (manage && conversationTrash.activeFocus) picker.showControl(conversationTrash)
                    else if (manage && moveTopic.activeFocus) picker.showControl(moveTopic)
                }
                readonly property bool start:!chat.active && !chat.settingUp && !chat.settingUpLocal
                readonly property bool review:chat.settingUp && !chat.busy && !chat.choices.length
                readonly property bool exporting:!!chat.exportExtension
                readonly property bool manage:chat.active && !chat.confirming && !chat.viewingTrash && !chat.sharing && !chat.reviewingFiles && !exporting
                Note {
                    font.pixelSize:chat.host.sky.topicTitle; color:chat.host.ink
                    service:chat.cloud && !chat.included && !body.exporting && !chat.sharing && !chat.confirming && !chat.viewingTrash && !(body.review && chat.provider==="chatgpt") ? chat.provider : ""
                    text:chat.localRepair ? "Remove damaged copy?" :
                        chat.settingUpLocal ? "Set up local AI" :
                        body.exporting ? (chat.exportedName ? "Saved to Library" :
                        chat.exportExtension===".pdf" ? "Save as PDF" : "Save as PowerPoint") :
                        chat.reviewingFiles ? "Files from this answer" :
                        chat.sharing ? (chat.deviceSession ? "Send to OpenAI?" : "Share this conversation?") :
                        chat.confirming ? "Move to Trash?" :
                        chat.viewingTrash ? "Conversation Trash" :
                        chat.welcome ? "You’re using your ChatGPT plan" :
                        chat.cloud ? chat.providerName : chat.cloudAvailable && body.start ? "Connect AI" : "Local AI"
                }
                Note { visible:!!text; text:chat.warning; color:chat.host.ink }
                Note {
                    visible:!!text
                    text:body.exporting || chat.settingUpLocal ? "" : chat.reviewingFiles ? (chat.generatedFiles.length ?
                        "Choose files to download to Library. Each file can be up to 128 MiB. Review them before sending another message or changing conversations." : "") :
                        chat.sharing && chat.deviceSession ? "“"+chat.sharing.text+"”\n\n"+
                        (chat.sharing.id ? "Include recent messages from “"+chat.sharing.name+"” or send just this message as a new conversation. " : "")+
                        "OpenAI bills this project. Anyone using this Home profile can read the saved chat." :
                        chat.sharing && chat.included ? "Share recent messages from “"+chat.sharing.name+
                        "” with Crux Garden and Anthropic? This uses your included allowance. Your choice lasts for this conversation and session." :
                        chat.sharing ? "Send your message and recent messages from “"+chat.sharing.name+
                        "” directly to OpenAI? This choice lasts for this conversation and session." :
                        chat.confirming ? "“"+chat.trashTarget?.name+"”\n\nYou can restore it from Conversation Trash." :
                        chat.viewingTrash ? (chat.changingTopic ? "Restoring conversation…" :
                            chat.busy ? "Checking Trash…" : chat.trashPage?.items.length ?
                                "Restore a conversation to open it in History. Nothing is sent to a model." :
                                "No conversations in Trash.") : body.manage ?
                        (chat.cloud ? chat.billing+" · "+chat.account+"\n"+chat.modelName :
                         chat.providerName+" · "+chat.modelName)+"\nConversations are saved in this Home." :
                        body.start ? "Local models on this computer" :
                        chat.welcome ? "Eligible messages use your ChatGPT plan or credits. Manage usage in ChatGPT settings." :
                        chat.busy ? (chat.operation==="accounts" ? "Checking saved registrations…" :
                            chat.operation==="models" && chat.provider==="chatgpt" ? "Finish signing in through your browser." : "Connecting…") :
                        chat.choices.length ? chat.account+" · Choose a model for this session." : ""
                }
                Choice {
                    id:localSetup; objectName:"gyroLocalSetup"
                    visible:body.start && chat.deviceLocal
                    width:parent.width; enabled:!chat.busy
                    text:"Set up local AI"
                    onClicked:chat.setupLocal()
                }
                Column {
                    id:localOptions
                    visible:chat.settingUpLocal
                    width:parent.width; spacing:12
                    Choice {
                        id:localBack; objectName:"gyroLocalBack"
                        width:parent.width; visible:!chat.busy; text:chat.localRepair ? "Keep copy" : "Back"
                        Accessible.description:repairNotice.text
                        onActiveFocusChanged:if (activeFocus) picker.contentY=0
                        onClicked:picker.leaveSetup()
                    }
                    Note {
                        id:repairNotice; objectName:"gyroLocalRepairNotice"
                        visible:!!chat.localRepair
                        text:chat.localRepair ? "There’s too little space for a replacement. Remove only the damaged copy of "+
                            chat.localRepair.name+"? You can choose whether to download it again." : ""
                    }
                    Choice {
                        id:confirmRemoval; objectName:"gyroConfirmRemoveDamaged"
                        visible:!!chat.localRepair
                        width:parent.width; text:"Remove damaged copy"
                        Accessible.description:repairNotice.text
                        onActiveFocusChanged:if (activeFocus) picker.showControl(confirmRemoval)
                        onClicked:chat.removeDamaged()
                    }
                    Note {
                        visible:!!chat.localInventory && !chat.busy && !chat.localRepair
                        text:chat.localInventory ? chat.localSize(chat.localInventory.freeBytes)+" free storage  ·  "+
                            chat.localSize(chat.localInventory.ramBytes)+" RAM" : ""
                    }
                    Note {
                        visible:!!chat.localInventory && !chat.busy && !chat.localRepair
                        text:"Download a model from Hugging Face or use one already installed. Gyro runs it on this device and works offline. Your messages stay here."
                    }
                    Repeater {
                        id:localModels
                        model:chat.busy ? [] : chat.localInventory?.models || []
                        delegate:Column {
                            id:localOption
                            visible:!chat.localRepair
                            required property var modelData
                            required property int index
                            property alias button:prepare
                            readonly property string hint:modelData.id==="qwen2.5-0.5b" ? "  ·  Faster" :
                                modelData.id==="qwen2.5-1.5b" ? "  ·  More capable" : ""
                            width:parent.width; spacing:6
                            Note {
                                color:chat.host.ink
                                id:localLabel
                                text:localOption.modelData.name+"  ·  "+chat.localSize(localOption.modelData.bytes)+localOption.hint
                            }
                            Choice {
                                id:prepare; objectName:"gyroPrepareLocal"+localOption.index
                                width:parent.width
                                enabled:!!localOption.modelData.repair || !!localOption.modelData.installed ||
                                    !!localOption.modelData.recoverable || !!localOption.modelData.canInstall
                                text:localOption.modelData.repair ? "Remove damaged copy…" :
                                     localOption.modelData.installed ? "Use installed model" :
                                     localOption.modelData.recoverable ? "Verify saved download" :
                                     enabled ? "Download and use" : "Not enough storage"
                                Accessible.name:text+" "+localLabel.text
                                onActiveFocusChanged:if (activeFocus) picker.showControl(prepare)
                                onClicked:chat.prepareLocal(localOption.index)
                            }
                        }
                    }
                    Choice {
                        id:localRetry; objectName:"gyroLocalRetry"
                        visible:!chat.busy && !chat.localRepair && (!chat.localInventory ||
                            chat.localInventory.models.some(item=>!item.installed && !item.recoverable && !item.canInstall))
                        width:parent.width; text:chat.localInventory ? "Check again" : "Retry"
                        onActiveFocusChanged:if (activeFocus) picker.showControl(localRetry)
                        onClicked:chat.setupLocal()
                    }
                    Note {
                        visible:chat.busy
                        text:chat.preparing?.name || "Checking installed models and storage…"
                        color:chat.host.ink
                    }
                    Note {
                        objectName:"gyroLocalProgress"
                        visible:chat.busy && !!chat.preparing
                        readonly property var progress:chat.localProgress
                        text:progress?.stage==="start" ? "Starting the model…" :
                            progress?.stage==="verify" ? "Verifying the model…" :
                            progress?.stage==="download" ? "Downloading  "+chat.localSize(progress.bytes)+
                                " of "+chat.localSize(progress.total) :
                            chat.operation==="removeDamaged" ? "Checking the damaged copy…" : "Preparing the model…"
                    }
                }
                Row {
                    visible:body.start; spacing:8; width:parent.width
                    Choice { id:ollama; width:(parent.width-parent.spacing)/2; service:"ollama"; text:"Ollama"; enabled:!chat.busy; onClicked:chat.discover("ollama") }
                    Choice { id:lmStudio; width:(parent.width-parent.spacing)/2; service:"lmstudio"; text:"LM Studio"; enabled:!chat.busy; onClicked:chat.discover("lmstudio") }
                }
                Column {
                    width:parent.width; spacing:8; visible:body.start && chat.cloudAvailable
                    Note { text:chat.deviceCloud ? "Shared device · Optional paid API" : "Personal accounts · Private computers only" }
                    Choice {
                        objectName:"gyroGardenAI"; visible:!chat.deviceCloud
                        width:parent.width; text:"Included AI"
                        enabled:!chat.busy; onClicked:chat.reviewCloud("garden")
                    }
                    Row {
                        spacing:8
                        Choice {
                            objectName:"gyroChatGPT"; width:186; service:"chatgpt"; text:"ChatGPT plan"
                            visible:!chat.deviceCloud
                            enabled:!chat.busy; onClicked:chat.reviewCloud("chatgpt")
                        }
                        Choice {
                            id:openAI; objectName:"gyroOpenAIKey"; width:chat.deviceCloud ? body.width : 186; service:"openai"
                            text:chat.deviceCloud ? "Use OpenAI project key" : "OpenAI API key"
                            enabled:!chat.busy; onClicked:chat.reviewCloud("openai")
                        }
                    }
                }
                Note {
                    visible:body.review && !chat.welcome
                    text:chat.included ?
                        "Use your Gardener or Gardener Plus allowance for Claude. Your messages and approved recent conversation go through Crux Garden to Anthropic. Files stay here. This Home saves your chats." :
                        chat.deviceCloud ?
                        "Use a separate project key for this device. Anyone here can use it while connected. OpenAI bills the project for messages." :
                        "Your messages and recent conversation go directly to OpenAI. Files stay here. Home saves chats on this computer. Use a private profile."
                }
                Note {
                    visible:body.review && !chat.welcome
                    text:chat.included ?
                        !chat.managesAccount ? "An admin manages Included AI. Stopping a reply can still use allowance." :
                        "To sign in, choose Open in browser → Account → Sign in. Check limits in Account → Usage. Stopping a reply can still use allowance." :
                        chat.deviceCloud ?
                        "Review each message and any recent history before sending to OpenAI. Files stay here. Anyone using this Home profile can read saved chats. The key stays in memory until you leave Gyro or go five minutes without a request." :
                        chat.provider==="chatgpt" ?
                        "Your plan or credits cover eligible requests. Home remembers your registration and verified email. Sign in each session. Your ChatGPT history stays separate." :
                        "OpenAI bills API usage separately from ChatGPT. Your key is used only for this session."
                }
                Choice {
                    objectName:"gyroGardenAccount"
                    visible:chat.included && chat.managesAccount && !!fileSession?.browserAvailable && (body.review || body.manage)
                    width:parent.width; text:"Account and usage"; enabled:!chat.busy
                    onClicked:if (!fileSession.openAccount()) chat.warning="Couldn’t open the browser."
                }
                Choice {
                    objectName:"gyroUseGardenAI"; visible:body.review && chat.included
                    width:parent.width; text:"Use included AI"
                    onClicked:chat.connectCloud()
                }
                C.TextField {
                    id:apiKey; objectName:"gyroAPIKey"
                    visible:body.review && chat.provider==="openai"
                    width:parent.width; height:42; leftPadding:16; rightPadding:16
                    placeholderText:chat.deviceCloud ? "Project key (sk-proj-…)" : "OpenAI API key"
                    placeholderTextColor:chat.host.mint
                    font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                    color:chat.host.ink; echoMode:TextInput.Password; passwordMaskDelay:0
                    inputMethodHints:Qt.ImhSensitiveData | Qt.ImhNoPredictiveText | Qt.ImhHiddenText
                    onTextEdited:if (chat.deviceSession) deviceIdle.restart()
                    background:Rectangle { color:chat.host.finishColors.inset; radius:height/2 }
                    onAccepted:chat.connectCloud()
                }
                Choice {
                    id:submitKey; objectName:"gyroSubmitAPIKey"
                    visible:apiKey.visible; enabled:!!apiKey.text.trim()
                    width:parent.width; text:chat.deviceCloud ? "Connect project and list models" : "Use key for this session"
                    onClicked:chat.connectCloud()
                }
                Column {
                    visible:body.review && chat.provider==="chatgpt" && !chat.welcome
                    width:parent.width; spacing:8
                    Note {
                        visible:chat.accounts.length>0
                        text:"Saved registrations · Sign in again to use one"
                    }
                    Repeater {
                        model:chat.accounts
                        delegate:Choice {
                            required property var modelData
                            required property int index
                            objectName:"gyroRegistration"+index
                            width:parent.width
                            checked:chat.registration===index
                            text:(checked?"✓  ":"")+modelData.label
                            onClicked:chat.selectAccount(index)
                        }
                    }
                    Choice {
                        objectName:"gyroContinueChatGPT"
                        width:parent.width; service:"chatgpt"; text:"Continue with ChatGPT"
                        onClicked:chat.connectCloud()
                    }
                }
                Choice {
                    objectName:"gyroAnotherAccount"
                    visible:body.review && chat.provider==="chatgpt" && !!chat.accounts.length
                    width:parent.width; text:"Use another account"
                    onClicked:chat.connectCloud(true)
                }
                Choice {
                    objectName:"gyroAcknowledgePlan"
                    visible:chat.welcome; width:parent.width; text:"Got it"
                    onClicked:chat.acknowledgePlan()
                }
                ListView {
                    id:modelList
                    keyNavigationEnabled:!chat.deviceLocal
                    highlightMoveDuration:0
                    width:parent.width; height:Math.min(180,contentHeight); clip:true; spacing:5
                    visible:!chat.active && !chat.welcome && !chat.busy && !chat.settingUpLocal && chat.choices.length>0
                    model:chat.choices
                    C.ScrollBar.vertical:C.ScrollBar {}
                    delegate:Choice {
                        required property string modelData
                        required property int index
                        objectName:"gyroModelChoice"+index
                        width:ListView.view.width-12
                        text:chat.modelNames[index] || modelData
                        onClicked:chat.choose(modelData)
                    }
                }
                Note {
                    visible:!!chat.sharing?.create
                    text:"This message may incur extra OpenAI Code Interpreter charges."
                }
                Choice {
                    objectName:"gyroSendNew"; visible:!!chat.sharing
                    width:parent.width; text:chat.sharing?.id ? "Send as new conversation" : "Send message to OpenAI"
                    onClicked:chat.confirmTopic(true)
                }
                Choice {
                    objectName:"gyroShareTopic"; visible:!!chat.sharing?.id
                    width:parent.width; text:"Share recent messages and send"
                    onClicked:chat.confirmTopic(false)
                }
                Column {
                    visible:chat.reviewingFiles
                    width:parent.width; spacing:12
                    Note {
                        objectName:"gyroSavedFile"
                        visible:!!chat.savedFile; wrapMode:Text.WrapAnywhere
                        text:"Saved “"+chat.savedFile+"” to Library."
                        color:chat.host.ink
                    }
                    Repeater {
                        model:chat.reviewingFiles ? chat.generatedFiles : []
                        delegate:Column {
                            id:output
                            required property var modelData
                            required property int index
                            width:parent.width; spacing:5
                            Note {
                                objectName:"gyroFilename"+output.index
                                text:output.modelData.filename; wrapMode:Text.WrapAnywhere
                                color:chat.host.ink
                            }
                            Choice {
                                objectName:"gyroSaveFile"+output.index
                                width:parent.width; enabled:!chat.busy
                                text:chat.savingToken===output.modelData.token ? "Saving…" : "Save to Library"
                                Accessible.name:"Save "+output.modelData.filename+" to Library"
                                onClicked:chat.saveFile(output.modelData)
                            }
                        }
                    }
                }
                Row {
                    visible:body.manage; width:parent.width; spacing:6
                    Choice {
                        objectName:"gyroPlanChange"; visible:!chat.cloud
                        width:(parent.width-parent.spacing)/2; enabled:!chat.busy
                        text:"Plan a change"
                        onClicked:chat.beginPlan()
                    }
                    Choice {
                        objectName:"gyroUndoChange"; width:chat.cloud ? parent.width : (parent.width-parent.spacing)/2
                        enabled:!chat.busy; text:"Undo Gyro change"
                        onClicked:{
                            sheet.close()
                            chat.request({op:"proposeAction",text:"Undo"})
                        }
                    }
                }
                Choice {
                    objectName:"gyroReviewFiles"
                    visible:body.manage && chat.apiSession && chat.generatedFiles.length>0
                    width:parent.width; enabled:!chat.busy
                    text:"Review files from this answer"
                    onClicked:chat.reviewFiles()
                }
                Choice {
                    objectName:"gyroBuildAnswer"
                    visible:body.manage && chat.canSaveAnswer && typeof chat.host.buildAnswer==="function"
                    width:parent.width; enabled:!chat.busy
                    text:"Open answer in Builder"
                    Accessible.description:"Start an editable draft with the last answer. Choose when to save it."
                    onClicked:chat.draftReply(true)
                }
                Row {
                    visible:body.manage && chat.completed
                    enabled:!chat.busy && chat.canSaveAnswer
                    width:parent.width; spacing:6
                    Note {
                        width:parent.width-236-3*parent.spacing; height:40
                        text:"Save answer as"; color:chat.host.ink
                    }
                    Choice {
                        objectName:"gyroSaveNote"; width:64; text:"Note"
                        Accessible.name:"Save last answer as a Note"
                        onClicked:chat.draftReply()
                    }
                    Choice {
                        objectName:"gyroSavePdf"; width:58; text:"PDF"
                        Accessible.name:"Save last answer as PDF"
                        onClicked:chat.prepareExport(".pdf")
                    }
                    Choice {
                        objectName:"gyroSaveDeck"; width:114; text:"PowerPoint"
                        Accessible.name:"Save last answer as PowerPoint"
                        onClicked:chat.prepareExport(".pptx")
                    }
                }
                Note {
                    visible:body.manage && chat.completed && !chat.canSaveAnswer
                    text:"Choose a completed answer of up to 12,000 characters."
                }
                Column {
                    visible:body.exporting && !chat.exportedName
                    width:parent.width; spacing:10
                    Note {
                        text:"Home creates "+(chat.exportExtension===".pdf" ? "a PDF document" : "a PowerPoint presentation")+
                            " from the last answer on this device and saves it in Library. No API charge."
                    }
                    Row {
                        width:parent.width; spacing:8
                        C.TextField {
                            id:exportStem; objectName:"gyroExportName"
                            width:parent.width-64; height:42
                            Accessible.name:"File name without extension"
                            maximumLength:80-chat.exportExtension.length
                            validator:RegularExpressionValidator { regularExpression:/^[\p{L}\p{N}][\p{L}\p{N} _()-]*$/ }
                            readonly property bool valid:acceptableInput && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(text.trim())
                            color:chat.host.ink; selectByMouse:true; readOnly:chat.busy
                            font.family:outfitFamily; font.pixelSize:chat.host.sky.railLabelSize
                            leftPadding:16; rightPadding:16
                            background:Rectangle { color:chat.host.finishColors.inset; radius:height/2 }
                            onAccepted:chat.exportReply()
                        }
                        Note { width:56; height:42; text:chat.exportExtension; color:chat.host.ink }
                    }
                    Note {
                        visible:!exportStem.valid
                        text:"Choose a name starting with a letter or number. Spaces, hyphens, underscores and parentheses are allowed."
                    }
                    Choice {
                        objectName:"gyroExportConfirm"; width:parent.width
                        enabled:!chat.busy && exportStem.valid
                        text:chat.busy?"Saving…":"Save to Library"
                        onClicked:chat.exportReply()
                    }
                }
                Note {
                    objectName:"gyroExportDone"; visible:!!chat.exportedName
                    text:"Saved “"+chat.exportedName+"” to Library."
                    wrapMode:Text.WrapAnywhere
                }
                Column {
                    visible:body.manage && chat.apiSession
                    width:parent.width; spacing:8
                    Note {
                        text:"OpenAI’s hosted Code Interpreter can run code and create files for your next message. Extra API charges may apply. You choose what to save."
                    }
                    Choice {
                        objectName:"gyroCreateFiles"
                        width:parent.width; enabled:!chat.busy
                        text:chat.createNext?"Cancel file creation":"Allow files for next message"
                        onClicked:{
                            chat.createNext=chat.apiSession && !chat.createNext
                            sheet.close()
                        }
                    }
                }
                Choice {
                    objectName:"gyroManageUsage"
                    visible:chat.provider==="chatgpt" && (body.manage || chat.welcome)
                    width:parent.width; text:"Manage usage"
                    onClicked:Qt.openUrlExternally("https://chatgpt.com/settings/usage")
                }
                Note {
                    visible:body.manage && chat.provider==="chatgpt"
                    text:"Disconnect ends this session here. You can also remove access in ChatGPT settings."
                }
                Note {
                    visible:body.manage && chat.included
                    text:"See your allowance in Account → Usage. Disconnecting Gyro leaves Home signed in."
                }
                Choice {
                    objectName:"gyroDisconnect"
                    width:parent.width; visible:body.manage; enabled:!chat.busy
                    text:chat.included ? "Disconnect included AI" : chat.deviceSession ? "Disconnect project key" : chat.cloud ? "Disconnect account" : "Disconnect model"
                    onClicked:chat.disconnectModel()
                }
                Row {
                    width:parent.width; spacing:6; visible:body.manage
                    Choice {
                        id:conversationTrash; objectName:"gyroConversationTrash"
                        width:moveTopic.visible ? (parent.width-parent.spacing)/2 : parent.width
                        enabled:!chat.busy; text:"Conversation Trash"
                        onClicked:chat.readTrash(0)
                    }
                    Choice {
                        id:moveTopic; objectName:"gyroTrashTopic"
                        width:(parent.width-parent.spacing)/2
                        visible:!!chat.host.topic?.id; enabled:!chat.busy
                        text:"Move to Trash…"
                        Accessible.name:"Move current conversation to Trash"
                        onClicked:chat.reviewTrash()
                    }
                }
                Choice {
                    objectName:"gyroConfirmTrash"
                    width:parent.width; visible:chat.confirming; enabled:!chat.busy
                    text:chat.busy ? "Moving to Trash…" : "Move to Trash"
                    onClicked:chat.confirmTrash()
                }
                Column {
                    visible:chat.viewingTrash
                    width:parent.width; spacing:8
                    Choice {
                        id:trashBack; objectName:"gyroTrashBack"
                        width:parent.width; enabled:!chat.changingTopic
                        text:"Back"
                        onActiveFocusChanged:if (activeFocus) picker.contentY=0
                        onClicked:picker.leaveTrash()
                    }
                    Row {
                        visible:chat.viewingTrash && !chat.busy && (chat.trashPage?.offset>0 || !!chat.trashPage?.more)
                        width:parent.width; spacing:8
                        Choice {
                            id:previousPage; objectName:"gyroTrashPrevious"
                            visible:chat.trashPage?.offset>0; width:(parent.width-parent.spacing)/2
                            text:"Previous"
                            onClicked:chat.readTrash(chat.trashPage.offset-20)
                        }
                        Choice {
                            id:nextPage; objectName:"gyroTrashNext"
                            visible:!!chat.trashPage?.more; width:(parent.width-parent.spacing)/2
                            text:"Next"
                            onClicked:chat.readTrash(chat.trashPage.offset+20)
                        }
                    }
                    Repeater {
                        model:chat.viewingTrash && !chat.busy ? chat.trashPage?.items || [] : []
                        delegate:Choice {
                            id:restore
                            required property int index
                            required property var modelData
                            objectName:"gyroRestoreTopic"+index
                            width:parent.width; height:Math.max(56,contentItem.implicitHeight+16)
                            readonly property string removed:modelData.removed ?
                                Qt.formatDateTime(new Date(modelData.removed),"MMM d, yyyy  ·  h:mm:ss AP") : ""
                            text:"Restore “"+modelData.name+"”"+(removed ? "\n"+removed : "")
                            Accessible.name:text
                            contentItem:Text {
                                text:restore.text; textFormat:Text.PlainText; wrapMode:Text.Wrap
                                font:restore.font; color:restore.background.ink
                                verticalAlignment:Text.AlignVCenter; horizontalAlignment:Text.AlignHCenter
                            }
                            onActiveFocusChanged:if (activeFocus) picker.showControl(restore)
                            onClicked:chat.restoreTopic(index)
                        }
                    }
                }
                Choice {
                    id:cancelConnection; objectName:"gyroCancelConnection"; width:parent.width
                    visible:!chat.viewingTrash && !chat.changingTopic && (!chat.settingUpLocal || chat.busy)
                    onActiveFocusChanged:if (activeFocus && (chat.settingUpLocal || chat.deviceLocal && body.start)) picker.showControl(cancelConnection)
                    text:chat.busy || chat.confirming || chat.sharing || chat.settingUp || (body.exporting && !chat.exportedName) ||
                        (chat.reviewingFiles && chat.generatedFiles.length) ? "Cancel" : "Close"
                    onClicked:sheet.close()
                }
            }
        }
    }
}
