import QtQuick
import QtQuick.Controls as C
import QtTest
import "Palettes.js" as Palette

Item {
    id:root
    width:960; height:540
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
        property var gardens:({})
        property var actions:[]
        function gardenAction(request) { actions=actions.concat([request]) }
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
        property bool availableForDirect:false
        property bool clientActive:false
        property bool guideAvailable:false
        property int recalls:0
        function returnToHome() { ++recalls }
        property bool directPending:false
        property bool canPresentDirect:false
        function directAvailability(enabled,canPresent) {
            availableForDirect=enabled
            canPresentDirect=canPresent
        }
        signal directRing()
        signal tvCallFinished(bool ok, int failure)
        function canCallFromTV() { return canCall }
        function callFromTV() {
            if (!canCall) return false
            launchedTrio=trioSelected
            ++launches
            if (hasTrio) chooseTrio(false)
            tvCalling=true
            return true
        }
        function finishCall(ok, failure) {
            tvCalling=false
            tvCallFinished(ok, failure || 0)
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
    property bool visitOnTV:true
    property bool frozen:false
    property int activeTab:0
    property int arrangement:0
    QuickStart {
        id:guide
        host:root
        device:true
        aiEnabled:false
        onChosen:route=>{ if (route==="visit" && root.visitOnTV) panel.open() }
    }
    VisitLink {
        id:panel
        host:root
        link:service
        launcher:service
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
            panel.allowBackground=false
            panel.safeNotice=false
            service.clientActive=service.guideAvailable=false
            service.recalls=0
            service.directPending=false
            service.gardens=({})
            service.actions=[]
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
            guide.close()
            root.visitOnTV=true
            guide.device=true
            controls.close()
            panel.close()
            tryCompare(panel,"visible",false,1500)
            tryCompare(controls,"visible",false)
            root.conversations=null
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
        function garden(state,fields={}) {
            service.canCall=true
            service.gardens=Object.assign({},service.gardens,{state},fields)
        }
        readonly property var family:({id:"local-identifier",name:"Grandma",avatar:2})
        function saved(fields={}) {
            garden("idle",Object.assign({enabled:true,available:true,relay:false,contacts:[family]},fields))
        }
        function pick(key) {
            tryVerify(()=>!!item("Garden"+key)?.visible,500,key)
            focusMenu("Garden"+key)
            keyClick(Qt.Key_Select)
        }
        function test_backgroundGameAndPrivacy() {
            panel.allowBackground=true
            root.active=false
            service.clientActive=service.guideAvailable=true
            service.directPending=true
            verify(panel.backgroundRing)
            verify(!panel.notifyViewer)
            compare(service.recalls,0)
            service.guideAvailable=false
            panel.safeNotice=true
            verify(panel.notifyViewer)
            compare(service.recalls,0)
            service.guideAvailable=true
            compare(service.recalls,1)
            service.clientActive=false
            service.clientActive=true
            compare(service.recalls,1)
            verify(!panel.visible)
            compare(service.answers,0)
            service.directPending=false
            verify(!panel.notifyViewer)
            saved()
            incoming()
            compare(service.recalls,2)
            verify(!panel.visible)
            compare(service.actions,[])
            saved()
            verify(!panel.notifyViewer)
            root.active=true
            incoming("panel")
            verify(panel.notifyViewer)
            compare(service.recalls,2)
            compare(service.actions,[])
        }
        function test_directBackground() {
            panel.allowBackground=true
            verify(service.availableForDirect)
            verify(!service.canPresentDirect)
            service.directPending=true
            verify(panel.backgroundRing)
            verify(!panel.visible)
            compare(service.rings,0)
            root.active=false
            panel.allowPrompt=true
            verify(!service.canPresentDirect)
            verify(panel.backgroundRing)
            root.active=true
            verify(service.canPresentDirect)
            verify(!panel.backgroundRing)
            service.directPending=false
            service.directRing()
            compare(service.rings,1)
            compare(service.answers,0)
            compare(service.launches,0)
            panel.allowPrompt=false
            service.directPending=true
            panel.open()
            verify(!panel.backgroundRing)
            verify(!service.availableForDirect)
        }
        function test_savedBackground() {
            panel.allowBackground=true
            root.active=false
            saved({contacts:[quietTV]})
            incoming("silenced")
            verify(!panel.backgroundRing)
            saved()
            incoming("cancelled")
            verify(panel.backgroundRing)
            verify(!service.availableForDirect)
            saved()
            verify(!panel.backgroundRing)
            incoming("fresh")
            root.active=true
            verify(panel.backgroundRing)
            verify(!panel.visible)
            compare(service.actions,[])
            panel.allowPrompt=true
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            verify(!panel.backgroundRing)
            compare(service.rings,1)
            compare(service.actions,[])
        }
        function test_directAvailability() {
            verify(!service.availableForDirect)
            panel.allowPrompt=true
            tryCompare(service,"availableForDirect",true)
            service.directRing()
            compare(service.rings,1)
            verify(!panel.visible)
            panel.open()
            tryCompare(service,"availableForDirect",false)
            panel.close()
            tryCompare(service,"availableForDirect",true)
            panel.allowPrompt=false
            verify(!service.availableForDirect)
            service.directRing()
            compare(service.rings,1)
            compare(service.attempts,[])
        }
        function test_localVisitWithoutPairing_data() {
            return [{tag:"disconnected",enabled:false},{tag:"failed check",enabled:true}]
        }
        function test_localVisitWithoutPairing(row) {
            saved({enabled:row.enabled,contacts:[],available:false})
            show()
            if (row.enabled) {
                pick("Pair")
                pick("Check")
                saved({contacts:[],available:false,online:false,serviceCheck:"offline"})
            }
            const actions=row.enabled ? [{action:"check"}] : []
            pick("Local")
            verify(item("Status").Accessible.name.includes("seven digits"))
            compare(service.launches,0)
            keyClick(Qt.Key_Back)
            verify(!!item(row.enabled ? "GardenCheck" : "GardenPair"))
            pick("Local")
            // An old setup for three TVs must never change the audience.
            service.hasTrio=true
            service.chooseTrio(true)
            pick("OpenLocal")
            compare(service.launches,1)
            verify(!service.launchedTrio)
            verify(!item("GardenOpenLocal"))
            service.finishCall(true)
            focused("Status")
            keyClick(Qt.Key_Select)
            compare(service.launches,1)
            compare(service.actions,actions)
            keyClick(Qt.Key_Back)
            verify(!!item(row.enabled ? "GardenCheck" : "GardenPair"))
        }
        function test_protectedWindowFailed() {
            saved({enabled:false,contacts:[]})
            show()
            pick("Local")
            focused("GardenOpenLocal")
            keyClick(Qt.Key_Select)
            service.finishCall(false,35)
            focused("Status")
            verify(item("Status").Accessible.name.includes("protected call window"))
            keyClick(Qt.Key_Select)
            compare(service.launches,1)
            pick("OpenLocal")
            compare(service.launches,2)
            verify(!service.launchedTrio)
            compare(service.actions,[])
            service.finishCall(true)
        }
        function test_assistedReview_data() {
            return [{tag:"new",enabled:false,target:"GardenEnable"},
                    {tag:"pair",enabled:true,target:"GardenCreate"},
                    {tag:"saved",enabled:true,target:"GardenSaved0"}]
        }
        function test_assistedReview(row) {
            if (row.tag==="saved") saved()
            else saved({enabled:row.enabled,contacts:[]})
            show()
            pick("Local")
            pick("OpenLocal")
            service.finishCall(true,43)
            focused("Status")
            verify(!!item(row.target))
            keyClick(Qt.Key_Select)
            compare(service.actions,[])
            compare(service.launches,1)
        }
        function test_pairFromLocalReturn_data() {
            return [{tag:"first setup",enabled:false},{tag:"another TV",enabled:true}]
        }
        function test_pairFromLocalReturn(row) {
            saved({enabled:row.enabled,contacts:[]})
            show()
            pick("Local")
            pick("OpenLocal")
            verify(!item("GardenPair"))
            service.finishCall(true)
            focused("Status")
            keyClick(Qt.Key_Select)
            compare(item("GardenPair")?.text,row.enabled ? "Pair a TV" : "Connect TVs")
            pick("Pair")
            focused("Status")
            verify(!!item(row.enabled ? "GardenCreate" : "GardenEnable"))
            keyClick(Qt.Key_Back)
            verify(!!item("GardenLocal"))
            compare(service.actions,[])
            compare(service.launches,1)
        }
        function test_savedRingWhileVisitingLocally_data() {
            return ["missed", "late focus", "still ringing"].map(tag=>({tag}))
        }
        function test_savedRingWhileVisitingLocally(row) {
            saved()
            show()
            pick("Local")
            pick("OpenLocal")
            compare(service.launches,1)
            root.active=false
            incoming()
            wait(10)
            compare(service.rings,0)
            verify(!item("GardenAnswer"))
            if (row.tag!=="still ringing") {
                service.missed="saved"
                saved({contactId:"", inviteId:""})
                compare(service.missed,"saved")
            }
            if (row.tag!=="late focus") root.active=true
            wait(10)
            compare(service.rings,0)
            service.finishCall(true)
            root.active=true
            if (row.tag==="still ringing") {
                tryVerify(()=>!!item("GardenDecline")?.activeFocus)
                compare(service.rings,1)
                keyClick(Qt.Key_Back)
                compare(service.actions,[{action:"decline",id:family.id,inviteId:"once"}])
            } else {
                tryVerify(()=>item("Status").Accessible.name.includes("Missed a call from a saved TV"),500)
                verify(!item("Status").Accessible.name.includes(family.name))
                compare(service.rings,0)
                compare(service.missed,"")
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
                show()
                verify(!item("Status").Accessible.name.includes("Missed"))
                compare(service.actions,[])
            }
            compare(service.launches,1)
        }
        function test_groupRingOnReturn_data() {
            return ["relay","direct","silenced","removed","new caller","paused"].map(tag=>({tag}))
        }
        function test_groupRingOnReturn(row) {
            const group={id:"trio",group:true,seat:1,name:"Friends",avatar:4}
            saved({contacts:[group,family]})
            show()
            pick("Local")
            pick("OpenLocal")
            root.active=false
            garden("incoming",{contactId:group.id,inviteId:"first",groupRelay:row.tag==="relay",callerSeat:2})
            if (row.tag==="silenced") garden("incoming",{contacts:[Object.assign({},group,{silenced:true}),family]})
            if (row.tag==="removed") garden("incoming",{contacts:[family]})
            if (row.tag==="paused") garden("incoming",{available:false})
            if (row.tag==="new caller") garden("incoming",{inviteId:"second",callerSeat:3})
            wait(10)
            compare(service.rings,0)
            service.finishCall(true)
            root.active=true
            if (["silenced","removed","paused"].includes(row.tag)) {
                wait(20)
                compare(service.rings,0)
                verify(!item("GardenAnswer"))
                compare(service.actions,[])
                return
            }
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            compare(service.rings,1)
            const changed=row.tag==="new caller"
            verify(item("Status").Accessible.name.includes(changed ? "TV 3 is calling" : "TV 2 is calling"))
            const relay=row.tag==="relay"
            compare(item("GardenAnswer").text,relay ? "Answer via relay" : "Answer group")
            compare(service.actions,[])
            pick("Answer")
            compare(service.actions,[{action:relay?"answer-group-relay":"answer-group",id:group.id,
                                      inviteId:changed?"second":"first"}])
        }
        function test_heldAnswerDuringGroupChange() {
            const group={id:"trio",group:true,seat:1,name:"Friends",avatar:4}
            saved({contacts:[group]})
            show()
            garden("incoming",{contactId:group.id,inviteId:"review",groupRelay:false,callerSeat:2})
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            const button=item("GardenAnswer")
            const point=button.mapToItem(root,button.width/2,button.height/2)
            mousePress(root,point.x,point.y)
            verify(button.down)
            garden("incoming",{callerSeat:3})
            mouseRelease(root,point.x,point.y)
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            compare(service.actions,[])
            compare(service.rings,1)
            verify(item("Status").Accessible.name.includes("TV 3 is calling"))
            pick("Answer")
            compare(service.actions,[{action:"answer-group",id:group.id,inviteId:"review"}])
        }
        function test_reviewUpdatedGroup_data() {
            return ["seat","route","label","unchanged"].map(tag=>({tag}))
        }
        function test_reviewUpdatedGroup(row) {
            const group={id:"trio",group:true,seat:1,name:"Friends",avatar:4}
            saved({contacts:[group]})
            show()
            garden("incoming",{contactId:group.id,inviteId:"review",groupRelay:false,callerSeat:2})
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            focusMenu("GardenAnswer")
            if (row.tag==="seat") garden("incoming",{callerSeat:3})
            if (row.tag==="route") garden("incoming",{groupRelay:true})
            if (row.tag==="label") garden("incoming",{contacts:[Object.assign({},group,{name:"New label"})]})
            if (row.tag==="unchanged") garden("incoming",{online:true})
            tryVerify(()=>!!item(row.tag==="unchanged"?"GardenAnswer":"GardenDecline")?.activeFocus)
            compare(service.rings,1)
            compare(service.actions,[])
        }
        function test_localVisitPermissionLost() {
            saved({enabled:false,contacts:[]})
            show()
            pick("Local")
            service.canCall=false
            pick("OpenLocal")
            compare(service.launches,0)
            verify(item("Status").Accessible.name.includes("installation"))
            compare(service.actions,[])
            keyClick(Qt.Key_Back)
            focused("Status")
            verify(!!item("GardenPair"))
        }
        function test_invitationExpiresWithoutOwnerUpdate() {
            saved({contacts:[]})
            show()
            garden("invite",{code:"00112233",codeUntil:Date.now()+500})
            compare(item("Code").text,"0011 2233")
            focusMenu("GardenCancel")
            tryCompare(item("Code"),"text","",2500)
            verify(item("Status").Accessible.name.includes("expired"))
            focused("GardenCancel")
            garden("invite",{code:"12345678",codeUntil:Date.now()+300000})
            compare(item("Code").text,"1234 5678")
            compare(service.actions,[])
        }
        function test_invitationClock_data() {
            return [
                {tag:"pair",kind:"pair",title:"Invitation code"},
                {tag:"group",kind:"direct",title:"Group code"},
                {tag:"relay",kind:"relay",title:"Group relay code"},
                {tag:"save",kind:"save",title:"Group setup code"}
            ]
        }
        function test_invitationClock(row) {
            saved({contacts:[]})
            show()
            const phase=row.kind==="pair" ? "invite" : "trioInvite"
            garden(phase,{code:"01234567",codeUntil:Date.now()+175000,codeKind:row.kind})
            const status=item("Status")
            compare(item("Code").text,"0123 4567")
            verify(status.Accessible.name.includes(row.title))
            verify(status.Accessible.name.includes("3 minutes"))
            focusMenu("GardenCancel")
            garden(phase,{codeUntil:Date.now()+40000})
            verify(status.Accessible.name.includes("Less than a minute"))
            focused("GardenCancel")
            // The owner can be waiting on a slow response after wake.
            garden(phase,{codeUntil:Date.now()-1})
            compare(item("Code").text,"")
            verify(!status.Accessible.name.includes("0123"))
            verify(status.Accessible.name.includes("expired"))
            focused("GardenCancel")
            compare(service.actions,[])
            garden("verify",{code:"",safety:"90817263"})
            compare(item("Code").text,"9081 7263")
            verify(!status.Accessible.name.includes("expired"))
        }
        function test_welcomeVisit_data() {
            return [
                {tag:"remote",select:Qt.Key_Select,back:Qt.Key_Back,still:true},
                {tag:"installer",select:Qt.Key_Return,back:Qt.Key_Escape,still:false},
            ]
        }
        function test_welcomeVisit(row) {
            root.systemStill=row.still
            saved({enabled:false,contacts:[]})
            guide.open()
            tryCompare(guide,"opened",true)
            for (const route of ["home","migrate","files","visit"]) {
                if (route!=="home") keyClick(Qt.Key_Down)
                tryVerify(()=>!!findChild(guide.contentItem,"quickStart_"+route)?.activeFocus,500,route)
            }
            keyClick(row.select)
            tryCompare(panel,"opened",true)
            verify(!guide.visible)
            focused("Status")
            keyClick(Qt.Key_Down)
            focused("GardenLocal")
            keyClick(row.select)
            verify(item("Status").Accessible.name.includes("Direct visit"))
            focused("GardenOpenLocal")
            panel.handle({key:row.select,isAutoRepeat:true})
            compare(service.launches,0)
            compare(service.actions,[])
            keyClick(row.back)
            focused("Status")
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Down)
            focused("GardenPair")
            keyClick(row.select)
            verify(item("Status").Accessible.name.includes("connect.crux.garden"))
            keyClick(row.back)
            keyClick(row.back)
            tryCompare(panel,"visible",false)
            compare(service.actions,[])
            compare(service.launches,0)
        }
        function test_welcomeVisitUnavailable() {
            root.visitOnTV=false
            verify(!guide.steps.some(step=>step.route==="visit"))
            guide.device=false
            root.visitOnTV=true
            verify(!guide.steps.some(step=>step.route==="visit"))
        }
        function test_gardenPair() {
            saved({enabled:false})
            show()
            verify(!item("GardenSaved0"))
            verify(!item("GardenSettings"))
            verify(!item("Call").visible)
            pick("Pair")
            verify(item("Status").Accessible.name.includes("connect.crux.garden"))
            compare(service.actions,[])
            pick("Enable")
            compare(service.actions,[{action:"enable"}])
            saved({contacts:[]})
            pick("Create")
            compare(service.actions[1],{action:"create"})
            garden("invite",{codeUntil:Date.now()+300000,code:"91872340"})
            compare(item("Code").text,"9187 2340")
            garden("verify",{safety:"10452378"})
            compare(item("Code").text,"1045 2378")
            focused("Status")
            panel.handle({key:Qt.Key_Select,isAutoRepeat:true})
            compare(service.actions.length,2)
            pick("Match")
            pick("Name")
            pick("Custom")
            keyClick(Qt.Key_Down)
            focused("GardenKeyA")
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Select)
            compare(item("Value").text,"Ab")
            pick("UseName")
            compare(item("GardenName").text,"Ab")
            pick("Portrait")
            pick("Avatar7")
            compare(item("GardenPortrait").avatar,7)
            pick("Confirm")
            compare(service.actions[2],{action:"confirm",name:"Ab",avatar:7,safety:"10452378"})
            garden("confirming")
            verify(item("Status").Accessible.name.includes("Waiting"))
            saved({safety:""})
            verify(!!item("GardenSaved0"))
        }
        function test_gardenEntering() {
            const window=root.Window.window,w=window.width,h=window.height
            try {
                window.width=256; window.height=174
                saved()
                show()
                pick("Pair")
                pick("Enter")
                keyClick(Qt.Key_Down)
                focused("GardenKey1")
                keyClick(Qt.Key_Select)
                keyClick(Qt.Key_Right)
                focused("GardenKey2")
                for (let i=0;i<6;i++) keyClick(Qt.Key_Select)
                verify(!item("GardenJoin"))
                keyClick(Qt.Key_Down)
                focused("GardenKey5")
                keyClick(Qt.Key_Select)
                compare(item("Value").text,"1222 2225")
                pick("Join")
                compare(service.actions,[{action:"join",code:"12222225"}])
                garden("verify",{safety:"12345678"})
                pick("Match")
                focusMenu("GardenConfirm")
                garden("verify",{safety:"98765432"})
                focused("Status")
                verify(!item("GardenConfirm"))
                keyClick(Qt.Key_Select)
                compare(service.actions.length,1)
                keyClick(Qt.Key_Back)
                compare(service.actions[1],{action:"cancel"})
            } finally { window.width=w; window.height=h }
        }
        function test_remoteTrio() {
            saved({contacts:[]})
            show()
            pick("Trio")
            pick("CreateTrio")
            compare(service.actions,[{action:"create-trio"}])
            garden("trioInvite",{codeUntil:Date.now()+300000,code:"09123456",contactId:"attempt"})
            compare(item("Code").text,"0912 3456")
            garden("trioVerify",{code:"",safety:"32101234"})
            compare(item("Code").text,"3210 1234")
            focused("Status")
            focusMenu("GardenApproveTrio")
            garden("trioVerify",{safety:"90876543"})
            focused("Status")
            keyClick(Qt.Key_Select)
            compare(service.actions.length,1)
            pick("ApproveTrio")
            compare(service.actions[1],{action:"approve-trio",id:"attempt",safety:"90876543"})
            garden("trioWaiting")
            keyClick(Qt.Key_Back)
            compare(service.actions[2],{action:"cancel"})
        }
        function test_saveTrioNeedsComparison() {
            saved({contacts:[]})
            show()
            pick("Trio")
            pick("SaveGroup")
            compare(service.actions.length,0)
            pick("CreateSavedTrio")
            compare(service.actions[0],{action:"create-saved-trio"})
            garden("trioInvite",{codeUntil:Date.now()+300000,code:"12345678",contactId:"attempt"})
            garden("saveTrioVerify",{code:"",safety:"12345670"})
            focused("Status")
            keyClick(Qt.Key_Select)
            compare(service.actions.length,1)
            pick("SaveTrio")
            compare(service.actions[1],{action:"save-trio",id:"attempt",safety:"12345670"})
        }
        function test_groupCaller_data() {return [{tag:"direct",relay:false},{tag:"relay",relay:true}]}
        function test_groupCaller(data) {
            saved({relay:!data.relay,contacts:[Object.assign({},family,{group:true})]})
            show()
            pick("Saved0")
            verify(!item("GardenCall"))
            if(data.relay) {
                pick("GroupRelay")
                compare(service.actions.length,0)
                pick("RingRelay")
            } else pick("RingGroup")
            compare(service.actions,[{action:data.relay?"call-group-relay":"call-group",id:family.id}])
        }
        function test_groupGuest_data() {return test_groupCaller_data()}
        function test_groupGuest(data) {
            saved({relay:!data.relay,contacts:[Object.assign({},family,{group:true})]})
            garden("incoming",{contactId:family.id,inviteId:"return",groupRelay:data.relay,callerSeat:2})
            panel.allowPrompt=true
            tryCompare(panel,"opened",true)
            focused("GardenDecline")
            verify(item("Status").Accessible.name.includes("3 TVs"))
            verify(item("Status").Accessible.name.includes("TV 2 is calling"))
            pick("Answer")
            compare(service.actions,[{action:data.relay?"answer-group-relay":"answer-group",id:family.id,inviteId:"return"}])
        }
        function test_remoteRelayTrio() {
            saved({contacts:[],relay:false})
            show()
            pick("Trio")
            pick("RelayTrio")
            compare(service.actions.length,0)
            pick("CreateRelayTrio")
            compare(service.actions,[{action:"create-relay-trio"}])
            garden("trioInvite",{codeUntil:Date.now()+300000,code:"09123456",contactId:"attempt"})
            garden("relayVerify",{code:"",safety:"32101234"})
            focused("Status")
            verify(!item("GardenApproveTrio"))
            pick("ApproveRelayTrio")
            compare(service.actions[1],{action:"approve-relay-trio",id:"attempt",safety:"32101234"})
            garden("trioWaiting")
            keyClick(Qt.Key_Back)
            compare(service.actions[2],{action:"cancel"})
        }
        function test_relayGuestMustOptIn() {
            saved({relay:true})
            show()
            pick("Trio")
            pick("EnterTrio")
            keyClick(Qt.Key_Down)
            for (let i=0;i<8;i++) keyClick(Qt.Key_Select)
            pick("JoinTrio")
            garden("trioJoining",{contactId:"guest"})
            garden("relayVerify",{safety:"01239876"})
            focused("Status")
            keyClick(Qt.Key_Select)
            compare(service.actions.length,1)
            focusMenu("GardenApproveRelayTrio")
            garden("relayVerify",{safety:"55556666"})
            focused("Status")
            keyClick(Qt.Key_Select)
            compare(service.actions.length,1)
            panel.close()
            compare(service.actions[1],{action:"cancel"})
        }
        function test_joinTrio() {
            saved()
            show()
            pick("Trio")
            pick("EnterTrio")
            keyClick(Qt.Key_Down)
            focused("GardenKey1")
            for (let i=0;i<7;i++) keyClick(Qt.Key_Select)
            verify(!item("GardenJoinTrio"))
            keyClick(Qt.Key_Select)
            compare(item("Value").text,"1111 1111")
            pick("JoinTrio")
            compare(service.actions,[{action:"join-trio",code:"11111111"}])
            garden("trioJoining")
            panel.close()
            compare(service.actions[1],{action:"cancel"})
        }
        function test_pairChecked_data() {
            return [{tag:"direct",action:"Create"},{tag:"relay",action:"Enter"}]
        }
        function test_pairChecked(row) {
            saved({contacts:[]})
            show()
            pick("Pair")
            pick("Check")
            saved({contacts:[],serviceCheck:"checking"})
            saved({contacts:[],serviceCheck:row.tag,online:true})
            focused("Status")
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            focused("GardenBack")
            compare(service.actions,[{action:"check"}])
            pick(row.action)
            focused("Status")
            keyClick(Qt.Key_Select)
            if (row.action==="Create") {
                compare(service.actions,[{action:"check"},{action:"create"}])
                garden("invite",{codeUntil:Date.now()+300000,code:"91872340"})
                compare(item("Code").text,"9187 2340")
            } else {
                keyClick(Qt.Key_Down)
                focused("GardenKey1")
                keyClick(Qt.Key_Back)
                verify(!!item("GardenTrio"))
                compare(service.actions,[{action:"check"}])
            }
        }
        function test_pairStale() {
            saved({serviceCheck:"direct",online:true})
            show()
            pick("Pair")
            pick("Check")
            saved({serviceCheck:"direct"})
            verify(!item("GardenCreate") && !item("GardenEnter"))
            pick("Check")
            saved({serviceCheck:"checking"})
            saved({serviceCheck:"clock"})
            verify(!item("GardenCreate") && !item("GardenEnter"))
            pick("Check")
            saved({serviceCheck:"checking"})
            saved({serviceCheck:"relay"})
            verify(!!item("GardenCreate"))
            focusMenu("GardenCreate")
            saved({online:false})
            focused("Status")
            saved({online:true})
            verify(!item("GardenCreate") && !item("GardenEnter"))
            pick("Check")
            saved({serviceCheck:"checking"})
            saved({serviceCheck:"direct"})
            focusMenu("GardenEnter")
            garden("incoming",{contactId:family.id,inviteId:"interrupt"})
            verify(!item("GardenCreate") && !item("GardenEnter"))
            keyClick(Qt.Key_Select)
            compare(service.actions.map(a=>a.action),["check","check","check","check"])
        }
        function test_checkBeforeCalling_data() {
            return [{tag:"new TV",start:"Pair",back:"Create"},
                    {tag:"saved TV",start:"Saved0",back:"Call"},
                    {tag:"saved group",start:"Saved0",back:"RingGroup",group:true}]
        }
        function test_checkBeforeCalling(row) {
            const people=row.group ? [Object.assign({},family,{group:true})] : [family]
            saved({contacts:people})
            show()
            pick(row.start)
            compare(service.actions,[])
            pick("Check")
            saved({contacts:people,serviceCheck:"checking"})
            verify(item("Status").Accessible.name.includes("Checking"))
            saved({contacts:people,serviceCheck:"offline"})
            verify(item("Status").Accessible.name.includes("Wi-Fi"))
            pick("Check")
            saved({contacts:people,serviceCheck:"checking"})
            saved({contacts:people,serviceCheck:"direct"})
            compare(!!item("GardenCreate"),row.start==="Pair")
            compare(!!item("GardenEnter"),row.start==="Pair")
            verify(item("Status").Accessible.name.includes("direct calls only"))
            keyClick(Qt.Key_Back)
            focused("Status")
            verify(!!item("Garden"+row.back))
            keyClick(Qt.Key_Select)
            compare(service.actions,[{action:"check"},{action:"check"}])
        }
        function test_checkContactRemoved() {
            saved()
            show()
            pick("Saved0")
            pick("Check")
            saved({contacts:[],serviceCheck:"direct"})
            focused("Status")
            verify(!!item("GardenPair"))
            verify(!item("GardenCall"))
            compare(service.actions,[{action:"check"}])
        }
        function test_gardenServiceCheck() {
            saved({contacts:[]})
            show()
            pick("Settings")
            verify(item("GardenCheck"))
            compare(service.actions,[])
            pick("Check")
            saved({contacts:[],serviceCheck:"checking"})
            verify(item("Status").Accessible.name.includes("Checking"))
            verify(!item("GardenCheck"))
            saved({contacts:[],serviceCheck:"relay"})
            verify(item("Status").Accessible.name.includes("relay"))
            verify(item("Status").Accessible.name.includes("untested"))
            verify(!item("GardenCreate") && !item("GardenEnter"))
            pick("Check")
            saved({contacts:[],serviceCheck:"restricted"})
            verify(item("Status").Accessible.name.includes("network"))
            saved({contacts:[],serviceCheck:"PRIVATE"})
            verify(!item("Status").Accessible.name.includes("PRIVATE"))
            keyClick(Qt.Key_Back)
            verify(!!item("GardenAvailability"))
            compare(service.actions,[{action:"check"},{action:"check"}])
        }
        function test_gardenSettings() {
            saved()
            show()
            pick("Settings")
            pick("Availability")
            compare(service.actions,[{action:"availability",value:false}])
            saved({available:false})
            pick("Availability")
            pick("Allow")
            compare(service.actions[1],{action:"availability",value:true})
            saved()
            pick("Relay")
            verify(item("Status").Accessible.name.includes("encrypted"))
            keyClick(Qt.Key_Back)
            compare(service.actions.length,2)
            pick("Relay")
            pick("AllowRelay")
            compare(service.actions[2],{action:"relay",value:true})
            saved({relay:true})
            pick("Relay")
            compare(service.actions[3],{action:"relay",value:false})
            saved()
            pick("Disable")
            pick("TurnOff")
            compare(service.actions[4],{action:"disable"})
            saved({enabled:false})
            verify(!item("GardenSaved0"))
            pick("Advanced")
            verify(item("Call").visible && item("Computer").visible)
            keyClick(Qt.Key_Back)
            verify(!!item("GardenPair"))
        }
        function test_gardenContact() {
            saved({online:false})
            show()
            verify(item("Status").Accessible.name.includes("Offline"))
            saved({online:true})
            pick("Saved0")
            verify(item("Status").Accessible.name.includes(family.name))
            pick("Call")
            compare(service.actions,[{action:"call",id:family.id}])
            garden("calling",{contactId:family.id})
            keyClick(Qt.Key_Back)
            compare(service.actions[1],{action:"cancel"})
            saved()
            pick("Saved0")
            pick("Forget")
            pick("Keep")
            compare(service.actions.length,2)
            pick("Forget")
            pick("Remove")
            compare(service.actions[2],{action:"forget",id:family.id})
            saved({contacts:[]})
            verify(!!item("GardenPair"))
            verify(!item("GardenRemove"))
        }
        readonly property var quietTV:({id:family.id,name:family.name,avatar:family.avatar,silenced:true})
        function test_gardenSilenceOneTV() {
            const other={id:"other",name:"Parents",avatar:4}
            saved({contacts:[family,other]})
            show()
            pick("Saved0")
            pick("Silence")
            compare(service.actions,[{action:"silence",id:family.id,value:true}])
            saved({contacts:[other,quietTV]})
            focused("Status")
            verify(item("Status").Accessible.name.includes("silenced"))
            keyClick(Qt.Key_Back)
            compare(item("GardenSaved0").text,other.name)
            compare(item("GardenSaved1").text,"Grandma (silenced)")
            pick("Saved1")
            pick("Call")
            compare(service.actions[1],{action:"call",id:family.id})
        }
        function test_gardenUnsilenceWithGlobalOff() {
            saved({available:false,contacts:[quietTV]})
            show()
            pick("Saved0")
            verify(item("Status").Accessible.name.includes("Incoming calls are off"))
            pick("AllowTV")
            compare(service.actions,[{action:"silence",id:family.id,value:false}])
            saved({available:false})
            verify(item("Status").Accessible.name.includes("Incoming calls are off"))
            verify(!!item("GardenSilence"))
            keyClick(Qt.Key_Back)
            compare(item("GardenSaved0").text,family.name)
            pick("Settings")
            pick("Availability")
            verify(item("Status").Accessible.name.includes("silenced"))
            keyClick(Qt.Key_Back)
            compare(service.actions.length,1)
        }
        function test_gardenSilentIncoming() {
            saved({contacts:[quietTV]})
            panel.allowPrompt=true
            incoming()
            wait(10)
            verify(!panel.visible)
            compare(service.rings,0)
            saved({contacts:[quietTV]})
            show()
            pick("Saved0")
            pick("AllowTV")
            compare(service.actions,[{action:"silence",id:family.id,value:false}])
            saved()
            keyClick(Qt.Key_Back)
            incoming("new")
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            compare(service.rings,1)
        }
        function test_gardenResumeOnlyAllowedTVs() {
            const other={id:"other",name:"Parents",avatar:4}
            saved({available:false,contacts:[quietTV,other]})
            show()
            pick("Settings")
            pick("Availability")
            pick("Allow")
            compare(service.actions,[{action:"availability",value:true}])
            saved({contacts:[quietTV,other]})
            keyClick(Qt.Key_Back)
            compare(item("GardenSaved0").text,"Grandma (silenced)")
            incoming()
            wait(10)
            compare(service.rings,0)
            verify(!item("GardenAnswer"))
            garden("incoming",{contactId:other.id,inviteId:"next"})
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            compare(service.rings,1)
            verify(item("Status").Accessible.name.includes(other.name))
        }
        function test_gardenSilenceStale() {
            saved({contacts:[quietTV]})
            show()
            pick("Saved0")
            focusMenu("GardenAllowTV")
            saved({contacts:[{id:"different",name:family.name,avatar:family.avatar,silenced:true}]})
            focused("Status")
            keyClick(Qt.Key_Select)
            verify(!!item("GardenSaved0"))
            compare(service.actions,[])
        }
        function test_changedSavedTV_data() {
            return [{tag:"private",key:"Call",action:"call"},
                    {tag:"forget",page:"Forget",key:"Remove",held:true,action:"forget"},
                    {tag:"one call relay",page:"Fallback",key:"CallFallback",held:true,action:"call-fallback"},
                    {tag:"group relay",page:"GroupRelay",key:"RingRelay",group:true,action:"call-group-relay"}]
        }
        function test_changedSavedTV(row) {
            const tv=Object.assign({},family,{group:!!row.group})
            saved({contacts:[tv]})
            show()
            pick("Saved0")
            if (row.page) pick(row.page)
            const button=item("Garden"+row.key)
            focusMenu("Garden"+row.key)
            saved({contacts:[tv],online:true})
            verify(button.activeFocus)
            const point=button.mapToItem(root,button.width/2,button.height/2)
            if (row.held) {
                mousePress(root,point.x,point.y)
                verify(button.down)
            }
            saved({contacts:[Object.assign({},tv,{name:"Cousins"})]})
            if (row.held) mouseRelease(root,point.x,point.y)
            else keyClick(Qt.Key_Select)
            compare(service.actions,[])
            focused("Status")
            verify(item("Status").Accessible.name.includes("Cousins"))
            keyClick(Qt.Key_Select)
            compare(service.actions,[])
            pick(row.key)
            compare(service.actions,[{action:row.action,id:tv.id}])
        }
        function test_gardenUniqueNamePair() {
            const others=[{id:"1",name:"family",avatar:2},{id:"2",name:"Family  2",avatar:1},
                          {id:"3",name:"Parents",avatar:3},{id:"4",name:"a",avatar:4}]
            saved({contacts:others})
            show()
            pick("Pair")
            pick("Create")
            garden("verify",{safety:"10452378"})
            pick("Match")
            compare(item("GardenName").text,"Family 3")
            pick("Name")
            compare(item("GardenName1").text,"Parents 2")
            pick("Custom")
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(item("Value").text,"A")
            verify(!item("GardenUseName"))
            verify(item("Status").Accessible.name.includes("already"))
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Select)
            pick("UseName")
            compare(item("GardenName").text,"Ab")
            focusMenu("GardenConfirm")
            garden("verify",{contacts:others.concat([{id:"5",name:"AB",avatar:4}])})
            verify(!item("GardenConfirm"))
            focused("Status")
            verify(item("Status").Accessible.name.includes("already"))
            keyClick(Qt.Key_Select)
            compare(service.actions,[{action:"create"}])
            pick("Name")
            pick("Name1")
            pick("Confirm")
            compare(service.actions[1],{action:"confirm",name:"Parents 2",avatar:0,safety:"10452378"})
        }
        function test_gardenExistingNames() {
            const first={id:"first",name:family.name,avatar:family.avatar}
            saved({contacts:[first,family]})
            show()
            compare(item("GardenSaved0").text,"Grandma (TV 1)")
            compare(item("GardenSaved1").text,"Grandma (TV 2)")
            pick("Saved0")
            pick("Edit")
            verify(!item("GardenRename"))
            pick("Name")
            pick("Name1")
            verify(!!item("GardenRename"))
            keyClick(Qt.Key_Back)
            keyClick(Qt.Key_Back)
            incoming()
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            verify(item("Status").Accessible.name.includes("Grandma (TV 2)"))
            focusMenu("GardenAnswer")
            garden("incoming",{contacts:[family,first]})
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            verify(item("Status").Accessible.name.includes("Grandma (TV 1)"))
            compare(service.rings,1)
            compare(service.actions,[])
        }
        function test_changedSavedRoute() {
            saved()
            show()
            pick("Saved0")
            focusMenu("GardenCall")
            saved({relay:true})
            focused("Status")
            keyClick(Qt.Key_Select)
            compare(service.actions,[])
            pick("CallDirect")
            compare(service.actions,[{action:"call-direct",id:family.id}])
        }
        function test_gardenUniqueNameEdit() {
            saved({contacts:[{id:"1",name:"Parents",avatar:0},{id:"2",name:"Family",avatar:1}]})
            show()
            pick("Saved0")
            pick("Edit")
            pick("Name")
            compare(item("GardenName1").text,"Parents")
            compare(item("GardenName0").text,"Family 2")
            pick("Name0")
            pick("Rename")
            compare(service.actions,[{action:"rename",id:"1",name:"Family 2",avatar:0}])
        }
        function test_gardenEditSavedTV() {
            saved({contacts:[{id:family.id,name:"GrandmaX",avatar:family.avatar}]})
            show()
            pick("Saved0")
            pick("Edit")
            compare(item("GardenName").text,"GrandmaX")
            compare(item("GardenPortrait").avatar,family.avatar)
            verify(!item("GardenRename"))
            pick("Name")
            pick("Correct")
            compare(item("Value").text,"GrandmaX")
            focusMenu("GardenUseName")
            keyClick(Qt.Key_Up)
            focused("GardenKeyDelete")
            keyClick(Qt.Key_Select)
            compare(item("Value").text,"Grandma")
            pick("UseName")
            pick("Portrait")
            pick("Avatar4")
            compare(service.actions,[])
            pick("Rename")
            compare(service.actions,[{action:"rename",id:family.id,name:"Grandma",avatar:4}])
            saved({contacts:[{id:family.id,name:"Grandma",avatar:4}]})
            focused("Status")
            verify(item("Status").Accessible.name.includes("Grandma"))
            compare(item("GardenCall").avatar,4)
            panel.handle({key:Qt.Key_Select,isAutoRepeat:true})
            compare(service.actions.length,1)
            keyClick(Qt.Key_Back)
            compare(item("GardenSaved0").text,"Grandma")
            compare(item("GardenSaved0").avatar,4)
        }
        function test_gardenEditAbandoned() {
            saved()
            show()
            pick("Saved0")
            pick("Edit")
            pick("Name")
            pick("Name1")
            keyClick(Qt.Key_Back)
            pick("Edit")
            compare(item("GardenName").text,family.name)
            pick("Portrait")
            pick("Avatar3")
            focusMenu("GardenRename")
            saved({contacts:[{id:family.id,name:"Updated",avatar:7}]})
            focused("Status")
            keyClick(Qt.Key_Select)
            verify(!item("GardenRename"))
            verify(item("Status").Accessible.name.includes("Updated"))
            pick("Edit")
            pick("Portrait")
            pick("Avatar0")
            focusMenu("GardenRename")
            saved({contacts:[{id:"different",name:"Updated",avatar:7}]})
            focused("Status")
            keyClick(Qt.Key_Select)
            verify(!item("GardenRename"))
            verify(!!item("GardenSaved0"))
            compare(service.actions,[])
        }
        function test_gardenEditFailure() {
            saved()
            show()
            pick("Saved0")
            pick("Edit")
            pick("Portrait")
            pick("Avatar0")
            pick("Rename")
            compare(service.actions,[{action:"rename",id:family.id,name:family.name,avatar:0}])
            garden("error",{message:"Could not save TV changes. Check storage and try again."})
            verify(item("Status").Accessible.name.includes("save changes"))
            verify(item("Status").Accessible.name.includes("Check storage"))
            keyClick(Qt.Key_Back)
            saved()
            compare(item("GardenSaved0").avatar,family.avatar)
            compare(service.actions[1],{action:"cancel"})
        }
        function test_crossedCallsRequireNewPress() {
            saved()
            show()
            pick("Saved0")
            pick("Call")
            garden("calling",{contactId:family.id})
            incoming("crossed")
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            panel.handle({key:Qt.Key_Down,isAutoRepeat:true})
            panel.handle({key:Qt.Key_Select,isAutoRepeat:true})
            focused("GardenDecline")
            compare(service.rings,1)
            compare(service.actions,[{action:"call",id:family.id}])
            pick("Answer")
            compare(service.actions[1],{action:"answer",id:family.id,inviteId:"crossed"})
        }
        function test_returnAfterSavedCall_data() {
            return ["finished","removed","all"].map(tag=>({tag}))
        }
        function test_returnAfterSavedCall(data) {
            const other={id:"second",name:"Cousins",avatar:6}
            saved({contacts:[other,family]})
            show()
            pick("Saved1")
            pick("Call")
            garden("calling",{contactId:family.id})
            garden("active")
            if (data.tag==="all") {
                garden("error",{contactId:"",message:"Could not start the call. Please try again."})
                pick("Cancel")
            }
            saved({contactId:"",contacts:data.tag==="removed" ? [other] : [family,other]})
            focused("Status")
            if (data.tag==="finished") {
                verify(item("Status").Accessible.name.includes(family.name))
                verify(!!item("GardenCall"))
                panel.handle({key:Qt.Key_Select,isAutoRepeat:true})
                keyClick(Qt.Key_Select)
                compare(service.actions.length,1)
                keyClick(Qt.Key_Back)
            }
            verify(!!item("GardenSaved0"))
        }
        function test_gardenReturnToCaller() {
            const other={id:"second",name:"Cousins",avatar:6}
            saved({contacts:[other,family]})
            show()
            pick("Saved1")
            pick("Call")
            garden("calling",{contactId:family.id})
            garden("active")
            garden("error",{contactId:"",message:"Could not start the call. Please try again.",contacts:[family,other]})
            verify(item("GardenReturn").text.includes(family.name))
            keyClick(Qt.Key_Back)
            compare(service.actions,[{action:"call",id:family.id},{action:"cancel"}])
            saved({contacts:[family,other]})
            focused("Status")
            panel.handle({key:Qt.Key_Down,isAutoRepeat:true})
            keyClick(Qt.Key_Select)
            verify(item("Status").Accessible.name.includes(family.name))
            compare(service.actions.length,2)
            pick("Call")
            compare(service.actions[2],{action:"call",id:family.id})
            garden("calling",{contactId:family.id})
            garden("error",{contactId:"",message:"TV connections are unavailable on this network."})
            verify(item("Status").Accessible.name.includes("unavailable on this network"))
            pick("Return")
            saved({contacts:[other]})
            verify(!item("GardenCall"))
            compare(item("GardenSaved0").text,other.name)
            compare(service.actions.length,4)
        }
        function incoming(nonce="once") {
            garden("incoming",{contactId:family.id,inviteId:nonce})
        }
        function test_oneCallFallback() {
            saved()
            show()
            pick("Saved0")
            pick("Fallback")
            verify(item("Status").Accessible.name.includes("connect.crux.garden"))
            compare(service.actions.length,0)
            keyClick(Qt.Key_Back)
            verify(!!item("GardenCall"))
            pick("Fallback")
            pick("CallFallback")
            compare(service.actions,[{action:"call-fallback",id:family.id}])
        }
        function test_compactPairRoute_data() {return [{tag:"caller",host:true},{tag:"guest",host:false}]}
        function test_compactPairRoute(data) {
            const window=root.Window.window,w=window.width,h=window.height
            try {
                window.width=256; window.height=174
                saved()
                if (data.host) {
                    show()
                    pick("Saved0")
                    pick("Fallback")
                    focused("Status")
                    keyClick(Qt.Key_Select)
                    compare(service.actions.length,0)
                    pick("CallFallback")
                    compare(service.actions,[{action:"call-fallback",id:family.id}])
                } else {
                    garden("incoming",{contactId:family.id,inviteId:"new",relayOffered:true})
                    panel.allowPrompt=true
                    tryCompare(panel,"opened",true)
                    focused("GardenDecline")
                    focusMenu("GardenAnswer")
                    focusMenu("GardenAnswerFallback")
                    panel.handle({key:Qt.Key_Select,isAutoRepeat:true})
                    compare(service.actions.length,0)
                    keyClick(Qt.Key_Back)
                    compare(service.actions,[{action:"decline",id:family.id,inviteId:"new"}])
                }
            } finally {
                window.width=w; window.height=h
            }
        }
        function test_oneCallDirect_data() {return [{tag:"host",host:true},{tag:"guest",host:false}]}
        function test_oneCallDirect(data) {
            saved({relay:true})
            if (data.host) {
                show()
                pick("Saved0")
                verify(!item("GardenFallback"))
                pick("CallDirect")
                compare(service.actions,[{action:"call-direct",id:family.id}])
            } else {
                garden("incoming",{contactId:family.id,inviteId:"now",relayOffered:true})
                panel.allowPrompt=true
                tryCompare(panel,"opened",true)
                focused("GardenDecline")
                pick("AnswerDirect")
                compare(service.actions,[{action:"answer-direct",id:family.id,inviteId:"now"}])
            }
        }
        function test_oneCallAnswer_data() {
            return [{tag:"one time",offer:true,allow:true},{tag:"direct answer",offer:true,allow:false},
                    {tag:"direct request",offer:false,allow:false},{tag:"both saved",offer:true,allow:false,saved:true}]
        }
        function test_oneCallAnswer(data) {
            saved({relay:!!data.saved})
            garden("incoming",{contactId:family.id,inviteId:"only",relayOffered:data.offer})
            panel.allowPrompt=true
            tryCompare(panel,"opened",true)
            focused("GardenDecline")
            compare(!!item("GardenAnswerFallback"),data.offer && !data.saved)
            if (data.offer && !data.saved) {
                verify(item("Status").Accessible.name.includes("connect.crux.garden"))
                compare(item("GardenAnswer").text,"Answer direct")
            }
            pick(data.allow?"AnswerFallback":"Answer")
            compare(service.actions,[{action:data.allow?"answer-fallback":"answer",id:family.id,inviteId:"only"}])
        }
        function test_gardenRing() {
            saved()
            incoming()
            wait(10)
            verify(!panel.visible)
            panel.allowPrompt=true
            tryCompare(panel,"opened",true)
            focused("GardenDecline")
            compare(service.rings,1)
            verify(item("Status").Accessible.name.includes(family.name))
            verify(!item("Status").Accessible.name.includes(family.id))
            panel.handle({key:Qt.Key_Down,isAutoRepeat:true})
            focused("GardenDecline")
            pick("Answer")
            compare(service.actions,[{action:"answer",id:family.id,inviteId:"once"}])
            incoming()
            wait(10)
            compare(service.rings,1)
            garden("starting")
            garden("active")
            service.tvCalling=true
            root.active=false
            verify(panel.visible)
            compare(service.actions.length,1)
            compare(service.cancels,0)
        }
        function test_gardenInterruptedDraft_data() {
            return ["pair","name"].map(tag=>({tag}))
        }
        function test_gardenInterruptedDraft(data) {
            saved()
            show()
            if (data.tag==="pair") {
                pick("Pair")
                pick("Enter")
            } else {
                pick("Saved0")
                pick("Edit")
                pick("Name")
                pick("Custom")
            }
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Select)
            const draft=item("Value").text
            verify(draft.startsWith(data.tag==="pair" ? "12" : "Ab"))
            incoming()
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            if (data.tag==="name") keyClick(Qt.Key_Back)
            saved({contactId:"",inviteId:""})
            focused("Status")
            compare(item("Value").text,draft)
            compare(service.actions,data.tag==="pair" ? [] : [{action:"decline",id:family.id,inviteId:"once"}])
            keyClick(Qt.Key_Down)
            focused(data.tag==="pair" ? "GardenKey1" : "GardenKeyA")
        }
        function test_gardenMissedHint() {
            saved()
            service.missed="saved"
            show()
            const hint=item("Status").Accessible.name
            verify(hint.includes("Missed a call from a saved TV"))
            verify(!hint.includes(family.name) && !hint.includes(family.id))
            compare(service.rings,0)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            show()
            verify(!item("Status").Accessible.name.includes("Missed"))
            compare(service.actions,[])
        }
        function test_gardenInMenu() {
            saved()
            show()
            focusMenu("GardenSaved0")
            incoming()
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            focusMenu("GardenAnswer")
            incoming("second")
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            keyClick(Qt.Key_Back)
            compare(service.actions,[{action:"decline",id:family.id,inviteId:"second"}])
            saved()
            verify(panel.visible)
            verify(!!item("GardenSaved0"))
        }
        function test_gardenBusyUnknown() {
            saved()
            panel.allowPrompt=true
            garden("incoming",{contactId:"unknown",inviteId:"unexpected"})
            wait(10)
            verify(!panel.visible)
            root.active=false
            incoming()
            wait(10)
            verify(!panel.visible)
            root.active=true
            tryCompare(panel,"opened",true)
            focused("GardenDecline")
            saved()
            tryCompare(panel,"visible",false)
            compare(service.actions,[])
        }
        function test_gardenGlobalBack() {
            saved()
            show()
            pick("Saved0")
            pick("Call")
            panel.close()
            tryCompare(panel,"visible",false)
            compare(service.actions,[{action:"call",id:family.id},{action:"cancel"}])
            saved()
            show()
            pick("Pair")
            pick("Create")
            garden("invite",{codeUntil:Date.now()+300000,code:"12345678"})
            panel.close()
            tryCompare(panel,"visible",false)
            compare(service.actions.slice(2),[{action:"create"},{action:"cancel"}])
        }
        function test_gardenHeldApproval() {
            saved()
            panel.allowPrompt=true
            incoming("first")
            tryCompare(panel,"opened",true)
            focused("GardenDecline")
            const button=item("GardenAnswer")
            const point=button.mapToItem(root,button.width/2,button.height/2)
            mousePress(root,point.x,point.y)
            verify(button.down)
            incoming("new")
            mouseRelease(root,point.x,point.y)
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            compare(service.actions,[])
            pick("Answer")
            compare(service.actions,[{action:"answer",id:family.id,inviteId:"new"}])
        }
        function test_gardenHiddenProfile() {
            saved({enabled:false,available:false,relay:true})
            show()
            pick("Pair")
            const hint=item("Status").Accessible.name
            verify(hint.includes("Incoming calls are off"))
            verify(hint.includes("saved relay"))
            pick("Enable")
            saved()
            verify(!!item("GardenSaved0"))
            garden("error",{enabled:false,message:"PRIVATE INFORMATION"})
            verify(!item("Status").Accessible.name.includes("PRIVATE"))
            verify(!item("GardenSaved0"))
            pick("Advanced")
            verify(item("Call").visible)
            keyClick(Qt.Key_Back)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
        }
        function test_gardenInterruptions() {
            saved()
            show()
            pick("Advanced")
            panel.allowPrompt=true
            incoming()
            wait(10)
            verify(item("Call").visible)
            compare(service.rings,0)
            keyClick(Qt.Key_Back)
            tryVerify(()=>!!item("GardenDecline")?.activeFocus)
            focusMenu("GardenAnswer")
            root.active=false
            tryCompare(panel,"visible",false)
            compare(service.actions,[{action:"decline",id:family.id,inviteId:"once"}])
            root.active=true
            wait(10)
            verify(!panel.visible)
            compare(service.rings,1)
        }
        function test_gardenPairFailure() {
            saved()
            show()
            pick("Pair")
            pick("Enter")
            enter("00001234")
            pick("Join")
            compare(service.actions,[{action:"join",code:"00001234"}])
            garden("joining")
            garden("error",{message:"That code expired. Get a new one."})
            verify(item("Status").Accessible.name.includes("expired"))
            pick("Cancel")
            compare(service.actions[1],{action:"cancel"})
            saved()
            pick("Pair")
            pick("Enter")
            verify(!item("Value").text.includes("1234"))
            verify(!item("GardenJoin"))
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
            return [{tag:"finished",ok:true},{tag:"failed",ok:false},
                    {tag:"window focus",ok:false,failure:25,expected:"get focus"},
                    {tag:"display failure",ok:false,failure:26,expected:"display stopped"},
                    {tag:"engine startup",ok:false,failure:30,expected:"call engine"},
                    {tag:"TV connection",ok:false,failure:31,expected:"TV display"},
                    {tag:"local call setup",ok:false,failure:32,expected:"local call"},
                    {tag:"component crash",ok:false,failure:33,expected:"building the call screen"},
                    {tag:"call browser",ok:false,failure:35,expected:"protected call window"},
                    {tag:"page startup",ok:false,failure:34,expected:"opening the call screen"},
                    {tag:"unknown",ok:false,failure:102,expected:"couldn’t start or keep"}]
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
            service.finishCall(data.ok, data.failure)
            root.active=true
            focused("Status")
            if (data.expected) verify(item("Status").Accessible.name.includes(data.expected))
            else compare(item("Status").Accessible.name.includes("couldn’t"),!data.ok)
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
        function test_tvPane() {
            const window=root.Window.window,w=window.width,h=window.height
            try {
                window.width=1920
                window.height=1080
                root.conversations={visitWidth:768}
                start()
                const edge=popup=>{
                    const item=popup.background
                    const top=item.mapToItem(popup.parent,0,0)
                    const bottom=item.mapToItem(popup.parent,item.width,item.height)
                    compare(top.x,1152)
                    compare(top.y,0)
                    compare(bottom.x,1920)
                    compare(bottom.y,1080)
                }
                edge(panel)
                service.code="01234567"
                service.state="compare"
                keyClick(Qt.Key_Select)
                compare(service.successes,0)
                service.code=""
                service.state="ready"
                tryCompare(controls,"opened",true)
                edge(controls)
                verify(controls.activeFocus)
                keyClick(Qt.Key_Back)
                tryCompare(controls,"visible",false)
                tryCompare(source,"activeFocus",true,500)
            } finally {
                window.width=w
                window.height=h
            }
        }
        function test_keyboardApproval_data() {
            return [{tag:"reduced",still:true},{tag:"animated",still:false},{tag:"pane",still:false,dock:true}]
        }
        function test_keyboardApproval(data) {
            if (data.dock) root.conversations={visitWidth:384}
            root.systemStill=data.still
            start()
            if (data.dock) {
                compare(panel.x,panel.parent.width-384)
                compare(panel.y,0)
                compare(panel.height,panel.parent.height)
            }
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
            if (data.dock) {
                compare(controls.x,controls.parent.width-384)
                compare(controls.width,384)
                compare(controls.height,controls.parent.height)
            }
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
