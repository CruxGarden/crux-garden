import QtQuick
import QtQuick.Controls as C
import QtTest
import "Palettes.js" as Palette

Item {
    id: root
    width:720; height:540
    property bool systemStill:true
    property bool active:true
    property bool television:false
    property string outfitFamily:"Helvetica"
    property var finishColors:Palette.surfaces(Palette.solar(0),0,0,0)
    property var sky:Palette.daylight
    property color ink:finishColors.nightSelectedInk
    property color quietInk:finishColors.nightAccent
    property var gardenNavPartners:({games:["gog","gogLibrary","heroic","steam","retroarch"],films:["jellyfin"],music:["jellyfin"]})
    property var gardenNav:({busy:false,error:"",destinations:{gameCodes:{gog:["0"],gogLibrary:["1"]}}})
    property string launched:""
    property var installed:[]
    Item {
        id:sourceTile; width:1; height:1
        property bool shelfOpen:false
        function dismissShelf() { shelfOpen=false }
    }
    property int requests:0
    property string played:""
    property string core:""
    property int screen:2
    property int backupRequests:0
    function backUpGog() { backupRequests++ }
    function showSection(index) { screen=index }
    property QtObject appHandoff:QtObject {
        property bool directRetro:true
        property string status:"ready"
        signal changed()
        signal libraryReady(var games)
        property string client:""
        property bool canResume:false
        property bool clientActive:false
        onCanResumeChanged:if (canResume) clientActive=false
        property bool guideAvailable:false
        property string runningClient:""
        property string resumeProblem:""
        property int resumptions:0
        property bool deferResume:false
        property int launches:0
        property bool deferLaunch:false
        property bool deferLibrary:false
        property string held:""
        property string area:""
        property int installs:0
        property int approvalSeconds:180
        property string installingClient:""
        property string unseenFailure:""
        property bool unseenDenied:false
        property string incompleteClient:""
        property var offer:({valid:true})
        property int setupProbes:0
        property string manualDeployment:""
        property bool waiting:false
        property int heldProbes:0
        property bool checkingHeld:false
        property bool deferReview:false
        property bool reviewReady:false
        property bool checkingReview:false
        property bool ownerAvailable:true
        function checkHeldOffer(active,opening=false) {
            checkingHeld=active
            checkingReview=active && opening
            if (!active || opening) reviewReady=false
            if (active) {
                heldProbes++
                if (!ownerAvailable) replyToHeld(false)
                else if (opening && !deferReview) replyToHeld(true)
            }
        }
        function replyToHeld(same) {
            if (!checkingHeld) return
            checkingHeld=false
            if (!same) status="approvalLost"
            else if (checkingReview) reviewReady=true
            checkingReview=false
        }
        function checkSetupOffer(active) {
            if (active && manualDeployment===client && client && root.gardenNavPartners[area]?.includes(client)) {
                waiting=false
                status="ready"
                return
            }
            waiting=active
            if (active) setupProbes++
        }
        function replyToSetup() {
            if (!waiting) return
            waiting=false
            if (held===client && offer.valid && !installingClient) status="approved"
        }
        function select(role,id) {
            area=role
            client=id
            if (!root.gardenNav || root.gardenNav.busy || root.gardenNav.error) { status="unavailable"; return }
            if (runningClient) status="running"
            else if (installingClient===id) status="installing"
            else if (incompleteClient===id) {
                if (unseenFailure===id) unseenFailure=""
                status="incomplete"
            }
            else if (unseenFailure===id) { unseenFailure=""; status=unseenDenied ? "installDenied" : "installFailed" }
            else if (offer.missing) status="missing"
            else if (held!==id) status="ready"
            else status=installingClient ? "missing" : offer.pending ? "checking" : "approved"
        }
        function approvedFor(role,id) {
            return !installingClient && offer.valid && status==="approved" && role===area && id===client && id===held
        }
        function installApproved() {
            // AppHandoff checks deployment again just before sending INSTALL.
            if (manualDeployment===client || incompleteClient===client) {
                held=""
                reviewReady=false
                status=incompleteClient===client ? "incomplete" : "ready"
                return
            }
            installs++
            status="installing"
            installingClient=client
            held=""
        }
        function finishInstall(success,denied=false) {
            const watching=client===installingClient && status==="installing"
            if (!watching && !success) { unseenFailure=installingClient; unseenDenied=denied }
            installingClient=""
            if (watching) status=incompleteClient===client ? "incomplete" :
                success ? "ready" : denied ? "installDenied" : "installFailed"
        }
        function openSelected() {
            if (deferLaunch) { status="starting"; return }
            finishLaunch()
        }
        function finishLaunch() {
            if (!client || (deferLaunch && status!=="starting")) return
            launches++
            root.launched=client
            runningClient=client
            status="running"
        }
        function clear() { client=""; status="" }
        function resume() {
            resumptions++
            if (deferResume) return
            resumeProblem=""
            canResume=false
            clientActive=true
            changed()
        }
        function exitClient(success=true) {
            const same=client===runningClient
            canResume=false
            clientActive=false
            runningClient=""
            resumeProblem=""
            // Match the native exit watcher when the panel was reopened on
            // a different destination while the original client was running.
            if (!client) status=""
            else if (same) status=success ? "returned" : "failed"
            else select(area,client)
        }
        function finishLibrary() {
            if (status!=="checking") return
            status="ready"
            libraryReady(root.installed)
        }
        function loadGames(selected,core) {
            // The native deployment check can fail before Starting is emitted.
            if (root.television && (incompleteClient===client || offer.missing)) {
                status=incompleteClient===client ? "incomplete" : "missing"
                return
            }
            if (selected) {
                root.played=selected.id
                root.core=core
                if (root.television) openSelected()
                return
            }
            root.requests++
            if (root.television) {
                status="checking"
                if (!deferLibrary) Qt.callLater(finishLibrary)
                return
            }
            if (panel.retro) {
                libraryReady([{id:"1",title:"Coral",system:"NES",cores:["Nestopia","FCEUmm"]},
                              {id:"2",title:"Fern",system:"Game Boy",cores:[]}])
                return
            }
            libraryReady([{id:"17",title:"Zen",installed:true},{id:"441",title:"Fern",installed:false}])
        }
    }
    CompanionPanel { id:panel;host:root }
    C.Popup {
        id:notice
        parent:C.Overlay.overlay
        modal:true; focus:true
        width:200; height:90
    }
    TestCase {
        name:"Heroic"
        when:windowShown
        function init() {
            sourceTile.shelfOpen=false
            root.screen=2
            root.backupRequests=0
            root.requests=0
            root.played=""
            root.launched=""
            root.installed=[]
            root.appHandoff.resumptions=0
            root.appHandoff.clientActive=false
            root.appHandoff.deferResume=false
            root.appHandoff.launches=0
            root.appHandoff.deferLaunch=false
            root.appHandoff.deferLibrary=false
            root.appHandoff.installs=0
            root.appHandoff.approvalSeconds=180
            root.appHandoff.installingClient=""
            root.appHandoff.unseenFailure=""
            root.appHandoff.unseenDenied=false
            root.appHandoff.incompleteClient=""
            root.appHandoff.held=""
            root.appHandoff.offer={valid:true}
            root.appHandoff.setupProbes=0
            root.appHandoff.manualDeployment=""
            root.appHandoff.waiting=false
            root.appHandoff.heldProbes=0
            root.appHandoff.checkingHeld=false
            root.appHandoff.deferReview=false
            root.appHandoff.reviewReady=false
            root.appHandoff.checkingReview=false
            root.appHandoff.ownerAvailable=true
        }
        function cleanup() {
            panel.close()
            tryCompare(panel,"visible",false)
            root.appHandoff.exitClient()
            // Each test starts a separate TV session without a launcher or
            // title saved by a previous game exit or interrupted repair.
            panel.pendingGameReturn=null
            panel.returnInstallClient=""
            root.appHandoff.guideAvailable=false
            root.active=true
            root.television=false
        }
        function tv(area="games") {
            root.television=true
            sourceTile.forceActiveFocus()
            panel.present(area,sourceTile)
            tryCompare(panel,"opened",true)
        }
        function control(name) { return findChild(panel.contentItem,name) }
        function focused(name) { tryCompare(control(name),"activeFocus",true) }
        function switchWindows() { root.active=false; root.active=true }
        function fullyVisible(name) {
            const item=control(name)
            tryVerify(()=>{
                const top=item.mapToItem(panel.contentItem,0,0).y
                return item.visible && item.height>0 && top>=-1 && top+item.height<=panel.contentItem.height+1
            },1000,name)
        }
        function replyUnderDialog(reply) {
            notice.open()
            try {
                tryCompare(notice,"activeFocus",true)
                reply()
                wait(0)
                // OK belongs to the dialog, even after a queued focus change.
                keyClick(Qt.Key_Select)
                compare(root.appHandoff.launches,0)
                compare(root.appHandoff.installs,0)
                verify(notice.activeFocus && !panel.activeFocus)
            } finally { notice.close() }
        }
        function test_tvInstall_data() {
            return [
                {tag:"Heroic",id:"heroic",area:"games",moves:2},
                {tag:"Steam",id:"steam",area:"games",moves:3},
                {tag:"RetroArch",id:"retroarch",area:"games",moves:4},
                {tag:"Jellyfin",id:"jellyfin",area:"films",moves:0}
            ]
        }
        function test_tvOwnerSetup_data() {
            return test_tvInstall_data().concat([{tag:"Music",id:"jellyfin",area:"music",moves:0}])
        }
        function test_tvAutoApproval() {
            const session=root.appHandoff
            tv("music")
            session.status="missing"
            keyClick(Qt.Key_Down)
            focused("companionSetup")
            compare(session.setupProbes,0)
            keyClick(Qt.Key_Select)
            focused("companionCheckApproval")
            tryCompare(session,"setupProbes",1,500)
            session.held="steam"
            session.replyToSetup()
            verify(panel.showingSetup)
            focused("companionCheckApproval")
            tryCompare(session,"setupProbes",2,4000)
            root.active=false
            verify(!session.waiting)
            session.held="jellyfin"
            session.replyToSetup()
            verify(panel.showingSetup && !panel.approved)
            root.active=true
            tryCompare(session,"setupProbes",3,500)
            session.approvalSeconds=23
            session.replyToSetup()
            focused("companionOpen")
            verify(panel.approved && panel.helper.includes("0:23"))
            verify(!panel.reviewingInstall && !panel.showingSetup)
            compare(session.installs,0)
            compare(session.launches,0)
            keyClick(Qt.Key_Select)
            focused("companionInstallCancel")
            keyClick(Qt.Key_Back)
            compare(session.installs,0)
        }
        function test_tvSetupCatalog_data() {
            return [{tag:"Films offline",area:"films",id:"jellyfin"},
                    {tag:"Music refreshing",area:"music",id:"jellyfin",busy:true,compact:true},
                    {tag:"Steam offline",area:"games",id:"steam",compact:true}]
        }
        function test_tvSetupCatalog(data) {
            const session=root.appHandoff,nav=root.gardenNav,window=root.Window.window
            const w=window.width,h=window.height
            try {
                if (data.compact) { window.width=202; window.height=140 }
                session.offer.missing=true
                tv(data.area)
                if (panel.games) { panel.choose(3); keyClick(Qt.Key_Right) }
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                const check=control("companionCheckApproval")
                for (let i=0;i<24 && !check.activeFocus;i++) keyClick(Qt.Key_Down)
                focused("companionCheckApproval")
                tryCompare(session,"waiting",true,500)
                const count=panel.setupChecks
                root.gardenNav={busy:!!data.busy,error:data.busy ? "" : "offline",destinations:nav.destinations}
                keyClick(Qt.Key_Select)
                verify(panel.showingSetup)
                verify(!session.waiting)
                compare(check.text,"Checks paused")
                switchWindows()
                focused("companionCheckApproval")
                fullyVisible("companionCheckApproval")
                fullyVisible("companionSetupFeedback")
                verify(check.Accessible.description.includes(data.busy ? "Waiting" : "Reconnect"))
                compare(panel.setupChecks,count)
                session.offer.missing=false
                session.held=data.id
                session.replyToSetup()
                compare(session.status,"missing")
                // Reconnecting starts a fresh check, never an installation.
                root.gardenNav=nav
                tryCompare(session,"waiting",true,500)
                compare(panel.setupChecks,count+1)
                session.replyToSetup()
                focused("companionOpen")
                verify(panel.approved && !panel.reviewingInstall)
                keyClick(Qt.Key_Select)
                focused("companionInstallCancel")
                compare(session.installs,0)
                compare(session.launches,0)
            } finally { root.gardenNav=nav; window.width=w; window.height=h }
        }
        function test_tvSetupStopsChecking() {
            const session=root.appHandoff
            tv()
            panel.choose(3)
            session.status="missing"
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            tryCompare(session,"waiting",true,500)
            keyClick(Qt.Key_Up)
            focused("companionBack")
            verify(!session.waiting)
            keyClick(Qt.Key_Down)
            tryCompare(session,"waiting",true,500)
            keyClick(Qt.Key_Back)
            focused("companionSetup")
            verify(!session.waiting)
            session.held="steam"
            session.replyToSetup()
            verify(!panel.approved)
            keyClick(Qt.Key_Select)
            tryCompare(session,"waiting",true,500)
            panel.close()
            tryCompare(panel,"visible",false)
            verify(!session.waiting)
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvEarlyApprovalCheck_data() {
            return [{tag:"no listener",area:"music",id:"jellyfin"},
                    {tag:"late miss",area:"games",id:"steam",late:true},
                    {tag:"at owner console",area:"films",id:"jellyfin",late:true,away:true},
                    {tag:"moved to Back",area:"films",id:"jellyfin",late:true,back:true}]
        }
        function test_tvEarlyApprovalCheck(data) {
            const session=root.appHandoff
            tv(data.area)
            if (panel.games) { panel.choose(3); keyClick(Qt.Key_Right) }
            session.status="missing"
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused("companionCheckApproval")
            tryCompare(session,"setupProbes",1,500)
            session.held=data.id
            session.offer={valid:true,missing:!data.late,pending:data.late}
            keyClick(Qt.Key_Select)
            if (data.late) {
                compare(session.status,"checking")
                if (data.back) keyClick(Qt.Key_Up)
                if (data.away) root.active=false
                session.status="missing"
            }
            wait(0)
            compare(session.setupProbes,1)
            if (data.back) {
                focused("companionBack")
                verify(!panel.showingSetup && !session.waiting)
            } else {
                if (data.away) {
                    verify(!session.waiting && !panel.waitingForApproval)
                    root.active=true
                }
                verify(panel.showingSetup && panel.waitingForApproval)
                focused("companionCheckApproval")
                if (!data.away) verify(control("companionSetupFeedback").text.includes("No approval yet"))
                if (data.late && !data.away) {
                    root.active=false
                    root.active=true
                }
                tryCompare(session,"setupProbes",2,data.late ? 500 : 4000)
                session.offer={valid:true}
                session.replyToSetup()
                focused("companionOpen")
                verify(panel.approved && !panel.reviewingInstall)
            }
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvShortApprovalFeedback_data() {
            return [{tag:"miss",area:"games",id:"steam"},
                    {tag:"late miss",area:"films",id:"jellyfin",late:true},
                    {tag:"automatic checks ended",area:"music",id:"jellyfin",ended:true},
                    {tag:"compact owner setup",area:"films",id:"jellyfin",compact:true},
                    {tag:"compact manual retry",area:"games",id:"steam",compact:true,ended:true},
                    {tag:"large text after final check",area:"music",id:"jellyfin",compact:true,ended:true,late:true,large:true}]
        }
        function test_tvShortApprovalFeedback(data) {
            const session=root.appHandoff,window=root.Window.window
            const w=window.width,h=window.height
            const feedback=control("companionSetupFeedback"),size=feedback.font.pixelSize
            const button=control("companionCheckApproval")
            function result(text) {
                focused("companionCheckApproval")
                fullyVisible("companionCheckApproval")
                fullyVisible("companionSetupFeedback")
                compare(feedback.text,text)
                compare(button.Accessible.description,text)
                verify(!button.contentItem.truncated,button.text)
            }
            try {
                window.width=data.compact ? 202 : 260
                window.height=data.compact ? 140 : data.ended ? 160 : 182
                tryCompare(panel.parent,"width",window.width)
                tryCompare(panel.parent,"height",window.height)
                if (data.large) feedback.font.pixelSize=18
                tv(data.area)
                if (panel.games) { panel.choose(3); keyClick(Qt.Key_Right) }
                session.status="missing"
                keyClick(Qt.Key_Down)
                focused("companionSetup")
                fullyVisible("companionSetup")
                const setup=control("companionSetup")
                verify(!setup.contentItem.truncated,setup.text)
                keyClick(Qt.Key_Select)
                focused("companionSetupIntro")
                for (let i=0;i<24 && !button.activeFocus;i++) keyClick(Qt.Key_Down)
                focused("companionCheckApproval")
                tryCompare(session,"waiting",true,500)
                session.replyToSetup()
                if (data.ended) {
                    panel.setupChecks=panel.setupCheckLimit
                    result("Automatic checks ended.")
                    switchWindows()
                    result("Automatic checks ended.")
                }
                session.held=data.id
                session.offer={valid:true,missing:!data.late,pending:data.late}
                keyClick(Qt.Key_Select)
                if (data.late) {
                    compare(session.status,"checking")
                    session.status="missing"
                }
                result(data.ended ? "No approval yet. Check manually." : "No approval yet.")
                if (data.ended) verify(!session.waiting)
                session.offer={valid:true}
                keyClick(Qt.Key_Select)
                focused("companionOpen")
                verify(panel.approved && !panel.reviewingInstall)
                compare(session.installs,0)
                compare(session.launches,0)
            } finally { feedback.font.pixelSize=size; window.width=w; window.height=h }
        }
        function test_tvSetupReplyCovered_data() {
            return [{tag:"missing",target:"companionCheckApproval"},
                    {tag:"approved",target:"companionOpen"},
                    {tag:"incomplete",target:"companionStatus"},
                    {tag:"ready",target:"companionStatus"}]
        }
        function test_tvSetupReplyCovered(data) {
            const session=root.appHandoff
            tv("films")
            session.status="missing"
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused("companionCheckApproval")
            session.held="jellyfin"
            session.offer.pending=true
            keyClick(Qt.Key_Select)
            compare(session.status,"checking")
            replyUnderDialog(()=>{ session.status=data.tag })
            compare(session.status,data.tag)
            verify(!panel.reviewingInstall)
            focused(data.target)
            fullyVisible(data.target)
            if (data.tag==="approved") {
                keyClick(Qt.Key_Select)
                focused("companionInstallCancel")
                compare(session.installs,0)
            } else if (data.tag==="incomplete") {
                keyClick(Qt.Key_Select)
                compare(session.status,"incomplete")
                keyClick(Qt.Key_Down)
                focused("companionOpen")
                // Removing the damaged record restores the ordinary setup path.
                session.offer.missing=true
                keyClick(Qt.Key_Select)
                keyClick(Qt.Key_Down)
                focused("companionSetup")
                compare(session.installs,0)
                compare(session.launches,0)
            }
        }
        function test_tvManualCheckAfterLimit() {
            const session=root.appHandoff
            tv("films")
            session.status="approvalExpired"
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            tryCompare(session,"setupProbes",1,500)
            session.replyToSetup()
            // Advance to the last check without waiting through the whole budget.
            root.active=false
            panel.setupChecks=panel.setupCheckLimit-1
            root.active=true
            tryCompare(session,"setupProbes",2,500)
            session.replyToSetup()
            session.held="jellyfin"
            root.active=false
            root.active=true
            focused("companionCheckApproval")
            wait(50)
            compare(session.setupProbes,2)
            verify(!session.waiting && !panel.approved)
            session.offer.missing=true
            keyClick(Qt.Key_Select)
            focused("companionCheckApproval")
            compare(panel.setupChecks,panel.setupCheckLimit)
            verify(!session.waiting && !panel.approved)
            session.offer.missing=false
            keyClick(Qt.Key_Select)
            focused("companionOpen")
            verify(panel.approved && !panel.reviewingInstall)
            compare(session.installs,0)
        }
        function test_tvOwnerSetup(data) {
            const session=root.appHandoff
            tv(data.area)
            if (data.moves) {
                panel.choose(data.moves)
                keyClick(Qt.Key_Right)
            }
            session.status="missing"
            focused("companionOpen")
            keyClick(Qt.Key_Down)
            focused("companionSetup")
            keyClick(Qt.Key_Select)
            focused("companionCheckApproval")
            compare(control("companionSetupCommand").text,"tvsetup")
            verify(control("companionSetupIntro").text.includes("Ctrl+Alt+F2"))
            verify(control("companionSetupFinish").text.includes("sudo crux-approve-client"))
            const number={heroic:1,steam:2,retroarch:3,jellyfin:4}[data.id]
            verify(control("companionSetupChoice").text.startsWith("Choose "+number+" for "+panel.labels[data.id]))
            for (const name of ["companionSetupCommand","companionSetupChoice","companionCheckApproval"]) fullyVisible(name)
            compare(session.installs,0)
            compare(session.launches,0)
            verify(!control("companionOpen").enabled)
            keyClick(Qt.Key_Back)
            focused("companionSetup")
            keyClick(Qt.Key_Return)
            focused("companionCheckApproval")
            root.active=false
            session.held=data.id
            session.offer.pending=true
            root.active=true
            focused("companionCheckApproval")
            keyClick(Qt.Key_Select)
            compare(session.status,"checking")
            keyClick(Qt.Key_Select)
            verify(panel.opened && !panel.reviewingInstall)
            session.status="approved"
            focused("companionOpen")
            verify(panel.approved && !panel.showingSetup && !panel.reviewingInstall)
            verify(!control("companionSetup").visible)
            compare(session.installs,0)
            compare(session.launches,0)
            keyClick(Qt.Key_Select)
            focused("companionInstallCancel")
            keyClick(Qt.Key_Back)
            compare(session.installs,0)
        }
        function test_tvSetupAfterRecheck() {
            const window=root.Window.window, session=root.appHandoff
            const w=window.width,h=window.height
            try {
                window.width=384
                window.height=216
                tv()
                panel.choose(3)
                session.status="installFailed"
                keyClick(Qt.Key_Right)
                keyClick(Qt.Key_Down)
                focused("companionSetup")
                const setup=control("companionSetup")
                tryCompare(panel.parent,"width",384)
                setup.parent.forceLayout()
                const oldY=setup.y
                keyClick(Qt.Key_Up)
                keyClick(Qt.Key_Select)
                const scan=control("scanSteam")
                tryVerify(()=>scan.visible && scan.y>oldY)
                fullyVisible("companionOpen")
                // Scan and Owner setup swap slots without necessarily changing
                // the column height. Move focus before the new layout settles.
                session.status="missing"
                keyClick(Qt.Key_Down)
                focused("companionSetup")
                tryVerify(()=>setup.y>oldY)
                fullyVisible("companionSetup")
            } finally { window.width=w; window.height=h }
        }
        function test_tvShortReviewCheck_data() {
            return [{tag:"Jellyfin",area:"films",id:"jellyfin",width:202,height:160},
                    {tag:"Steam",area:"games",id:"steam",width:224,height:160},
                    {tag:"RetroArch",area:"games",id:"retroarch",width:202,height:140,large:true},
                    {tag:"Heroic",area:"games",id:"heroic",width:480,height:160}]
        }
        function test_tvShortReviewCheck(data) {
            const session=root.appHandoff,window=root.Window.window
            const w=window.width,h=window.height
            const timer=control("companionApprovalTime"),size=timer.font.pixelSize
            function feedback(message,time) {
                focused("companionInstallCancel")
                fullyVisible("companionInstallCancel")
                verify(!timer.separate,"Show the approval next to Cancel without a separate reading step")
                fullyVisible("companionApprovalTime")
                verify(timer.text.includes(message),timer.text)
                verify(timer.text.includes(data.tag) && timer.text.includes(time),timer.text)
                compare(control("companionInstallCancel").Accessible.description,timer.text)
            }
            try {
                window.width=data.width
                window.height=data.height
                tryCompare(panel.parent,"width",data.width)
                tryCompare(panel.parent,"height",data.height)
                if (data.large) timer.font.pixelSize=18
                session.held=data.id
                session.deferReview=true
                session.approvalSeconds=42
                tv(data.area)
                if (panel.games) { panel.choose(panel.choices.indexOf(data.id)); keyClick(Qt.Key_Right) }
                keyClick(Qt.Key_Select)
                feedback("Checking","0:42")
                keyClick(Qt.Key_Down)
                session.approvalSeconds=40
                session.replyToHeld(true)
                feedback("Down","0:40")
                keyClick(Qt.Key_Down)
                focused("companionInstallConfirm")
                keyClick(Qt.Key_Up)
                feedback("Down","0:40")
                keyClick(Qt.Key_Select)
                focused("companionOpen")
                compare(session.installs,0)
                compare(session.launches,0)
            } finally { timer.font.pixelSize=size; window.width=w; window.height=h }
        }
        function test_tvConfirmCountdown_data() {
            return [{tag:"short",area:"music",id:"jellyfin",w:260,h:182},
                    {tag:"narrow",area:"games",id:"retroarch",w:202,h:178,withdraw:true},
                    {tag:"larger text",area:"films",id:"jellyfin",w:320,h:216,large:true}]
        }
        function test_tvConfirmCountdown(data) {
            const session=root.appHandoff,window=root.Window.window
            const w=window.width,h=window.height
            const timer=control("companionApprovalTime"),size=timer.font.pixelSize
            try {
                window.width=data.w
                window.height=data.h
                session.held=data.id
                session.approvalSeconds=42
                tv(data.area)
                if (panel.games) { panel.choose(4); keyClick(Qt.Key_Right) }
                keyClick(Qt.Key_Select)
                focused("companionInstallCancel")
                keyClick(Qt.Key_Down)
                focused("companionInstallConfirm")
                if (data.large) timer.font.pixelSize=28
                fullyVisible("companionInstallConfirm")
                fullyVisible("companionConfirmLabel")
                const label=control("companionConfirmLabel"),clock=control("companionConfirmTime")
                compare(label.text,"Install "+panel.labels[data.id])
                verify(!label.truncated && label.contentWidth<=label.width+1)
                fullyVisible("companionConfirmTime")
                verify(clock.text.includes("0:42"))
                session.approvalSeconds=9
                verify(clock.text.includes("0:09"))
                // Return to the full countdown without changing the selected action.
                window.height=360
                tryCompare(clock,"visible",false)
                fullyVisible("companionApprovalTime")
                window.height=data.h
                fullyVisible("companionConfirmTime")
                focused("companionInstallConfirm")
                if (data.withdraw) {
                    session.checkHeldOffer(true)
                    session.replyToHeld(false)
                } else {
                    session.approvalSeconds=0
                    session.status="approvalExpired"
                }
                focused("companionOpen")
                fullyVisible("companionOpen")
                compare(control("companionOpen").text,"Check again")
                verify(!clock.visible && !control("companionInstallConfirm").enabled)
                compare(session.installs,0)
                compare(session.launches,0)
            } finally {
                timer.font.pixelSize=size
                window.width=w
                window.height=h
            }
        }
        function test_tvCompactApproval_data() {
            return [{tag:"Jellyfin",id:"jellyfin",area:"music",w:320,h:240},
                    {tag:"Steam",id:"steam",area:"games",w:384,h:216}]
        }
        function test_tvCompactApproval(data) {
            const session=root.appHandoff
            const window=root.Window.window
            const w=window.width,h=window.height,colors=root.finishColors
            function visit(name) {
                focused(name)
                fullyVisible(name)
            }
            try {
                window.width=data.w
                window.height=data.h
                root.finishColors=Palette.surfaces(Palette.solar(12.5),0,0,0)
                tv(data.area)
                if (data.area==="games") {
                    for (let i=0;i<3;i++) keyClick(Qt.Key_Down)
                    keyClick(Qt.Key_Right)
                }
                session.status="missing"
                keyClick(Qt.Key_Down)
                visit("companionSetup")
                keyClick(Qt.Key_Select)
                visit("companionSetupIntro")
                keyClick(Qt.Key_Up)
                visit("companionBack")
                for (const name of ["companionSetupIntro","companionSetupCommand","companionSetupChoice"]) {
                    keyClick(Qt.Key_Down)
                    visit(name)
                    compare(control(name).color,root.finishColors.controlActiveInk)
                    keyClick(Qt.Key_Select)
                    focused(name)
                    compare(session.setupProbes,0)
                }
                // A reflow can make one paragraph taller than the viewport.
                // Read it in both directions before leaving the step.
                const step=control("companionSetupChoice"),view=panel.contentItem
                const top=()=>step.mapToItem(view,0,0).y
                window.height=Math.round(data.h-view.height+step.height*0.7)
                tryVerify(()=>view.height<step.height && Math.abs(top())<1)
                for (let i=0;i<5 && top()+step.height>view.height+1;i++) {
                    const previous=top()
                    keyClick(Qt.Key_Down)
                    focused("companionSetupChoice")
                    verify(top()<previous && top()+view.height>previous)
                }
                verify(top()+step.height<=view.height+1)
                keyClick(Qt.Key_Up)
                focused("companionSetupChoice")
                window.height=data.h
                fullyVisible("companionSetupChoice")
                keyClick(Qt.Key_Down)
                visit("companionCheckApproval")
                fullyVisible("companionSetupFinish")
                tryCompare(session,"waiting",true,500)
                keyClick(Qt.Key_Up)
                visit("companionSetupChoice")
                verify(!session.waiting)
                keyClick(Qt.Key_Back)
                visit("companionSetup")
                keyClick(Qt.Key_Select)
                visit("companionSetupIntro")
                root.active=false
                session.held=data.id
                root.active=true
                visit("companionCheckApproval")
                tryCompare(session,"waiting",true,500)
                session.replyToSetup()
                visit("companionOpen")
                keyClick(Qt.Key_Select)
                visit("companionInstallCancel")
                fullyVisible("companionApprovalTime")
                keyClick(Qt.Key_Up)
                visit("companionInstallDetails")
                verify(control("companionInstallDetails").text.includes(panel.labels[data.id]))
                keyClick(Qt.Key_Select)
                focused("companionInstallDetails")
                keyClick(Qt.Key_Down)
                visit("companionInstallCancel")
                keyClick(Qt.Key_Down)
                visit("companionInstallConfirm")
                fullyVisible("companionApprovalTime")
                keyClick(Qt.Key_Back)
                visit("companionOpen")
                compare(session.installs,0)
                compare(session.launches,0)
            } finally {
                window.width=w
                window.height=h
                root.finishColors=colors
            }
        }
        function test_tvInstall(data) {
            const session=root.appHandoff
            session.held=data.id
            tv(data.area)
            if (data.moves) {
                for (let i=0;i<data.moves;i++) keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Right)
            }
            focused("companionOpen")
            compare(control("companionOpen").text,"Install "+data.tag)
            verify(!control(data.id==="steam" ? "scanSteam" : "scanHeroic").visible)
            keyClick(Qt.Key_Select)
            focused("companionInstallCancel")
            verify(!control("companionOpen").enabled)
            keyClick(Qt.Key_Select)
            focused("companionOpen")
            compare(session.installs,0)
            keyClick(Qt.Key_Return)
            focused("companionInstallCancel")
            keyClick(Qt.Key_Down)
            focused("companionInstallConfirm")
            keyClick(Qt.Key_Return)
            compare(session.installs,1)
            compare(session.status,"installing")
            verify(!session.checkingHeld)
            session.replyToHeld(false)
            compare(session.status,"installing")
            verify(!control("companionInstallConfirm").enabled)
            verify(!control("companionOpen").enabled)
            verify(!control("companionOpen").visible)
            verify(panel.helper.includes("Back") && panel.helper.includes("continue"))
            if (data.moves) focused("companion_"+data.id)
            keyClick(Qt.Key_Select)
            compare(session.installs,1)
            compare(session.launches,0)
            compare(root.requests,0)
            session.finishInstall(true)
            focused("companionOpen")
            compare(control("companionOpen").text,"Open "+data.tag)
            compare(session.launches,0)
            keyClick(Qt.Key_Select)
            compare(root.launched,data.id)
            compare(session.launches,1)
        }
        function test_tvWithdrawnBeforeReview() {
            const session=root.appHandoff
            session.held="jellyfin"
            tv("films")
            session.ownerAvailable=false
            keyClick(Qt.Key_Select)
            compare(session.status,"approvalLost")
            verify(!panel.reviewingInstall && !panel.approved)
            focused("companionOpen")
            compare(control("companionOpen").text,"Check again")
            verify(control("companionSetup").visible)
            verify(!panel.approvalTime)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused("companionCheckApproval")
            tryCompare(session,"waiting",true,500)
            session.ownerAvailable=true
            session.replyToSetup()
            focused("companionOpen")
            verify(panel.approved && !panel.reviewingInstall)
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvDelayedApproval_data() { return test_tvInstall_data() }
        function test_tvDelayedApproval(data) {
            const session=root.appHandoff
            session.deferReview=true
            session.held=data.id
            tv(data.area)
            if (data.moves) { panel.choose(data.moves); keyClick(Qt.Key_Right) }
            keyClick(Qt.Key_Select)
            focused("companionInstallCancel")
            verify(session.checkingHeld)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(session.installs,0)
            focused("companionOpen")
            verify(!session.checkingHeld)
            session.replyToHeld(true)
            verify(!session.reviewReady && !panel.reviewingInstall)

            // A new visit still needs its own reply and fresh button presses.
            keyClick(Qt.Key_Select)
            verify(!control("companionInstallConfirm").enabled)
            panel.confirmInstall()
            compare(session.installs,0)
            keyClick(Qt.Key_Down)
            session.replyToHeld(true)
            focused("companionInstallCancel")
            verify(control("companionInstallConfirm").enabled)
            compare(session.installs,0)
            keyClick(Qt.Key_Down)
            focused("companionInstallConfirm")
            keyClick(Qt.Key_Select)
            compare(session.installs,1)
            session.finishInstall(true)
            focused("companionOpen")
            compare(session.launches,0)
        }
        function test_tvReviewLosesNavigation_data() {
            return [{tag:"Steam confirmation",id:"steam",area:"games"},
                    {tag:"Jellyfin waiting for owner",id:"jellyfin",area:"films",pending:true},
                    {tag:"Heroic refreshing",id:"heroic",area:"games",busy:true}]
        }
        function test_tvReviewLosesNavigation(data) {
            const session=root.appHandoff,nav=root.gardenNav
            try {
                session.held=data.id
                session.deferReview=!!data.pending
                tv(data.area)
                if (panel.games) { panel.choose(panel.choices.indexOf(data.id)); keyClick(Qt.Key_Right) }
                keyClick(Qt.Key_Select)
                focused("companionInstallCancel")
                if (!data.pending) {
                    keyClick(Qt.Key_Down)
                    focused("companionInstallConfirm")
                }
                // Home can lose authorization while the previous catalog is still visible.
                root.gardenNav={busy:!!data.busy,error:data.busy ? "" : "offline",destinations:nav.destinations}
                verify(!panel.canConfirm && !panel.reviewingInstall)
                verify(!control("companionInstallConfirm").enabled)
                compare(control("companionOpen").text,"Check again")
                verify(panel.helper.includes(panel.labels[data.id]))
                verify(!session.reviewReady && !session.checkingHeld)
                root.gardenNav=nav
                // Restoring access cannot revive the outstanding owner reply.
                session.replyToHeld(true)
                verify(!panel.reviewingInstall && !session.reviewReady)
                session.deferReview=false
                focused("companionOpen")
                keyClick(Qt.Key_Select)
                focused("companionInstallCancel")
                compare(session.installs,0)
                compare(session.launches,0)
                compare(session.heldProbes,2)
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                compare(session.installs,1)
                session.finishInstall(true)
            } finally { root.gardenNav=nav }
        }
        function test_tvDirectApprovalCatalog_data() {
            return [{tag:"replaced before review",before:true},
                    {tag:"removed while checking",pending:true},
                    {tag:"replaced on Install",confirm:true},
                    {tag:"unrelated change",same:true}]
        }
        function test_tvDirectApprovalCatalog(data) {
            const session=root.appHandoff,original=root.gardenNavPartners
            try {
                session.held="steam"
                session.deferReview=!!data.pending
                tv()
                panel.choose(3)
                keyClick(Qt.Key_Right)
                focused("companionOpen")
                if (!data.before) {
                    keyClick(Qt.Key_Select)
                    focused("companionInstallCancel")
                }
                if (data.confirm) {
                    keyClick(Qt.Key_Down)
                    focused("companionInstallConfirm")
                }
                const games=["gog","gogLibrary","heroic"]
                if (!data.pending) games.push(data.same ? "steam" : "retroarch")
                root.gardenNavPartners={games:games}
                wait(0)
                if (data.same) {
                    verify(panel.opened && panel.reviewingInstall)
                    focused("companionInstallCancel")
                } else {
                    tryCompare(panel,"visible",false,500)
                    verify(!panel.reviewingInstall && !session.checkingHeld)
                    session.replyToHeld(true)
                    tryCompare(sourceTile,"activeFocus",true)
                    compare(session.client,"")
                }
                compare(session.installs,0)
                compare(session.launches,0)
            } finally { root.gardenNavPartners=original }
        }
        function test_tvChangedDuringReview() {
            const session=root.appHandoff
            session.held="steam"
            session.approvalSeconds=42
            tv()
            panel.choose(3)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            focused("companionInstallConfirm")
            compare(session.heldProbes,1)
            verify(session.reviewReady)
            verify(control("companionInstallConfirm").activeFocus)
            verify(panel.approvalTime.includes("0:42"))
            tryCompare(session,"heldProbes",2,4000)
            // A fresh approval for the same app cannot replace this review.
            session.replyToHeld(false)
            focused("companionOpen")
            verify(!panel.reviewingInstall && !panel.approved)
            verify(panel.helper.includes("approval") && !panel.approvalTime)
            panel.confirmInstall()
            compare(session.installs,0)
            session.approvalSeconds=119
            keyClick(Qt.Key_Select)
            verify(panel.approved && !panel.reviewingInstall)
            verify(panel.approvalTime.includes("1:59"))
            keyClick(Qt.Key_Select)
            focused("companionInstallCancel")
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvReviewCovered_data() {
            return [{tag:"Jellyfin ready",area:"films",id:"jellyfin"},
                    {tag:"Steam pending",area:"games",id:"steam",pending:true},
                    {tag:"Jellyfin Back",area:"music",id:"jellyfin",back:true}]
        }
        function test_tvReviewCovered(data) {
            const session=root.appHandoff
            session.held=data.id
            session.deferReview=!!data.pending
            tv(data.area)
            if (panel.games) { panel.choose(3); keyClick(Qt.Key_Right) }
            keyClick(Qt.Key_Select)
            focused("companionInstallCancel")
            if (data.back) {
                keyClick(Qt.Key_Up)
                focused("companionBack")
            } else if (!data.pending) {
                keyClick(Qt.Key_Down)
                focused("companionInstallConfirm")
            }
            // An interruption inside Home leaves the window active.
            notice.open()
            try {
                tryCompare(notice,"activeFocus",true)
                verify(root.active && panel.opened && !panel.activeFocus)
                session.replyToHeld(true)
                verify(!panel.reviewingInstall && !session.reviewReady && !session.checkingHeld)
                panel.reviewInstall()
                verify(notice.activeFocus && !panel.reviewingInstall)
            } finally { notice.close() }
            tryCompare(panel,"activeFocus",true)
            const checks=session.heldProbes
            keyClick(Qt.Key_Select)
            compare(session.installs,0)
            if (data.back) {
                tryCompare(panel,"visible",false)
                return
            }
            focused("companionInstallCancel")
            compare(session.heldProbes,checks+1)
            if (data.pending) session.replyToHeld(true)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(session.installs,1)
            compare(session.launches,0)
            session.finishInstall(true)
        }
        function test_tvHeldCheckInterrupted() {
            const session=root.appHandoff
            session.deferReview=true
            session.held="jellyfin"
            tv("music")
            keyClick(Qt.Key_Select)
            verify(session.checkingHeld)
            root.active=false
            verify(!session.checkingHeld)
            session.replyToHeld(false)
            compare(session.status,"approved")
            root.active=true
            verify(session.checkingHeld && !panel.reviewingInstall)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            verify(!session.checkingHeld)
            tv()
            session.replyToHeld(false)
            compare(session.status,"ready")
            focused("companion_gog")
            compare(session.installs,0)
        }
        function test_tvInstallBackAndExpiry() {
            const session=root.appHandoff
            session.held="jellyfin"
            session.approvalSeconds=61
            tv("music")
            verify(panel.helper.includes("1:01"))
            for (const key of [Qt.Key_Back,Qt.Key_Escape]) {
                keyClick(Qt.Key_Select)
                keyClick(Qt.Key_Down)
                focused("companionInstallConfirm")
                keyClick(key)
                verify(panel.opened && !panel.reviewingInstall)
                focused("companionOpen")
            }
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            session.approvalSeconds=5
            // Native status and approvalSeconds share the same notifier.
            session.statusChanged()
            focused("companionInstallConfirm")
            verify(control("companionApprovalTime").text.includes("0:05"))
            session.approvalSeconds=0
            session.status="approvalExpired"
            verify(!session.checkingHeld)
            session.replyToHeld(false)
            focused("companionOpen")
            verify(!panel.reviewingInstall)
            verify(panel.helper.includes("expired"))
            compare(control("companionOpen").text,"Check again")
            verify(control("companionSetup").visible)
            panel.confirmInstall()
            compare(session.installs,0)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            compare(session.launches,0)
        }
        function test_tvInstallFocusAndSelection() {
            const session=root.appHandoff
            session.held="steam"
            tv()
            panel.choose(3)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            focused("companionInstallConfirm")
            root.active=false
            verify(!panel.reviewingInstall)
            root.active=true
            focused("companionOpen")
            keyClick(Qt.Key_Select)
            panel.choose(2)
            verify(!panel.reviewingInstall)
            panel.confirmInstall()
            panel.choose(3)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Select)
            focused("companionInstallCancel")
            panel.close()
            tryCompare(panel,"visible",false)
            compare(session.client,"")
            verify(!panel.reviewingInstall)
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvInstallDenied_data() {
            return [{tag:"Jellyfin",id:"jellyfin",area:"films"},
                    {tag:"Steam",id:"steam",area:"games"},
                    {tag:"Steam after leaving Games",id:"steam",area:"games",away:true}]
        }
        function test_tvInstallDenied(data) {
            const session=root.appHandoff
            session.held=data.id
            tv(data.area)
            if (panel.games) { panel.choose(3); keyClick(Qt.Key_Right) }
            keyClick(Qt.Key_Select)
            focused("companionInstallCancel")
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(session.installs,1)
            if (data.away) {
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
            }
            session.finishInstall(false,true)
            if (data.away) {
                tv()
                focused("companion_steam")
                keyClick(Qt.Key_Right)
            }
            verify(panel.helper.includes("declined") && panel.helper.includes(panel.labels[data.id]))
            focused("companionOpen")
            compare(control("companionOpen").text,"Check again")
            keyClick(Qt.Key_Down)
            focused("companionSetup")
            keyClick(Qt.Key_Select)
            focused("companionCheckApproval")
            tryCompare(session,"waiting",true,500)
            session.held=data.id
            session.replyToSetup()
            focused("companionOpen")
            keyClick(Qt.Key_Select)
            focused("companionInstallCancel")
            keyClick(Qt.Key_Select)
            compare(session.installs,1)
            compare(session.launches,0)
        }
        function test_tvInstallFailed() {
            const session=root.appHandoff
            session.held="jellyfin"
            tv("films")
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(session.installs,1)
            session.finishInstall(false)
            focused("companionOpen")
            compare(control("companionOpen").text,"Check again")
            verify(panel.helper.includes("owner"))
            keyClick(Qt.Key_Select)
            compare(session.installs,1)
            compare(session.launches,0)
            compare(session.status,"ready")
        }
        function test_tvShortInstallResult_data() {
            return [{tag:"Steam",area:"games",id:"steam"},
                    {tag:"Jellyfin",area:"films",id:"jellyfin"}]
        }
        function test_tvShortInstallResult(data) {
            const window=root.Window.window,session=root.appHandoff,w=window.width,h=window.height
            try {
                window.width=202
                window.height=160
                session.installingClient=data.id
                tv(data.area)
                if (panel.games) { panel.choose(3); keyClick(Qt.Key_Right) }
                focused("companionStatus")
                const step=control("companionStatus"),view=panel.contentItem
                const top=()=>step.mapToItem(view,0,0).y
                tryVerify(()=>top()>=-1 && top()<view.height)
                if (top()+step.height>view.height+1) keyClick(Qt.Key_Down)
                session.incompleteClient=data.id
                session.finishInstall(false)
                focused("companionStatus")
                verify(step.text.includes("verify") && step.text.includes(panel.labels[data.id]))
                tryVerify(()=>step.height>view.height && Math.abs(top())<1,500,"Start at the failure reason")
                keyClick(Qt.Key_Select)
                compare(session.status,"incomplete")
                keyClick(Qt.Key_Down)
                focused("companionStatus")
                view.revealFocus()
                verify(top()<0,"Keep the reader’s place on the next page")
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
                compare(session.installs,0)
                compare(session.launches,0)
            } finally { window.width=w; window.height=h }
        }
        function test_tvIncompleteInstall_data() {
            return test_tvInstall_data().concat([{tag:"Steam while browsing Films",area:"games",id:"steam",moves:3,away:true}])
        }
        function test_tvIncompleteInstall(data) {
            const session=root.appHandoff
            session.installingClient=data.id
            tv(data.area)
            if (data.moves) panel.choose(data.moves)
            if (data.away) {
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
                tv("films")
            }
            session.incompleteClient=data.id
            session.finishInstall(false)
            if (data.away) {
                compare(session.status,"ready")
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
                tv()
                focused("companion_steam")
                keyClick(Qt.Key_Right)
            }
            compare(control("companionOpen").text,"Check again")
            focused("companionOpen")
            verify(panel.helper.includes(panel.labels[data.id]) && panel.helper.includes("owner"))
            verify(panel.helper.includes("flatpak list --system --app"))
            verify(!control("companionSetup").visible)
            keyClick(Qt.Key_Down)
            focused("companionOpen")
            keyClick(Qt.Key_Select)
            compare(session.status,"incomplete")
            // Once the owner repairs the deployment, require a separate Open.
            session.incompleteClient=""
            keyClick(Qt.Key_Select)
            compare(session.status,"ready")
            compare(session.installs,0)
            compare(session.launches,0)
            compare(session.setupProbes,0)
            compare(control("companionOpen").text,"Open "+panel.labels[data.id])
            keyClick(Qt.Key_Select)
            compare(root.launched,data.id)
        }
        function test_tvDeploymentAtConfirm_data() {
            return [{tag:"Jellyfin appeared",area:"films",id:"jellyfin"},
                    {tag:"Steam appeared",area:"games",id:"steam"},
                    {tag:"Jellyfin damaged",area:"music",id:"jellyfin",damaged:true},
                    {tag:"Steam damaged",area:"games",id:"steam",damaged:true}]
        }
        function test_tvDeploymentAtConfirm(data) {
            const session=root.appHandoff
            session.held=data.id
            tv(data.area)
            if (panel.games) { panel.choose(3); keyClick(Qt.Key_Right) }
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            focused("companionInstallConfirm")
            // The owner installs independently while the TV displays Install.
            if (data.damaged) session.incompleteClient=data.id
            else session.manualDeployment=data.id
            keyClick(Qt.Key_Select)
            compare(session.status,data.damaged ? "incomplete" : "ready")
            verify(!panel.reviewingInstall)
            switchWindows()
            keyClick(Qt.Key_Select)
            compare(session.installs,0)
            compare(session.launches,0)
            focused("companionStatus")
            fullyVisible("companionStatus")
            keyClick(Qt.Key_Down)
            focused("companionOpen")
            compare(control("companionOpen").text,data.damaged ? "Check again" : "Open "+panel.labels[data.id])
            if (!data.damaged) {
                keyClick(Qt.Key_Select)
                compare(root.launched,data.id)
                compare(session.launches,1)
            }
        }
        function test_tvExpiryAtClick_data() {
            return [{tag:"Steam checking",id:"steam",area:"games",waiting:true},
                    {tag:"Jellyfin checking",id:"jellyfin",area:"films",waiting:true},
                    {tag:"Steam late deployment",id:"steam",area:"games",late:true},
                    {tag:"Jellyfin late deployment during confirmation",id:"jellyfin",area:"music",late:true,confirm:true},
                    {tag:"Jellyfin damaged",id:"jellyfin",area:"films",damaged:true},
                    {tag:"Steam installed behind a dialog",id:"steam",area:"games",late:true,covered:true},
                    {tag:"Steam replacement offer",id:"steam",area:"games",confirm:true,replaced:true}]
        }
        function test_tvExpiryAtClick(data) {
            const session=root.appHandoff
            session.held=data.id
            tv(data.area)
            if (panel.games) { panel.choose(3); keyClick(Qt.Key_Right) }
            focused("companionOpen")
            if (data.confirm) {
                keyClick(Qt.Key_Select)
                keyClick(Qt.Key_Down)
                focused("companionInstallConfirm")
            }
            // Owner approval can expire between drawing Install and the native recheck.
            session.offer.valid=false
            session.offer.pending=true
            if (data.damaged) session.incompleteClient=data.id
            verify(panel.approved)
            keyClick(Qt.Key_Select)
            verify(!panel.reviewingInstall)
            if (data.waiting) {
                compare(session.status,"checking")
                keyClick(Qt.Key_Up)
                focused("companionBack")
                session.status="missing"
                focused("companionBack")
            } else if (data.replaced) {
                compare(session.status,"checking")
                session.offer.valid=true
                session.status="approved"
                focused("companionOpen")
                keyClick(Qt.Key_Select)
                focused("companionInstallCancel")
                compare(session.heldProbes,2)
            } else {
                if (data.late) {
                    compare(session.status,"checking")
                    if (data.covered) replyUnderDialog(()=>{ session.status="ready" })
                    else session.status="ready"
                }
                wait(0)
                compare(session.status,data.damaged ? "incomplete" : "ready")
                keyClick(Qt.Key_Select)
                compare(session.launches,0)
                focused("companionStatus")
                keyClick(Qt.Key_Down)
                focused("companionOpen")
            }
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvInstallRevalidate() {
            const session=root.appHandoff
            session.held="jellyfin"
            tv("music")
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            focused("companionInstallConfirm")
            // Expiry can race the click before the next native notification.
            session.offer.valid=false
            keyClick(Qt.Key_Select)
            verify(!panel.reviewingInstall)
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvExpiredSetupInterrupted_data() { return test_tvOwnerSetup_data() }
        function test_tvExpiredSetupInterrupted(data) {
            const session=root.appHandoff
            session.held=data.id
            tv(data.area)
            if (panel.games) { panel.choose(data.moves); keyClick(Qt.Key_Right) }
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            focused("companionInstallConfirm")
            session.approvalSeconds=0
            session.status="approvalExpired"
            focused("companionOpen")
            keyClick(Qt.Key_Down)
            focused("companionSetup")
            switchWindows()
            focused("companionSetup")
            fullyVisible("companionSetup")
            keyClick(Qt.Key_Select)
            focused("companionCheckApproval")
            compare(session.status,"approvalExpired")
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvShortRetryNotice_data() {
            return [{tag:"Steam approval expired",moves:3,result:"approvalExpired"},
                    {tag:"Jellyfin installation declined",result:"installDenied"},
                    {tag:"Heroic library changed",moves:2,result:"changed"}]
        }
        function test_tvShortRetryNotice(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height,separate=data.result==="changed"
            try {
                window.width=separate ? 202 : 320
                window.height=216
                tryCompare(panel.parent,"width",window.width)
                tryCompare(panel.parent,"height",window.height)
                if (data.result==="approvalExpired") session.held="steam"
                if (data.result==="installDenied") {
                    session.installingClient="jellyfin"
                    session.finishInstall(false,true)
                }
                tv(data.moves ? "games" : "films")
                if (data.moves) { panel.choose(data.moves); keyClick(Qt.Key_Right) }
                if (separate) {
                    root.installed=[{id:"1",title:"Oak",installed:true}]
                    keyClick(Qt.Key_Down)
                    keyClick(Qt.Key_Select)
                    focused("tvGames")
                    session.deferLaunch=true
                    keyClick(Qt.Key_Select)
                    compare(session.status,"starting")
                    session.status="changed"
                } else if (data.result==="approvalExpired") session.status="approvalExpired"
                focused("companionOpen")
                fullyVisible("companionOpen")
                const action=control("companionOpen"),message=control("companionStatus")
                const view=panel.contentItem
                // Fit both items for setup retries. Force a reading stop
                // for a changed library, independent of font metrics.
                const target=Math.ceil(message.height+action.parent.spacing+action.height+(separate ? -8 : 8))
                // The previous client may still be laying out. Size against
                // the available space independent of its transient content.
                window.height+=target-panel.viewportLimit
                tryCompare(view,"height",target)
                if (!separate) {
                    keyClick(Qt.Key_Down)
                    focused("companionSetup")
                    fullyVisible("companionSetup")
                }
                keyClick(Qt.Key_Up)
                focused(separate ? "companionStatus" : "companionOpen")
                fullyVisible("companionStatus")
                if (separate) {
                    keyClick(Qt.Key_Select)
                    compare(root.requests,1)
                    keyClick(Qt.Key_Down)
                }
                focused("companionOpen")
                fullyVisible("companionOpen")
                compare(session.status,data.result)
                compare(session.installs,0)
                compare(session.launches,0)
            } finally { window.width=w; window.height=h }
        }
        function test_tvExpiredRecheckBack_data() {
            return [{tag:"Games",area:"games"},{tag:"Films",area:"films"},{tag:"Music",area:"music"}]
        }
        function test_tvExpiredRecheckBack(data) {
            const session=root.appHandoff
            session.held=data.area==="games" ? "steam" : "jellyfin"
            tv(data.area)
            if (panel.games) { panel.choose(3); keyClick(Qt.Key_Right) }
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            focused("companionInstallConfirm")
            session.approvalSeconds=0
            session.status="approvalExpired"
            focused("companionOpen")
            session.offer.pending=true
            keyClick(Qt.Key_Select)
            compare(session.status,"checking")
            keyClick(Qt.Key_Select)
            verify(panel.opened && !panel.reviewingInstall)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false,500)
            compare(session.client,"")
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvWaitBack_data() {
            return [
                {tag:"owner check",waiting:"checking"},
                {tag:"installation",waiting:"installing"},
                {tag:"resume",waiting:"running"}
            ]
        }
        function test_tvWaitBack(data) {
            const session=root.appHandoff
            if (data.waiting==="checking") { session.held="jellyfin"; session.offer.pending=true }
            if (data.waiting==="installing") session.installingClient="jellyfin"
            if (data.waiting==="running") session.runningClient="jellyfin"
            tv("films")
            compare(session.status,data.waiting)
            keyClick(Qt.Key_Select)
            verify(panel.opened && !panel.reviewingInstall)
            keyClick(Qt.Key_Up)
            const backButton=control("companionBack")
            tryCompare(backButton,"activeFocus",true,500)
            if (data.waiting==="checking") session.status="approved"
            if (data.waiting==="installing") session.finishInstall(true)
            if (data.waiting==="running") session.canResume=true
            wait(0)
            verify(backButton.activeFocus)
            keyClick(Qt.Key_Down)
            focused(data.waiting==="running" ? "companionResume" : "companionOpen")
            keyClick(Qt.Key_Up)
            focused("companionBack")
            keyClick(Qt.Key_Select)
            tryCompare(panel,"visible",false)
            compare(session.installs,0)
            compare(session.launches,0)
            compare(session.resumptions,0)
        }
        function test_tvShortClientCheck_data() {
            return [{tag:"Films on entry",area:"films",initial:true},
                    {tag:"Music recheck",area:"music"},
                    {tag:"Films owner guide",area:"films",guide:true},
                    {tag:"Steam retry",area:"games",id:"steam"},
                    {tag:"Heroic guide",area:"games",id:"heroic",guide:true},
                    {tag:"RetroArch Back",area:"games",id:"retroarch",back:true}]
        }
        function test_tvShortClientCheck(data) {
            const session=root.appHandoff,window=root.Window.window
            const w=window.width,h=window.height
            try {
                window.width=224
                window.height=160
                session.held=data.id || "jellyfin"
                session.offer={valid:true,pending:true,missing:!data.initial}
                tv(data.area)
                if (panel.games) { panel.choose(panel.choices.indexOf(data.id)); keyClick(Qt.Key_Right) }
                if (!data.initial) {
                    if (data.guide) {
                        keyClick(Qt.Key_Down)
                        keyClick(Qt.Key_Select)
                        focused("companionSetupIntro")
                        const check=control("companionCheckApproval")
                        for (let i=0;i<16 && !check.activeFocus;i++) keyClick(Qt.Key_Down)
                        focused("companionCheckApproval")
                    }
                    session.offer.missing=false
                    keyClick(Qt.Key_Select)
                }
                compare(session.status,"checking")
                fullyVisible("companionStatus")
                const message=control("companionStatus")
                verify(message.text.includes(panel.labels[session.held]) && message.text.includes("Press Up"))
                if (!panel.games) {
                    keyClick(Qt.Key_Up)
                    focused("companionBack")
                    keyClick(Qt.Key_Down)
                    fullyVisible("companionStatus")
                    verify(message.text.includes("Press Up"))
                }
                keyClick(Qt.Key_Select)
                verify(panel.opened && !panel.reviewingInstall)
                if (data.back) keyClick(Qt.Key_Up)
                session.status=data.guide ? "missing" : "approved"
                focused(data.back ? "companionBack" : data.guide ? "companionCheckApproval" : "companionOpen")
                compare(session.launches,0)
                compare(session.installs,0)
                verify(!panel.reviewingInstall)
            } finally { window.width=w; window.height=h }
        }
        function test_tvLauncherCheck_data() {
            return [{tag:"Right then Up before deployment",id:"steam",key:Qt.Key_Right,up:true,result:"ready"},
                    {tag:"Down then Back",id:"retroarch",key:Qt.Key_Down,back:Qt.Key_Back},
                    {tag:"Right then Escape",id:"heroic",key:Qt.Key_Right,back:Qt.Key_Escape},
                    {tag:"Down before approval",id:"retroarch",key:Qt.Key_Down,result:"approved"},
                    {tag:"Right before owner setup",id:"heroic",key:Qt.Key_Right,result:"missing"},
                    {tag:"Select before deployment",id:"steam",key:Qt.Key_Return,result:"ready"},
                    {tag:"Right then Left",id:"heroic",key:Qt.Key_Right,left:true}]
        }
        function test_tvLauncherCheck(data) {
            const session=root.appHandoff,window=root.Window.window
            const w=window.width,h=window.height
            try {
                window.width=260
                window.height=182
                session.held=data.id
                session.offer.pending=true
                tv()
                for (let i=0;i<panel.choices.indexOf(data.id);i++) keyClick(Qt.Key_Down)
                focused("companion_"+data.id)
                compare(session.status,"checking")
                keyClick(data.key)
                const status=control("companionStatus")
                verify(status.activeFocus)
                fullyVisible("companionStatus")
                verify(status.text.includes(panel.labels[data.id]))
                keyClick(Qt.Key_Select)
                compare(session.status,"checking")
                if (data.back) keyClick(data.back)
                else if (data.left) {
                    keyClick(Qt.Key_Left)
                    focused("companion_"+data.id)
                    keyClick(Qt.Key_Back)
                } else {
                    if (data.up) keyClick(Qt.Key_Up)
                    session.status=data.result
                    wait(0)
                    keyClick(Qt.Key_Select)
                    compare(session.launches,0)
                    verify(!panel.reviewingInstall)
                    if (!data.up) {
                        focused("companionStatus")
                        keyClick(Qt.Key_Down)
                        focused("companionOpen")
                        if (data.result==="approved") {
                            keyClick(Qt.Key_Select)
                            focused("companionInstallCancel")
                            keyClick(Qt.Key_Back)
                        } else if (data.result==="missing") {
                            keyClick(Qt.Key_Down)
                            focused("companionSetup")
                            compare(session.setupProbes,0)
                        }
                        keyClick(Qt.Key_Back)
                    }
                }
                tryCompare(panel,"visible",false,500)
                tryCompare(sourceTile,"activeFocus",true)
                compare(session.client,"")
                compare(session.launches,0)
                compare(session.installs,0)
            } finally { window.width=w; window.height=h }
        }
        function test_tvInstallAsyncCheck() {
            const session=root.appHandoff
            session.held="jellyfin"
            session.offer.pending=true
            tv("music")
            compare(session.status,"checking")
            keyClick(Qt.Key_Select)
            verify(panel.opened && !panel.reviewingInstall)
            session.status="approved"
            focused("companionOpen")
            keyClick(Qt.Key_Select)
            focused("companionInstallCancel")
            keyClick(Qt.Key_Back)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            compare(session.client,"")
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvInstallDismiss() {
            const session=root.appHandoff
            session.held="retroarch"
            tv()
            panel.choose(4)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(session.status,"installing")
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            compare(session.client,"")
            compare(session.installs,1)
            compare(session.launches,0)
            tryCompare(sourceTile,"activeFocus",true)
            tv()
            compare(panel.client,"retroarch")
            focused("companion_retroarch")
            verify(panel.helper.includes("RetroArch"))
            verify(panel.installing && !control("companionOpen").visible)
            session.finishInstall(true)
            focused("companionOpen")
            compare(control("companionOpen").text,"Open RetroArch")
            compare(session.installs,1)
            compare(session.launches,0)
        }
        function test_tvShortInstall_data() {
            return [{tag:"Steam",id:"steam",moves:3,success:true},
                    {tag:"RetroArch",id:"retroarch",moves:4,success:false},
                    {tag:"Steam on a short wide screen",id:"steam",moves:3,success:true,wide:true},
                    {tag:"RetroArch on a short wide screen",id:"retroarch",moves:4,success:false,wide:true}]
        }
        function test_tvShortInstall(data) {
            const window=root.Window.window, session=root.appHandoff
            const w=window.width,h=window.height,row="companion_"+data.id
            const name=data.id==="steam" ? "Steam" : "RetroArch"
            try {
                window.width=data.wide ? 720 : 320
                window.height=data.wide ? 170 : 240
                session.installingClient=data.id
                tv()
                for (let i=0;i<data.moves;i++) keyClick(Qt.Key_Down)
                focused(row)
                tryCompare(control(row),"text",name+" · Installing")
                verify(!control(row).contentItem.truncated)
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
                tv()
                focused(row)
                fullyVisible(row)
                keyClick(Qt.Key_Right)
                focused("companionStatus")
                fullyVisible("companionStatus")
                verify(control("companionStatus").text.includes(name))
                keyClick(Qt.Key_Left)
                focused(row)
                fullyVisible(row)
                keyClick(Qt.Key_Select)
                focused("companionStatus")
                fullyVisible("companionStatus")
                session.finishInstall(data.success)
                wait(0)
                keyClick(Qt.Key_Select)
                focused("companionStatus")
                keyClick(Qt.Key_Down)
                focused("companionOpen")
                fullyVisible("companionOpen")
                compare(control("companionOpen").text,data.success ? "Open "+name : "Check again")
                compare(session.installs,0)
                compare(session.launches,0)
            } finally { window.width=w; window.height=h }
        }
        function test_tvLeaveInstallProgress_data() {
            return [{tag:"installed",success:true},
                    {tag:"installed just before Left",success:true,early:true},
                    {tag:"installed while away",success:true,away:true},
                    {tag:"installation failed",success:false},
                    {tag:"installation failed while away",success:false,away:true}]
        }
        function test_tvLeaveInstallProgress(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            try {
                window.width=320
                window.height=240
                session.held="steam"
                tv()
                panel.choose(3)
                keyClick(Qt.Key_Right)
                keyClick(Qt.Key_Select)
                focused("companionInstallCancel")
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                focused("companion_steam")
                keyClick(Qt.Key_Right)
                focused("companionStatus")
                if (data.early) session.finishInstall(data.success)
                keyClick(Qt.Key_Left)
                if (data.away) root.active=false
                if (!data.early) session.finishInstall(data.success)
                root.active=true
                wait(0)
                // OK on a launcher chooses the action. It must not run it.
                keyClick(Qt.Key_Select)
                compare(session.launches,0)
                compare(session.installs,1)
                compare(session.status,data.success ? "ready" : "installFailed")
                focused("companionOpen")
                fullyVisible("companionOpen")
                compare(control("companionOpen").text,data.success ? "Open Steam" : "Check again")
            } finally { window.width=w; window.height=h }
        }
        function test_tvFirstLaunchHelp_data() {
            return test_tvInstall_data().concat([
                {tag:"Steam after quit",id:"steam",area:"games",moves:3,returned:true},
                {tag:"RetroArch after quit",id:"retroarch",area:"games",moves:4,returned:true},
                {tag:"Jellyfin after quit",id:"jellyfin",area:"music",moves:0,returned:true}
            ])
        }
        function test_tvFirstLaunchHelp(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            try {
                window.width=224
                window.height=160
                session.installingClient=data.id
                tv(data.area)
                for (let i=0;i<data.moves;i++) keyClick(Qt.Key_Down)
                const message=control("companionStatus"),instructions=control("companionInstructions")
                const view=panel.contentItem
                session.finishInstall(true)
                for (let i=0;i<8 && message.activeFocus;i++) keyClick(Qt.Key_Down)
                focused("companionOpen")
                if (data.returned) {
                    // Quit the newly installed app to reread how to use it.
                    keyClick(Qt.Key_Return)
                    compare(session.runningClient,data.id)
                    root.active=false
                    session.exitClient()
                    root.active=true
                    focused("companionOpen")
                }
                // Fit the return shortcut beside Open for two clients. The
                // other two need a separate reading stop for both paragraphs.
                const clipped=data.id==="retroarch" || data.id==="jellyfin"
                const target=Math.round(message.height+(clipped ? 32 : 64))
                window.height+=target-view.height
                tryCompare(view,"height",target)
                fullyVisible("companionOpen")
                keyClick(Qt.Key_Up)
                if (clipped) {
                    focused("companionStatus")
                    if (data.returned) verify(message.text.includes("closed"))
                    else verify(message.text.includes("Guide") && message.text.includes("quit"))
                    keyClick(Qt.Key_Select)
                    for (let i=0;i<8 && message.activeFocus;i++) keyClick(Qt.Key_Up)
                }
                focused("companionInstructions")
                compare(instructions.text,panel.descriptions[data.id])
                root.active=false
                root.active=true
                keyClick(Qt.Key_Select)
                focused("companionInstructions")
                for (let i=0;i<12 && (message.activeFocus || instructions.activeFocus);i++) keyClick(Qt.Key_Down)
                focused("companionOpen")
                fullyVisible("companionOpen")
                if (!clipped) fullyVisible("companionStatus")
                compare(session.launches,data.returned ? 1 : 0)
                compare(session.installs,0)
                keyClick(Qt.Key_Up)
                keyClick(Qt.Key_Left)
                focused(panel.games ? "companion_"+data.id : "companionBack")
            } finally { window.width=w; window.height=h }
        }
        function test_tvShortMediaStatus() {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            try {
                window.width=260
                window.height=182
                session.installingClient="jellyfin"
                tv("films")
                focused("companionStatus")
                fullyVisible("companionStatus")
                root.active=false
                root.active=true
                focused("companionStatus")
                fullyVisible("companionStatus")
                keyClick(Qt.Key_Up)
                focused("companionBack")
                keyClick(Qt.Key_Down)
                focused("companionStatus")
                session.finishInstall(false)
                keyClick(Qt.Key_Down)
                focused("companionOpen")
                fullyVisible("companionOpen")
                compare(control("companionOpen").text,"Check again")
                session.held="jellyfin"
                keyClick(Qt.Key_Select)
                focused("companionOpen")
                verify(panel.approved)
                // Fit the entire deadline but not the action too, regardless
                // of the platform's text metrics.
                const target=Math.round(control("companionStatus").height+32)
                window.height+=target-panel.contentItem.height
                tryCompare(panel.contentItem,"height",target)
                keyClick(Qt.Key_Up)
                focused("companionStatus")
                fullyVisible("companionStatus")
                verify(control("companionStatus").text.includes("3:00"))
                keyClick(Qt.Key_Select)
                verify(!panel.reviewingInstall)
                keyClick(Qt.Key_Down)
                focused("companionOpen")
                keyClick(Qt.Key_Select)
                focused("companionInstallCancel")
                keyClick(Qt.Key_Back)
                compare(session.installs,0)
                compare(session.launches,0)
            } finally { window.width=w; window.height=h }
        }
        function test_tvResumeInstructions_data() {
            return [{tag:"return to Resume"}, {tag:"Resume briefly withdrawn",lost:true},
                    {tag:"exit while reading",exit:true}]
        }
        function test_tvResumeInstructions(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            try {
                window.width=224
                window.height=160
                tv("films")
                keyClick(Qt.Key_Select)
                session.canResume=true
                focused("companionResume")
                const status=control("companionRunningStatus")
                verify(status.text.includes("Quit Jellyfin"))
                // Allow the instructions to fit alone, whatever the font metrics.
                const target=Math.ceil(status.height)+24
                window.height+=target-panel.contentItem.height
                tryCompare(panel.contentItem,"height",target)
                fullyVisible("companionResume")
                tryVerify(()=>status.mapToItem(panel.contentItem,0,0).y<0)
                keyClick(Qt.Key_Up)
                focused("companionRunningStatus")
                fullyVisible("companionRunningStatus")
                root.active=false
                if (data.exit) session.exitClient()
                root.active=true
                if (data.lost) {
                    session.canResume=false
                    wait(0)
                    session.canResume=true
                }
                keyClick(Qt.Key_Select)
                compare(session.resumptions,0)
                compare(session.launches,1)
                if (data.exit) {
                    tryCompare(panel,"visible",false)
                    return
                }
                focused("companionRunningStatus")
                keyClick(Qt.Key_Up)
                focused("companionBack")
                keyClick(Qt.Key_Down)
                focused("companionRunningStatus")
                keyClick(Qt.Key_Down)
                focused("companionResume")
                fullyVisible("companionResume")
            } finally { window.width=w; window.height=h }
        }
        function test_tvIdentifyPlayer_data() {
            const cases=[]
            for (const client of test_tvInstall_data())
                cases.push({tag:client.tag+" with Guide",client},
                           {tag:client.tag+" without Guide",client,warning:true},
                           {tag:client.tag+" loses Guide",client,warning:true,lost:true},
                           {tag:client.tag+" loses Guide under a dialog",client,warning:true,lost:true,covered:true})
            return cases
        }
        function test_tvIdentifyPlayer(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            try {
                window.width=202
                window.height=160
                tryCompare(panel.parent,"width",202)
                tryCompare(panel.parent,"height",160)
                session.runningClient=data.client.id
                const warning="Guide is unavailable. Quit the app to return to Home."
                session.guideAvailable=!data.warning || !!data.lost
                if (data.warning && !data.lost) session.resumeProblem=warning
                session.canResume=!data.warning
                // Browse a different shelf while a game or movie is still open.
                tv(data.client.area==="games" ? "music" : "games")
                if (data.lost) {
                    keyClick(Qt.Key_Up)
                    focused("companionBack")
                    keyClick(Qt.Key_Down)
                    focused("companionRunningStatus")
                    const loseGuide=()=>{
                        session.guideAvailable=false
                        session.resumeProblem=warning
                    }
                    if (data.covered) replyUnderDialog(loseGuide)
                    else loseGuide()
                }
                const name=data.warning ? "resumeProblem" : "companionResume"
                focused(name)
                fullyVisible(name)
                const target=control(name)
                if (data.warning) {
                    verify(target.text.includes(data.client.tag) && target.text.includes(warning),target.text)
                    keyClick(Qt.Key_Select)
                    compare(session.resumptions,0)
                } else {
                    compare(target.text,"Resume "+data.client.tag)
                    verify(!target.contentItem.truncated && target.contentItem.contentWidth<=target.contentItem.width+1,
                        "Show the whole app name on the focused Resume button")
                    keyClick(Qt.Key_Select)
                    compare(session.resumptions,1)
                }
                compare(session.launches,0)
                compare(session.runningClient,data.client.id)
            } finally { window.width=w; window.height=h }
        }
        function test_tvShortResume() {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            try {
                window.width=224
                window.height=160
                session.runningClient="steam"
                session.resumeProblem="Guide is unavailable. Quit the app to return to Home."
                tv("music")
                fullyVisible("resumeProblem")
                session.resumeProblem="Couldn’t switch windows. Try again or quit the app to return."
                session.canResume=true
                focused("companionResume")
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
                tv("music")
                focused("companionResume")
                fullyVisible("companionResume")
                keyClick(Qt.Key_Up)
                focused("resumeProblem")
                fullyVisible("resumeProblem")
                keyClick(Qt.Key_Select)
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
                compare(session.runningClient,"steam")
                compare(session.resumptions,0)
                compare(session.launches,0)
            } finally { window.width=w; window.height=h }
        }
        function test_tvMediaEntryInterrupted_data() {
            return [{tag:"Films initial check",area:"films"},
                    {tag:"Music initial check",area:"music",away:true},
                    {tag:"Films initial check after entry",area:"films",enter:true,late:true},
                    {tag:"Films check during entry",area:"films",enter:true},
                    {tag:"Music installation during entry",area:"music",enter:true,install:true},
                    {tag:"Films installation during switch",area:"films",enter:true,install:true,away:true}]
        }
        function test_tvMediaEntryInterrupted(data) {
            const session=root.appHandoff
            try {
                if (data.install) session.installingClient="jellyfin"
                else { session.held="jellyfin"; session.offer.pending=true }
                root.television=true
                root.systemStill=!data.enter
                sourceTile.forceActiveFocus()
                panel.present(data.area,sourceTile)
                if (data.enter) verify(panel.visible && !panel.opened)
                else tryCompare(panel,"opened",true)
                compare(session.status,data.install ? "installing" : "checking")
                if (data.away) root.active=false
                else {
                    notice.open()
                    tryCompare(notice,"activeFocus",true)
                }
                if (data.late) tryCompare(panel,"opened",true)
                if (data.install) session.finishInstall(true)
                else session.status="ready"
                tryCompare(panel,"opened",true)
                wait(0)
                if (data.away) root.active=true
                else {
                    verify(notice.activeFocus)
                    notice.close()
                    tryCompare(panel,"activeFocus",true)
                }
                wait(0)
                keyClick(Qt.Key_Select)
                compare(session.launches,0)
                compare(session.installs,0)
                focused("companionStatus")
                fullyVisible("companionStatus")
                keyClick(Qt.Key_Down)
                focused("companionOpen")
                keyClick(Qt.Key_Select)
                compare(root.launched,"jellyfin")
            } finally { notice.close(); root.systemStill=true }
        }
        function test_tvRecheckInterrupted_data() {
            return [{tag:"Steam while away",area:"games",id:"steam"},
                    {tag:"Steam under dialog",area:"games",id:"steam",dialog:true},
                    {tag:"Jellyfin while away",area:"films",id:"jellyfin"},
                    {tag:"Jellyfin under dialog",area:"films",id:"jellyfin",dialog:true},
                    {tag:"Heroic still waiting",area:"games",id:"heroic",waiting:true},
                    {tag:"Music moved to Back",area:"music",id:"jellyfin",back:true}]
        }
        function test_tvRecheckInterrupted(data) {
            const session=root.appHandoff
            tv(data.area)
            if (panel.games) { panel.choose(panel.choices.indexOf(data.id)); keyClick(Qt.Key_Right) }
            session.status="installFailed"
            focused("companionOpen")
            compare(control("companionOpen").text,"Check again")
            session.held=data.id
            session.offer.pending=true
            keyClick(Qt.Key_Select)
            compare(session.status,"checking")
            // An owner's manual installation can finish during the STATUS probe.
            if (data.back) keyClick(Qt.Key_Up)
            if (data.waiting) session.status="ready"
            else if (data.dialog) replyUnderDialog(()=>{ session.status="ready" })
            else {
                root.active=false
                session.status="ready"
                wait(0)
                root.active=true
            }
            wait(0)
            if (data.back) {
                focused("companionBack")
                keyClick(Qt.Key_Select)
                tryCompare(panel,"visible",false)
                compare(session.launches,0)
                return
            }
            if (!data.waiting) {
                keyClick(Qt.Key_Select)
                compare(session.launches,0)
                compare(session.installs,0)
                focused("companionStatus")
                keyClick(Qt.Key_Down)
            }
            focused("companionOpen")
            keyClick(Qt.Key_Select)
            compare(root.launched,data.id)
        }
        function test_tvManualDeployment_data() {
            return [{tag:"Steam without listener",area:"games",id:"steam"},
                    {tag:"Jellyfin explicit",area:"films",id:"jellyfin",manual:true},
                    {tag:"late reply",area:"music",id:"jellyfin",late:true},
                    {tag:"back on launcher",area:"games",id:"steam",late:true,browse:"ready"},
                    {tag:"back on launcher while away",area:"games",id:"steam",late:true,browse:"incomplete",away:true},
                    {tag:"removed before return",area:"films",id:"jellyfin",removed:true},
                    {tag:"removed after detection",area:"games",id:"steam",replaced:true}]
        }
        function test_tvManualDeployment(data) {
            const session=root.appHandoff,original=root.gardenNavPartners
            try {
                tv(data.area)
                if (panel.games) { panel.choose(3); keyClick(Qt.Key_Right) }
                session.status="missing"
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                focused("companionCheckApproval")
                tryCompare(session,"waiting",true,500)
                if (data.manual) keyClick(Qt.Key_Select)
                else if (data.late) {
                    session.held=data.id
                    session.offer.pending=true
                    keyClick(Qt.Key_Select)
                    compare(session.status,"checking")
                    if (data.browse) {
                        keyClick(Qt.Key_Up)
                        focused("companionBack")
                        keyClick(Qt.Key_Down)
                        focused("companion_steam")
                        if (data.away) root.active=false
                        session.status=data.browse
                        root.active=true
                        wait(0)
                        // Down and OK should show RetroArch details even if
                        // Steam became available while browsing.
                        keyClick(Qt.Key_Down)
                        keyClick(Qt.Key_Select)
                        compare(session.launches,0)
                        compare(session.installs,0)
                        compare(panel.client,"retroarch")
                        focused("companionOpen")
                        return
                    }
                    session.status="ready"
                } else {
                    root.active=false
                    session.manualDeployment=data.id
                    if (data.removed) root.gardenNavPartners={films:[]}
                    root.active=true
                }
                if (!data.removed) {
                    focused("companionStatus")
                    verify(!session.waiting && !panel.showingSetup)
                    verify(control("companionStatus").text.includes(panel.labels[data.id]))
                    keyClick(Qt.Key_Select)
                    compare(session.launches,0)
                    if (data.replaced) root.gardenNavPartners={games:["gog","gogLibrary","heroic","retroarch"]}
                }
                compare(session.installs,0)
                if (data.removed || data.replaced) {
                    tryCompare(panel,"visible",false)
                    verify(!control("companionOpen").enabled)
                    compare(session.launches,0)
                } else {
                    keyClick(Qt.Key_Down)
                    focused("companionOpen")
                    keyClick(Qt.Key_Select)
                    compare(root.launched,data.id)
                }
            } finally { root.gardenNavPartners=original }
        }
        function test_tvReadStatusAway_data() {
            return [
                {tag:"Steam installed",area:"games",result:"ready"},
                {tag:"Steam failed",area:"games",result:"installFailed"},
                {tag:"Jellyfin installed",area:"films",result:"ready"},
                {tag:"Jellyfin failed",area:"music",result:"installFailed"},
                {tag:"offer expired",area:"films",offer:true,result:"approvalExpired"},
                {tag:"offer remains",area:"music",offer:true,result:"approved"}
            ]
        }
        function test_tvReadStatusAway(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            try {
                window.width=260
                window.height=182
                if (data.offer) session.held="jellyfin"
                else session.installingClient=data.area==="games" ? "steam" : "jellyfin"
                tv(data.area)
                const message=control("companionStatus")
                if (panel.games) {
                    for (let i=0;i<3;i++) keyClick(Qt.Key_Down)
                    keyClick(Qt.Key_Right)
                } else if (data.offer) {
                    tryCompare(panel.parent,"width",window.width)
                    const target=Math.round(message.height+32)
                    window.height+=target-panel.contentItem.height
                    tryCompare(panel.contentItem,"height",target)
                    keyClick(Qt.Key_Up)
                }
                focused("companionStatus")
                root.active=false
                if (!data.offer) session.finishInstall(data.result==="ready")
                else if (data.result==="approvalExpired") {
                    session.held=""
                    session.approvalSeconds=0
                    session.status=data.result
                }
                root.active=true
                wait(0)
                keyClick(Qt.Key_Select)
                compare(session.launches,0)
                compare(session.installs,0)
                compare(session.status,data.result)
                verify(!panel.reviewingInstall)
                focused("companionStatus")
                // An expiry explanation can take another page.
                for (let i=0;i<4 && message.activeFocus;i++) keyClick(Qt.Key_Down)
                focused("companionOpen")
                fullyVisible("companionOpen")
            } finally { window.width=w; window.height=h }
        }
        function test_tvReadBeforeResume_data() {
            return [{tag:"Jellyfin exits"},
                    {tag:"Jellyfin exits after scrolling",warning:true,scroll:true},
                    {tag:"Steam exits while away after scrolling",warning:true,scroll:true,game:true,away:true},
                    {tag:"Resume appears after scrolling",scroll:true,resume:true},
                    {tag:"Jellyfin exits while away",warning:true,away:true},
                    {tag:"Steam exits",game:true},
                    {tag:"Steam exits after Down from Home",game:true,home:true},
                    {tag:"Resume appears after Down from Home",game:true,home:true,resume:true},
                    {tag:"Resume appears",resume:true},
                    {tag:"Steam warning clears",game:true,warning:true,resume:true}]
        }
        function test_tvReadBeforeResume(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            try {
                window.width=data.scroll ? 202 : 224
                window.height=data.scroll ? 130 : 160
                tv(data.game ? "games" : "films")
                if (data.game) { panel.choose(3); keyClick(Qt.Key_Right) }
                if (data.warning) session.resumeProblem="Guide is unavailable. Quit the app to return to Home."
                keyClick(Qt.Key_Select)
                compare(session.launches,1)
                verify(!session.canResume)
                if (data.scroll) {
                    // The message receives focus automatically. Size the viewport
                    // to require a D-pad scroll within that same paragraph.
                    const name=data.warning ? "resumeProblem" : "companionRunningStatus"
                    focused(name)
                    const step=control(name),view=panel.contentItem
                    const top=()=>step.mapToItem(view,0,0).y
                    window.height-=Math.ceil(view.height-step.height+step.font.pixelSize/2)
                    tryVerify(()=>step.height>view.height && Math.abs(top())<1)
                    keyClick(Qt.Key_Down)
                    focused(name)
                    verify(top()<0)
                } else {
                    keyClick(Qt.Key_Up)
                    focused("companionBack")
                    if (data.home) selectHome()
                    keyClick(Qt.Key_Down)
                    focused(data.warning ? "resumeProblem" : "companionRunningStatus")
                }
                if (data.away) root.active=false
                if (data.resume) {
                    session.resumeProblem=""
                    session.canResume=true
                } else session.exitClient()
                root.active=true
                wait(0)
                keyClick(Qt.Key_Select)
                compare(session.launches,1)
                compare(session.resumptions,0)
                if (data.resume) {
                    focused("companionRunningStatus")
                    keyClick(Qt.Key_Down)
                    // The new Resume instructions can take another page.
                    if (data.scroll)
                        for (let i=0;i<6 && control("companionRunningStatus").activeFocus;++i) keyClick(Qt.Key_Down)
                    focused("companionResume")
                    keyClick(Qt.Key_Select)
                    compare(session.resumptions,1)
                } else if (data.game) focused("companionOpen")
                else tryCompare(panel,"visible",false)
            } finally { window.width=w; window.height=h }
        }
        function test_tvReadResume_data() {
            return [
                {tag:"warning remains",focus:"resumeProblem"},
                {tag:"warning cleared",clear:true,focus:"companionRunningStatus"},
                {tag:"warning cleared here",clear:true,here:true,focus:"companionRunningStatus"},
                {tag:"window lost while reading",clear:true,lost:true,here:true,focus:"companionRunningStatus"},
                {tag:"window lost while away",clear:true,lost:true,focus:"companionRunningStatus"},
                {tag:"player exited while away",exit:true,focus:"companionBack"},
                {tag:"player exited here",exit:true,here:true,focus:"companionBack"}
            ]
        }
        function test_tvReadResume(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            try {
                window.width=224
                window.height=160
                tv("music")
                keyClick(Qt.Key_Select)
                session.resumeProblem="Couldn’t switch windows. Try again or quit the app to return."
                session.canResume=true
                focused("companionResume")
                fullyVisible("companionResume")
                keyClick(Qt.Key_Up)
                focused("resumeProblem")
                if (!data.here) root.active=false
                if (data.exit) session.exitClient()
                if (data.lost) session.canResume=false
                if (data.clear) session.resumeProblem=""
                root.active=true
                if (data.lost) {
                    focused("companionRunningStatus")
                    session.canResume=true
                }
                focused(data.focus)
                fullyVisible(data.focus)
                keyClick(Qt.Key_Select)
                compare(session.launches,1)
                compare(session.resumptions,0)
                if (!data.exit) {
                    keyClick(Qt.Key_Down)
                    focused("companionResume")
                }
            } finally { window.width=w; window.height=h }
        }
        function test_tvInstallReturn_data() {
            return [{tag:"deployed",success:true}, {tag:"failed",success:false}]
        }
        function test_tvInstallReturn(data) {
            const session=root.appHandoff
            session.installingClient="steam"
            tv()
            panel.choose(3)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            tv("films")
            compare(panel.client,"jellyfin")
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            session.finishInstall(data.success)
            tv()
            compare(panel.client,"steam")
            focused("companion_steam")
            compare(control("companionOpen").text,data.success ? "Open Steam" : "Check again")
            keyClick(Qt.Key_Select)
            focused("companionOpen")
            compare(session.launches,0)
            compare(session.installs,0)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            tv()
            focused("companion_gog")
        }
        function test_tvInstallReturnCatalog_data() {
            return [
                {tag:"moved",choices:["gog","heroic","retroarch"],expected:"heroic"},
                {tag:"removed",choices:["gog","steam","retroarch"],expected:"gog"}
            ]
        }
        function test_tvInstallReturnCatalog(data) {
            const session=root.appHandoff
            session.installingClient="heroic"
            tv()
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Down)
            verify(panel.installing)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            const original=root.gardenNavPartners
            try {
                root.gardenNavPartners={games:data.choices}
                tv()
                compare(session.client,data.expected)
                focused("companion_"+data.expected)
                compare(session.installs,0)
                compare(session.launches,0)
                session.finishInstall(true)
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
            } finally {
                root.gardenNavPartners=original
            }
        }
        function test_tvInstallAcrossShelves() {
            const session=root.appHandoff
            session.held="jellyfin"
            tv("music")
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            keyClick(Qt.Key_Up)
            focused("companionBack")
            keyClick(Qt.Key_Select)
            tryCompare(panel,"visible",false)
            compare(session.installingClient,"jellyfin")
            tv("music")
            verify(panel.installing)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            tv("films")
            verify(panel.installing)
            keyClick(Qt.Key_Select)
            compare(session.installs,1)
            session.finishInstall(false)
            focused("companionOpen")
            compare(control("companionOpen").text,"Check again")
            session.held="jellyfin"
            keyClick(Qt.Key_Select)
            compare(control("companionOpen").text,"Install Jellyfin")
            keyClick(Qt.Key_Select)
            focused("companionInstallCancel")
            compare(session.installs,1)
            compare(session.launches,0)
        }
        function test_tvInstallOtherGames() {
            const session=root.appHandoff
            session.installingClient="heroic"
            root.installed=[{id:"1",title:"Oak",installed:true}]
            tv()
            panel.choose(2)
            verify(panel.installing && !control("scanHeroic").visible)
            keyClick(Qt.Key_Down)
            focused("companion_steam")
            verify(!panel.installing)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            focused("scanSteam")
            keyClick(Qt.Key_Select)
            focused("tvGames")
            session.finishInstall(true)
            wait(0)
            verify(control("tvGames").activeFocus)
            compare(session.launches,0)
            keyClick(Qt.Key_Select)
            compare(root.launched,"steam")
        }
        function test_tvInstallDetour_data() {
            return [
                {tag:"pending",result:"installing"},
                {tag:"deployed",result:"ready"},
                {tag:"failed",result:"installFailed"}
            ]
        }
        function test_tvInstallDetour(data) {
            const session=root.appHandoff
            session.installingClient="heroic"
            tv()
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Down)
            verify(panel.installing)
            keyClick(Qt.Key_Down)
            focused("companion_steam")
            if (data.result!=="installing") session.finishInstall(data.result==="ready")
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            tv()
            compare(panel.client,"heroic")
            focused("companion_heroic")
            compare(session.status,data.result)
            if (panel.installing) {
                verify(!control("companionOpen").visible)
                session.finishInstall(true)
            } else keyClick(Qt.Key_Right)
            focused("companionOpen")
            compare(control("companionOpen").text,data.result==="installFailed" ? "Check again" : "Open Heroic")
            compare(session.installs,0)
            compare(session.launches,0)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            tv()
            focused("companion_gog")
        }
        function test_tvInstallDetourRevisited() {
            const session=root.appHandoff
            session.installingClient="heroic"
            tv()
            panel.choose(2)
            keyClick(Qt.Key_Down)
            session.finishInstall(true)
            keyClick(Qt.Key_Up)
            focused("companion_heroic")
            compare(control("companionOpen").text,"Open Heroic")
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            tv()
            focused("companion_gog")
        }
        function test_tvInstallDetourRunning() {
            const session=root.appHandoff
            session.installingClient="heroic"
            tv()
            panel.choose(2)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Select)
            compare(session.runningClient,"steam")
            session.canResume=true
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            tv()
            focused("companionResume")
            session.finishInstall(true)
            wait(0)
            verify(control("companionResume").activeFocus)
            compare(session.resumptions,0)
            keyClick(Qt.Key_Select)
            compare(session.resumptions,1)
            compare(session.runningClient,"steam")
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            session.exitClient()
            tv()
            compare(panel.client,"heroic")
            focused("companion_heroic")
            compare(control("companionOpen").text,"Open Heroic")
            compare(session.launches,1)
        }
        function reopenWithSteamRunning(area,pending) {
            const session=root.appHandoff
            if (pending) session.installingClient="heroic"
            tv()
            if (pending) panel.choose(2)
            panel.choose(3)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Select)
            compare(session.runningClient,"steam")
            session.canResume=true
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            tv(area)
            focused("companionResume")
            compare(control("companionResume").text,"Resume Steam")
        }
        function test_tvExitInReopenedGames_data() {
            return [
                {tag:"launcher",status:"returned"},
                {tag:"late activation",status:"returned",reactivate:true},
                {tag:"launcher crash",status:"failed"},
                {tag:"still installing",pending:true,status:"installing"},
                {tag:"finished",pending:true,status:"ready",inactive:true},
                {tag:"finished after exit",pending:true,status:"ready",late:true},
                {tag:"interrupted",pending:true,status:"installFailed"}
            ]
        }
        function test_tvExitInReopenedGames(data) {
            const session=root.appHandoff
            reopenWithSteamRunning("games",data.pending)
            if (data.pending && !data.late && data.status!=="installing") session.finishInstall(data.status==="ready")
            focused("companionResume")
            if (data.inactive) root.active=false
            session.exitClient(data.status!=="failed")
            if (data.late) { session.finishInstall(true); wait(0) }
            if (data.reactivate) root.active=false
            root.active=true
            const expected=data.pending ? "heroic" : "steam"
            compare(panel.client,expected)
            compare(session.client,expected)
            compare(session.status,data.status)
            focused("companion_"+expected)
            // OK was intended for Resume. It must not open the launcher.
            keyClick(Qt.Key_Select)
            if (panel.installing) session.finishInstall(true)
            focused("companionOpen")
            const label=data.status==="installFailed" ? "Check again" :
                data.status==="failed" ? "Try again" : "Open "+panel.labels[expected]
            compare(control("companionOpen").text,label)
            compare(session.launches,1)
            compare(session.resumptions,0)
            compare(session.installs,0)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            tv()
            focused("companion_gog")
        }
        function test_tvInstallBehindBack_data() {
            return [{tag:"installed"}, {tag:"failed",failed:true}, {tag:"visited before closing",visited:true}]
        }
        function test_tvInstallBehindBack(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            try {
                window.width=320
                window.height=216
                reopenWithSteamRunning("games",true)
                for (let i=0;i<4 && !control("companionBack").activeFocus;i++) keyClick(Qt.Key_Up)
                focused("companionBack")
                // The result is below the fold. Steam exits before OK on Back.
                session.finishInstall(!data.failed)
                session.exitClient()
                focused("companionBack")
                compare(session.status,data.failed ? "installFailed" : "ready")
                if (data.visited) {
                    keyClick(Qt.Key_Down)
                    focused("companion_heroic")
                    keyClick(Qt.Key_Back)
                } else keyClick(Qt.Key_Select)
                tryCompare(panel,"visible",false)
                session.offer.missing=!!data.failed
                tv()
                compare(panel.client,data.visited ? "gog" : "heroic")
                if (!data.visited) {
                    focused("companion_heroic")
                    fullyVisible("companion_heroic")
                    keyClick(Qt.Key_Select)
                    focused("companionOpen")
                    compare(control("companionOpen").text,data.failed ? "Check again" : "Open Heroic")
                }
                compare(session.launches,1)
                compare(session.resumptions,0)
                compare(session.installs,0)
            } finally { window.width=w; window.height=h }
        }
        function test_tvExitInReopenedMedia_data() {
            return [{tag:"Films",area:"films"},{tag:"Music",area:"music"},
                    {tag:"Late Jellyfin approval",area:"films",approval:true}]
        }
        function test_tvExitInReopenedMedia(data) {
            const session=root.appHandoff
            reopenWithSteamRunning(data.area,false)
            if (data.approval) { session.held="jellyfin"; session.offer.pending=true }
            session.exitClient()
            if (data.approval) {
                compare(session.status,"checking")
                session.status="approved"
                compare(control("companionOpen").text,"Install Jellyfin")
            }
            wait(0)
            if (data.area==="music") {
                focused("companionBack")
                keyClick(Qt.Key_Down)
                focused("companionOpen")
                compare(control("companionOpen").text,"Open Jellyfin")
                keyClick(Qt.Key_Up)
            }
            keyClick(Qt.Key_Select)
            compare(session.launches,1)
            compare(root.launched,"steam")
            compare(session.resumptions,0)
            compare(session.installs,0)
            compare(session.heldProbes,0)
            tryCompare(panel,"visible",false,500)
        }
        function test_tvInstallLateFocus_data() {
            return [{tag:"moved",row:"retroarch"}, {tag:"moved back",row:"steam"},
                    {tag:"window switch after moving back",row:"steam",away:true},
                    {tag:"dialog after moving back",row:"steam",covered:true}]
        }
        function test_tvInstallLateFocus(data) {
            const session=root.appHandoff
            session.installingClient="steam"
            tv()
            panel.choose(3)
            session.finishInstall(true)
            // The controller can deliver Down and Up in one batch before
            // the installation result's queued focus update runs.
            panel.choose(4)
            if (data.row==="steam") panel.choose(3)
            if (data.away) switchWindows()
            if (data.covered) {
                notice.open()
                try { tryCompare(notice,"activeFocus",true) }
                finally { notice.close() }
            }
            wait(0)
            const stayed=control("companion_"+data.row).activeFocus
            // Down and OK should enter RetroArch details, never open Steam.
            if (data.away || data.covered) keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(session.launches,0)
            verify(stayed)
            focused("companionOpen")
            const target=data.away || data.covered ? "retroarch" : data.row
            compare(control("companionOpen").text,"Open "+panel.labels[target])
        }
        function test_tvInstallationLabels_data() {
            return [{tag:"View pending installation",pending:true},{tag:"Install approved app",pending:false}]
        }
        function test_tvInstallationLabels(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            function readable(name,text) {
                focused(name)
                fullyVisible(name)
                const button=control(name)
                compare(button.text,text)
                verify(!button.contentItem.truncated,text)
                verify(button.contentItem.contentHeight<=button.availableHeight)
            }
            try {
                window.width=224
                window.height=160
                session.held=data.pending ? "heroic" : "retroarch"
                if (data.pending) session.installingClient="retroarch"
                tv()
                panel.choose(panel.choices.indexOf(session.held))
                keyClick(Qt.Key_Right)
                if (data.pending) {
                    keyClick(Qt.Key_Down)
                    readable("companionSetup","View RetroArch installation")
                } else readable("companionOpen","Install RetroArch")
                keyClick(Qt.Key_Select)
                compare(session.installs,0)
                compare(session.launches,0)
                if (!data.pending) {
                    focused("companionInstallCancel")
                    keyClick(Qt.Key_Down)
                    keyClick(Qt.Key_Select)
                }
                readable("companion_retroarch","RetroArch · Installing")
                session.finishInstall(true)
                readable("companionOpen","Open RetroArch")
                compare(session.installs,data.pending ? 0 : 1)
                compare(session.launches,0)
                keyClick(Qt.Key_Select)
                compare(root.launched,"retroarch")
            } finally { window.width=w; window.height=h }
        }
        function test_tvPendingLauncher_data() {
            return [
                {tag:"Heroic",pending:"heroic",other:"steam",success:true},
                {tag:"Steam",pending:"steam",other:"retroarch",success:false},
                {tag:"RetroArch",pending:"retroarch",other:"heroic",success:true}
            ]
        }
        function test_tvPendingLauncher(data) {
            const session=root.appHandoff
            session.installingClient=data.pending
            session.held=data.other
            tv()
            panel.choose(panel.choices.indexOf(data.other))
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            focused("companionSetup")
            compare(control("companionSetup").text,"View "+data.tag+" installation")
            compare(control("companionSetupCommand").text,"")
            switchWindows()
            focused("companionSetup")
            keyClick(Qt.Key_Select)
            compare(panel.client,data.pending)
            focused("companion_"+data.pending)
            verify(panel.installing && !panel.showingSetup)
            compare(session.setupProbes,0)
            session.finishInstall(data.success)
            focused("companionOpen")
            compare(control("companionOpen").text,data.success ? "Open "+data.tag : "Check again")
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvPendingFinishesWhileFocused() {
            const session=root.appHandoff
            session.installingClient="steam"
            session.held="heroic"
            tv()
            panel.choose(2)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            focused("companionSetup")
            session.finishInstall(true)
            focused("companionSetup")
            compare(control("companionSetup").text,"Owner setup")
            compare(session.setupProbes,0)
            verify(!panel.approved && !panel.showingSetup)
            keyClick(Qt.Key_Select)
            focused("companionCheckApproval")
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvPendingRowDisappears_data() {
            return [{tag:"Steam"}, {tag:"Steam under dialog",covered:true}]
        }
        function test_tvPendingRowDisappears(data) {
            const session=root.appHandoff
            session.installingClient="retroarch"
            session.held="steam"
            const original=root.gardenNavPartners
            try {
                tv()
                panel.choose(3)
                keyClick(Qt.Key_Right)
                keyClick(Qt.Key_Down)
                focused("companionSetup")
                compare(control("companionSetup").text,"View RetroArch installation")
                if (data.covered) {
                    notice.open()
                    tryCompare(notice,"activeFocus",true)
                }
                root.gardenNavPartners={games:original.games.filter(id=>id!=="retroarch")}
                verify(!control("companionSetup").visible)
                if (data.covered) {
                    verify(notice.activeFocus)
                    notice.close()
                }
                tryCompare(control("companionStatus"),"activeFocus",true,500)
                fullyVisible("companionStatus")
                verify(panel.helper.includes("Another app") && !panel.helper.includes("RetroArch"))
                keyClick(Qt.Key_Select)
                compare(session.client,"steam")
                compare(session.status,"missing")
                compare(session.installs,0)
                compare(session.launches,0)
                keyClick(Qt.Key_Down)
                focused("companionOpen")
                compare(control("companionOpen").text,"Check again")
            } finally {
                notice.close()
                root.gardenNavPartners=original
            }
        }
        function test_tvPendingRemovedClient() {
            const session=root.appHandoff
            session.installingClient="retroarch"
            session.held="heroic"
            const original=root.gardenNavPartners
            try {
                root.gardenNavPartners={games:["gog","heroic"]}
                tv()
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Right)
                focused("companionOpen")
                verify(!control("companionSetup").visible)
                verify(panel.helper.includes("Another app") && !panel.helper.includes("RetroArch"))
                session.finishInstall(false)
                verify(control("companionSetup").visible)
                compare(session.client,"heroic")
                compare(session.installs,0)
                compare(session.launches,0)
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
            } finally {
                root.gardenNavPartners=original
            }
        }
        function test_tvPendingOtherShelf_data() {
            return [
                {tag:"Games",area:"games",pending:"jellyfin",other:"heroic",shelf:"Films"},
                {tag:"Films",area:"films",pending:"steam",other:"jellyfin",shelf:"Games"},
                {tag:"Music",area:"music",pending:"retroarch",other:"jellyfin",shelf:"Games"}
            ]
        }
        function test_tvPendingOtherShelf(data) {
            const session=root.appHandoff
            session.installingClient=data.pending
            session.held=data.other
            tv(data.area)
            if (panel.games) { panel.choose(2); keyClick(Qt.Key_Right) }
            focused("companionOpen")
            verify(!control("companionSetup").visible)
            verify(panel.helper.includes(panel.labels[data.pending]) && panel.helper.includes(data.shelf))
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            verify(!panel.showingSetup && !panel.reviewingInstall)
            session.finishInstall(false)
            focused("companionOpen")
            compare(control("companionSetup").text,"Owner setup")
            verify(control("companionSetup").visible)
            compare(session.setupProbes,0)
            keyClick(Qt.Key_Select)
            verify(panel.approved && !panel.reviewingInstall)
            keyClick(Qt.Key_Select)
            focused("companionInstallCancel")
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvInstallOneAtATime() {
            const session=root.appHandoff
            session.installingClient="heroic"
            session.held="steam"
            tv()
            panel.choose(2)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Right)
            focused("companionOpen")
            compare(control("companionOpen").text,"Check again")
            keyClick(Qt.Key_Select)
            verify(!panel.reviewingInstall)
            keyClick(Qt.Key_Left)
            keyClick(Qt.Key_Up)
            focused("companion_heroic")
            control("companionBack").forceActiveFocus()
            session.finishInstall(true)
            wait(0)
            verify(control("companionBack").activeFocus)
            compare(session.installs,0)
            compare(session.launches,0)
        }
        function test_tvInstallReadyAway_data() {
            return test_tvInstall_data().concat([
                {tag:"Back",id:"jellyfin",area:"music",back:true},
                {tag:"Steam under dialog",id:"steam",area:"games",moves:3,covered:true},
                {tag:"Jellyfin under dialog",id:"jellyfin",area:"music",covered:true},
                {tag:"Steam before dialog",id:"steam",area:"games",moves:3,covered:true,early:true},
                {tag:"Jellyfin before dialog",id:"jellyfin",area:"music",covered:true,early:true},
                {tag:"Steam before brief dialog",id:"steam",area:"games",moves:3,covered:true,early:true,brief:true},
                {tag:"Jellyfin before quick return",id:"jellyfin",area:"films",early:true,brief:true},
                {tag:"Steam before switching windows",id:"steam",area:"games",moves:3,early:true},
                {tag:"Jellyfin before switching windows",id:"jellyfin",area:"films",early:true}
            ])
        }
        function test_tvInstallReadyAway(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            try {
                // On a short screen the launcher row can hide the entire result.
                if (data.moves) { window.width=320; window.height=216 }
                session.held=data.id
                tv(data.area)
                if (panel.games) { panel.choose(data.moves); keyClick(Qt.Key_Right) }
                keyClick(Qt.Key_Select)
                focused("companionInstallCancel")
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                compare(session.installs,1)
                if (data.back) {
                    keyClick(Qt.Key_Up)
                    focused("companionBack")
                }
                // A dialog or window switch can interrupt the queued move
                // to Open even after the installer has reported success.
                if (data.early) session.finishInstall(true)
                if (data.covered) {
                    notice.open()
                    tryCompare(notice,"activeFocus",true)
                } else root.active=false
                if (!data.early) session.finishInstall(true)
                if (!data.brief) wait(0)
                if (data.covered) {
                    verify(notice.activeFocus)
                    notice.close()
                    tryCompare(panel,"activeFocus",true)
                } else root.active=true
                if (data.brief) wait(0)
                keyClick(Qt.Key_Select)
                compare(session.launches,0)
                compare(session.installs,1)
                if (data.back) {
                    tryCompare(panel,"visible",false)
                    return
                }
                focused("companionStatus")
                fullyVisible("companionStatus")
                verify(control("companionStatus").text.includes(panel.labels[data.id]+" is ready"))
                keyClick(Qt.Key_Down)
                focused("companionOpen")
                fullyVisible("companionOpen")
                keyClick(Qt.Key_Select)
                compare(root.launched,data.id)
            } finally { notice.close(); window.width=w; window.height=h }
        }
        function test_tvInstallInactive() {
            const session=root.appHandoff
            session.installingClient="heroic"
            tv()
            panel.choose(2)
            root.active=false
            session.finishInstall(false)
            wait(0)
            verify(!control("companionOpen").activeFocus)
            root.active=true
            focused("companionOpen")
            compare(control("companionOpen").text,"Check again")
            compare(session.launches,0)
        }
        function test_desktopIgnoresOffer() {
            root.appHandoff.held="heroic"
            panel.present("games")
            tryCompare(panel,"opened",true)
            panel.choose(2)
            verify(!panel.approved)
            compare(control("companionOpen").text,"Open Heroic")
            verify(!control("companionInstallConfirm").visible)
            compare(root.appHandoff.installs,0)
        }
        function test_tvShortStoreCode_data() {
            return [{tag:"Store",client:"gog",key:Qt.Key_Right},
                    {tag:"Purchases",client:"gogLibrary",key:Qt.Key_Select}]
        }
        function test_tvShortStoreCode(data) {
            const window=root.Window.window,w=window.width,h=window.height
            const nav=root.gardenNav
            try {
                window.width=320
                window.height=160
                // Same matrix sizes as the two public GOG links.
                const matrix=n=>Array(n).fill("0".repeat(n))
                root.gardenNav={busy:false,error:"",destinations:{gameCodes:{gog:matrix(25),gogLibrary:matrix(29)}}}
                tv()
                if (data.client==="gogLibrary") keyClick(Qt.Key_Down)
                focused("companion_"+data.client)
                keyClick(data.key)
                focused("companionStoreCode")
                fullyVisible("gogCode")
                switchWindows()
                keyClick(Qt.Key_Select)
                focused("companionStoreCode")
                verify(panel.opened && !panel.backupRequested)
                compare(root.appHandoff.launches,0)
                keyClick(Qt.Key_Down)
                focused("companionStatus")
                verify(control("companionStatus").text.includes("gog.com"))
                if (data.client==="gogLibrary") {
                    keyClick(Qt.Key_Down)
                    focused("backupInstallers")
                    fullyVisible("backupInstallers")
                    keyClick(Qt.Key_Up)
                    focused("companionStatus")
                }
                keyClick(Qt.Key_Up)
                focused("companionStoreCode")
                fullyVisible("gogCode")
                keyClick(Qt.Key_Left)
                focused("companion_"+data.client)
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
                tryCompare(sourceTile,"activeFocus",true)
            } finally { root.gardenNav=nav; window.width=w; window.height=h }
        }
        function test_tvGogBackupInterrupted_data() {
            return [{tag:"refresh while browsing",busy:true,retry:true},
                    {tag:"offline when leaving",home:true},
                    {tag:"refresh under a dialog",busy:true,covered:true},
                    {tag:"offline while away",away:true}]
        }
        function test_tvGogBackupInterrupted(data) {
            const nav=root.gardenNav
            try {
                tv()
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Right)
                focused("backupInstallers")
                const interrupt=()=>{
                    root.gardenNav={busy:!!data.busy,error:data.busy ? "" : "offline",destinations:nav.destinations}
                }
                if (data.away) root.active=false
                if (data.covered) replyUnderDialog(interrupt)
                else interrupt()
                root.active=true
                wait(0)
                verify(!control("backupInstallers").enabled)
                if (data.home) {
                    keyClick(Qt.Key_Left)
                    focused("companion_gogLibrary")
                    keyClick(Qt.Key_Up)
                    keyClick(Qt.Key_Up)
                    selectHome()
                    keyClick(Qt.Key_Select)
                    tryCompare(root,"screen",0)
                } else {
                    root.gardenNav=nav
                    keyClick(Qt.Key_Select)
                    verify(panel.opened && !panel.backupRequested)
                    focused("companionStatus")
                    keyClick(Qt.Key_Down)
                    focused("backupInstallers")
                    compare(root.backupRequests,0)
                    keyClick(data.retry ? Qt.Key_Select : Qt.Key_Back)
                }
                tryCompare(panel,"visible",false)
                tryCompare(root,"backupRequests",data.retry ? 1 : 0)
                compare(root.appHandoff.launches,0)
            } finally { root.gardenNav=nav }
        }
        function test_tvStoreAndLaunch() {
            tv()
            verify(control("gogCode").visible)
            verify(!control("companionOpen").visible)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Right)
            focused("backupInstallers")
            keyClick(Qt.Key_Left)
            keyClick(Qt.Key_Down)
            focused("companion_heroic")
            keyClick(Qt.Key_Select)
            focused("companionOpen")
            compare(root.launched,"")
            keyClick(Qt.Key_Select)
            compare(root.launched,"heroic")
            compare(root.requests,0)
            root.active=false
            root.appHandoff.exitClient()
            root.active=true
            focused("companionOpen")
            keyClick(Qt.Key_Left)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Down)
            focused("companion_retroarch")
            verify(!panel.retro)
            verify(!control("scanHeroic").visible)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Return)
            compare(root.launched,"retroarch")
            compare(root.requests,0)
        }
        function test_tvInstalledGames_data(){
            return [{tag:"Heroic",moves:2,scan:"scanHeroic"},{tag:"Steam",moves:3,scan:"scanSteam"}]
        }
        function test_tvPaging_data() {
            return [{tag:"Heroic",index:2,count:9},{tag:"Steam",index:3,count:9},
                    {tag:"Short",index:2,count:2},{tag:"Single",index:3,count:1}]
        }
        function test_tvPaging(data) {
            const titles=[{id:"1",title:"Not installed",installed:false}]
            for (let i=0;i<data.count;i++) titles.push({id:String(i+2),title:"Game "+i,installed:true})
            // Paging from a short title to a wrapped one should keep its slot.
            if (data.count>7) titles[8].title="Garden Railway – "+"Adventure ".repeat(9)+"Edition"
            root.installed=titles
            tv()
            panel.choose(data.index)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused("tvGames")
            const games=control("tvGames")
            compare(games.count,data.count)
            const longList=data.count>3
            function check(key,index) {
                keyClick(key)
                compare(games.currentIndex,index)
                verify(games.activeFocus)
                tryVerify(()=>games.currentItem && games.currentItem.y>=games.contentY &&
                    games.currentItem.y+games.currentItem.height<=games.contentY+games.height)
                compare(panel.helper.includes("shoulder"),longList)
                if (longList) verify(panel.helper.includes((index+1)+" of "+data.count))
                compare(root.played,"")
                compare(root.appHandoff.launches,0)
            }
            check(Qt.Key_PageDown,longList ? 3 : data.count-1)
            const held={key:Qt.Key_PageUp,isAutoRepeat:true,accepted:false}
            games.page(held)
            verify(held.accepted)
            compare(games.currentIndex,longList ? 3 : data.count-1)
            if (longList) {
                compare(games.currentItem.y-games.contentY,0)
                check(Qt.Key_Down,4)
                check(Qt.Key_PageDown,7)
                compare(games.currentItem.y-games.contentY,games.currentItem.height)
                check(Qt.Key_PageDown,8)
                check(Qt.Key_PageDown,8)
                check(Qt.Key_PageUp,5)
                check(Qt.Key_PageUp,2)
            }
            check(Qt.Key_PageUp,0)
            check(Qt.Key_PageUp,0)
            check(Qt.Key_PageDown,longList ? 3 : data.count-1)
            const selected=games.currentIndex
            keyClick(Qt.Key_Select)
            compare(root.played,String(selected+2))
            compare(root.appHandoff.launches,1)
            root.appHandoff.exitClient()
            focused("tvGames")
            compare(games.currentIndex,selected)
            tryVerify(()=>games.currentItem && games.currentItem.y>=games.contentY &&
                games.currentItem.y+games.currentItem.height<=games.contentY+games.height)
            keyClick(Qt.Key_Back)
            focused("companion_"+panel.client)
            keyClick(Qt.Key_PageUp)
            compare(games.currentIndex,selected)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
        }
        function test_tvBackDuringEntry() {
            const session=root.appHandoff
            try {
                session.held="jellyfin"
                root.television=true
                root.systemStill=false
                sourceTile.forceActiveFocus()
                panel.present("films",sourceTile)
                verify(panel.visible && !panel.opened)
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false,1000)
                tryCompare(sourceTile,"activeFocus",true)
                compare(session.client,"")
                compare(session.installs,0)
                compare(session.launches,0)
            } finally { root.systemStill=true }
        }
        function test_tvCoveredTransition_data() {
            return [{tag:"enter",enter:true},{tag:"leave"},{tag:"removed during review",removed:true}]
        }
        function test_tvCoveredTransition(data) {
            const session=root.appHandoff,original=root.gardenNavPartners
            try {
                session.held="jellyfin"
                root.television=true
                root.systemStill=false
                sourceTile.forceActiveFocus()
                panel.present("films",sourceTile)
                if (!data.enter) {
                    tryCompare(panel,"opened",true)
                    if (data.removed) {
                        keyClick(Qt.Key_Select)
                        keyClick(Qt.Key_Down)
                        focused("companionInstallConfirm")
                    } else keyClick(Qt.Key_Back)
                }
                notice.open()
                tryCompare(notice,"activeFocus",true)
                if (data.removed) root.gardenNavPartners={games:original.games}
                if (data.enter) tryCompare(panel,"opened",true)
                else tryCompare(panel,"visible",false,1000)
                verify(notice.activeFocus)
                keyClick(Qt.Key_Select)
                verify(!panel.reviewingInstall)
                compare(session.installs,0)
                compare(session.launches,0)
                notice.close()
                if (data.enter) {
                    focused("companionOpen")
                    keyClick(Qt.Key_Back)
                    tryCompare(panel,"visible",false,1000)
                    tryCompare(sourceTile,"activeFocus",true)
                }
            } finally {
                notice.close()
                root.gardenNavPartners=original
                root.systemStill=true
            }
        }
        function test_tvCatalogDuringOpen_data() {
            return [{tag:"Steam moves after installation",moved:true},
                    {tag:"Steam disappears while installing",pending:true},
                    {tag:"Jellyfin removed while entering approval",approved:true}]
        }
        function test_tvCatalogDuringOpen(data) {
            const session=root.appHandoff,original=root.gardenNavPartners
            try {
                if (data.approved) session.held="jellyfin"
                else {
                    session.installingClient="steam"
                    tv()
                    panel.choose(3)
                    keyClick(Qt.Key_Back)
                    tryCompare(panel,"visible",false)
                    if (!data.pending) session.finishInstall(true)
                }
                root.television=true
                root.systemStill=false
                sourceTile.forceActiveFocus()
                panel.present(data.approved ? "films" : "games",sourceTile)
                verify(panel.visible && !panel.opened)
                compare(panel.client,data.approved ? "jellyfin" : "steam")
                compare(panel.status,data.approved ? "approved" : data.pending ? "installing" : "ready")
                root.gardenNavPartners={games:data.moved ? ["gog","gogLibrary","steam","retroarch"] :
                                                            ["gog","gogLibrary","heroic","retroarch"]}
                if (data.moved) {
                    tryCompare(panel,"opened",true)
                    compare(panel.current,2)
                    focused("companion_steam")
                    keyClick(Qt.Key_Right)
                    focused("companionOpen")
                    compare(control("companionOpen").text,"Open Steam")
                } else {
                    tryCompare(panel,"visible",false,1000)
                    tryCompare(sourceTile,"activeFocus",true)
                    compare(session.client,"")
                    if (data.pending) compare(session.installingClient,"steam")
                }
                compare(session.installs,0)
                compare(session.launches,0)
            } finally {
                root.systemStill=true
                root.gardenNavPartners=original
            }
        }
        function test_tvMovingLauncher_data() {
            return [{tag:"Open",focus:"companionOpen"},
                    {tag:"launcher row",focus:"companion_steam",row:true},
                    {tag:"browsing games",focus:"tvGames",games:true},
                    {tag:"return from game",focus:"tvGames",games:true,playing:true},
                    {tag:"first game after setup",focus:"tvGames",games:true,playing:true,install:true},
                    {tag:"removed during launch",removed:true}]
        }
        function test_tvMovingLauncher(data) {
            const session=root.appHandoff,original=root.gardenNavPartners
            try {
                if (data.install) session.held="steam"
                tv()
                panel.choose(3)
                if (!data.row) keyClick(Qt.Key_Right)
                if (data.install) {
                    keyClick(Qt.Key_Select)
                    keyClick(Qt.Key_Down)
                    keyClick(Qt.Key_Select)
                    compare(session.installs,1)
                    session.finishInstall(true)
                    focused("companionOpen")
                }
                if (data.games) {
                    root.installed=[{id:"1",title:"Oak",installed:true},{id:"2",title:"Fir",installed:true}]
                    keyClick(Qt.Key_Down)
                    keyClick(Qt.Key_Select)
                    focused("tvGames")
                    keyClick(Qt.Key_Down)
                }
                if (data.removed) {
                    session.deferLaunch=true
                    keyClick(Qt.Key_Select)
                    compare(session.status,"starting")
                    root.gardenNavPartners={games:["gog","heroic","retroarch"]}
                    session.finishLaunch()
                    compare(session.launches,0)
                    tryCompare(panel,"visible",false,500)
                    tryCompare(sourceTile,"activeFocus",true)
                    return
                }
                if (data.playing) {
                    keyClick(Qt.Key_Select)
                    compare(session.runningClient,"steam")
                    root.active=false
                }
                const choices=["gog","gogLibrary","steam",data.games ? "retroarch" : "heroic"]
                root.gardenNavPartners={games:choices}
                wait(0)
                if (data.playing) { session.exitClient(); root.active=true }
                compare(panel.client,"steam")
                compare(panel.current,2)
                focused(data.focus)
                if (data.row) keyClick(Qt.Key_Right)
                if (data.games) {
                    compare(control("tvGames").currentIndex,1)
                    compare(root.requests,1)
                } else compare(control("companionOpen").text,"Open Steam")
                if (!data.playing) keyClick(Qt.Key_Select)
                compare(session.launches,1)
                compare(root.launched,"steam")
                if (data.games) compare(root.played,"2")
            } finally { root.gardenNavPartners=original }
        }
        function test_tvLauncherCheckAway_data() {
            return [{tag:"late deployment",late:true,result:"ready"},
                    {tag:"late approval",late:true,result:"approved"},
                    {tag:"approval during switch",result:"approved"},
                    {tag:"missing during switch",result:"missing"},
                    {tag:"previous install failed",failed:true,result:"installFailed"},
                    {tag:"still approved",approved:true,result:"approved"},
                    {tag:"expired while away",approved:true,result:"approvalExpired"},
                    {tag:"withdrawn on return",approved:true,result:"approvalLost"}]
        }
        function test_tvLauncherCheckAway(data) {
            const session=root.appHandoff
            session.held="steam"
            if (data.failed) session.unseenFailure="steam"
            session.offer.pending=!data.approved
            tv()
            for (let i=0;i<3;i++) keyClick(Qt.Key_Down)
            focused("companion_steam")
            compare(session.status,data.failed ? "installFailed" : data.approved ? "approved" : "checking")
            root.active=false
            if (data.result==="approvalLost") session.ownerAvailable=false
            else if (!data.late) session.status=data.result
            root.active=true
            if (data.late) session.status=data.result
            wait(0)
            // OK on the row should just enter the app controls.
            keyClick(Qt.Key_Return)
            compare(session.launches,0)
            compare(session.installs,0)
            verify(!panel.reviewingInstall)
            compare(session.status,data.result)
            focused("companionOpen")
            if (data.result==="approved") {
                keyClick(Qt.Key_Return)
                focused("companionInstallCancel")
                compare(session.installs,0)
            } else if (data.result==="ready") {
                keyClick(Qt.Key_Return)
                compare(session.launches,1)
            } else {
                keyClick(Qt.Key_Down)
                focused("companionSetup")
            }
        }
        function test_tvLauncherRefreshAway_data() {
            return [{tag:"moved while away",moved:true},
                    {tag:"same row after return",played:true},
                    {tag:"early return after Back",moved:true,played:true,early:true}]
        }
        function test_tvLauncherRefreshAway(data) {
            const session=root.appHandoff,original=root.gardenNavPartners
            try {
                tv()
                for (let i=0;i<3;i++) keyClick(Qt.Key_Down)
                if (data.played) {
                    root.installed=[{id:"1",title:"Oak",installed:true},{id:"2",title:"Fir",installed:true}]
                    keyClick(Qt.Key_Right)
                    keyClick(Qt.Key_Down)
                    keyClick(Qt.Key_Select)
                    focused("tvGames")
                    keyClick(Qt.Key_Down)
                    keyClick(Qt.Key_Select)
                    compare(root.played,"2")
                    session.exitClient()
                    focused("tvGames")
                    keyClick(Qt.Key_Escape)
                }
                focused("companion_steam")
                root.active=false
                root.gardenNavPartners={games:data.moved ? ["gog","heroic","steam"] : original.games.slice(0,4)}
                if (!data.early) wait(0)
                root.active=true
                keyClick(Qt.Key_Select)
                compare(session.launches,data.played ? 1 : 0)
                focused("companionOpen")
                if (data.played) {
                    keyClick(Qt.Key_Down)
                    keyClick(Qt.Key_Down)
                    focused("tvGames")
                    compare(control("tvGames").currentIndex,1)
                }
            } finally { root.gardenNavPartners=original }
        }
        function test_tvLauncherDetailsRefresh_data() {
            return [{tag:"Open"}, {tag:"Install",approved:true},
                    {tag:"Owner setup",setup:true}, {tag:"Game scan",scan:true},
                    {tag:"Back",back:true}, {tag:"Steam returned",returned:true},
                    {tag:"Catalog reordered",reorder:true}]
        }
        function test_tvLauncherDetailsRefresh(data) {
            const session=root.appHandoff,original=root.gardenNavPartners
            try {
                if (data.approved) session.held="steam"
                if (data.setup) session.offer.missing=true
                tv()
                if (data.back) {
                    keyClick(Qt.Key_Up)
                    focused("companionBack")
                } else {
                    for (let i=0;i<3;i++) keyClick(Qt.Key_Down)
                    keyClick(Qt.Key_Right)
                    if (data.returned) {
                        keyClick(Qt.Key_Select)
                        compare(session.runningClient,"steam")
                        root.active=false
                        session.exitClient()
                        root.active=true
                    }
                    if (data.scan || data.setup) keyClick(Qt.Key_Down)
                    focused(data.setup ? "companionSetup" : data.scan ? "scanSteam" : "companionOpen")
                }
                root.gardenNavPartners={games:data.reorder ?
                    ["gog","heroic","gogLibrary","steam","retroarch"] : original.games.slice(0,4)}
                wait(0)
                keyClick(data.back ? Qt.Key_Down : Qt.Key_Left)
                const row="companion_"+(data.back ? "gog" : "steam")
                const returned=control(row).activeFocus
                // OK is meant to re-enter the details, never launch or scan.
                keyClick(Qt.Key_Select)
                compare(session.launches,data.returned ? 1 : 0)
                compare(session.installs,0)
                compare(root.requests,0)
                verify(panel.opened && !panel.showingSetup && !panel.reviewingInstall)
                verify(returned,"Return to "+row)
            } finally { root.gardenNavPartners=original }
        }
        function test_tvLauncherMoveScroll() {
            const window=root.Window.window,original=root.gardenNavPartners
            const w=window.width,h=window.height
            try {
                window.width=260
                window.height=182
                tv()
                for (let i=0;i<3;i++) keyClick(Qt.Key_Down)
                focused("companion_steam")
                fullyVisible("companion_steam")
                const previous=control("companion_steam").y
                root.gardenNavPartners={games:["gog","gogLibrary","heroic","retroarch","steam"]}
                tryVerify(()=>control("companion_steam").y>previous)
                focused("companion_steam")
                fullyVisible("companion_steam")
            } finally { root.gardenNavPartners=original;window.width=w;window.height=h }
        }
        function test_tvFirstScanFocus_data() {
            const cases=[]
            for (const row of test_tvInstalledGames_data()) {
                for (const step of ["launcher","scan","results","empty","back"])
                    cases.push({tag:row.tag+" "+step,client:row,step:step})
                for (const step of ["results","empty","back"])
                    cases.push({tag:row.tag+" "+step+" under dialog",client:row,step:step,covered:true})
            }
            return cases
        }
        function test_tvFirstScanFocus(data) {
            const session=root.appHandoff
            root.installed=data.step==="empty" ? [] : [{id:"1",title:"Oak",installed:true}]
            session.deferLibrary=true
            tv()
            for (let i=0;i<data.client.moves;i++) keyClick(Qt.Key_Down)
            if (data.step==="launcher") {
                switchWindows()
                keyClick(Qt.Key_Select)
                compare(session.launches,0)
                focused("companionOpen")
                return
            }
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            focused(data.client.scan)
            if (data.step==="scan") switchWindows()
            keyClick(Qt.Key_Select)
            compare(session.launches,0)
            compare(root.requests,1)
            compare(session.status,"checking")
            if (data.step==="back") keyClick(Qt.Key_Up)
            if (data.covered) {
                replyUnderDialog(()=>session.finishLibrary())
                compare(root.requests,1)
            } else {
                root.active=false
                session.finishLibrary()
                wait(0)
                root.active=true
            }
            const expected=data.step==="empty" ? data.client.scan :
                data.step==="back" ? "companionBack" : "tvGames"
            focused(expected)
            compare(session.launches,0)
            compare(root.played,"")
        }
        function test_tvInstalledGameControls_data() {
            const cases=[]
            for (const row of test_tvInstalledGames_data()) {
                cases.push({tag:row.tag+" controller",client:row,back:Qt.Key_Escape})
                cases.push({tag:row.tag+" remote after focus loss",client:row,back:Qt.Key_Back,away:true})
            }
            return cases
        }
        function test_tvInstalledGameControls(data) {
            const session=root.appHandoff
            tv()
            session.offer={valid:true,missing:true}
            for (let i=0;i<data.client.moves;i++) keyClick(Qt.Key_Down)
            const client=panel.client
            compare(session.status,"missing")
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Return)
            focused("companionCheckApproval")
            root.active=false
            session.held=client
            session.offer={valid:true}
            root.active=true
            tryCompare(session,"waiting",true,500)
            session.replyToSetup()
            focused("companionOpen")
            keyClick(Qt.Key_Return)
            focused("companionInstallCancel")
            compare(session.installs,0)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Return)
            compare(session.installs,1)
            session.finishInstall(true)
            focused("companionOpen")
            compare(session.launches,0)

            // Only the launcher can add games. Leave it before scanning.
            keyClick(Qt.Key_Return)
            compare(session.runningClient,client)
            compare(root.played,"")
            root.active=false
            root.installed=[{id:"1",title:"Oak",installed:true},{id:"2",title:"Fir",installed:true}]
            session.exitClient()
            root.active=true
            focused("companionOpen")
            keyClick(Qt.Key_Down)
            focused(data.client.scan)
            keyClick(Qt.Key_Return)
            focused("tvGames")
            keyClick(Qt.Key_Down)
            if (data.away) switchWindows()
            keyClick(Qt.Key_Return)
            compare(root.played,"2")
            root.active=false
            session.exitClient()
            root.active=true
            focused("tvGames")

            // LinuxGamepad sends Escape for the east button. Both controller
            // and remote should back up one level without losing the title.
            keyClick(data.back)
            verify(panel.opened)
            focused("companion_"+client)
            switchWindows()
            keyClick(Qt.Key_Return)
            compare(session.launches,2)
            if (data.away) switchWindows()
            focused("companionOpen")
            keyClick(Qt.Key_Down)
            if (data.away) switchWindows()
            focused(data.client.scan)
            keyClick(Qt.Key_Down)
            focused("tvGames")
            compare(control("tvGames").currentIndex,1)
            compare(root.requests,1)
            keyClick(data.back)
            keyClick(data.back)
            tryCompare(panel,"visible",false)
        }
        function test_tvSameNameGames_data() { return test_tvInstalledGames_data() }
        function test_tvSameNameGames(data) {
            const session=root.appHandoff
            root.installed=[{id:"123",title:"Fir",installed:true},{id:"17",title:"Oak",installed:true},
                            {id:"89",title:"Oak",installed:true},{id:"8",title:"Fir",installed:false}]
            tv()
            for (let i=0;i<data.moves;i++) keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused("tvGames")
            const games=control("tvGames")
            compare(games.currentItem.text,"Play  ·  Fir")
            const prefix=panel.steam ? "Steam ID " : "GOG ID "
            keyClick(Qt.Key_Down)
            verify(games.currentItem.text.includes(prefix+"17"))
            keyClick(Qt.Key_Down)
            verify(games.currentItem.text.includes(prefix+"89"))
            session.deferLaunch=true
            keyClick(Qt.Key_Select)
            focused("companionLaunchStatus")
            verify(control("companionLaunchStatus").text.includes(prefix+"89"))
            compare(root.played,"89")
            session.finishLaunch()
            session.exitClient()
            focused("tvGames")
            verify(games.currentItem.text.includes(prefix+"89"))
            // Refresh after the other edition disappears. Keep the selected
            // installation, and drop the extra text once the name is unique.
            root.installed=[root.installed[2],root.installed[0]]
            keyClick(Qt.Key_Back)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            focused(data.scan)
            keyClick(Qt.Key_Select)
            focused("tvGames")
            compare(games.currentIndex,0)
            compare(games.currentItem.text,"Play  ·  Oak")
            compare(session.launches,1)
        }
        function leaveForOwnerRepair(data) {
            const session=root.appHandoff,id=panel.client,installs=session.installs
            if (data.viaHome) {
                keyClick(Qt.Key_Left)
                focused("companion_"+id)
                for (let i=0;i<=data.client.moves;i++) keyClick(Qt.Key_Up)
                selectHome()
                keyClick(Qt.Key_Select)
                tryCompare(root,"screen",0)
                root.showSection(2)
            } else keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            // By the next visit the owner repair or approved reinstall is complete.
            session.incompleteClient=""
            session.offer.missing=false
            tv()
            compare(panel.client,id)
            focused("companion_"+id)
            compare(session.status,"ready")
            compare(session.installs,installs)
            compare(session.launches,1)
            compare(root.requests,1)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            focused(data.client.scan)
        }
        function revisitOwnerReview(stage) {
            const session=root.appHandoff,id=panel.client
            const checks=session.heldProbes
            if (stage==="checking") {
                session.offer.pending=true
                keyClick(Qt.Key_Select)
                compare(session.status,"checking")
                keyClick(Qt.Key_Back)
            } else {
                keyClick(Qt.Key_Select)
                focused("companionOpen")
                keyClick(Qt.Key_Select)
                focused("companionInstallCancel")
                keyClick(Qt.Key_Down)
                focused("companionInstallConfirm")
                if (stage==="home") {
                    keyClick(Qt.Key_Up)
                    keyClick(Qt.Key_Up)
                    selectHome()
                    keyClick(Qt.Key_Select)
                    tryCompare(root,"screen",0)
                    root.showSection(2)
                } else {
                    keyClick(Qt.Key_Back)
                    keyClick(Qt.Key_Back)
                }
            }
            tryCompare(panel,"visible",false)
            verify(!panel.reviewingInstall && !session.reviewReady)
            compare(session.installs,0)
            // The owner offer still exists. The old confirmation cannot carry over.
            session.offer.pending=false
            session.deferReview=true
            tv()
            compare(panel.client,id)
            focused("companion_"+id)
            keyClick(Qt.Key_Right)
            focused("companionOpen")
            compare(session.heldProbes,checks+(stage==="checking" ? 0 : 1))
            compare(session.installs,0)
            compare(session.launches,1)
            compare(root.requests,1)
        }
        function reinstallLauncher(data) {
            const session=root.appHandoff,steam=panel.steam
            // Losing the launcher during Play requires owner setup, but a
            // successful reinstall should still find this title by ID.
            session.offer.missing=true
            keyClick(Qt.Key_Select)
            focused("companionOpen")
            compare(session.status,"missing")
            compare(panel.titles.length,0)
            if (data.leaveMissing) {
                leaveForOwnerRepair(data)
                return
            }
            for (let attempt=0;attempt<2;attempt++) {
                keyClick(Qt.Key_Down)
                focused("companionSetup")
                keyClick(Qt.Key_Select)
                focused("companionCheckApproval")
                tryCompare(session,"waiting",true,500)
                session.offer.missing=false
                session.held=panel.client
                if (data.revisit && !attempt) revisitOwnerReview(data.revisit)
                else session.replyToSetup()
                focused("companionOpen")
                const checks=session.heldProbes
                keyClick(Qt.Key_Select)
                focused("companionInstallCancel")
                compare(session.heldProbes,checks+1)
                if (session.deferReview) {
                    keyClick(Qt.Key_Down)
                    focused("companionInstallCancel")
                    session.replyToHeld(true)
                    session.deferReview=false
                }
                compare(session.installs,attempt)
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                compare(session.installs,attempt+1)
                if (data.away) {
                    if (data.viaHome) {
                        // Reaching Home by D-pad crosses other launcher rows.
                        for (let i=0;i<=data.client.moves;i++) keyClick(Qt.Key_Up)
                        selectHome()
                        keyClick(Qt.Key_Select)
                        tryCompare(root,"screen",0)
                        root.showSection(2)
                    } else keyClick(Qt.Key_Back)
                    tryCompare(panel,"visible",false)
                    // Reopen Steam while installation still runs and
                    // Heroic after it has already finished.
                    if (steam) tv()
                }
                session.finishInstall(attempt===1,attempt===0 && steam)
                if (data.away && !steam) {
                    tv()
                    focused("companion_heroic")
                    keyClick(Qt.Key_Right)
                }
                focused("companionOpen")
                compare(session.launches,1)
                compare(root.requests,1)
                if (attempt===0 && data.repairAway) {
                    compare(session.status,steam ? "installDenied" : "installFailed")
                    leaveForOwnerRepair(data)
                    return
                }
                if (attempt===0 && !steam) {
                    // Check for a late installation before starting a fresh review.
                    session.offer.missing=true
                    keyClick(Qt.Key_Select)
                    compare(session.status,"missing")
                    compare(session.installs,1)
                }
            }
            compare(session.status,"ready")
            keyClick(Qt.Key_Down)
            focused(data.client.scan)
        }
        function test_tvRefreshReturn_data() {
            const cases=[]
            for (const client of test_tvInstalledGames_data()) {
                for (const retry of ["","changed","failed","incomplete","reinstall"]) {
                    const tag=client.tag+(retry ? " "+retry : "")
                    cases.push({tag,client,retry},{tag:tag+" removed",client,retry,removed:true})
                    if (retry==="reinstall" || retry==="incomplete")
                        cases.push({tag:tag+" Back after repair",client,retry,leaveReady:true},
                            {tag:tag+" Home after repair, removed",client,retry,leaveReady:true,viaHome:true,removed:true},
                            {tag:tag+" repaired after Back",client,retry,repairAway:true},
                            {tag:tag+" repaired after Home, removed",client,retry,repairAway:true,viaHome:true,removed:true})
                    if (retry==="reinstall") cases.push({tag:tag+" missing at Home",client,retry,leaveMissing:true,viaHome:true},
                        {tag:tag+" Back during approval",client,retry,revisit:"checking"},
                        {tag:tag+" Back during confirmation",client,retry,revisit:"back"},
                        {tag:tag+" Home during confirmation, removed",client,retry,revisit:"home",removed:true},
                        {tag:tag+" away",client,retry,away:true},
                        {tag:tag+" away removed",client,retry,away:true,removed:true},
                        {tag:tag+" via Home",client,retry,away:true,viaHome:true},
                        {tag:tag+" via Home removed",client,retry,away:true,viaHome:true,removed:true})
                }
                for (const first of ["empty","missing"]) {
                    const tag=client.tag+" "+first
                    cases.push({tag:tag+" then restored",client,first},{tag:tag+" still missing",client,first,removed:true},
                        {tag:tag+" restored after browsing",client,first,browse:true},
                        {tag:tag+" still missing after browsing",client,first,browse:true,removed:true})
                }
            }
            return cases
        }
        function test_tvRefreshReturn(data) {
            const session=root.appHandoff
            root.installed=[{id:"1",title:"Fir",installed:true},{id:"8",title:"Oak",installed:true}]
            tv()
            for (let i=0;i<data.client.moves;i++) keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused("tvGames")
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(root.played,"8")
            root.active=false
            const onResume=data.retry==="failed" && panel.steam
            if (onResume) {
                session.guideAvailable=true
                session.canResume=true
                root.active=true
                focused("companionResume")
            }
            session.exitClient(data.retry!=="failed")
            root.active=true
            if (onResume) {
                focused("companionStatus")
                keyClick(Qt.Key_Select)
                compare(session.resumptions,0)
                compare(root.requests,1)
                keyClick(Qt.Key_Down)
            }
            if (data.retry!=="failed") focused("tvGames")
            if (data.retry==="changed") {
                session.deferLaunch=true
                keyClick(Qt.Key_Select)
                compare(session.status,"starting")
                session.status="changed"
                session.deferLaunch=false
            }
            if (data.retry==="reinstall") {
                reinstallLauncher(data)
            } else if (data.retry==="incomplete") {
                // An owner can repair the same launcher without reinstalling.
                // Play can detect damage immediately or after checking the title.
                if (panel.steam) session.deferLaunch=true
                else session.incompleteClient=panel.client
                keyClick(Qt.Key_Select)
                if (panel.steam) {
                    compare(session.status,"starting")
                    session.status="incomplete"
                    session.deferLaunch=false
                }
                focused("companionOpen")
                compare(control("companionOpen").text,"Check again")
                compare(panel.titles.length,0)
                verify(!control("companionSetup").visible)
                if (data.repairAway) leaveForOwnerRepair(data)
                else {
                    session.incompleteClient=""
                    keyClick(Qt.Key_Select)
                    compare(session.status,"ready")
                    compare(session.launches,1)
                    compare(root.requests,1)
                    keyClick(Qt.Key_Down)
                    focused(data.client.scan)
                }
            } else if (data.retry) {
                focused("companionOpen")
                compare(control("companionOpen").text,"Try again")
                compare(panel.titles.length,0)
            } else {
                keyClick(Qt.Key_Back)
                keyClick(Qt.Key_Right)
                keyClick(Qt.Key_Down)
                focused(data.client.scan)
            }
            if (data.leaveReady) leaveForOwnerRepair(data)
            // Duplicate titles require matching the previous selection by ID.
            const library=[{id:"3",title:"Ash",installed:true},{id:"4",title:"Elm",installed:true},
                           {id:"1",title:"Fir",installed:true},{id:"2",title:"Oak",installed:true},
                           {id:"8",title:data.retry ? "Oak II" : "Oak",installed:!data.removed}]
            const browseLibrary=data.browse && data.first==="missing"
            if (data.first) {
                // Refresh again without picking a replacement game.
                root.installed=data.first==="empty" ? [] : library.slice(0,-1)
                keyClick(Qt.Key_Select)
                tryCompare(session,"status","ready")
                if (data.first==="missing") {
                    focused("companionStatus")
                    keyClick(Qt.Key_Left)
                    keyClick(Qt.Key_Right)
                    keyClick(Qt.Key_Down)
                } else verify(control("emptyGames").visible)
                focused(data.client.scan)
                if (data.browse) {
                    // Cross another launcher's row without choosing a replacement.
                    const steam=panel.steam
                    keyClick(Qt.Key_Left)
                    keyClick(steam ? Qt.Key_Up : Qt.Key_Down)
                    focused(steam ? "companion_heroic" : "companion_steam")
                    if (browseLibrary) {
                        // The other launcher can use the same ID for a different game.
                        root.installed=[library[0],{id:"8",title:"Birch",installed:true}]
                        keyClick(Qt.Key_Right)
                        keyClick(Qt.Key_Down)
                        keyClick(Qt.Key_Select)
                        focused("tvGames")
                        compare(control("tvGames").currentIndex,0)
                        keyClick(Qt.Key_Left)
                    }
                    keyClick(steam ? Qt.Key_Down : Qt.Key_Up)
                    keyClick(Qt.Key_Right)
                    keyClick(Qt.Key_Down)
                    focused(data.client.scan)
                }
            }
            root.installed=library
            session.deferLibrary=true
            keyClick(Qt.Key_Select)
            compare(session.status,"checking")
            compare(root.requests,browseLibrary ? 4 : data.first ? 3 : 2)
            // Also cover a reply received while Home is inactive.
            if (panel.steam) root.active=false
            session.finishLibrary()
            wait(0)
            root.active=true
            compare(control("tvGames").currentIndex,data.removed ? -1 : 4)
            if (data.removed) {
                focused("companionStatus")
                fullyVisible("companionStatus")
                verify(control("companionStatus").text.includes("no longer listed"))
                keyClick(Qt.Key_Select)
                compare(session.launches,1)
                keyClick(Qt.Key_Down)
            }
            focused("tvGames")
            const games=control("tvGames")
            compare(games.currentIndex,data.removed ? 0 : 4)
            if (data.first && data.removed) {
                // The viewer chose Ash. A returning game must not take it back.
                keyClick(Qt.Key_Up)
                focused(data.client.scan)
                root.installed=[{id:"8",title:"Alder",installed:true},library[0]]
                keyClick(Qt.Key_Select)
                session.finishLibrary()
                focused("tvGames")
                compare(games.currentIndex,1)
            }
            tryVerify(()=>games.currentItem?.remoteFocus && games.currentItem.y>=games.contentY &&
                games.currentItem.y+games.currentItem.height<=games.contentY+games.height)
            compare(session.launches,1)
            keyClick(Qt.Key_Select)
            compare(session.launches,2)
            compare(root.played,data.removed ? "3" : "8")
        }
        function test_tvChangedGameSwitchLauncher() {
            const session=root.appHandoff
            root.installed=[{id:"8",title:"Oak",installed:true}]
            tv()
            panel.choose(2)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused("tvGames")
            session.deferLaunch=true
            keyClick(Qt.Key_Select)
            compare(session.status,"starting")
            session.status="changed"
            focused("companionOpen")
            // Leave Heroic instead of retrying. Steam can reuse that ID.
            keyClick(Qt.Key_Left)
            keyClick(Qt.Key_Down)
            focused("companion_steam")
            root.installed=[{id:"1",title:"Ash",installed:true},{id:"8",title:"Pine",installed:true}]
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused("tvGames")
            compare(control("tvGames").currentIndex,0)
            compare(session.launches,0)
        }
        function test_tvTitleAfterLayout_data() {
            return [{tag:"first line"},{tag:"after scrolling",scroll:true}]
        }
        function test_tvTitleAfterLayout(data) {
            const window=root.Window.window,w=window.width,h=window.height
            const original=root.gardenNavPartners
            try {
                window.width=260
                window.height=160
                root.installed=[{id:"1",title:"Oak",installed:true},
                    {id:"2",title:"Garden Railway – "+"Adventure ".repeat(12)+"Edition",installed:true}]
                tv()
                panel.choose(3)
                keyClick(Qt.Key_Right)
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                focused("tvGames")
                const games=control("tvGames"),view=panel.contentItem
                const top=()=>games.currentItem.mapToItem(view,0,0).y
                const listY=()=>games.mapToItem(view.contentItem,0,0).y
                keyClick(Qt.Key_Down)
                waitForRendering(games)
                tryVerify(()=>games.currentItem.height>view.height && Math.abs(top())<1)
                if (data.scroll) {
                    keyClick(Qt.Key_Down)
                    verify(top()<0)
                }
                const before=top(),position=listY()
                // A late layout can shorten the column above the selected row.
                // Removing a launcher reproduces the shift without a timing race.
                root.gardenNavPartners={games:original.games.slice(1)}
                tryVerify(()=>listY()<position)
                tryVerify(()=>Math.abs(top()-before)<1,1000,"Keep the same line in view")
                focused("tvGames")
                compare(games.currentIndex,1)
                compare(root.appHandoff.launches,0)
            } finally { root.gardenNavPartners=original; window.width=w; window.height=h }
        }
        function test_tvShortGameReturn_data() {
            return test_tvInstalledGames_data().concat([{tag:"Steam without Guide",moves:3,noGuide:true}])
        }
        function test_tvShortGameReturn(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            try {
                window.width=260
                window.height=data.moves===2 ? 160 : 182
                const titles=[]
                for (let i=0;i<10;i++) titles.push({id:String(i+1),title:"Game "+i,installed:true})
                titles[3].title="Garden Railway – Winter"
                titles[4].title="Garden Railway – Summer"
                titles[5].title="Garden Railway – "+"Adventure ".repeat(9)+"Edition"
                root.installed=titles
                tv()
                for (let i=0;i<data.moves;i++) keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Right)
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                focused("tvGames")
                const games=control("tvGames"),view=panel.contentItem
                function highlighted(index) {
                    compare(games.currentIndex,index)
                    verify(games.activeFocus)
                    // The list can contain the row while the outer panel clips it.
                    tryVerify(()=>{
                        const row=games.currentItem
                        if (!row || !row.remoteFocus) return false
                        const top=row.mapToItem(view,0,0).y
                        return top>=-1 && top+row.height<=view.height+1 &&
                            row.y>=games.contentY && row.y+row.height<=games.contentY+games.height
                    },1000,"Selected title must fit in both viewports")
                    const row=games.currentItem
                    verify(!row.contentItem.truncated,"The selected edition must be readable before launch")
                    verify(row.contentItem.contentHeight<=row.availableHeight+1)
                }
                highlighted(0)
                keyClick(Qt.Key_PageDown)
                highlighted(3)
                keyClick(Qt.Key_Down)
                highlighted(4)
                keyClick(Qt.Key_Down)
                // A name longer than the viewport can be read before
                // moving on to the next game.
                const top=()=>games.currentItem.mapToItem(view,0,0).y
                tryVerify(()=>games.currentItem.height>view.height && Math.abs(top())<1)
                verify(!games.currentItem.contentItem.truncated)
                keyClick(Qt.Key_Down)
                compare(games.currentIndex,5)
                verify(top()<0)
                keyClick(Qt.Key_Up)
                compare(games.currentIndex,5)
                verify(Math.abs(top())<1)
                keyClick(Qt.Key_Up)
                highlighted(4)
                keyClick(Qt.Key_Up)
                highlighted(3)
                keyClick(Qt.Key_PageDown)
                highlighted(6)
                keyClick(Qt.Key_Down)
                highlighted(7)
                window.height=144
                tryVerify(()=>view.height>=games.rowHeight && view.height<2*games.rowHeight)
                highlighted(7)
                keyClick(Qt.Key_Up)
                highlighted(6)
                keyClick(Qt.Key_PageUp)
                highlighted(3)
                compare(session.launches,0)
                if (data.noGuide) session.resumeProblem="Guide is unavailable. Quit the app to return to Home."
                keyClick(Qt.Key_Select)
                compare(root.played,"4")
                if (data.noGuide) {
                    // The short display automatically shows the fallback while launching.
                    focused("resumeProblem")
                    root.active=false
                    session.exitClient()
                    root.active=true
                    focused("tvGames")
                    highlighted(3)
                    compare(session.launches,1)
                    return
                }
                root.active=false
                session.guideAvailable=true
                session.canResume=true
                root.active=true
                focused("companionResume")
                session.exitClient()
                focused("companionStatus")
                keyClick(Qt.Key_Select)
                keyClick(Qt.Key_Down)
                focused("tvGames")
                highlighted(3)
                compare(session.launches,1)
                compare(session.resumptions,0)
            } finally { window.width=w; window.height=h }
        }
        function test_tvInstalledGames(data) {
            root.installed=[{id:"1",title:"A",installed:true},{id:"2",title:"B",installed:false},
                            {id:"3",title:"C",installed:true},{id:"4",title:"D",installed:true},
                            {id:"5",title:"E",installed:true}]
            tv()
            for (let i=0;i<data.moves;i++) keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            focused(data.scan)
            keyClick(Qt.Key_Select)
            focused("tvGames")
            const games=control("tvGames")
            compare(games.count,4)
            compare(root.requests,1)
            compare(root.played,"")
            keyClick(Qt.Key_Up)
            focused(data.scan)
            keyClick(Qt.Key_Down)
            focused("tvGames")
            for(let j=0;j<3;j++) keyClick(Qt.Key_Down)
            compare(games.currentIndex,3)
            compare(root.played,"")
            keyClick(Qt.Key_Select)
            compare(root.played,"5")
            root.active=false
            root.active=true
            root.appHandoff.exitClient()
            focused("tvGames")
            compare(games.currentIndex,3)
            keyClick(Qt.Key_Back)
            focused("companion_"+panel.client)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            tryCompare(sourceTile,"activeFocus",true)
        }
        function test_tvCancelLaunch_data() {
            return [
                {tag:"Jellyfin",id:"jellyfin",index:0},
                {tag:"Steam",id:"steam",index:3},
                {tag:"RetroArch",id:"retroarch",index:4},
                {tag:"Steam title",id:"steam",index:3,title:true},
                {tag:"Heroic title",id:"heroic",index:2,title:true}
            ]
        }
        function beginTvLaunch(data) {
            const session=root.appHandoff
            session.installingClient=data.id
            session.deferLaunch=true
            tv(data.index ? "games" : "films")
            if (data.index) panel.choose(data.index)
            session.finishInstall(true)
            focused("companionOpen")
            if (data.title) {
                root.installed=[{id:"1",title:"Oak",installed:true}]
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                focused("tvGames")
            }
            keyClick(Qt.Key_Select)
            compare(session.status,"starting")
            focused("companionLaunchStatus")
        }
        function test_tvCancelLaunch(data) {
            const session=root.appHandoff
            beginTvLaunch(data)
            verify(panel.helper.includes("Back"))
            keyClick(Qt.Key_Back)
            // The observer or library check finishes after the viewer left.
            session.finishLaunch()
            compare(session.launches,0)
            tryCompare(panel,"visible",false)
            tryCompare(sourceTile,"activeFocus",true)
            compare(session.installs,0)
        }
        function test_tvCoveredLaunch_data() { return test_tvCancelLaunch_data() }
        function test_tvCoveredLaunch(data) {
            const session=root.appHandoff
            beginTvLaunch(data)
            root.systemStill=!data.title
            notice.open()
            try {
                tryCompare(notice,"activeFocus",true)
                // A late launcher reply must not open over a newer dialog,
                // even while the Games panel is still fading away.
                session.finishLaunch()
                compare(session.launches,0)
                tryCompare(panel,"visible",false,1000)
                verify(notice.activeFocus)
                if (data.title) compare(panel.pendingGameReturn.id,"1")
            } finally {
                root.systemStill=true
                notice.close()
            }
        }
        function test_tvCancelledGameReturn_data() {
            return [{tag:"Steam controller Back",index:3,key:Qt.Key_Escape},
                    {tag:"Heroic Back button",index:2,button:true},
                    {tag:"Heroic game removed",index:2,key:Qt.Key_Back,removed:true},
                    {tag:"Steam interrupted rescan",index:3,key:Qt.Key_Back,interrupt:true},
                    {tag:"Heroic interrupted rescan and game removed",index:2,key:Qt.Key_Escape,interrupt:true,removed:true},
                    {tag:"Steam launcher removed",index:3,key:Qt.Key_Back,dropLauncher:true},
                    {tag:"Heroic still installing",index:3,key:Qt.Key_Back,installing:true}]
        }
        function test_tvCancelledGameReturn(data) {
            const session=root.appHandoff
            root.installed=[{id:"1",title:"Fir",installed:true},{id:"8",title:"Oak",installed:true}]
            session.deferLaunch=true
            if (data.installing) session.installingClient="heroic"
            tv()
            for (let i=0;i<data.index;i++) keyClick(Qt.Key_Down)
            const launcher=panel.client
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused("tvGames")
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused("companionLaunchStatus")
            compare(root.played,"8")
            if (data.button) {
                keyClick(Qt.Key_Up)
                focused("companionBack")
                keyClick(Qt.Key_Select)
            } else keyClick(data.key)
            session.finishLaunch()
            tryCompare(panel,"visible",false)
            compare(session.launches,0)
            if (data.dropLauncher) {
                const catalog=root.gardenNavPartners
                try { root.gardenNavPartners={games:catalog.games.filter(id=>id!==launcher)} }
                finally { root.gardenNavPartners=catalog }
            }
            root.installed=[{id:"3",title:"Oak",installed:true},{id:"1",title:"Fir",installed:true},
                            {id:"8",title:"Oak",installed:!data.removed}]
            tv()
            if (data.installing) {
                focused("companion_heroic")
                verify(panel.installing)
                keyClick(Qt.Key_Down)
            }
            compare(panel.client,data.dropLauncher ? "gog" : launcher)
            compare(root.requests,1)
            if (data.dropLauncher) return
            if (data.interrupt) {
                session.deferLibrary=true
                keyClick(Qt.Key_Right)
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                compare(session.status,"checking")
                keyClick(data.key)
                tryCompare(panel,"visible",false)
                session.finishLibrary()
                session.deferLibrary=false
                tv()
                compare(session.launches,0)
                compare(root.requests,2)
                compare(panel.client,launcher)
            }
            focused("companion_"+launcher)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused(data.removed ? "companionStatus" : "tvGames")
            compare(control("tvGames").currentIndex,data.removed ? -1 : 2)
            if (data.removed) keyClick(Qt.Key_Select)
            compare(session.launches,0)
            compare(root.requests,data.interrupt ? 3 : 2)
            if (data.installing) {
                session.finishInstall(true)
                focused("tvGames")
                compare(control("tvGames").currentIndex,2)
            }
        }
        function test_tvShortLaunch_data() { return test_tvCancelLaunch_data() }
        function test_tvShortLaunch(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            try {
                window.width=320
                window.height=216
                session.deferLaunch=true
                tv(data.index ? "games" : "films")
                if (data.index) {
                    for (let i=0;i<data.index;i++) keyClick(Qt.Key_Down)
                    keyClick(Qt.Key_Right)
                }
                if (data.title) {
                    root.installed=[{id:"1",title:"Oak",installed:true},{id:"2",title:"Fir",installed:true}]
                    keyClick(Qt.Key_Down)
                    keyClick(Qt.Key_Select)
                    focused("tvGames")
                    keyClick(Qt.Key_Down)
                }
                keyClick(Qt.Key_Select)
                compare(session.status,"starting")
                fullyVisible("companionLaunchStatus")
                const message=control("companionLaunchStatus")
                verify(message.text.includes(panel.labels[data.id]) && message.text.includes("Back"))
                if (data.title) verify(message.text.includes("Fir") && !message.text.includes("Oak"))
                keyClick(Qt.Key_Select)
                compare(session.launches,0)
                keyClick(Qt.Key_Up)
                focused("companionBack")
                fullyVisible("companionBack")
                if (!data.title) {
                    keyClick(Qt.Key_Select)
                    session.finishLaunch()
                    tryCompare(panel,"visible",false)
                    compare(session.launches,0)
                    return
                }
                keyClick(Qt.Key_Down)
                focused("companionLaunchStatus")
                session.finishLaunch()
                compare(root.played,"2")
                verify(!message.visible)
                root.active=false
                session.canResume=true
                root.active=true
                focused("companionResume")
                session.exitClient()
                focused("companionStatus")
                keyClick(Qt.Key_Down)
                focused("tvGames")
                compare(control("tvGames").currentIndex,1)
                compare(session.launches,1)
            } finally { window.width=w; window.height=h }
        }
        function test_tvGameDeploymentLost_data() {
            return [{tag:"Steam damaged before scan",moves:3,result:"incomplete",scan:true},
                    {tag:"Heroic removed before scan",moves:2,result:"missing",scan:true},
                    {tag:"Steam removed before Play",moves:3,result:"missing"},
                    {tag:"Heroic damaged before Play",moves:2,result:"incomplete"},
                    {tag:"Heroic removed during launch",moves:2,result:"missing",late:true},
                    {tag:"Steam damaged during launch",moves:3,result:"incomplete",late:true}]
        }
        function test_tvGameDeploymentLost(data) {
            const session=root.appHandoff
            root.installed=[{id:"1",title:"Oak",installed:true}]
            tv()
            for (let i=0;i<data.moves;i++) keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            if (!data.scan) {
                keyClick(Qt.Key_Select)
                focused("tvGames")
            }
            if (data.late) session.deferLaunch=true
            else if (data.result==="missing") session.offer.missing=true
            else session.incompleteClient=panel.client
            keyClick(Qt.Key_Select)
            if (data.late) {
                compare(session.status,"starting")
                session.status=data.result
            }
            compare(session.status,data.result)
            verify(!control("tvGames").visible)
            focused("companionOpen")
            compare(control("companionOpen").text,"Check again")
            if (data.result==="missing") {
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                focused("companionCheckApproval")
                keyClick(Qt.Key_Back)
            } else {
                verify(!control("companionSetup").visible)
                session.incompleteClient=""
                keyClick(Qt.Key_Select)
                compare(session.status,"ready")
                focused("companionOpen")
            }
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            compare(session.launches,0)
            compare(session.installs,0)
        }
        function test_tvLaunchRecovery_data() {
            return [
                {tag:"removed",result:"missing",setup:true},
                {tag:"revoked",result:"unavailable",setup:false},
                {tag:"failed",result:"failed",setup:false}
            ]
        }
        function test_tvLaunchRecovery(data) {
            const session=root.appHandoff
            session.deferLaunch=true
            tv("music")
            keyClick(Qt.Key_Select)
            compare(session.status,"starting")
            keyClick(Qt.Key_Select)
            session.status=data.result
            focused("companionOpen")
            compare(control("companionSetup").visible,data.setup)
            if (data.setup) {
                compare(control("companionOpen").text,"Check again")
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                focused("companionCheckApproval")
            }
            compare(session.launches,0)
            compare(session.installs,0)
        }
        function test_tvBackAfterLaunch_data() {
            return [{tag:"Back key",key:Qt.Key_Back},{tag:"Back with OK",key:Qt.Key_Select}]
        }
        function test_tvBackAfterLaunch(data) {
            const session=root.appHandoff
            session.deferLaunch=true
            tv()
            panel.choose(3)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Select)
            compare(session.status,"starting")
            root.active=false
            root.active=true
            keyClick(Qt.Key_Up)
            focused("companionBack")
            session.finishLaunch()
            compare(session.launches,1)
            session.canResume=true
            keyClick(data.key)
            compare(session.resumptions,0)
            tryCompare(panel,"visible",false)
            compare(session.runningClient,"steam")
            tv()
            focused("companionResume")
            keyClick(Qt.Key_Select)
            compare(session.resumptions,1)
            compare(session.launches,1)
        }
        function test_tvBackDuringExit_data() {
            return test_tvInstall_data().concat([
                {tag:"Steam title",area:"games",moves:3,title:true},
                {tag:"Heroic title after focus loss",area:"games",moves:2,title:true,inactive:true},
                {tag:"Jellyfin crash",area:"music",moves:0,crash:true}
            ])
        }
        function test_tvBackDuringExit(data) {
            const session=root.appHandoff
            tv(data.area)
            if (data.moves) { panel.choose(data.moves); keyClick(Qt.Key_Right) }
            if (data.title) {
                root.installed=[{id:"1",title:"Oak",installed:true}]
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                focused("tvGames")
            }
            keyClick(Qt.Key_Select)
            compare(session.launches,1)
            session.canResume=true
            focused("companionResume")
            keyClick(Qt.Key_Up)
            focused("companionBack")
            // The client finishes between moving to Back and pressing OK.
            if (data.inactive) root.active=false
            session.exitClient(!data.crash)
            root.active=true
            wait(0)
            keyClick(Qt.Key_Select)
            compare(session.launches,1)
            compare(session.resumptions,0)
            tryCompare(panel,"visible",false,500)
            tryCompare(sourceTile,"activeFocus",true)
        }
        function test_tvScanWhileBrowsing_data() {
            return [{tag:"Steam row"},
                    {tag:"Heroic status",heroic:true,details:true},
                    {tag:"Steam row under dialog",covered:true},
                    {tag:"Heroic empty library",heroic:true,empty:true},
                    {tag:"Steam moved after reply",lateMove:true},
                    {tag:"Steam removed during refresh",refresh:true,removed:true},
                    {tag:"Heroic refresh",heroic:true,refresh:true}]
        }
        function test_tvScanWhileBrowsing(data) {
            const session=root.appHandoff
            root.installed=data.empty ? [] : [{id:"1",title:"Oak",installed:true},{id:"2",title:"Fir",installed:true}]
            tv()
            panel.choose(data.heroic ? 2 : 3)
            const row="companion_"+panel.client
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            if (data.refresh) {
                keyClick(Qt.Key_Select)
                focused("tvGames")
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Back)
                keyClick(Qt.Key_Right)
                keyClick(Qt.Key_Down)
            }
            session.deferLibrary=true
            keyClick(Qt.Key_Select)
            compare(session.status,"checking")
            keyClick(Qt.Key_Up)
            focused("companionBack")
            // A reply can arrive before or after returning to the launcher,
            // including while a different dialog has the remote.
            if (data.lateMove) session.finishLibrary()
            keyClick(Qt.Key_Down)
            if (data.details) keyClick(Qt.Key_Right)
            if (data.covered) replyUnderDialog(()=>session.finishLibrary())
            else if (data.removed) session.status="missing"
            else if (!data.lateMove) session.finishLibrary()
            wait(0)
            const target=control(data.details ? "companionStatus" : row)
            const retained=target.activeFocus
            keyClick(Qt.Key_Select)
            compare(session.launches,0)
            compare(root.requests,data.refresh ? 2 : 1)
            verify(retained)
            if (data.details) keyClick(Qt.Key_Down)
            focused("companionOpen")
            keyClick(Qt.Key_Down)
            if (data.removed) {
                verify(!control("tvGames").visible)
                focused("companionSetup")
                return
            }
            focused(data.heroic ? "scanHeroic" : "scanSteam")
            if (!data.empty) {
                keyClick(Qt.Key_Down)
                focused("tvGames")
                compare(control("tvGames").currentIndex,data.refresh ? 1 : 0)
            }
        }
        function test_tvBackDuringLibraryCheck() {
            const session=root.appHandoff
            session.deferLibrary=true
            root.installed=[{id:"1",title:"Oak",installed:true}]
            tv()
            panel.choose(3)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(session.status,"checking")
            keyClick(Qt.Key_Up)
            verify(control("companionBack").activeFocus)
            session.finishLibrary()
            wait(0)
            keyClick(Qt.Key_Select)
            compare(session.launches,0)
            tryCompare(panel,"visible",false,500)
        }
        function test_tvBackDuringWithdrawal() {
            const session=root.appHandoff
            session.deferReview=true
            session.held="jellyfin"
            tv("films")
            keyClick(Qt.Key_Select)
            focused("companionInstallCancel")
            keyClick(Qt.Key_Up)
            focused("companionBack")
            session.replyToHeld(false)
            compare(session.status,"approvalLost")
            verify(!panel.reviewingInstall)
            keyClick(Qt.Key_Select)
            tryCompare(panel,"visible",false,500)
            compare(session.installs,0)
        }
        function test_tvExitOnResume_data() {
            return test_tvInstall_data().concat([
                {tag:"Steam title",id:"steam",area:"games",moves:3,title:true},
                {tag:"Heroic after focus loss",id:"heroic",area:"games",moves:2,inactive:true},
                {tag:"Jellyfin window lost",id:"jellyfin",area:"music",lost:true},
                {tag:"Steam crash",id:"steam",area:"games",moves:3,crash:true},
                {tag:"Jellyfin under dialog",id:"jellyfin",area:"films",covered:true},
                {tag:"Steam title under dialog",id:"steam",area:"games",moves:3,title:true,covered:true,lost:true},
                {tag:"Jellyfin exits before Resume confirms",id:"jellyfin",area:"films",pending:true},
                {tag:"Steam loses game window during Resume",id:"steam",area:"games",moves:3,title:true,pending:true,lost:true},
                {tag:"Heroic exits under dialog during Resume",id:"heroic",area:"games",moves:2,title:true,pending:true,covered:true},
                {tag:"Jellyfin Resume timed out",id:"jellyfin",area:"films",timeouts:1},
                {tag:"Steam retry timed out",id:"steam",area:"games",moves:3,title:true,timeouts:2,lost:true},
                {tag:"Resume retry accepted",id:"jellyfin",area:"music",timeouts:1,resume:true},
                {tag:"Steam returns after a confirmed Resume",id:"steam",area:"games",moves:3,title:true,resume:true},
                {tag:"Resume accepted",id:"jellyfin",area:"films",resume:true}
            ])
        }
        function test_tvExitOnResume(data) {
            const window=root.Window.window
            const w=window.width,h=window.height
            try {
                if (data.lost || data.resume) {
                    window.width=260
                    window.height=182
                    tryCompare(panel.parent,"height",182)
                }
                exitOnResume(data)
            } finally { window.width=w; window.height=h }
        }
        function exitOnResume(data) {
            const session=root.appHandoff
            session.installingClient=data.id
            tv(data.area)
            for (let i=0;i<data.moves;i++) keyClick(Qt.Key_Down)
            session.finishInstall(true)
            focused("companionOpen")
            if (data.title) {
                root.installed=[{id:"1",title:"Oak",installed:true},{id:"2",title:"Pine",installed:true}]
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                focused("tvGames")
                keyClick(Qt.Key_Down)
            }
            keyClick(Qt.Key_Select)
            compare(session.launches,1)
            root.active=false
            session.guideAvailable=true
            session.canResume=true
            root.active=true
            focused("companionResume")
            const timeouts=data.timeouts || 0
            for (let i=0;i<timeouts;i++) {
                session.deferResume=true
                keyClick(Qt.Key_Select)
                compare(session.resumptions,i+1)
                // The native focus helper notifies Home even if a second
                // timeout produces the same message as the first.
                session.resumeProblem="Couldn’t switch windows. Try again or quit the app to return."
                session.changed()
                focused("companionResume")
                session.deferResume=false
            }
            if (data.resume) {
                keyClick(Qt.Key_Select)
                compare(session.resumptions,timeouts+1)
                session.exitClient()
                focused(data.title ? "tvGames" : "companionOpen")
                if (data.title) compare(control("tvGames").currentIndex,1)
                return
            }
            if (data.pending) {
                // Resume sent a command, but the compositor has not switched.
                // Another OK must not relaunch an app that exits in that gap.
                session.deferResume=true
                keyClick(Qt.Key_Select)
                compare(session.resumptions,1)
                focused("companionResume")
            }
            // The client can exit while OK intended for Resume is in flight.
            if (data.inactive) root.active=false
            if (data.covered) notice.open()
            try {
                if (data.covered) tryCompare(notice,"activeFocus",true)
                if (data.lost) { session.canResume=false; wait(0) }
                if (data.covered) verify(notice.activeFocus)
                session.exitClient(!data.crash)
                if (data.covered) verify(notice.activeFocus)
            } finally { if (data.covered) notice.close() }
            root.active=true
            wait(0)
            keyClick(Qt.Key_Select)
            compare(session.launches,1)
            compare(session.resumptions,data.pending ? 1 : timeouts)
            compare(session.installs,0)
            focused("companionStatus")
            fullyVisible("companionStatus")
            verify(control("companionStatus").text.includes(panel.labels[data.id]))
            keyClick(Qt.Key_Down)
            focused(data.title ? "tvGames" : "companionOpen")
            if (data.title) compare(control("tvGames").currentIndex,1)
            if (data.crash) {
                // Opening the launcher directly has no game to recover.
                compare(control("companionOpen").text,"Try again")
                keyClick(Qt.Key_Select)
                compare(control("companionOpen").text,"Open Steam")
                compare(root.requests,0)
                compare(session.launches,1)
            } else {
                keyClick(Qt.Key_Select)
                compare(session.launches,2)
                compare(root.launched,data.id)
            }
        }
        function test_tvGuideFromGame() {
            const session=root.appHandoff
            root.installed=[{id:"1",title:"Oak",installed:true},{id:"2",title:"Pine",installed:true}]
            tv()
            panel.choose(3)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused("tvGames")
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(root.played,"2")
            compare(session.launches,1)
            root.active=false
            session.guideAvailable=true
            verify(panel.helper.includes("Guide"))
            session.canResume=true
            const resume=control("companionResume")
            verify(!resume.enabled)
            keyClick(Qt.Key_Select)
            compare(session.resumptions,0)
            root.active=true
            focused("companionResume")
            verify(resume.remoteFocus)
            compare(resume.text,"Resume Steam")
            verify(!control("tvGames").visible)
            verify(!control("companionOpen").enabled)
            keyClick(Qt.Key_Up)
            focused("companionBack")
            keyClick(Qt.Key_Down)
            focused("companionResume")
            keyClick(Qt.Key_Return)
            compare(session.resumptions,1)
            verify(!resume.visible)
            keyClick(Qt.Key_Select)
            compare(session.resumptions,1)
            compare(session.launches,1)
            verify(panel.opened)
            root.active=false
            root.active=true
            session.canResume=true
            focused("companionResume")
            session.exitClient()
            focused("companionStatus")
            verify(control("companionStatus").text.includes("game list"))
            keyClick(Qt.Key_Down)
            focused("tvGames")
            compare(control("tvGames").currentIndex,1)
            verify(!resume.visible)
        }
        function selectHome() {
            const home=control("companionHome"),back=control("companionBack")
            verify(home.visible,"Home is available without Guide or a Start key")
            focused("companionBack")
            keyClick(Qt.Key_Left)
            focused("companionHome")
            fullyVisible("companionHome")
            verify(home.x>=0 && home.x+home.width<=back.x)
            verify(!home.contentItem.truncated && !back.contentItem.truncated)
        }
        function test_tvHome_data() {
            return [{tag:"Compact remote",small:true},
                    {tag:"Cancel launch",starting:true},
                    {tag:"Cancel review",review:true},
                    {tag:"Pending owner check",review:true,pending:true},
                    {tag:"Approval withdrawn",review:true,lost:true},
                    {tag:"Install continues",installing:true},
                    {tag:"Client exits",running:true}]
        }
        function test_tvHome(data) {
            const session=root.appHandoff,window=root.Window.window,w=window.width,h=window.height
            try {
                if (data.small) { window.width=202; window.height=160 }
                if (data.review || data.installing) session.held="steam"
                if (data.pending) session.deferReview=true
                if (data.starting) session.deferLaunch=true
                tv()
                if (!data.small) {
                    panel.choose(3)
                    keyClick(Qt.Key_Right)
                    keyClick(Qt.Key_Select)
                    if (data.review || data.installing) focused("companionInstallCancel")
                    if (data.installing) {
                        keyClick(Qt.Key_Down)
                        keyClick(Qt.Key_Select)
                        focused("companion_steam")
                        for (let i=0;i<3;i++) keyClick(Qt.Key_Up)
                    } else if (data.running) {
                        session.canResume=true
                        focused("companionResume")
                    } else if (data.starting) focused("companionLaunchStatus")
                }
                keyClick(Qt.Key_Up)
                selectHome()
                if (data.lost) session.status="approvalLost"
                if (data.running) session.exitClient()
                if (data.small) {
                    keyClick(Qt.Key_Right)
                    focused("companionBack")
                    keyClick(Qt.Key_Left)
                    keyClick(Qt.Key_Down)
                    focused("companion_gog")
                    keyClick(Qt.Key_Up)
                    selectHome()
                }
                if (data.pending) verify(session.checkingHeld)
                else switchWindows()
                focused("companionHome")
                keyClick(Qt.Key_Select)
                tryCompare(panel,"visible",false)
                tryCompare(root,"screen",0)
                if (data.starting) session.finishLaunch()
                if (data.pending) session.replyToHeld(true)
                compare(session.launches,data.running ? 1 : 0)
                compare(session.resumptions,0)
                compare(session.installs,data.installing ? 1 : 0)
                verify(!session.reviewReady && !session.checkingHeld)
                if (data.installing) {
                    compare(session.installingClient,"steam")
                    session.finishInstall(true)
                    tv()
                    focused("companion_steam")
                } else if (data.review && !data.lost) {
                    // Remember which app the viewer was setting up, never the confirmation.
                    const checks=session.heldProbes
                    tv()
                    compare(panel.client,"steam")
                    focused("companion_steam")
                    verify(!panel.reviewingInstall && !session.reviewReady)
                    keyClick(Qt.Key_Right)
                    keyClick(Qt.Key_Select)
                    focused("companionInstallCancel")
                    compare(session.heldProbes,checks+1)
                    compare(session.installs,0)
                }
            } finally { window.width=w; window.height=h }
        }
        function test_tvGameEndsOnWayHome_data() {
            return [{tag:"Steam",index:3}, {tag:"Heroic removed",index:2,removed:true},
                    {tag:"Heroic crash at Home",index:2,crash:true},
                    {tag:"Steam crash at Back, removed",index:3,crash:true,back:true,removed:true}]
        }
        function test_tvGameEndsOnWayHome(data) {
            const session=root.appHandoff
            root.installed=[{id:"1",title:"Oak",installed:true},{id:"8",title:"Fir",installed:true}]
            tv()
            for (let i=0;i<data.index;i++) keyClick(Qt.Key_Down)
            const id=panel.client
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused("tvGames")
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(root.played,"8")
            root.active=false
            session.guideAvailable=true
            session.canResume=true
            root.active=true
            focused("companionResume")
            keyClick(Qt.Key_Up)
            if (!data.back) selectHome()
            session.exitClient(!data.crash)
            compare(session.status,data.crash ? "failed" : "returned")
            focused(data.back ? "companionBack" : "companionHome")
            keyClick(Qt.Key_Select)
            tryCompare(panel,"visible",false)
            tryCompare(root,"screen",data.back ? 2 : 0)
            root.installed=[{id:"1",title:"Fir",installed:true},{id:"8",title:"Oak",installed:!data.removed}]
            tv()
            compare(panel.client,id)
            focused("companion_"+id)
            compare(session.resumptions,0)
            compare(root.requests,1)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused(data.removed ? "companionStatus" : "tvGames")
            compare(control("tvGames").currentIndex,data.removed ? -1 : 1)
            if (data.removed) keyClick(Qt.Key_Select)
            compare(session.launches,1)
        }
        function test_tvReopenGame_data() {
            return [{tag:"Steam",index:3},
                    {tag:"Steam via Home button",index:3,home:true,homeButton:true},
                    {tag:"Steam after browsing Heroic",index:3,browse:true},
                    {tag:"Game removed while browsing Heroic",index:3,browse:true,removed:true},
                    {tag:"Steam after revisiting setup",index:3,browse:true,pending:true,backToGame:true,installing:true},
                    {tag:"Steam exits while Games closes",index:3,closing:true},
                    {tag:"Heroic exits while Games closes, game removed",index:2,closing:true,removed:true},
                    {tag:"Steam exits while Games closes during setup",index:3,closing:true,pending:true,backToGame:true,installing:true},
                    {tag:"Steam resumed from Home",index:3,home:true},
                    {tag:"Steam repaired after returning Home",index:3,home:true,repair:true},
                    {tag:"Heroic resumed from Home, game removed",index:2,home:true,removed:true},
                    {tag:"Steam resumed from Home during setup",index:3,home:true,pending:true,backToGame:true},
                    {tag:"Heroic withdrawn during setup while Steam plays",index:3,home:true,pending:true,dropInstaller:true},
                    {tag:"Steam removed and readded on Home",index:3,home:true,dropLauncher:true},
                    {tag:"Heroic after browsing Films",index:2,detour:true},
                    {tag:"Steam resumed from Films",index:3,media:"films"},
                    {tag:"Heroic resumed from Music, game removed",index:2,media:"music",removed:true},
                    {tag:"Heroic repaired after Music, game removed",index:2,media:"music",repair:true,removed:true},
                    {tag:"Steam resumed from Music during setup",index:3,media:"music",pending:true,backToGame:true},
                    {tag:"Steam removed and readded during Films",index:3,media:"films",dropLauncher:true},
                    {tag:"Jellyfin opened after Steam",index:3,media:"music",openMedia:true},
                    {tag:"Steam game removed",index:3,removed:true},
                    {tag:"Steam to Heroic",index:3,switchClient:true},
                    {tag:"Heroic installing",index:3,pending:true},
                    {tag:"Steam after Heroic finished",index:3,pending:true,backToGame:true},
                    {tag:"Steam game removed during Heroic setup",index:3,pending:true,backToGame:true,removed:true},
                    {tag:"Steam while Heroic installs",index:3,pending:true,backToGame:true,installing:true},
                    {tag:"Steam removed and readded",index:3,pending:true,backToGame:true,replaced:true},
                    {tag:"Heroic launched first",index:3,pending:true,backToGame:true,otherLaunch:true},
                    {tag:"Heroic crash",index:2,crash:true}]
        }
        function test_tvReopenGame(data) {
            const session=root.appHandoff
            root.installed=[{id:"1",title:"Oak",installed:true},{id:"8",title:"Fir",installed:true}]
            if (data.pending) session.installingClient="heroic"
            tv()
            if (data.pending) panel.choose(2)
            panel.choose(data.index)
            const client=panel.client
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            focused("tvGames")
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(root.played,"8")
            root.active=false
            session.guideAvailable=true
            session.canResume=true
            root.active=true
            focused("companionResume")
            if (data.homeButton) {
                keyClick(Qt.Key_Up)
                selectHome()
                keyClick(Qt.Key_Select)
                tryCompare(root,"screen",0)
                compare(session.runningClient,client)
                compare(session.resumptions,0)
            } else keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            compare(panel.titles.length,0)
            if (data.detour) {
                tv("films")
                focused("companionResume")
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
            }
            if (data.home) {
                // Guide on the Home screen resumes without reopening a panel.
                verify(!panel.visible && session.canResume)
                session.resume()
            } else {
                tv(data.media || "games")
                focused("companionResume")
                keyClick(Qt.Key_Select)
            }
            compare(session.resumptions,1)
            root.active=false
            if (data.dropLauncher || data.dropInstaller) {
                const catalog=root.gardenNavPartners
                const withdrawn=data.dropInstaller ? "heroic" : client
                try {
                    root.gardenNavPartners={films:catalog.films,games:catalog.games.filter(id=>id!==withdrawn)}
                } finally { root.gardenNavPartners=catalog }
            }
            if (data.dropInstaller) compare(session.installingClient,"heroic")
            if (data.pending && !data.installing) session.finishInstall(true)
            const returnToSetup=data.pending && !data.dropInstaller
            if (data.closing) {
                // Guide returns to Home. The player exits during the Back animation.
                session.canResume=true
                root.active=true
                focused("companionResume")
                try {
                    root.systemStill=false
                    keyClick(Qt.Key_Back)
                    verify(panel.visible && !panel.opened)
                    session.exitClient()
                    tryCompare(panel,"visible",false,1000)
                } finally { root.systemStill=true }
            } else session.exitClient(!data.crash)
            root.active=true
            if (data.media) {
                focused("companionBack")
                if (data.openMedia) {
                    keyClick(Qt.Key_Down)
                    keyClick(Qt.Key_Select)
                    compare(session.runningClient,"jellyfin")
                    session.exitClient()
                }
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
            }
            if (data.media || data.home || data.closing) {
                if (data.repair) session.incompleteClient=client
                tv()
                if (data.openMedia || data.dropLauncher) {
                    focused("companion_gog")
                    compare(panel.pendingGameReturn,null)
                    compare(root.requests,1)
                    return
                }
                compare(panel.client,returnToSetup ? "heroic" : client)
            }
            focused("companion_"+(returnToSetup ? "heroic" : client))
            compare(panel.runningGameId,"")
            compare(root.requests,1)
            compare(session.launches,1)
            if (data.replaced) {
                const original=root.gardenNavPartners
                try {
                    root.gardenNavPartners={games:original.games.filter(id=>id!=="steam")}
                    focused("companion_heroic")
                } finally { root.gardenNavPartners=original }
                focused("companion_heroic")
            }
            if (data.otherLaunch) {
                keyClick(Qt.Key_Right)
                keyClick(Qt.Key_Select)
                compare(session.runningClient,"heroic")
                session.exitClient()
                focused("companionOpen")
                keyClick(Qt.Key_Left)
                focused("companion_heroic")
            }
            if (data.backToGame) {
                keyClick(Qt.Key_Down)
                focused("companion_steam")
                if (data.installing) compare(session.installingClient,"heroic")
            }
            if (data.browse) {
                // Look at Heroic without starting another app or reading
                // Steam's library. The game we just left still matters.
                keyClick(Qt.Key_Up)
                focused("companion_heroic")
                keyClick(Qt.Key_Down)
                focused("companion_steam")
                compare(root.requests,1)
                compare(session.launches,1)
            }
            if (data.switchClient) {
                keyClick(Qt.Key_Up)
                focused("companion_heroic")
            }
            root.installed=[{id:"2",title:"Fir",installed:true},{id:"1",title:"Oak",installed:true},
                            {id:"8",title:"Fir",installed:!data.removed}]
            keyClick(Qt.Key_Right)
            if (data.repair) {
                compare(session.status,"incomplete")
                session.incompleteClient=""
                keyClick(Qt.Key_Select)
                compare(session.status,"ready")
                compare(root.requests,1)
            }
            if (data.crash) compare(control("companionOpen").text,"Try again")
            else keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(root.requests,2)
            tryCompare(session,"status","ready")
            wait(0)
            const games=control("tvGames")
            const restore=data.backToGame ? !data.replaced && !data.otherLaunch : !data.switchClient && !returnToSetup
            compare(games.currentIndex,data.removed ? -1 : restore ? 2 : 0)
            if (data.browse) compare(panel.pendingGameReturn,null)
            if (data.removed) {
                focused("companionStatus")
                keyClick(Qt.Key_Select)
            } else focused("tvGames")
            compare(session.launches,data.otherLaunch ? 2 : 1)
            if (data.browse && !data.removed && !data.installing) {
                keyClick(Qt.Key_Return)
                compare(session.launches,2)
                compare(root.played,"8")
            }
            if (data.installing) {
                keyClick(Qt.Key_Back)
                keyClick(Qt.Key_Back)
                tryCompare(panel,"visible",false)
                tv()
                focused("companion_heroic")
                verify(panel.installing)
                session.finishInstall(true)
            }
        }
        function test_tvResumeAcrossShelves() {
            const session=root.appHandoff
            session.guideAvailable=true
            tv("music")
            keyClick(Qt.Key_Select)
            compare(session.runningClient,"jellyfin")
            session.canResume=true
            focused("companionResume")
            session.resumeProblem="Couldn’t switch windows. Try again."
            compare(control("resumeProblem").text,session.resumeProblem)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            compare(session.client,"")
            compare(session.status,"")
            compare(session.runningClient,"jellyfin")
            compare(session.canResume,true)
            keyClick(Qt.Key_Select)
            compare(session.resumptions,0)
            tv()
            focused("companionResume")
            compare(control("companionResume").text,"Resume Jellyfin")
            verify(!control("gogCode").visible)
            verify(!control("companion_steam").enabled)
            keyClick(Qt.Key_Select)
            compare(session.resumptions,1)
            compare(session.launches,1)
            session.exitClient()
            focused("companion_gog")
            verify(control("gogCode").visible)
            verify(!control("resumeProblem").visible)
        }
        function test_tvWithoutGuide() {
            tv("films")
            keyClick(Qt.Key_Select)
            verify(!panel.helper.includes("Guide"))
            verify(!control("companionResume").visible)
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            compare(root.appHandoff.runningClient,"jellyfin")
            compare(root.appHandoff.resumptions,0)
        }
        function test_tvScale(){
            const window=root.Window.window
            const w=window.width, h=window.height
            try {
                window.width=1920
                window.height=1080
                tv()
                tryCompare(panel,"scale",2)
                const body=panel.contentItem
                const center=body.mapToItem(panel.parent,body.width/2,body.height/2)
                verify(Math.abs(center.x-window.width/2)<=1)
                verify(Math.abs(center.y-window.height/2)<=1)
            } finally {
                window.width=w
                window.height=h
            }
        }
        function test_tvMediaHome_data() {
            return [{tag:"Films from a short screen",area:"films",short:true},
                    {tag:"Music leaves owner review",area:"music",review:true},
                    {tag:"Films while installing",area:"films",install:true},
                    {tag:"Music during playback",area:"music",running:true},
                    {tag:"Films client exits on Home",area:"films",running:true,exit:true},
                    {tag:"Start from Music",area:"music",running:true,key:Qt.Key_HomePage},
                    {tag:"Home leaves Films review",area:"films",review:true,key:Qt.Key_Home},
                    {tag:"F10 during installation",area:"music",install:true,key:Qt.Key_F10}]
        }
        function test_tvMediaHome(data) {
            const session=root.appHandoff,window=root.Window.window,w=window.width,h=window.height
            try {
                if (data.short) { window.width=224; window.height=160 }
                if (data.review || data.install) session.held="jellyfin"
                sourceTile.shelfOpen=true
                tv(data.area)
                focused("companionOpen")
                if (data.review || data.install) {
                    keyClick(Qt.Key_Select)
                    focused("companionInstallCancel")
                    if (data.install) {
                        keyClick(Qt.Key_Down)
                        keyClick(Qt.Key_Select)
                        compare(session.installingClient,"jellyfin")
                    }
                } else if (data.running) {
                    keyClick(Qt.Key_Select)
                    session.guideAvailable=true
                    session.canResume=true
                    focused("companionResume")
                }
                if (data.key) {
                    keyClick(data.key,Qt.ControlModifier)
                    verify(panel.visible && sourceTile.shelfOpen)
                    keyClick(data.key)
                } else {
                    if (data.short) keyClick(Qt.Key_Left)
                    else keyClick(Qt.Key_Up)
                    selectHome()
                    if (data.exit) session.exitClient()
                    focused("companionHome")
                    keyClick(Qt.Key_Select)
                }
                tryCompare(panel,"visible",false,500)
                tryCompare(root,"screen",0)
                verify(!sourceTile.shelfOpen)
                compare(session.resumptions,0)
                compare(session.launches,data.running ? 1 : 0)
                compare(session.runningClient,data.running && !data.exit ? "jellyfin" : "")
                compare(session.installs,data.install ? 1 : 0)
                if (data.install) {
                    compare(session.installingClient,"jellyfin")
                    session.finishInstall(true)
                }
            } finally { window.width=w; window.height=h }
        }
        function test_tvMedia() {
            sourceTile.shelfOpen=true
            tv("films")
            focused("companionOpen")
            root.appHandoff.status="missing"
            compare(control("companionOpen").text,"Check again")
            verify(panel.helper.includes("system Flatpak"))
            verify(!control("companionWebsite").visible)
            keyClick(Qt.Key_Return)
            compare(root.launched,"")
            compare(control("companionOpen").text,"Open Jellyfin")
            keyClick(Qt.Key_Select)
            compare(root.launched,"jellyfin")
            root.appHandoff.exitClient()
            focused("companionOpen")
            keyClick(Qt.Key_Back)
            tryCompare(panel,"visible",false)
            tryCompare(sourceTile,"activeFocus",true)
            verify(sourceTile.shelfOpen)
            compare(root.screen,2)
        }
        function test_tvEmptyAfterInstall_data() { return test_tvInstalledGames_data() }
        function test_tvEmptyAfterInstall(data) {
            const window=root.Window.window,session=root.appHandoff
            const w=window.width,h=window.height
            function checkScan() {
                focused(data.scan)
                fullyVisible(data.scan)
                const label=control(data.scan).contentItem
                verify(!label.truncated && label.contentWidth<=label.width+1)
            }
            try {
                window.width=224
                window.height=160
                session.held=data.tag.toLowerCase()
                tv()
                for (let i=0;i<data.moves;i++) keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Right)
                keyClick(Qt.Key_Select)
                focused("companionInstallCancel")
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Select)
                compare(session.installs,1)
                session.finishInstall(true)
                focused("companionOpen")
                keyClick(Qt.Key_Down)
                checkScan()
                keyClick(Qt.Key_Select)
                tryCompare(panel,"checkedGames",true)
                const message=control("emptyGames")
                verify(message.text.includes(data.tag))
                focused("emptyGames")
                fullyVisible("emptyGames")
                root.active=false
                root.active=true
                keyClick(Qt.Key_Select)
                compare(session.launches,0)
                compare(root.requests,1)
                focused("emptyGames")
                keyClick(Qt.Key_Up)
                checkScan()
                keyClick(Qt.Key_Down)
                focused("emptyGames")
                keyClick(Qt.Key_Left)
                focused("companion_"+data.tag.toLowerCase())

                // Taller screens keep Refresh games focused with the result.
                window.height=240
                keyClick(Qt.Key_Right)
                keyClick(Qt.Key_Down)
                checkScan()
                fullyVisible("emptyGames")
                root.installed=[{id:"99",title:"Fresh",installed:true}]
                keyClick(Qt.Key_Select)
                focused("tvGames")
                verify(!message.visible)
                compare(root.requests,2)
                compare(session.launches,0)
            } finally { window.width=w; window.height=h }
        }
        function test_tvEmptyAndChanged() {
            tv()
            panel.choose(2)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Return)
            tryCompare(panel,"checkedGames",true)
            focused("scanHeroic")
            verify(!control("tvGames").visible)
            root.installed=[{id:"99",title:"Fresh",installed:true}]
            keyClick(Qt.Key_Return)
            focused("tvGames")
            root.appHandoff.status="changed"
            focused("companionOpen")
            verify(!control("tvGames").visible)
            keyClick(Qt.Key_Select)
            focused("tvGames")
            compare(root.played,"")
            compare(root.requests,3)
        }
        function checkSearchFocus(search) {
            tryCompare(search,"activeFocus",true)
            const original=root.finishColors
            try {
                for (const hour of Palette.lightHours.slice(1)) {
                    for (const sky of [[0,0,0],[1,0,0],[0,1,0],[0,0,1]]) {
                        const colors=Palette.surfaces(Palette.solar(hour),...sky)
                        root.finishColors=colors
                        compare(String(search.background.color),String(colors.controlActive))
                        compare(String(search.color),String(colors.controlActiveInk))
                        compare(String(search.placeholderTextColor),String(colors.controlActiveInk))
                    }
                }
            } finally { root.finishColors=original }
        }
        function test_mountedRetro() {
            panel.present("games")
            tryCompare(panel,"opened",true)
            panel.choose(4)
            compare(root.requests,0)
            const scan=findChild(panel.contentItem,"scanRetro")
            const search=findChild(panel.contentItem,"retroFilter")
            const core=findChild(panel.contentItem,"retroCore")
            const play=findChild(panel.contentItem,"retroPlay")
            verify(scan.visible)
            verify(!play.visible)
            scan.click()
            checkSearchFocus(search)
            search.text="Fern"
            verify(!play.visible)
            verify(!core.visible)
            search.text="Coral"
            verify(core.visible)
            core.click()
            compare(root.played,"")
            verify(play.visible)
            play.click()
            compare(root.played,"1")
            compare(root.core,"FCEUmm")
            root.appHandoff.status="opened"
            const home=findChild(panel.contentItem,"companionHome")
            verify(home.visible)
            home.click()
            tryCompare(root,"screen",0)
        }
        function test_steamScanAndPlay() {
            panel.present("games")
            tryCompare(panel,"opened",true)
            panel.choose(3)
            compare(root.requests,0)
            const scan=findChild(panel.contentItem,"scanSteam")
            const search=findChild(panel.contentItem,"steamFilter")
            const play=findChild(panel.contentItem,"steamPlay")
            verify(scan.visible)
            verify(!play.visible)
            scan.click()
            compare(root.requests,1)
            checkSearchFocus(search)
            search.text="zen"
            compare(play.text,"Play in Steam")
            compare(root.played,"")
            root.appHandoff.status="changed"
            verify(!play.enabled)
            root.appHandoff.status="ready"
            play.click()
            compare(root.played,"17")
            panel.choose(2)
            compare(panel.titles.length,0)
            compare(search.text,"")
            verify(!play.visible)
        }
        function test_explicitActions() {
            panel.present("games")
            tryCompare(panel,"opened",true)
            panel.choose(2)
            compare(root.requests,0)
            const scan=findChild(panel.contentItem,"scanHeroic")
            const search=findChild(panel.contentItem,"heroicFilter")
            const play=findChild(panel.contentItem,"heroicPlay")
            verify(scan.visible)
            scan.click()
            compare(root.requests,1)
            checkSearchFocus(search)
            compare(play.text,"Play in Heroic")
            search.text="fer"
            compare(play.text,"Install in Heroic")
            compare(root.played,"")
            play.click()
            compare(root.played,"441")
            search.text="nothing"
            verify(!play.visible)
            panel.choose(0)
            compare(panel.titles.length,0)
            compare(search.text,"")
            panel.close()
        }
    }
}
