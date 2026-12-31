import QtQuick
import QtQuick.Controls as C
import QtTest
import "Palettes.js" as Palette

Item {
    id:root
    width:720; height:540
    property bool systemStill:true
    property bool active:true
    property var conversations:null
    property string outfitFamily:"Helvetica"
    readonly property var sky:Palette.daylight
    readonly property var finishColors:Palette.surfaces(Palette.solar(12.5),0,0,0)
    readonly property color ink:finishColors.nightSelectedInk
    readonly property color quietInk:finishColors.nightAccent
    Item { id:source; width:40; height:40 }
    QtObject {
        id:service
        property string stage:"idle"
        property bool busy:false
        property var actions:[]
        property int exits:0
        function act(action) { actions=actions.concat([action]); busy=true }
        function leave() { ++exits; stage="closed"; busy=false }
    }
    QtObject {
        id:link
        property bool requested:false
        property bool receiving:false
        property QtObject player:QtObject {
            property var sink:null
            property bool active:false
        }
        property string state:"ready"
        property string micState:""
        property string micDigits:"00345178"
        property string cameraState:""
        property string cameraDigits:"01460152"
        property QtObject preview:QtObject {
            property var sink:null
            property bool active:false
        }
        function requestCamera() { cameraState="waiting" }
        function previewCamera() { cameraState="preview" }
        function shareCamera() { cameraState="live"; preview.active=false }
        function stopCamera() { cameraState="stopped"; preview.active=false }
        function requestMic() { micState="waiting" }
        function confirmMic() { micState="live" }
        function silence() { micState="stopped" }
        function watch() { requested=true }
        function cancel() { cameraState=""; preview.active=false; micState=""; requested=false; receiving=false; player.active=false }
    }
    VisitDisplay { id:display; host:root; session:service }
    C.Popup { id:notice; modal:true; focus:true; width:150; height:80 }
    TestCase {
        name:"VisitDisplay"
        when:windowShown
        function init() {
            root.active=true
            service.stage="idle"
            service.busy=false
            service.actions=[]
            service.exits=0
            source.forceActiveFocus()
        }
        function cleanup() {
            notice.close()
            display.close()
            tryCompare(display,"visible",false)
            display.link=null
            root.conversations=null
            link.cancel()
            root.systemStill=true
        }
        function item(name) { return findChild(display.contentItem,"visit"+name) }
        function focused(name) { tryCompare(item(name),"activeFocus",true,500) }
        function show(stage) {
            service.stage=stage
            verify(!display.visible)
            display.open()
            tryCompare(display,"opened",true)
            focused("Status")
            keyClick(Qt.Key_Select)
            compare(service.actions.length,0)
            compare(service.exits,0)
        }
        function exited() {
            tryCompare(display,"visible",false,1500)
            compare(service.exits,1)
            tryCompare(source,"activeFocus",true,500)
        }
        function test_close_data() {
            return ["idle","prepared","asking","waiting","request","review","live","muting","muted",
                    "groupReady","groupAsked","waitingGroupCall","waitingGroup",
                    "waitingCall","chooseCall","reviewAudio","reviewVideo","waitingControls",
                    "incomingAudio","incomingVideo","incomingBoth","decliningCall",
                    "liveVideo","mutingVideo","mutedVideo","switching","ending","closed","unknown"]
                .map(stage=>({tag:stage}))
        }
        function test_close(data) {
            show(data.tag)
            compare(item("Ring").visible,data.tag==="prepared" || data.tag==="groupReady")
            compare(item("Decline").visible,data.tag==="request")
            compare(item("Ask").visible,data.tag==="request")
            compare(item("RequestAudio").visible,["chooseCall","incomingAudio","incomingBoth"].includes(data.tag))
            compare(item("RequestVideo").visible,["chooseCall","incomingVideo","incomingBoth"].includes(data.tag))
            compare(item("DeclineCall").visible,["incomingAudio","incomingVideo","incomingBoth"].includes(data.tag))
            const video=data.tag==="liveVideo" || data.tag==="mutedVideo"
            compare(item("Mute").visible,data.tag==="live" || data.tag==="liveVideo")
            compare(item("Audio").visible,video)
            compare(item("End").visible,video || data.tag==="live" || data.tag==="muted")
            keyClick(Qt.Key_Left)
            focused("Close")
            keyClick(Qt.Key_Return)
            exited()
            compare(service.actions.length,0)
        }
        function test_dockedVideo() {
            root.conversations={visitWidth:332}
            display.link=link
            show("liveVideo")
            compare(display.x,display.parent.width-332)
            compare(display.y,0)
            compare(display.height,display.parent.height)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Down)
            focused("Watch")
            keyClick(Qt.Key_Select)
            link.receiving=true
            link.player.active=true
            tryCompare(display,"picture",true)
            compare(display.movieWidth,0)
            verify(link.player.sink.visible)
            verify(link.player.sink.height>0)
            verify(display.contentItem.y>=link.player.sink.height+link.player.sink.y)
            root.conversations={visitWidth:400}
            tryCompare(display,"x",display.parent.width-400)
            compare(display.width,400)
            verify(link.requested && !link.micState && !link.cameraState)
            notice.open()
            tryCompare(display,"visible",false)
            compare(service.exits,1)
            verify(!link.requested && !link.receiving && !display.picture)
            compare(service.actions,[])
        }
        function test_linkedTV_data() {
            return [{tag:"Back"},{tag:"window"},{tag:"another popup"}]
        }
        function test_linkedTV(data) {
            display.link=link
            show("liveVideo")
            verify(!link.requested)
            keyClick(Qt.Key_Down)
            focused("Mute")
            keyClick(Qt.Key_Down)
            focused("Watch")
            keyClick(Qt.Key_Select)
            verify(link.requested)
            verify(!item("Watch").visible)
            verify(link.player.sink!==null)
            link.receiving=true
            link.player.active=true
            tryCompare(display,"picture",true)
            verify(display.movieWidth>0)
            verify(display.availableWidth>150)
            if (data.tag==="window") root.active=false
            else if (data.tag==="another popup") notice.open()
            else keyClick(Qt.Key_Back)
            if(data.tag==="Back") exited()
            else {
                tryCompare(display,"visible",false)
                compare(service.exits,1)
            }
            verify(!link.receiving && !link.requested && !display.picture)
            compare(service.actions,[])
        }
        function test_camera_data() {
            return ["audio only","decline","cancel preview","share","window","popup","switch","both","stop"].map(tag=>({tag}))
        }
        function test_camera(data) { exerciseCamera(data,false) }
        function test_groupCamera_data() { return test_camera_data() }
        function test_groupCamera(data) { exerciseCamera(data,true) }
        function exerciseCamera(data,group) {
            display.link=link
            const audio=data.tag==="audio only"
            show(group ? (audio?"groupMuted":"groupMutedVideo") : (audio?"muted":"mutedVideo"))
            verify(!item("AskCamera").visible)
            link.requested=true
            link.receiving=true
            verify(!item("ShareCamera").visible)
            keyClick(Qt.Key_Down)
            focused("AskMic")
            keyClick(Qt.Key_Down)
            if (audio) {
                verify(!item("AskCamera").visible)
                focused(group ? "Close" : "End")
                return
            }
            focused("AskCamera")
            keyClick(Qt.Key_Select)
            compare(link.cameraState,"waiting")
            verify(!item("AskMic").visible)
            verify(!item("PreviewCamera").visible)
            link.cameraState="compare"
            focused("Status")
            verify(item("Status").Accessible.name.includes(link.cameraDigits))
            keyClick(Qt.Key_Select)
            compare(link.cameraState,"compare")
            if (data.tag==="decline") {
                keyClick(Qt.Key_Back)
                exited()
                compare(link.cameraState,"")
                return
            }
            keyClick(Qt.Key_Down)
            focused("PreviewCamera")
            keyClick(Qt.Key_Select)
            compare(link.cameraState,"preview")
            verify(!item("ShareCamera").visible)
            verify(link.preview.sink.visible)
            link.preview.active=true
            verify(findChild(display.background,"visitMicLive").text.includes("Private preview"))
            if (group) {
                verify(item("Status").Accessible.name.includes("share with the group"))
                compare(item("ShareCamera").text,"Share camera with group")
            }
            if(data.tag!=="cancel preview") {
                keyClick(Qt.Key_Down)
                focused("ShareCamera")
                keyClick(Qt.Key_Select)
                compare(link.cameraState,"live")
                verify(!link.preview.sink.visible)
                verify(item("AskMic").visible)
                const live=findChild(display.background,"visitMicLive")
                verify(live.visible && live.text.includes("TV camera live"))
                if (group) verify(item("Status").Accessible.name.includes("group can see this room"))
                if(data.tag==="both") {
                    keyClick(Qt.Key_Down)
                    focused("AskMic")
                    keyClick(Qt.Key_Select)
                    compare(link.micState,"waiting")
                    link.micState="compare"
                    keyClick(Qt.Key_Down)
                    focused("ConfirmMic")
                    keyClick(Qt.Key_Select)
                    compare(link.micState,"live")
                    verify(live.text.includes("TV mic live") && live.text.includes("TV camera live"))
                    if (group) verify(item("Status").Accessible.name.includes("group can see and hear this room"))
                }
            }
            if(data.tag==="switch") {
                // Sharing replaces the preview with a live indicator. Let
                // the layout settle before clicking the repositioned button.
                const button=item("Audio")
                waitForRendering(button)
                button.forceActiveFocus()
                focused("Audio")
                waitForRendering(button)
                mouseClick(button)
                compare(service.actions,["audio"])
                compare(link.cameraState,"stopped")
                return
            }
            if(data.tag==="stop") {
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Down)
                focused("StopCamera")
                keyClick(Qt.Key_Select)
            } else if(data.tag==="window") root.active=false
            else if(data.tag==="popup") notice.open()
            else keyClick(Qt.Key_Back)
            tryCompare(display,"visible",false)
            compare(link.cameraState,"")
            compare(link.micState,"")
            compare(service.actions,[])
        }
        function test_missingMic() {
            display.link=link
            show("live")
            link.state="micUnavailable"
            service.stage="closed"
            verify(item("Status").Accessible.name.includes("TV mic unavailable"))
            verify(!item("AskMic").visible)
            keyClick(Qt.Key_Down)
            focused("Close")
            link.state="ready"
        }
        function test_microphone_data() {
            return [{tag:"Back"},{tag:"popup"},{tag:"window"},{tag:"mute"},{tag:"decline"}]
        }
        function test_microphone(data) {
            display.link=link
            show("muted")
            verify(!item("AskMic").visible)
            link.requested=true
            link.receiving=true
            keyClick(Qt.Key_Down)
            focused("AskMic")
            keyClick(Qt.Key_Select)
            compare(link.micState,"waiting")
            verify(!item("ConfirmMic").visible)
            link.micState="compare"
            focused("Status")
            verify(item("Status").Accessible.name.includes(link.micDigits))
            keyClick(Qt.Key_Select)
            compare(link.micState,"compare")
            if (data.tag==="decline") {
                keyClick(Qt.Key_Back)
                exited()
                compare(link.micState,"")
                return
            }
            keyClick(Qt.Key_Down)
            focused("ConfirmMic")
            keyClick(Qt.Key_Select)
            compare(link.micState,"live")
            verify(findChild(display.background,"visitMicLive").visible)
            verify(!item("ConfirmMic").visible)
            verify(!item("Mute").visible)
            if(data.tag==="mute") {
                keyClick(Qt.Key_Down)
                focused("MuteTV")
                keyClick(Qt.Key_Select)
            } else if(data.tag==="window") root.active=false
            else if(data.tag==="popup") notice.open()
            else keyClick(Qt.Key_Back)
            tryCompare(display,"visible",false)
            compare(link.micState,"")
            verify(!link.requested)
            compare(service.actions,[])
        }
        function test_groupRemote_data() {
            return [{tag:"groupLive",buttons:["Mute","Watch"]},{tag:"groupMuted",buttons:["Watch"]},
                    {tag:"groupLiveVideo",buttons:["Mute","Watch","Audio"]},{tag:"groupMutedVideo",buttons:["Watch","Audio"]},
                    {tag:"groupMuting",buttons:[]},{tag:"groupMutingVideo",buttons:[]},
                    {tag:"groupSwitching",buttons:[]}]
        }
        function test_groupRemote(data) {
            display.link=link
            show(data.tag)
            const status=item("Status").Accessible.name
            verify(status.includes("Group call") && status.includes("Back disconnects the TV"))
            compare(item("Close").text,"Disconnect TV")
            const allowed=data.buttons.concat(["Close"])
            compare(display.buttons.filter(button=>button.visible).map(button=>button.objectName),
                    allowed.map(id=>"visit"+id))
            for (const name of allowed) {
                keyClick(Qt.Key_Down)
                focused(name)
            }
            const action=data.buttons.find(name=>name!=="Watch")
            if (action) {
                keyClick(Qt.Key_Down)
                focused("Status")
                for (let i=0;i<=data.buttons.indexOf(action);i++) keyClick(Qt.Key_Down)
                const mute=action==="Mute"
                compare(item(action).text,mute ? "Mute my mic" : "Turn my camera off")
                keyPress(Qt.Key_Return)
                service.stage=mute ? "groupMuting" : "groupSwitching"
                service.busy=false
                keyRelease(Qt.Key_Return)
                focused("Status")
                keyClick(Qt.Key_Select)
                compare(service.actions,[mute ? "mute" : "audio"])
                keyClick(Qt.Key_Back)
            } else keyClick(Qt.Key_Select)
            exited()
            verify(!link.requested && !link.micState && !link.cameraState)
            compare(service.actions.length,action ? 1 : 0)
        }
        function test_groupPlayback_data() {
            return [{tag:"groupMuted"},{tag:"groupMutedVideo"},{tag:"groupLiveVideo"}]
        }
        function test_groupPlayback(data) {
            display.link=link
            show(data.tag)
            keyClick(Qt.Key_Down)
            if (data.tag==="groupLiveVideo") keyClick(Qt.Key_Down)
            focused("Watch")
            keyClick(Qt.Key_Return)
            focused("Status")
            verify(link.requested && !display.watching && !display.picture)
            verify(item("Status").Accessible.name.includes("computer"))
            verify(!item("Watch").visible)
            link.receiving=true
            link.player.active=true
            tryCompare(display,"picture",true)
            if (data.tag!=="groupMuted") {
                service.stage="groupSwitching"
                verify(display.picture)
                service.stage="groupMuted"
            }
            verify(display.picture && item("Status").Accessible.name.includes("Playing here"))
            compare(display.buttons.filter(button=>button.visible).map(button=>button.objectName),["visitAskMic","visitClose"])
            compare(item("Close").text,"Return to computer")
            if (data.tag==="groupMuted") root.active=false
            else keyClick(Qt.Key_Back)
            tryCompare(display,"visible",false)
            compare(service.exits,1)
            compare(service.actions,[])
            verify(!link.requested && !display.picture && !link.micState && !link.cameraState)
        }
        function test_groupMic_data() {
            return ["Back","stop","cancel","focus","already muted"].map(tag=>({tag}))
        }
        function test_groupMic(data) {
            display.link=link
            const muted=data.tag==="already muted"
            show(muted ? "groupMuted" : "groupLiveVideo")
            link.requested=true
            verify(!item("AskMic").visible)
            link.receiving=true
            keyClick(Qt.Key_Down)
            if (!muted) keyClick(Qt.Key_Down)
            focused("AskMic")
            keyPress(Qt.Key_Return)
            compare(link.micState,"waiting")
            link.micState="compare"
            if (!muted) {
                verify(!item("ConfirmMic").visible)
                verify(!item("Status").Accessible.name.includes(link.micDigits))
                service.stage="groupMutedVideo"
            }
            keyRelease(Qt.Key_Return)
            focused("Status")
            keyClick(Qt.Key_Select)
            compare(link.micState,"compare")
            const status=item("Status").Accessible.name
            verify(status.includes(link.micDigits) && status.includes("group") && status.includes("headphones"))
            verify(!item("AskCamera").visible && !item("Mute").visible)
            if (data.tag!=="cancel") {
                keyClick(Qt.Key_Down)
                focused("ConfirmMic")
                keyClick(Qt.Key_Select)
                compare(link.micState,"live")
                verify(findChild(display.background,"visitMicLive").visible)
                verify(item("Status").Accessible.name.includes("group can hear this room"))
                compare(item("AskCamera").visible,!muted)
                verify(!item("ConfirmMic").visible)
            }
            if (data.tag==="stop") {
                keyClick(Qt.Key_Down)
                focused("AskCamera")
                keyClick(Qt.Key_Down)
                focused("MuteTV")
                keyClick(Qt.Key_Return)
            } else if (data.tag==="focus") notice.open()
            else keyClick(Qt.Key_Back)
            tryCompare(display,"visible",false)
            compare(service.exits,1)
            compare(service.actions,[])
            verify(!link.requested && !link.micState && !link.cameraState)
        }
        function test_groupHeldInput() {
            display.link=link
            show("groupLiveVideo")
            const camera=item("Audio")
            waitForRendering(camera)
            mousePress(camera)
            verify(camera.pressed)
            service.stage="groupMutedVideo"
            mouseRelease(camera)
            focused("Status")
            compare(service.actions,[])
            keyClick(Qt.Key_Down)
            focused("Watch")
            keyClick(Qt.Key_Down)
            focused("Audio")
            service.stage="groupLive"
            keyClick(Qt.Key_Select)
            compare(service.actions,[])
            service.stage="closed"
            verify(item("Status").Accessible.name.includes("may still be active"))
            keyClick(Qt.Key_Back)
            exited()
        }
        function test_heldDirection_data() {
            return [{tag:"mute becomes end",from:"live",to:"muted",key:Qt.Key_Down},
                    {tag:"group controls allowed",from:"waitingGroup",to:"groupLive",key:Qt.Key_Right},
                    {tag:"group controls expired",from:"waitingGroup",to:"closed",key:Qt.Key_Up},
                    {tag:"group request allowed",from:"waitingGroupCall",to:"chooseCall",key:Qt.Key_Down}]
        }
        function test_heldDirection(data) {
            show(data.from)
            keyPress(data.key)
            service.stage=data.to
            focused("Status")
            // A held arrow can keep repeating after the owner changes controls.
            const repeat={key:data.key,isAutoRepeat:true,accepted:false}
            display.handle(repeat)
            keyRelease(data.key)
            verify(repeat.accepted)
            keyClick(Qt.Key_Select)
            compare(service.actions,[])
            compare(service.exits,0)
            focused("Status")
            // A new press can still scroll through the updated controls.
            keyPress(Qt.Key_Up)
            focused("Close")
            display.handle({key:Qt.Key_Up,isAutoRepeat:true,accepted:false})
            keyRelease(Qt.Key_Up)
            verify(!item("Close").activeFocus)
            keyClick(Qt.Key_Back)
            exited()
        }
        function test_closeCallControls_data() {
            return [{tag:"live",message:"Call in progress",first:"Mute"},
                    {tag:"muted",message:"Microphone muted",first:"End"},
                    {tag:"liveVideo",message:"Video call",first:"Mute"},
                    {tag:"mutedVideo",message:"Microphone muted",first:"Audio"},
                    {tag:"mutingVideo",message:"Muting"},{tag:"switching",message:"Switching to audio"},
                    {tag:"muting",message:"Muting"},{tag:"ending",message:"Ending"}]
        }
        function test_closeCallControls(data) {
            show(data.tag)
            const text=item("Status").Accessible.name
            verify(text.includes(data.message) && text.includes("browser"))
            verify(text.includes("Back closes only"))
            compare(item("Close").text,"Close controls")
            keyClick(Qt.Key_Down)
            focused(data.first || "Close")
            keyClick(Qt.Key_Back)
            exited()
            compare(service.actions,[])
        }
        function test_waitForCall_data() {
            return [{tag:"asking"},{tag:"review"},{tag:"Back"}]
        }
        function test_waitForCall(data) {
            display.link=link
            show(data.tag==="asking" ? "asking" : "review")
            keyClick(Qt.Key_Down)
            focused("Close")
            service.stage="waitingCall"
            focused("Status")
            const text=item("Status").Accessible.name
            verify(text.includes("verify the visit") && text.includes("one call request"))
            verify(text.includes("Back disconnects the TV"))
            verify(!item("Watch").visible && !item("RequestAudio").visible && !item("RequestVideo").visible)
            keyClick(Qt.Key_Return)
            keyClick(Qt.Key_Down)
            focused("Close")
            compare(item("Close").text,"Disconnect TV")
            if (data.tag!=="Back") {
                const close=item("Close")
                waitForRendering(close)
                mousePress(close)
                verify(close.pressed)
                service.stage="chooseCall"
                mouseRelease(close)
                focused("Status")
                keyClick(Qt.Key_Select)
                compare(service.actions,[])
                keyClick(Qt.Key_Down)
                focused("RequestAudio")
                keyClick(Qt.Key_Select)
                compare(service.actions,["requestAudio"])
            } else compare(service.actions,[])
            verify(!link.requested && !display.picture && !display.speaking && !display.sharing)
            keyClick(Qt.Key_Back)
            exited()
        }
        function test_callRequest_data() {
            return [{tag:"Audio"},{tag:"Video"}]
        }
        function test_callRequest(data) {
            show("chooseCall")
            verify(item("Status").Accessible.name.includes("owner must approve"))
            keyClick(Qt.Key_Down)
            focused("RequestAudio")
            compare(item("RequestAudio").text,"Request audio")
            if (data.tag==="Video") {
                keyClick(Qt.Key_Down)
                focused("RequestVideo")
                compare(item("RequestVideo").text,"Request video")
            }
            keyPress(Qt.Key_Return)
            compare(service.actions,["request"+data.tag])
            verify(!item("RequestAudio").enabled && !item("RequestVideo").enabled)
            service.stage="review"+data.tag
            service.busy=false
            keyRelease(Qt.Key_Return)
            focused("Status")
            verify(item("Status").Accessible.name.includes(data.tag+" call requested"))
            verify(item("Status").Accessible.name.includes("Back to withdraw"))
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            focused("Close")
            compare(item("Close").text,"Withdraw request")
            keyClick(Qt.Key_Back)
            exited()
            compare(service.actions,["request"+data.tag])
        }
        function test_waitForControls_data() {
            return ["Back","expired","dialog","window","pointer"].map(tag=>({tag}))
        }
        function test_waitForControls(data) {
            display.link=link
            show("reviewVideo")
            keyClick(Qt.Key_Down)
            focused("Close")
            service.stage="waitingControls"
            focused("Status")
            const text=item("Status").Accessible.name
            verify(text.includes("Waiting for TV controls") && text.includes("computer"))
            verify(text.includes("Back") && text.includes("without hanging up"))
            verify(!item("Watch").visible && !item("End").visible && !item("Mute").visible)
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            focused("Close")
            compare(item("Close").text,"Disconnect TV")
            if (data.tag!=="Back") {
                const close=item("Close")
                if (data.tag==="pointer") {
                    waitForRendering(close)
                    mousePress(close)
                    verify(close.pressed)
                } else if (data.tag==="dialog") {
                    notice.open()
                    tryCompare(notice,"activeFocus",true)
                } else if (data.tag==="window") root.active=false
                service.stage=data.tag==="expired" ? "closed" : "liveVideo"
                if (data.tag==="pointer") mouseRelease(close)
                else if (data.tag==="dialog") {
                    verify(notice.activeFocus)
                    notice.close()
                } else if (data.tag==="window") root.active=true
                focused("Status")
                keyClick(Qt.Key_Select)
                compare(service.exits,0)
                if (data.tag==="expired") verify(item("Status").Accessible.name.includes("may still be active"))
                else verify(item("Watch").visible && item("Mute").visible)
            }
            verify(!link.requested && !display.picture && !display.speaking && !display.sharing)
            keyClick(Qt.Key_Back)
            exited()
            compare(service.actions,[])
        }
        function test_incomingCall_data() {
            const rows=[]
            for (const stage of ["incomingAudio","incomingVideo","incomingBoth"]) {
                const buttons=stage==="incomingAudio" ? ["RequestAudio"] :
                              stage==="incomingVideo" ? ["RequestVideo"] : ["RequestAudio","RequestVideo"]
                buttons.push("DeclineCall")
                for (const button of buttons) rows.push({tag:stage+button,stage,buttons,button})
            }
            return rows
        }
        function test_incomingCall(data) {
            show(data.stage)
            verify(item("Status").Accessible.name.includes("Back closes controls without declining"))
            compare(item("Close").text,"Close controls")
            compare(item("DeclineCall").text,"Decline call")
            for (const button of data.buttons) {
                keyClick(Qt.Key_Down)
                focused(button)
                if (button===data.button) break
            }
            const decline=data.button==="DeclineCall"
            const action=decline ? "declineCall" : data.button==="RequestAudio" ? "requestAudio" : "requestVideo"
            keyPress(Qt.Key_Return)
            verify(!item("DeclineCall").enabled)
            service.stage=decline ? "decliningCall" : action==="requestAudio" ? "reviewAudio" : "reviewVideo"
            service.busy=false
            keyRelease(Qt.Key_Return)
            focused("Status")
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            focused("Close")
            verify(item("Status").Accessible.name.includes(decline ? "Declining call" : "owner to approve"))
            if (decline) {
                service.stage="closed"
                focused("Status")
            }
            keyClick(Qt.Key_Back)
            exited()
            compare(service.actions,[action])
        }
        function test_backFromIncoming() {
            show("incomingBoth")
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Up)
            focused("DeclineCall")
            keyClick(Qt.Key_Back)
            exited()
            compare(service.actions,[])
        }
        function test_replacedCallRequest_data() {
            return [{tag:"chooseCall",button:"RequestVideo",action:"requestVideo"},
                    {tag:"groupReady",button:"Ring",action:"ring"},
                    {tag:"incomingBoth",button:"DeclineCall",action:"declineCall"}]
        }
        function test_replacedCallRequest(data) {
            show(data.tag)
            const button=item(data.button)
            waitForRendering(button)
            mousePress(button)
            verify(button.pressed)
            service.stage="closed"
            service.stage=data.tag
            mouseRelease(button)
            focused("Status")
            keyClick(Qt.Key_Return)
            compare(service.actions,[])
            mouseClick(button)
            compare(service.actions,[data.action])
            keyClick(Qt.Key_Back)
            exited()
        }
        function test_switchToAudio_data() {
            return [{tag:"live",mute:false},{tag:"muted",mute:true}]
        }
        function test_switchToAudio(data) {
            show("liveVideo")
            verify(item("Status").Accessible.name.includes("both cameras"))
            keyClick(Qt.Key_Down)
            focused("Mute")
            if (data.mute) {
                keyClick(Qt.Key_Select)
                service.stage="mutingVideo"
                service.busy=false
                keyClick(Qt.Key_Down)
                focused("Close")
                service.stage="mutedVideo"
                focused("Status")
            }
            keyClick(Qt.Key_Down)
            focused("Audio")
            compare(item("Audio").text,"Switch to audio")
            keyClick(Qt.Key_Down)
            focused("End")
            keyClick(Qt.Key_Up)
            focused("Audio")
            keyPress(Qt.Key_Return)
            const actions=data.mute ? ["mute","audio"] : ["audio"]
            compare(service.actions,actions)
            service.stage="switching"
            service.busy=false
            keyRelease(Qt.Key_Return)
            keyClick(Qt.Key_Down)
            focused("Close")
            service.stage=data.tag
            keyClick(Qt.Key_Return)
            focused("Status")
            compare(service.actions,actions)
            verify(!item("Audio").visible)
            keyClick(Qt.Key_Down)
            if (!data.mute) { focused("Mute"); keyClick(Qt.Key_Down) }
            focused("End")
            keyClick(Qt.Key_Select)
            compare(service.actions,actions.concat(["end"]))
        }
        function test_muteAndEnd() {
            show("live")
            keyClick(Qt.Key_Down)
            focused("Mute")
            compare(item("Mute").text,"Mute")
            keyPress(Qt.Key_Return)
            compare(service.actions,["mute"])
            verify(!item("End").enabled)
            service.stage="muting"
            service.busy=false
            keyRelease(Qt.Key_Return)
            keyClick(Qt.Key_Down)
            focused("Close")
            service.stage="muted"
            keyClick(Qt.Key_Select)
            focused("Status")
            verify(!item("Mute").visible)
            compare(service.actions,["mute"])
            keyClick(Qt.Key_Right)
            focused("End")
            compare(item("End").text,"End call")
            keyClick(Qt.Key_Select)
            service.stage="ending"
            service.busy=false
            keyClick(Qt.Key_Select)
            focused("Status")
            keyClick(Qt.Key_Right)
            focused("Close")
            compare(service.actions,["mute","end"])
            keyClick(Qt.Key_Escape)
            exited()
        }
        function test_loseControls() {
            show("liveVideo")
            service.stage="closed"
            verify(item("Status").Accessible.name.includes("may still be active"))
            verify(!item("End").visible && !item("Audio").visible)
            keyClick(Qt.Key_Back)
            exited()
            service.exits=0
            show("waiting")
            service.stage="closed"
            verify(!item("Status").Accessible.name.includes("may still be active"))
        }
        function test_liveRequestChanges() {
            show("request")
            keyClick(Qt.Key_Down)
            focused("Decline")
            service.stage="live"
            keyClick(Qt.Key_Return)
            focused("Status")
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Down)
            focused("End")
            service.stage="muted"
            keyClick(Qt.Key_Return)
            focused("Status")
            compare(service.actions.length,0)
            service.stage="live"
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Up)
            focused("End")
            keyClick(Qt.Key_Return)
            compare(service.actions,["end"])
            keyClick(Qt.Key_Back)
            exited()
        }
        function test_groupVisit_data() {
            return ["cancel","disconnect","expired","allowed"].map(tag=>({tag}))
        }
        function test_groupVisit(data) {
            display.link=link
            show("groupReady")
            function statusOnly() {
                focused("Status")
                compare(display.buttons.filter(b=>b.visible).map(b=>b.objectName),["visitClose"])
                verify(!link.requested && !display.picture && !display.speaking && !display.sharing)
                verify(!/[0-9]/.test(item("Status").Accessible.name))
            }
            const hint=item("Status").Accessible.name
            verify(hint.includes("selected group") && hint.includes("computer") && hint.includes("Nothing"))
            verify(!/[0-9]/.test(hint))
            compare(display.buttons.filter(b=>b.visible).map(b=>b.objectName),["visitRing","visitClose"])
            keyClick(Qt.Key_Down)
            focused("Ring")
            compare(item("Ring").text,"Ask to visit")
            keyPress(Qt.Key_Select)
            compare(service.actions,["ring"])
            service.stage="groupAsked"
            service.busy=false
            keyRelease(Qt.Key_Select)
            statusOnly()
            verify(item("Status").Accessible.name.includes("owner"))
            compare(item("Close").text,"Cancel request")
            if (data.tag!=="cancel") {
                service.stage="waitingGroupCall"
                statusOnly()
                verify(item("Status").Accessible.name.includes("review the group"))
                verify(item("Status").Accessible.name.includes("one call request"))
                keyClick(Qt.Key_Down)
                focused("Close")
                compare(item("Close").text,"Disconnect TV")
                if (data.tag==="expired") {
                    service.stage="closed"
                    keyClick(Qt.Key_Select)
                    statusOnly()
                    verify(item("Status").Accessible.name.includes("TV link closed"))
                } else if (data.tag==="allowed") {
                    service.stage="chooseCall"
                    keyClick(Qt.Key_Select)
                    focused("Status")
                    keyClick(Qt.Key_Down)
                    focused("RequestAudio")
                    keyClick(Qt.Key_Select)
                }
            }
            keyClick(data.tag==="disconnect" ? Qt.Key_Select : Qt.Key_Back)
            exited()
            compare(service.actions,data.tag==="allowed" ? ["ring","requestAudio"] : ["ring"])
        }
        function test_ring() {
            show("prepared")
            keyClick(Qt.Key_Right)
            focused("Ring")
            keyClick(Qt.Key_Return)
            compare(service.actions,["ring"])
            focused("Status")
            keyClick(Qt.Key_Select)
            compare(service.actions.length,1)
            service.stage="asking"
            service.busy=false
            focused("Status")
            keyClick(Qt.Key_Down)
            focused("Close")
            compare(item("Close").text,"Cancel request")
            keyClick(Qt.Key_Escape)
            exited()
        }
        function test_request_data() {
            return [{tag:"decline",next:"closed"},{tag:"ask",next:"review"}]
        }
        function test_request(data) {
            show("waiting")
            keyClick(Qt.Key_Down)
            focused("Close")
            service.stage="request"
            keyClick(Qt.Key_Return)
            focused("Status")
            verify(display.opened)
            keyClick(Qt.Key_Down)
            focused("Decline")
            if (data.tag==="ask") {
                keyClick(Qt.Key_Down)
                focused("Ask")
            }
            keyClick(Qt.Key_Select)
            compare(service.actions,[data.tag])
            service.stage=data.next
            service.busy=false
            keyClick(Qt.Key_Return)
            focused("Status")
            compare(service.actions,[data.tag])
            verify(!item("Ask").visible && !item("Decline").visible)
            keyClick(Qt.Key_Back)
            exited()
        }
        function test_interruption_data() {
            return ["busy","stage","window","dialog"].map(tag=>({tag}))
        }
        function test_interruption(data) {
            show("prepared")
            keyClick(Qt.Key_Down)
            focused("Ring")
            if (data.tag==="busy") {
                service.busy=true
                verify(!item("Ring").enabled)
                service.busy=false
            } else if (data.tag==="stage") service.stage="request"
            else if (data.tag==="window") {
                root.active=false
                root.active=true
            } else {
                notice.open()
                tryCompare(notice,"activeFocus",true)
                service.stage="request"
                wait(0)
                verify(notice.activeFocus)
                notice.close()
            }
            keyClick(Qt.Key_Return)
            focused("Status")
            compare(service.actions.length,0)
            compare(service.exits,0)
        }
        function test_leaveWhileBusy() {
            show("prepared")
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Return)
            verify(service.busy)
            keyClick(Qt.Key_Back)
            exited()
            service.stage="request"
            wait(0)
            verify(!display.visible)
            compare(service.actions,["ring"])
        }
        function test_leaveBeforeExitAnimation() {
            root.systemStill=false
            show("asking")
            keyClick(Qt.Key_Backspace)
            compare(service.exits,1)
            service.stage="request"
            exited()
            compare(service.actions.length,0)
        }
        function test_backDuringEntry() {
            root.systemStill=false
            service.stage="asking"
            display.open()
            verify(display.visible && !display.opened)
            keyClick(Qt.Key_Back)
            exited()
            compare(service.actions,[])
        }
        function test_interruptedClick_data() {
            return ["newGrant","dialog","remote"].map(tag=>({tag}))
        }
        function test_interruptedClick(data) {
            const replacement=data.tag==="newGrant"
            show(replacement ? "prepared" : "live")
            const button=item(replacement ? "Close" : "End")
            waitForRendering(button)
            mousePress(button)
            verify(button.pressed)
            if (replacement) {
                service.stage="closed"
                service.stage="prepared"
            } else if (data.tag==="dialog") {
                notice.open()
                tryCompare(notice,"activeFocus",true)
                notice.close()
                tryCompare(display,"activeFocus",true)
            } else keyClick(Qt.Key_Up)
            mouseRelease(button)
            compare(service.exits,0)
            compare(service.actions,[])
            mouseClick(button)
            if (replacement) exited()
            else compare(service.actions,["end"])
        }
        function test_closeUnderDialog() {
            show("waiting")
            notice.open()
            tryCompare(notice,"activeFocus",true)
            display.close()
            tryCompare(display,"visible",false)
            compare(service.exits,1)
            verify(notice.activeFocus)
        }
        function test_heldOK() {
            show("prepared")
            keyClick(Qt.Key_Down)
            focused("Ring")
            keyPress(Qt.Key_Return)
            service.stage="request"
            service.busy=false
            keyRelease(Qt.Key_Return)
            focused("Status")
            compare(service.actions,["ring"])
            keyClick(Qt.Key_Return)
            compare(service.actions.length,1)
            keyClick(Qt.Key_Back)
            exited()
        }
        function test_shortScreen_data() {
            return [{tag:"request",first:"Decline",second:"Ask"},{tag:"live",first:"Mute",second:"End"},
                    {tag:"chooseCall",first:"RequestAudio",second:"RequestVideo"},
                    {tag:"incomingBoth",first:"RequestAudio",second:"RequestVideo",third:"DeclineCall"},
                    {tag:"mutedVideo",first:"Audio",second:"End"},
                    {tag:"groupLiveVideo",first:"Mute",second:"Audio"},
                    {tag:"groupMuted",first:"Close",next:"groupLive"},
                    {tag:"waitingCall",first:"Close",next:"chooseCall"},
                    {tag:"groupReady",first:"Ring",next:"groupAsked"},
                    {tag:"groupAsked",first:"Close",next:"waitingGroupCall"},
                    {tag:"waitingGroupCall",first:"Close",next:"chooseCall"},
                    {tag:"waitingGroup",first:"Close",next:"groupLive"},
                    {tag:"waitingControls",first:"Close",next:"muted"}]
        }
        function test_shortScreen(data) {
            const window=root.Window.window,w=window.width,h=window.height
            try {
                window.width=224
                window.height=160
                show(data.tag)
                const view=display.contentItem
                function visible(name) {
                    const button=item(name)
                    focused(name)
                    tryVerify(()=>{
                        const top=button.mapToItem(view,0,0).y
                        return top>=-1 && top+button.height<=view.height+1
                    },500,name)
                    verify(!button.contentItem.truncated)
                    compare(button.background.color,root.finishColors.controlActive)
                }
                const header=item("Status")
                tryVerify(()=>header.height>0)
                if (header.height>view.height+1) {
                    keyClick(Qt.Key_Down)
                    const page=view.contentY
                    verify(page>0)
                    display.reveal()
                    compare(view.contentY,page)
                }
                for (let i=0;i<6 && item("Status").activeFocus;i++) keyClick(Qt.Key_Down)
                visible(data.first)
                if (data.next) {
                    service.stage=data.next
                    focused("Status")
                    tryCompare(view,"contentY",0)
                    keyClick(Qt.Key_Select)
                    compare(service.actions,[])
                    keyClick(Qt.Key_Back)
                    exited()
                    return
                }
                keyClick(Qt.Key_Down)
                visible(data.second)
                if (data.third) { keyClick(Qt.Key_Down); visible(data.third) }
                keyClick(Qt.Key_Down)
                visible("Close")
                keyClick(Qt.Key_Up)
                if (data.third) { visible(data.third); keyClick(Qt.Key_Up) }
                visible(data.second)
                service.stage="closed"
                focused("Status")
                tryCompare(view,"contentY",0)
                keyClick(Qt.Key_Select)
                compare(service.actions.length,0)
                keyClick(Qt.Key_Back)
                exited()
            } finally { window.width=w;window.height=h }
        }
    }
}
