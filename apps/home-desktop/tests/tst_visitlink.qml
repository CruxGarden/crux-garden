import QtQuick
import QtQuick.Controls as C
import QtTest
import "Palettes.js" as Palette

Item {
    id:root
    width:960; height:540
    property bool systemStill:true
    property bool active:true
    property string outfitFamily:"Helvetica"
    readonly property var sky:Palette.daylight
    readonly property var finishColors:Palette.surfaces(Palette.solar(12.5),0,0,0)
    readonly property color ink:finishColors.nightSelectedInk
    readonly property color quietInk:finishColors.nightAccent
    Item { id:source; width:40; height:40 }
    QtObject {
        id:service
        property string state:"idle"
        property string code:""
        property string prefix:""
        function addressPrefix() { return prefix }
        property var attempts:[]
        property int cancels:0
        property int successes:0
        property int groupSeat:0
        property string familyHost:""
        property string familyRelay:""
        property string familyLookup:""
        property string answeredVia:""
        property bool listening:false
        property bool invited:false
        property int ringSeconds:0
        property int rings:0
        property int answers:0
        property bool hasTrio:false
        property bool trioSelected:false
        property bool launchedTrio:false
        property int trioSeat:2
        property string privateHost:""
        function chooseTrio(value) {
            if (!hasTrio || listening || invited || tvCalling) return false
            trioSelected=value
            groupSeat=value ? trioSeat : 0
            familyHost=value ? "group.example" : privateHost
            familyRelay=value ? "turns:group.example:5349" : ""
            familyLookup=value ? "stun:group.example:3478" : ""
            return true
        }
        property string callSetup:""
        property int setupChecks:0
        property int setupCloses:0
        property bool setupFails:false
        property bool storedTrio:false
        function checkCallSetup() {
            if (listening || invited || tvCalling) return false
            ++setupChecks
            storedTrio=storedTrio || hasTrio
            hasTrio=trioSelected=false
            familyHost=familyRelay=familyLookup=""
            groupSeat=0
            if (setupFails) return false
            callSetup="checking"
            return true
        }
        function closeCallSetup() { ++setupCloses; callSetup="" }
        function checkFamily() {
            if (storedTrio) hasTrio=true
            if (hasTrio) chooseTrio(false)
        }
        function waitForCall(host,endpoint) {
            if (!host || host!==familyHost || (endpoint && endpoint!==familyRelay && endpoint!==familyLookup)) return false
            if (endpoint!==familyRelay) familyRelay=""
            if (endpoint!==familyLookup) familyLookup=""
            ringSeconds=900
            listening=true
            return true
        }
        property string missed:""
        function takeMissedInvitation() {
            const kind=missed
            missed=""
            return kind
        }
        function expire() {
            if (invited) missed=groupSeat ? "group" : "private"
            invited=listening=false
            groupSeat=ringSeconds=0
            familyHost=familyRelay=familyLookup=""
        }
        function stopWaiting() {
            missed=""
            invited=false
            groupSeat=0
            listening=false
            ringSeconds=0
        }
        function invite() {
            if (!listening) return
            listening=false
            ringSeconds=40
            invited=true
        }
        function answerCall(host,endpoint) {
            if (!invited || !host || host!==familyHost || endpoint!==(familyLookup || familyRelay)) return false
            answeredVia=endpoint
            stopWaiting()
            ++answers
            return callFromTV()
        }
        property bool canCall:false
        property bool tvCalling:false
        property int launches:0
        signal tvCallFinished(bool ok)
        function canCallFromTV() { return canCall }
        function callFromTV() {
            if (!canCall) return false
            launchedTrio=trioSelected
            ++launches
            if (hasTrio) chooseTrio(false)
            tvCalling=true
            return true
        }
        function finishCall(ok) {
            tvCalling=false
            tvCallFinished(ok)
        }
        property bool writeFailure:false
        property bool remembered:false
        property int pairs:0
        property int resumes:0
        property int forgotten:0
        function pair(address) { ++pairs; start(address) }
        function resume() {
            ++resumes
            remembered=false
            state=writeFailure ? "failed" : "connecting"
        }
        function forget() { ++forgotten; remembered=false }
        function start(address) {
            attempts=attempts.concat([address])
            state=writeFailure ? "failed" : "connecting"
        }
        function cancel() { ++cancels; state="idle"; code="" }
    }
    VisitLink {
        id:panel
        host:root
        link:service
        onRing:++service.rings
        onConnected: {
            ++service.successes
            close()
            controls.open()
        }
    }
    VisitDisplay {
        id:controls
        host:root
        session:QtObject {
            readonly property string stage:"live"
            readonly property bool busy:false
            function leave() {}
        }
    }
    TestCase {
        name:"VisitLink"
        when:windowShown
        readonly property string address:"192.168.1.30:45678"
        function init() {
            root.systemStill=true
            root.active=true
            service.prefix=""
            service.state="idle"
            service.code=""
            service.attempts=[]
            service.cancels=0
            service.successes=0
            panel.allowPrompt=false
            service.stopWaiting()
            service.rings=service.answers=0
            service.hasTrio=service.trioSelected=service.launchedTrio=false
            service.setupChecks=service.setupCloses=0
            service.setupFails=service.storedTrio=false
            service.callSetup=""
            service.privateHost=""
            service.trioSeat=2
            service.familyHost=""
            service.familyRelay=service.familyLookup=service.answeredVia=""
            service.canCall=service.tvCalling=false
            service.launches=0
            service.writeFailure=false
            service.remembered=false
            service.pairs=service.resumes=service.forgotten=0
            source.forceActiveFocus()
        }
        function cleanup() {
            controls.close()
            panel.close()
            tryCompare(panel,"visible",false,1500)
            tryCompare(controls,"visible",false)
        }
        function item(name) { return findChild(panel.contentItem,"visitLink"+name) }
        function focused(name) { tryCompare(item(name),"activeFocus",true,500) }
        function show() {
            panel.open()
            tryCompare(panel,"opened",true)
            focused("Status")
            keyClick(Qt.Key_Select)
            compare(service.attempts,[])
        }
        function enter(value) {
            for (const ch of value)
                keyClick(ch==="." ? Qt.Key_Period : ch===":" ? Qt.Key_Colon : Qt.Key_0+Number(ch))
        }
        function start() {
            show()
            enter(address)
            compare(item("Value").text,address)
            keyClick(Qt.Key_Return)
            compare(service.attempts,[address])
            compare(service.pairs,0)
            verify(!item("Connect").visible)
            focused("Status")
        }
        function cancel() {
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            compare(service.cancels,1)
            compare(service.successes,0)
            compare(panel.address,"")
            compare(item("Code").text,"")
            tryCompare(source,"activeFocus",true,500)
        }
        function listen(useRelay=false) {
            service.familyHost="family.example:8443"
            service.canCall=true
            show()
            verify(item("Status").Accessible.name.includes(service.familyHost))
            verify(item("Status").Accessible.name.includes("15 minutes"))
            verify(!service.listening)
            for (let n=0;n<3;n++) keyClick(Qt.Key_Down)
            focused("Wait")
            compare(item("Wait").text,"Wait for a call")
            compare(item("WaitRelay").visible,!!service.familyRelay)
            compare(item("WaitLookup").visible,!!service.familyLookup)
            if (useRelay) {
                verify(item("Status").Accessible.name.includes(service.familyRelay))
                keyClick(Qt.Key_Down)
                focused("WaitRelay")
                compare(item("WaitRelay").text,"Wait via relay")
            }
            keyClick(Qt.Key_Return)
            tryCompare(panel,"visible",false)
            verify(service.listening)
            compare(service.launches,0)
        }
        function verifyInvitation() {
            const hint=item("Status").Accessible.name
            verify(hint.includes("Check the other TV"))
            verify(hint.includes("approve your microphone and camera separately"))
            verify(!/paired|trusted|verified|compare numbers/i.test(hint))
        }
        function focusMenu(name) {
            const button=item(name),view=panel.contentItem
            for (let i=0;i<24 && !button.activeFocus;i++) keyClick(Qt.Key_Down)
            focused(name)
            tryVerify(()=>{
                const top=button.mapToItem(view,0,0).y
                return top>=-1 && top+button.height<=view.height+1
            },500,name)
            verify(!button.contentItem.truncated)
        }
        function openSetup() {
            service.canCall=true
            show()
            verify(!!item("Setup"))
            focusMenu("Setup")
            compare(item("Setup").text,"Call setup")
            panel.handle({key:Qt.Key_Select,isAutoRepeat:true})
            compare(service.setupChecks,0)
            keyClick(Qt.Key_Select)
            focused("Status")
            compare(service.setupChecks,1)
            for (const name of ["Call","Computer","Audience","Wait","WaitLookup","WaitRelay","Setup"])
                verify(!item(name).visible)
        }
        function test_callSetup_data() {
            return [
                {tag:"both",value:"pair lookup ready\ngroup2 direct expired",words:["Paired","Address lookup","Relay pass ready","TV 2","Relay pass expired"]},
                {tag:"legacy",value:"group1 direct none\nempty direct none",words:["Original","TV 1","No relay pass"]},
                {tag:"manual",value:"manual direct invalid\ngroup3 lookup ready",words:["Compare digits","Relay pass invalid","TV 3"]},
                {tag:"repair",value:"invalid direct none\ninvalid direct invalid",words:["Private calls","Three-TV","Check setup","Relay pass invalid"]},
                {tag:"empty",value:"empty direct none\nempty direct none",words:["same network","Setup guide"]},
                {tag:"unexpected",value:"pair lookup ready\ngroup1 direct expired\nsecret.example",words:["Couldn’t check"]},
                {tag:"unavailable",value:"unavailable",words:["Couldn’t check"]},
                {tag:"failed",value:"pair direct ready\nempty direct none",words:["Couldn’t check"]},
            ]
        }
        function test_callSetup(data) {
            service.hasTrio=true
            service.privateHost="secret.example"
            service.setupFails=data.tag==="failed"
            openSetup()
            const status=item("Status")
            if (!service.setupFails) verify(status.Accessible.name.includes("Checking"))
            service.callSetup=data.value
            const hint=status.Accessible.name
            verify(!hint.includes("secret.example"))
            if (data.tag==="legacy") verify(!hint.includes("Not set up"))
            for (const word of data.words) verify(hint.includes(word),word)
            focusMenu("Recheck")
            service.setupFails=false
            keyClick(Qt.Key_Select)
            focused("Status")
            compare(service.setupChecks,2)
            verify(status.Accessible.name.includes("Checking"))
            verify(!status.Accessible.name.includes("Relay pass"))
            panel.handle({key:Qt.Key_Back,isAutoRepeat:true})
            compare(service.setupCloses,0)
            keyClick(Qt.Key_Back)
            focused("Status")
            compare(service.setupCloses,1)
            compare(service.callSetup,"")
            verify(item("Audience").visible)
            compare(service.launches,0)
            verify(!service.listening)
        }
        function test_hidingCancelsSetup() {
            openSetup()
            verify(!item("Recheck").visible)
            panel.close()
            tryCompare(panel,"visible",false)
            compare(service.setupCloses,1)
            compare(service.callSetup,"")
            show()
            verify(item("Call").visible)
            verify(!item("Recheck").visible)
            compare(service.setupChecks,1)
        }
        function test_callSetupGuide() {
            const window=root.Window.window,w=window.width,h=window.height
            try {
                window.width=224; window.height=160
                openSetup()
                focusMenu("Guide")
                keyClick(Qt.Key_Select)
                focused("Status")
                service.callSetup="pair direct ready\nempty direct none"
                const hint=item("Status").Accessible.name
                for (const word of ["Ctrl+Alt+F2","tvfamily","family.json","relay.json","10","11","exit","Ctrl+Alt+F1"])
                    verify(hint.includes(word),word)
                keyClick(Qt.Key_Down)
                verify(panel.contentItem.contentY>0)
                focusMenu("Cancel")
                compare(item("Cancel").text,"Back")
                keyClick(Qt.Key_Select)
                focused("Status")
                verify(item("Status").Accessible.name.includes("Paired"))
                compare(service.setupCloses,0)
                panel.close()
                tryCompare(panel,"visible",false)
                compare(service.setupCloses,1)
                compare(service.callSetup,"")
                compare(service.launches,0)
            } finally {
                window.width=w
                window.height=h
            }
        }
        function test_audience_data() {
            return ["host","guest","private","local","computer"].map(tag=>({tag}))
        }
        function test_audience(data) {
            const window=root.Window.window,w=window.width,h=window.height
            try {
                if (data.tag==="guest") { window.width=320; window.height=180 }
                service.canCall=service.hasTrio=true
                if (data.tag!=="local") service.privateHost="private.example"
                service.trioSeat=data.tag==="host" ? 1 : 3
                show()
                const status=item("Status"),toggle=item("Audience")
                verify(status.Accessible.name.includes("Private call"))
                compare(item("Wait").visible,!!service.privateHost)
                compare(toggle.text,"Switch to three TVs")
                focusMenu("Audience")
                panel.handle({key:Qt.Key_Select,isAutoRepeat:true})
                verify(!service.trioSelected)
                keyClick(Qt.Key_Select)
                focused("Status")
                panel.handle({key:Qt.Key_Down,isAutoRepeat:true})
                panel.handle({key:Qt.Key_Select,isAutoRepeat:true})
                focused("Status")
                verify(service.trioSelected)
                compare(service.launches,0)
                verify(!service.listening)
                verify(status.Accessible.name.includes("Three-TV call"))
                verify(status.Accessible.name.includes("You’re TV "+service.trioSeat))
                verify(!status.Accessible.name.includes("private.example"))
                compare(item("Call").text,"Open three-TV call")
                compare(toggle.text,"Switch to private calls")
                compare(item("Wait").visible,data.tag!=="host")
                if (data.tag==="guest") {
                    focusMenu("WaitRelay")
                    keyClick(Qt.Key_Select)
                    tryCompare(panel,"visible",false)
                    verify(service.listening && service.trioSelected)
                    show()
                    verify(!toggle.visible)
                    compare(item("Wait").text,"Stop waiting")
                    focusMenu("Wait")
                    keyClick(Qt.Key_Select)
                    verify(!service.listening && !service.trioSelected)
                    verify(toggle.visible)
                    compare(service.launches,0)
                    return
                }
                if (data.tag==="computer") {
                    focusMenu("Computer")
                    keyClick(Qt.Key_Select)
                    verify(!toggle.visible && panel.editing)
                    compare(service.launches,0)
                    return
                }
                if (data.tag!=="host") {
                    focusMenu("Audience")
                    keyClick(Qt.Key_Select)
                    focused("Status")
                    verify(!service.trioSelected)
                    verify(!status.Accessible.name.includes("group.example"))
                    verify(!item("WaitLookup").visible && !item("WaitRelay").visible)
                    compare(item("Call").text,"Call from TV")
                }
                focusMenu("Call")
                keyClick(Qt.Key_Select)
                compare(service.launches,1)
                compare(service.launchedTrio,data.tag==="host")
                verify(!toggle.visible)
                service.finishCall(true)
            } finally {
                window.width=w
                window.height=h
            }
        }
        function test_waitEndsDuringPress_data() {
            return [{tag:"expiry"},{tag:"invitation"}]
        }
        function test_waitEndsDuringPress(data) {
            service.canCall=service.hasTrio=true
            service.privateHost="private.example"
            show()
            focusMenu("Audience")
            keyClick(Qt.Key_Select)
            focusMenu("Wait")
            keyClick(Qt.Key_Select)
            tryCompare(panel,"visible",false)
            show()
            focusMenu("Call")
            const call=item("Call")
            waitForRendering(call)
            mousePress(call)
            verify(call.pressed && service.trioSelected)
            if (data.tag==="expiry") {
                // Native expiry clears the route before Home rechecks both slots.
                service.familyHost=service.familyRelay=service.familyLookup=""
                service.stopWaiting()
                tryCompare(service,"trioSelected",false)
                focused("Status")
                verify(item("Status").Accessible.name.includes(service.privateHost))
            } else {
                service.invite()
                focused("Dismiss")
                verify(!item("Audience").visible)
                verify(service.trioSelected)
            }
            mouseRelease(call)
            panel.handle({key:Qt.Key_Down,isAutoRepeat:true})
            panel.handle({key:Qt.Key_Select,isAutoRepeat:true})
            focused(data.tag==="expiry" ? "Status" : "Dismiss")
            compare(service.launches,0)
            compare(service.answers,0)
        }
        function test_audienceChangedDuringPress() {
            service.canCall=service.hasTrio=true
            show()
            const button=item("Call")
            waitForRendering(button)
            mousePress(button)
            verify(button.pressed)
            verify(service.chooseTrio(true))
            mouseRelease(button)
            compare(service.launches,0)
            focused("Status")
        }
        function test_groupHostCannotWait() {
            service.canCall=true
            service.familyHost="family.example:9443"
            service.familyRelay="turns:relay.example:5349"
            service.familyLookup="stun:family.example:3478"
            service.groupSeat=1
            show()
            for (const name of ["Wait","WaitLookup","WaitRelay"]) verify(!item(name).visible)
            keyClick(Qt.Key_Down)
            focused("Call")
            keyClick(Qt.Key_Down)
            focused("Computer")
            keyClick(Qt.Key_Down)
            focused("Setup")
            keyClick(Qt.Key_Down)
            focused("Cancel")
        }
        function test_groupRing_data() {
            return [
                {tag:"direct",seat:2,route:"Wait",action:"Review direct call"},
                {tag:"lookup",seat:3,route:"WaitLookup",action:"Review with lookup"},
                {tag:"relay",seat:2,route:"WaitRelay",action:"Review via relay"},
                {tag:"dismiss",seat:3,route:"Wait",action:"Review direct call"},
                {tag:"changed",seat:2,route:"WaitRelay",action:"Review via relay"},
                {tag:"expired",seat:3,route:"WaitLookup",action:"Review with lookup"},
            ]
        }
        function test_groupRing(data) {
            const relay="turns:Relay.example:5349",lookup="stun:family.example:3478"
            const endpoint=data.route==="WaitRelay" ? relay : data.route==="WaitLookup" ? lookup : ""
            const window=root.Window.window,w=window.width,h=window.height
            try {
                if (data.tag==="relay") { window.width=320; window.height=180 }
                if (data.tag==="lookup") { window.width=1920; window.height=1080 }
                service.canCall=true
                service.familyHost="family.example:9443"
                service.familyRelay=relay
                service.familyLookup=lookup
                service.groupSeat=data.seat
                show()
                const status=item("Status")
                function checkGroup(expiry) {
                    const hint=status.Accessible.name
                    for (const text of ["TV 1","TVs 2 and 3","You’re TV "+data.seat,service.familyHost,expiry])
                        verify(hint.includes(text),text)
                }
                checkGroup("15 minutes")
                compare(item("Wait").text,"Wait direct")
                for (let n=0;n<20 && !item(data.route).activeFocus;n++) keyClick(Qt.Key_Down)
                focused(data.route)
                keyClick(Qt.Key_Select)
                tryCompare(panel,"visible",false)
                verify(service.listening)
                compare(service.familyLookup || service.familyRelay,endpoint)
                show()
                checkGroup("15 min left")
                if (data.tag!=="dismiss") {
                    keyClick(Qt.Key_Back)
                    tryCompare(panel,"visible",false)
                    panel.allowPrompt=true
                }
                service.invite()
                tryCompare(panel,"opened",true)
                focused("Dismiss")
                panel.handle({key:Qt.Key_Down,isAutoRepeat:true})
                focused("Dismiss")
                checkGroup("40s left")
                const hint=status.Accessible.name
                verify(hint.includes("Start together"))
                verify(hint.includes("microphone and camera"))
                compare(hint.includes(relay),endpoint===relay)
                compare(hint.includes(lookup),endpoint===lookup)
                if (!endpoint) verify(hint.includes("direct"))
                compare(item("Join").text,data.action)
                compare(service.rings,1)
                compare(service.launches,0)
                if (data.tag!=="dismiss") {
                    keyClick(Qt.Key_Down)
                    focused("Join")
                    verify(!item("Join").contentItem.truncated)
                    panel.handle({key:Qt.Key_Select,isAutoRepeat:true})
                    compare(service.launches,0)
                }
                if (data.tag==="expired") {
                    service.stopWaiting()
                    tryCompare(panel,"visible",false)
                } else {
                    if (data.tag==="changed") service.groupSeat=3
                    keyClick(Qt.Key_Select)
                }
                const review=["direct","relay","lookup"].includes(data.tag)
                compare(service.answers,review ? 1 : 0)
                compare(service.launches,service.answers)
                compare(service.answeredVia,review ? endpoint : "")
                verify(!service.invited && !service.listening)
                if (review) service.finishCall(true)
            } finally {
                window.width=w
                window.height=h
            }
        }
        function test_lookup_data() {
            return ["small","large","changed","dismiss","direct","relay"].map(tag=>({tag,result:tag}))
        }
        function test_lookup(data) {
            const window=root.Window.window,w=window.width,h=window.height
            const address="stun:family.example:3478",relay="turns:Relay.example:5349"
            const viaRelay=data.result==="relay",direct=data.result==="direct"
            const endpoint=direct ? "" : viaRelay ? relay : address
            function visibleChoice(name) {
                focused(name)
                const view=panel.contentItem,button=item(name)
                tryVerify(()=>{
                    const top=button.mapToItem(view,0,0).y
                    return top>=-1 && top+button.height<=view.height+1
                },500,name)
                verify(!button.contentItem.truncated)
            }
            try {
                if (data.result==="small") { window.width=320; window.height=180 }
                if (data.result==="large") { window.width=1920; window.height=1080 }
                service.canCall=true
                service.familyHost="family.example:9443"
                service.familyLookup=address
                if (data.result!=="small") service.familyRelay=relay
                show()
                verify(item("Status").Accessible.name.includes(address))
                verify(item("Status").Accessible.name.includes("public address"))
                verify(!service.listening)
                for (let i=0;i<12 && item("Status").activeFocus;i++) keyClick(Qt.Key_Down)
                for (const choice of ["Call","Computer"]) {
                    visibleChoice(choice)
                    keyClick(Qt.Key_Down)
                }
                visibleChoice("Wait")
                if (!direct) {
                    keyClick(Qt.Key_Down)
                    visibleChoice("WaitLookup")
                    compare(item("WaitLookup").text,"Wait with lookup")
                    if (viaRelay) {
                        keyClick(Qt.Key_Down)
                        visibleChoice("WaitRelay")
                    }
                }
                keyClick(Qt.Key_Return)
                tryCompare(panel,"visible",false)
                verify(service.listening)
                compare(service.familyLookup || service.familyRelay,endpoint)
                show()
                verify(!item("WaitLookup").visible && !item("WaitRelay").visible)
                compare(item("Status").Accessible.name.includes(address),endpoint===address)
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
                panel.allowPrompt=true
                service.invite()
                tryCompare(panel,"opened",true)
                visibleChoice("Dismiss")
                verifyInvitation()
                compare(item("Status").Accessible.name.includes(address),endpoint===address)
                compare(item("Status").Accessible.name.includes(relay),viaRelay)
                compare(item("Join").text,direct ? "Join direct" : viaRelay ? "Join via relay" : "Join with lookup")
                if (data.result!=="dismiss") {
                    keyClick(Qt.Key_Down)
                    visibleChoice("Join")
                }
                if (data.result==="changed") service.familyLookup="stun:family.example:3479"
                keyClick(Qt.Key_Return)
                const join=data.result!=="changed" && data.result!=="dismiss"
                compare(service.launches,join ? 1 : 0)
                compare(service.answeredVia,join ? endpoint : "")
                verify(!service.invited && !service.listening)
                if (join) service.finishCall(true)
            } finally {
                window.width=w
                window.height=h
            }
        }
        function test_relay_data() {
            return ["direct","join","dismiss","changed","stop"].map(tag=>({tag,result:tag}))
        }
        function test_relay(data) {
            const address="turns:Relay.example:5349"
            const direct=data.result==="direct"
            service.familyRelay=address
            listen(!direct)
            compare(service.familyRelay,direct ? "" : address)
            show()
            compare(item("Status").Accessible.name.includes(address),!direct)
            verify(!item("WaitRelay").visible)
            if (data.result==="stop") {
                for (let i=0;i<3;i++) keyClick(Qt.Key_Down)
                focused("Wait")
                keyClick(Qt.Key_Return)
                verify(!service.listening)
                service.invite()
                compare(service.rings,0)
                return
            }
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            panel.allowPrompt=true
            service.invite()
            tryCompare(panel,"opened",true)
            focused("Dismiss")
            verifyInvitation()
            verify(item("Status").Accessible.name.includes(service.familyHost))
            compare(item("Status").Accessible.name.includes(address),!direct)
            compare(item("Join").text,direct ? "Join direct" : "Join via relay")
            verify(!item("WaitRelay").visible)
            if (data.result!=="dismiss") {
                keyClick(Qt.Key_Down)
                focused("Join")
                if (data.result==="changed") service.familyRelay=address.toLowerCase()
            }
            keyClick(Qt.Key_Return)
            const joined=direct || data.result==="join"
            compare(service.launches,joined ? 1 : 0)
            compare(service.answeredVia,data.result==="join" ? address : "")
            verify(!service.invited)
            compare(service.rings,1)
            if (joined) service.finishCall(true)
        }
        function test_stopWaiting() {
            listen()
            show()
            for (let n=0;n<3;n++) keyClick(Qt.Key_Down)
            focused("Wait")
            compare(item("Wait").text,"Stop waiting")
            verify(!item("Setup").visible)
            keyClick(Qt.Key_Return)
            verify(!service.listening)
            keyClick(Qt.Key_Back)
            panel.allowPrompt=true
            service.invite()
            wait(30)
            compare(service.rings,0)
            compare(service.launches,0)
        }
        function test_invitationIgnoresHeldInput() {
            listen()
            panel.allowPrompt=true
            service.invite()
            tryCompare(panel,"opened",true)
            focused("Dismiss")
            for (const key of [Qt.Key_Down,Qt.Key_Right,Qt.Key_Up,Qt.Key_Left]) {
                panel.handle({key,isAutoRepeat:true})
                compare(item("Dismiss").activeFocus,true)
            }
            keyClick(Qt.Key_Down)
            focused("Join")
            panel.handle({key:Qt.Key_Select,isAutoRepeat:true})
            compare(service.launches,0)
            verify(panel.opened)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            verify(!service.invited)
        }
        function test_invitationDuringMenu() {
            listen()
            show()
            keyClick(Qt.Key_Down)
            focused("Call")
            service.invite()
            focused("Dismiss")
            verify(!item("Setup").visible)
            compare(service.rings,1)
            keyClick(Qt.Key_Return)
            tryCompare(panel,"visible",false)
            compare(service.launches,0)
            verify(!service.invited)
        }
        function test_switchToComputer() {
            listen()
            show()
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Down)
            focused("Computer")
            keyClick(Qt.Key_Return)
            verify(!service.listening)
            verify(!panel.choosing)
            service.invite()
            compare(service.rings,0)
            compare(service.launches,0)
        }
        function test_missed_data() {
            return ["shown","busy","group","dismiss","answered","noKnock"].map(tag=>({tag}))
        }
        function test_missed(data) {
            const group=data.tag==="group"
            service.groupSeat=group ? 2 : 0
            service.familyRelay="turns:old.example:5349"
            if (group) {
                service.canCall=true
                service.familyHost="old.example"
                show()
                focusMenu("WaitRelay")
                keyClick(Qt.Key_Select)
                tryCompare(panel,"visible",false)
            } else listen(true)
            panel.allowPrompt=data.tag!=="busy" && !group
            if (data.tag!=="noKnock") service.invite()
            if (panel.allowPrompt && service.invited) {
                tryCompare(panel,"opened",true)
                focused("Dismiss")
            }
            if (data.tag==="dismiss") keyClick(Qt.Key_Select)
            else if (data.tag==="answered") {
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                compare(service.answers,1)
                service.finishCall(true)
                keyClick(Qt.Key_Back)
            } else service.expire()
            tryCompare(panel,"visible",false)
            const rings=service.rings
            service.hasTrio=true
            service.privateHost="new.example"
            panel.allowPrompt=true
            show()
            const hint=item("Status").Accessible.name
            const missed=["shown","busy","group"].includes(data.tag)
            compare(hint.includes("Missed"),missed)
            if (missed) {
                verify(hint.includes(group ? "three-TV" : "private"))
                verify(hint.includes("ring again"))
                verify(!hint.includes("old.example"))
            }
            verify(!service.trioSelected && !service.listening && !service.invited)
            compare(service.rings,rings)
            compare(service.launches,data.tag==="answered" ? 1 : 0)
            if (group) {
                panel.handle({key:Qt.Key_Down,isAutoRepeat:true})
                panel.handle({key:Qt.Key_Select,isAutoRepeat:true})
                focused("Status")
                focusMenu("Audience")
                keyClick(Qt.Key_Select)
                verify(service.trioSelected)
                verify(!item("Status").Accessible.name.includes("Missed"))
                verify(!service.listening && !service.launches)
            }
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            show()
            verify(!item("Status").Accessible.name.includes("Missed"))
        }
        function test_invitation_data() {
            return ["dismiss","back","expire","busy","join","stale","focus"].map(v=>({tag:v,result:v}))
        }
        function test_invitation(data) {
            listen()
            root.active=false
            service.invite()
            wait(20)
            verify(!panel.visible)
            root.active=true
            wait(20)
            verify(!panel.visible)
            compare(service.rings,0)
            if (data.result==="busy") {
                service.stopWaiting()
                panel.allowPrompt=true
                wait(20)
                verify(!panel.visible)
                compare(service.rings,0)
                return
            }
            panel.allowPrompt=true
            tryCompare(panel,"opened",true)
            focused("Dismiss")
            compare(service.rings,1)
            verify(item("Status").Accessible.name.includes("family.example:8443"))
            verifyInvitation()
            panel.handle({key:Qt.Key_Select,isAutoRepeat:true})
            verify(panel.opened)
            verify(!item("Call").visible)
            if (data.result==="expire") service.stopWaiting()
            else if (data.result==="focus") {
                keyClick(Qt.Key_Down)
                focused("Join")
                root.active=false
                tryCompare(panel,"visible",false)
                root.active=true
                wait(30)
                verify(!panel.visible)
            }
            else if (data.result==="dismiss") keyClick(Qt.Key_Return)
            else if (data.result==="back") keyClick(Qt.Key_Back)
            else {
                keyClick(Qt.Key_Down)
                focused("Join")
                if (data.result==="stale") service.familyHost="another.example"
                keyClick(Qt.Key_Return)
                if (data.result==="join") {
                    compare(service.answers,1)
                    compare(service.launches,1)
                    verify(!service.invited)
                    service.finishCall(true)
                }
                keyClick(Qt.Key_Back)
            }
            tryCompare(panel,"visible",false)
            compare(service.launches,data.result==="join" ? 1 : 0)
            verify(!service.listening && !service.invited)
            compare(service.rings,1)
        }
        function test_tvCall_data() {
            return [{tag:"finished",ok:true},{tag:"failed",ok:false}]
        }
        function test_tvCall(data) {
            service.canCall=true
            service.remembered=true
            show()
            verify(item("Status").Accessible.name.includes("same network"))
            verify(item("Call").visible)
            verify(!item("Recent").visible)
            verify(!item("Value").visible)
            enter(address)
            compare(panel.address,"")
            keyClick(Qt.Key_Down)
            focused("Call")
            panel.handle({key:Qt.Key_Return,isAutoRepeat:true})
            compare(service.launches,0)
            keyClick(Qt.Key_Select)
            compare(service.launches,1)
            focused("Status")
            verify(!item("Computer").visible)
            verify(!item("Setup").visible)
            keyClick(Qt.Key_Return)
            compare(service.launches,1)
            root.active=false
            service.finishCall(data.ok)
            root.active=true
            focused("Status")
            compare(item("Status").Accessible.name.includes("couldn’t"),!data.ok)
            keyClick(Qt.Key_Select)
            compare(service.launches,1)
            compare(service.resumes,0)
            compare(service.attempts,[])
            cancel()
        }
        function test_callOnShortScreen() {
            const window=root.Window.window,w=window.width,h=window.height
            try {
                window.width=320
                window.height=180
                service.canCall=true
                show()
                for (let i=0;i<8 && item("Status").activeFocus;i++) keyClick(Qt.Key_Down)
                const view=panel.contentItem
                for (const name of ["Call","Computer","Setup","Cancel"]) {
                    focused(name)
                    const button=item(name)
                    tryVerify(()=>{
                        const top=button.mapToItem(view,0,0).y
                        return top>=-1 && top+button.height<=view.height+1
                    },500,name)
                    verify(!button.contentItem.truncated)
                    keyClick(Qt.Key_Down)
                }
                focused("Status")
                cancel()
                compare(service.launches,0)
            } finally {
                window.width=w
                window.height=h
            }
        }
        function test_tvCallUnavailableOnPress() {
            service.canCall=true
            show()
            keyClick(Qt.Key_Down)
            focused("Call")
            service.canCall=false
            keyClick(Qt.Key_Select)
            focused("Status")
            verify(item("Status").Accessible.name.includes("couldn’t open calls"))
            compare(service.launches,0)
            cancel()
        }
        function test_chooseComputer() {
            service.canCall=true
            show()
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Right)
            focused("Computer")
            keyClick(Qt.Key_Select)
            focused("Status")
            verify(item("Value").visible)
            enter(address)
            keyClick(Qt.Key_Return)
            compare(service.attempts,[address])
            compare(service.launches,0)
            cancel()
        }
        function test_keyboardApproval_data() {
            return [{tag:"reduced",still:true},{tag:"animated",still:false}]
        }
        function test_keyboardApproval(data) {
            root.systemStill=data.still
            start()
            service.code="01234567"
            service.state="compare"
            compare(item("Code").text,"0123 4567")
            verify(item("Status").Accessible.name.includes("Enter these digits on the computer"))
            verify(item("Status").Accessible.name.includes("timer"))
            verify(!item("Value").visible)
            keyClick(Qt.Key_Return)
            keyClick(Qt.Key_Select)
            enter("42")
            compare(service.successes,0)
            compare(service.attempts,[address])
            service.code=""
            service.state="ready"
            tryCompare(controls,"opened",true)
            tryCompare(panel,"visible",false)
            verify(controls.activeFocus)
            compare(service.cancels,0)
            compare(service.successes,1)
            compare(panel.address,"")
            compare(item("Code").text,"")
            tryCompare(findChild(controls.contentItem,"visitStatus"),"activeFocus",true)
            keyClick(Qt.Key_Down)
            tryCompare(findChild(controls.contentItem,"visitMute"),"activeFocus",true)
            keyClick(Qt.Key_Back)
            tryCompare(controls,"visible",false)
            tryCompare(source,"activeFocus",true,500)
        }
        function test_suggestedStart() {
            service.prefix="192.168.1."
            show()
            keyClick(Qt.Key_Down)
            focused("Prefix")
            verify(item("Prefix").text.includes("192.168.1."))
            keyClick(Qt.Key_Select)
            compare(item("Value").text,"192.168.1.")
            verify(!item("Prefix").visible)
            compare(service.attempts,[])
            focused("Key1")
            keyClick(Qt.Key_Left)
            focused("Status")
            keyClick(Qt.Key_Return)
            compare(service.attempts,[])
            enter("30:45678")
            compare(item("Value").text,address)
            keyClick(Qt.Key_Return)
            compare(service.attempts,[address])
            compare(service.pairs,0)
            cancel()
        }
        function test_skipSuggestedStart() {
            service.prefix="10.0.0."
            show()
            keyClick(Qt.Key_Down)
            focused("Prefix")
            keyClick(Qt.Key_Down)
            focused("Key1")
            keyClick(Qt.Key_Up)
            focused("Prefix")
            keyClick(Qt.Key_Up)
            focused("Status")
            enter(address)
            verify(!item("Prefix").visible)
            keyClick(Qt.Key_Return)
            compare(service.attempts,[address])
            cancel()
        }
        function test_editSuggestedStart() {
            service.prefix="172.16.2."
            show()
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Backspace)
            compare(panel.address,"172.16.2")
            panel.edit("Clear")
            compare(panel.address,"")
            verify(item("Prefix").visible)
            compare(service.attempts,[])
            cancel()
        }
        function test_pad_data() {
            return [{tag:"full",prefix:""},{tag:"suggestion",prefix:"192.168.1."}]
        }
        function test_pad(data) {
            service.prefix=data.prefix
            show()
            const rows=["123","456","789",".0:"]
            keyClick(Qt.Key_Down)
            if (data.prefix) {
                focused("Prefix")
                keyClick(Qt.Key_Select)
                focused("Key1")
            }
            let position=0
            function press(index,name) {
                while (Math.floor(position/3)<Math.floor(index/3)) { keyClick(Qt.Key_Down); position+=3 }
                while (Math.floor(position/3)>Math.floor(index/3)) { keyClick(Qt.Key_Up); position-=3 }
                while (position<index) { keyClick(Qt.Key_Right); ++position }
                while (position>index) { keyClick(Qt.Key_Left); --position }
                focused(name)
                compare(item(name).background.color,root.finishColors.controlActive)
                keyClick(Qt.Key_Select)
            }
            press(0,"Key1")
            press(12,"Delete")
            compare(panel.address,data.prefix)
            press(3,"Key4")
            press(13,"Clear")
            compare(panel.address,"")
            if (data.prefix) {
                // Clearing with the D-pad must not steal focus or connect.
                focused("Clear")
                for (let i=0;i<5;++i) keyClick(Qt.Key_Up)
                focused("Prefix")
                keyClick(Qt.Key_Select)
                focused("Key1")
                position=0
            }
            for (const ch of address.slice(data.prefix.length))
                press(rows.join("").indexOf(ch),"Key"+(ch==="." ? "Dot" : ch===":" ? "Colon" : ch))
            compare(item("Value").text,address)
            press(14,"Connect")
            compare(service.attempts,[address])
            cancel()
        }
        function test_remember() {
            show()
            enter(address)
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Up)
            focused("Pair")
            keyClick(Qt.Key_Select)
            compare(service.attempts,[address])
            compare(service.pairs,1)
            service.code="00010020"
            service.state="compare"
            compare(item("Code").text,"0001 0020")
            service.remembered=true
            service.state="remembered"
            verify(!item("Code").visible && !item("Value").visible)
            compare(panel.address,"")
            compare(service.successes,0)
            service.state="ready"
            tryCompare(controls,"opened",true)
            compare(service.successes,1)
            keyClick(Qt.Key_Back)
            tryCompare(controls,"visible",false)
        }
        function test_recent_data() {
            return ["return","cancel","forget","expire","manual","failed"].map(tag=>({tag}))
        }
        function test_recent(data) {
            service.remembered=true
            service.prefix="192.168.1."
            show()
            verify(!item("Prefix").visible)
            verify(!item("Value").visible && !item("Code").visible)
            keyClick(Qt.Key_Down)
            focused("Recent")
            if (data.tag==="forget" || data.tag==="manual") {
                keyClick(Qt.Key_Down)
                focused("Manual")
                if (data.tag==="forget") {
                    keyClick(Qt.Key_Down)
                    focused("Forget")
                }
                keyClick(Qt.Key_Select)
                focused("Status")
                compare(service.forgotten,data.tag==="forget" ? 1 : 0)
                verify(item("Connect").visible)
                enter(address)
                keyClick(Qt.Key_Return)
                compare(service.attempts,[address])
                compare(service.pairs,0)
                compare(service.resumes,0)
                cancel()
                return
            }
            if (data.tag==="expire") {
                const button=item("Recent")
                waitForRendering(button)
                mousePress(button)
                service.remembered=false
                mouseRelease(button)
                focused("Status")
                keyClick(Qt.Key_Return)
                verify(!item("Recent").visible && item("Connect").visible)
                compare(service.resumes,0)
                compare(service.attempts,[])
                cancel()
                return
            }
            service.writeFailure=data.tag==="failed"
            keyPress(Qt.Key_Return)
            compare(service.resumes,1)
            verify(!item("Recent").visible)
            if (data.tag==="failed") {
                keyRelease(Qt.Key_Return)
                verify(item("Status").Accessible.name.includes("reconnect"))
                verify(item("Status").Accessible.name.includes("Restart setup on the computer"))
                verify(item("Connect").visible)
                cancel()
                return
            }
            service.state="returning"
            keyRelease(Qt.Key_Return)
            focused("Status")
            verify(item("Status").Accessible.name.includes("approval"))
            verify(!item("Code").visible && !item("Value").visible)
            keyClick(Qt.Key_Select)
            compare(service.successes,0)
            if (data.tag==="cancel") {
                cancel()
                service.state="ready"
                compare(service.successes,0)
                return
            }
            service.state="ready"
            tryCompare(controls,"opened",true)
            compare(service.successes,1)
        }
        function test_invalid_data() {
            return ["127.0.0.1:3400","169.254.0.1:1024","172.32.2.3:8080","10.0.0.1:0",
                    "10.0.0.256:8080","10.0.0.01:1234","10.0.0.1:1023","10.0.0.1:65536",
                    "192.168.0.1","192.168.0.1::5800","192.168.222.222:655350"].map(tag=>({tag}))
        }
        function test_invalid(data) {
            show()
            enter(data.tag)
            keyClick(Qt.Key_Return)
            compare(service.attempts,[])
            verify(panel.warning.length>0)
            cancel()
        }
        function test_expiredComparison_data() {
            return ["failed","idle"].map(tag=>({tag}))
        }
        function test_expiredComparison(data) {
            start()
            service.code="12345678"
            service.state="compare"
            compare(item("Code").text,"1234 5678")
            service.code=""
            service.state=data.tag
            focused("Status")
            compare(item("Code").text,"")
            compare(item("Value").text,"192.168.1.30:")
            verify(item("Status").Accessible.name.includes("new port"))
            verify(item("Status").Accessible.name.includes("Restart setup on the computer"))
            // Neither OK nor selecting Connect can reuse a spent address.
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Up)
            focused("Connect")
            keyClick(Qt.Key_Select)
            compare(service.attempts,[address])
            verify(item("Status").Accessible.name.includes("new port"))
            enter("50001")
            keyClick(Qt.Key_Return)
            compare(service.attempts,[address,"192.168.1.30:50001"])
            cancel()
        }
        function test_changePort_data() {
            return ["failed","idle","write"].map(tag=>({tag}))
        }
        function test_changePort(data) {
            service.writeFailure=data.tag==="write"
            show()
            enter(address)
            keyClick(Qt.Key_Return)
            if (!service.writeFailure) service.state=data.tag
            panel.allowPrompt=false
            service.stopWaiting()
            service.rings=service.answers=0
            service.familyHost=""
            service.canCall=service.tvCalling=false
            service.launches=0
            service.writeFailure=false
            focused("Status")
            keyClick(Qt.Key_Down)
            focused("Prefix")
            compare(item("Prefix").text,"Change port")
            keyClick(Qt.Key_Select)
            compare(item("Value").text,"192.168.1.30:")
            verify(!item("Prefix").visible)
            compare(service.attempts,[address])
            enter("50001")
            keyClick(Qt.Key_Return)
            compare(service.attempts,[address,"192.168.1.30:50001"])
            cancel()
            panel.open()
            tryCompare(panel,"opened",true)
            verify(!item("Prefix").visible)
            compare(panel.address,"")
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            compare(service.cancels,2)
        }
        function test_retry() {
            show()
            enter("172.16.0.1:1025")
            keyClick(Qt.Key_Backspace)
            enter("4")
            keyClick(Qt.Key_Return)
            compare(service.attempts,["172.16.0.1:1024"])
            service.state="failed"
            focused("Status")
            verify(item("Status").Accessible.name.includes("try again"))
            keyClick(Qt.Key_Return)
            compare(service.attempts.length,1)
            keyClick(Qt.Key_Up)
            focused("Cancel")
            keyClick(Qt.Key_Up)
            focused("Pair")
            keyClick(Qt.Key_Up)
            focused("Connect")
            keyClick(Qt.Key_Select)
            compare(service.attempts.length,2)
            cancel()
        }
        function test_writeFailure() {
            service.writeFailure=true
            show()
            enter(address)
            keyClick(Qt.Key_Return)
            compare(service.state,"failed")
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Select)
            compare(service.attempts.length,2)
            verify(item("Status").Accessible.name.includes("try again"))
            panel.allowPrompt=false
            service.stopWaiting()
            service.rings=service.answers=0
            service.familyHost=""
            service.canCall=service.tvCalling=false
            service.launches=0
            service.writeFailure=false
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Select)
            compare(service.state,"connecting")
            cancel()
        }
        function test_back_data() {
            return ["idle","connecting","compare","failed"].map(tag=>({tag}))
        }
        function test_back(data) {
            if (data.tag==="idle") show()
            else start()
            service.code="10020030"
            service.state=data.tag
            cancel()
            service.state="ready"
            wait(0)
            compare(service.successes,0)
            verify(!controls.visible)
        }
        function test_cancelDuringEntry() {
            root.systemStill=false
            panel.open()
            verify(!panel.opened && panel.visible)
            cancel()
        }
        function test_malformedCode() {
            start()
            service.state="compare"
            for (const value of ["","01234","person42","123456789","1234 678"]) {
                service.code=value
                compare(item("Code").text,"")
                verify(!item("Code").visible)
            }
            keyClick(Qt.Key_Down)
            focused("Cancel")
            keyClick(Qt.Key_Select)
            tryCompare(panel,"visible",false)
            compare(service.cancels,1)
        }
        function test_heldClick() {
            show()
            enter(address)
            const button=item("Connect")
            waitForRendering(button)
            mousePress(button)
            verify(button.pressed)
            root.active=false
            root.active=true
            mouseRelease(button)
            compare(service.attempts,[])
            mouseClick(button)
            compare(service.attempts,[address])
            service.code="00112200"
            service.state="compare"
            keyClick(Qt.Key_Escape)
            tryCompare(panel,"visible",false)
            compare(service.cancels,1)
        }
        function test_smallScreen() {
            const window=root.Window.window,w=window.width,h=window.height
            try {
                window.width=224
                window.height=160
                show()
                enter("192.168.254.254:65535")
                const view=panel.contentItem
                function fits(name) {
                    const button=item(name)
                    focused(name)
                    tryVerify(()=>{
                        const top=button.mapToItem(view,0,0).y
                        return top>=-1 && top+button.height<=view.height+1
                    },500,name)
                    verify(!button.contentItem.truncated)
                }
                for (let i=0;i<6 && item("Status").activeFocus;i++) keyClick(Qt.Key_Down)
                for (const name of ["Key1","Key4","Key7","KeyDot","Delete","Pair","Cancel"]) {
                    fits(name)
                    keyClick(Qt.Key_Down)
                }
                focused("Status")
                keyClick(Qt.Key_Up)
                keyClick(Qt.Key_Up)
                keyClick(Qt.Key_Up)
                fits("Connect")
                const line=findChild(panel.background,"visitLinkPreview")
                function showsAddress(value) {
                    tryVerify(()=>{
                        const top=line.mapToItem(panel.background,0,0).y
                        return line.visible && !item("Value").visible && line.text===value && !line.truncated && top>=0 &&
                            top+line.height<=view.y+1
                    },500,"Read the full address above the focused keypad")
                }
                showsAddress("192.168.254.254:65535")
                keyClick(Qt.Key_Select)
                verify(!line.visible)
                compare(service.attempts,["192.168.254.254:65535"])
                service.code="10102020"
                service.state="compare"
                focused("Status")
                const code=item("Code")
                verify(code.visible && !code.truncated)
                // A newly visible label can still have y=0 from the hidden
                // keypad. Check the actual page after the column lays out.
                const header=item("Status")
                tryVerify(()=>code.y>0 && header.height>=code.y+code.height,500)
                verify(header.mapToItem(view,0,0).y>=-1,"Start at the instructions")
                panel.reveal()
                verify(header.mapToItem(view,0,0).y>=-1,"Keep instructions visible after relayout")
                for (let i=0;i<6 && code.mapToItem(view,0,0).y+code.height>view.height+1;i++) keyClick(Qt.Key_Down)
                panel.reveal()
                verify(code.mapToItem(view,0,0).y>=-1)
                verify(code.mapToItem(view,0,0).y+code.height<=view.height+1)
                service.code=""
                service.state="idle"
                focused("Status")
                for (let i=0;i<3;++i) keyClick(Qt.Key_Up)
                fits("Connect")
                showsAddress("192.168.254.254:")
                keyClick(Qt.Key_Up)
                keyClick(Qt.Key_Left)
                keyClick(Qt.Key_Up)
                fits("Key8")
                for (let i=0;i<4;++i) keyClick(Qt.Key_Select)
                showsAddress("192.168.254.254:8888")
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Right)
                fits("Connect")
                keyClick(Qt.Key_Select)
                compare(service.attempts,["192.168.254.254:65535","192.168.254.254:8888"])
                compare(service.successes,0)
                cancel()
            } finally { window.width=w; window.height=h }
        }
    }
}
