pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

C.Popup {
    id: panel
    objectName: "companionPanel"
    required property var host
    property string role: ""
    property int current: 0
    readonly property var choices: host.gardenNavPartners[role] || []
    // A catalog update can move a launcher while its Open button or games
    // are focused. Keep showing the client selected in the native handoff.
    property string tvSelection:""
    readonly property string client: tvSelection || choices[current] || ""
    readonly property bool games: role==="games"
    readonly property bool steam: client==="steam"
    readonly property bool retro: !television && client==="retroarch" && !!appHandoff?.directRetro
    readonly property bool hasLibrary: steam || client==="heroic" || retro
    readonly property bool store: client==="gog" || client==="gogLibrary"
    readonly property bool narrow: availableWidth<550
    readonly property var labels: ({
        gog:"GOG Store", gogLibrary:"My GOG games", heroic:"Heroic",
        steam:"Steam", retroarch:"RetroArch", jellyfin:"Jellyfin", kiwix:"Kiwix"
    })
    readonly property var descriptions: ({
        gog:"Discover DRM-free games. Check the game’s supported systems before you buy.",
        gogLibrary:television
            ? "View your library on your phone. Back up one installer and all its parts from a folder on a connected drive."
            : "Download an offline installer from GOG. To back it up, choose a folder containing only that installer and all its parts.",
        heroic:television ? "Open Heroic to sign in to GOG and install games. Play installed games here." :
            "Sign in to GOG in Heroic. Show your local game list here to play or start installation in Heroic.",
        steam:"Show games installed in your default Steam library. For other drives, open Steam.",
        retroarch:television ? "In RetroArch, choose a core and Load Content. Open a game the app already has access to." :
            retro ? "In Files, open a folder, choose More actions → Library access → RetroArch and mount Games. Choose a game here to play with an installed core." :
            "In Files, open a folder and choose More actions → Library access → RetroArch. In RetroArch, use Load Content to open a game from that folder.",
        jellyfin:television ? "Connect to your Jellyfin server in the app. Opening Jellyfin doesn’t share your files." :
            "In Files, open a folder and choose More actions → Library access to share current and future media.",
        kiwix:"Search and read offline archives in Kiwix Serve on this computer."
    })
    readonly property string status: appHandoff?.status || ""
    // The native authorization check is a method. Observe navigation directly
    // so a stale catalog cannot keep a confirmation open through a reconnect.
    readonly property bool catalogReady:!!gardenNav && !gardenNav.busy && !gardenNav.error
    readonly property bool approved:television && status==="approved" && catalogReady && appHandoff.approvedFor(role,client)
    readonly property bool installing:television && status==="installing"
    // Only hand off to Open or Check again while the viewer is still
    // waiting on the original installation row.
    property string progressClient:""
    // Resolve the installing launcher against the current catalog and
    // recheck its status on the next visit.
    property string returnInstallClient:""
    // A visit that opened on Resume still needs a fresh launcher selection.
    property bool resumeVisit:false
    // The compositor can withdraw Resume just before the client exits.
    // Remember the D-pad target through that intermediate focus change.
    property Item resumeFocus:null
    property bool deferredFocus:false
    property bool deferredOpen:false
    readonly property bool expired:television && status==="approvalExpired"
    readonly property bool approvalLost:television && status==="approvalLost"
    readonly property string approvalClock:{
        if (!approved) return ""
        const seconds=appHandoff.approvalSeconds
        return Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0")
    }
    readonly property string approvalTime:approvalClock ? "Owner approval expires in "+approvalClock+"." : ""
    readonly property bool retrySetup:expired || approvalLost || status==="installFailed" || status==="installDenied"
    readonly property bool checkInstall:television && (retrySetup || status==="incomplete" ||
        (status==="approved" && !approved))
    readonly property bool retry: ["failed","unavailable","missing"].includes(status) || checkInstall
    property bool reviewingInstall:false
    readonly property bool canConfirm:reviewingInstall && activeFocus && approved && appHandoff.reviewReady
    onActiveFocusChanged:{
        // A newer Home dialog owns the remote. Retire a pending launch
        // before a late game scan or Guide reply can cover that dialog.
        // A live player or confirmed installation continues independently.
        if (!activeFocus && television && opened && host.active && status==="starting") {
            // Back parks focus on the window root during our own exit.
            const window=parent.Window.window
            if (window?.activeFocusItem && window.activeFocusItem!==window.contentItem) {
                close()
                return
            }
        }
        if (!activeFocus) interruptOpen()
        if (activeFocus && deferredOpen) {
            deferredOpen=false
            deferredFocus=false
            focusOnOpen()
        } else if (activeFocus && deferredFocus) {
            deferredFocus=false
            followTVState()
        }
        // Another dialog can take focus without deactivating Home. Cancel
        // this review and leave the entry action selected beneath the dialog.
        if (!activeFocus && reviewingInstall) {
            reviewingInstall=false
            if (!exitFocused) action.focus=true
        }
    }
    onReviewingInstallChanged:if (!reviewingInstall && approved) appHandoff.checkHeldOffer(false)
    property bool showingSetup:false
    // Distinguish owner approval and installation checks from a game library scan.
    property Item checkSource:null
    property bool setupMissed:false
    // A catalog refresh can hide a client or put a different app in its row.
    property string setupClient:""
    onChoicesChanged:{
        // The handoff already owns a client during the opening animation.
        // Keep the row in sync before onOpened gives it the remote.
        if (!visible || !tvSelection) return
        const row=choices.indexOf(tvSelection)
        if (row<0 || (setupClient && row!==current)) { close(); return }
        current=row
    }
    // A display hint only. The owner selects the app on the trusted console.
    readonly property var setupNumbers:({heroic:1, steam:2, retroarch:3, jellyfin:4})
    readonly property bool needsSetup:television && (status==="missing" || retrySetup) &&
        (games ? ["heroic","steam","retroarch"].includes(client) :
                 (role==="films" || role==="music") && client==="jellyfin")
    // The owner console holds a single installation lock, even across shelves.
    readonly property string otherInstall:needsSetup && appHandoff.installingClient!==client ? appHandoff.installingClient : ""
    readonly property bool canSetup:needsSetup && !otherInstall
    readonly property int pendingRow:games && otherInstall ? choices.indexOf(otherInstall) : -1
    property int setupChecks:0
    readonly property int setupCheckLimit:60
    // The native owner check needs a current catalog. Pause its budget and
    // cancel outstanding probes while reconnecting, keeping the guide open.
    readonly property bool waitingForApproval:showingSetup && canSetup && catalogReady && opened && host.active && setupCheck.activeFocus
    onWaitingForApprovalChanged:if (!waitingForApproval) {
        setupMissed=false
        appHandoff?.checkSetupOffer(false)
    }
    Timer {
        // A manual check just returned. Wait one interval before probing again.
        interval:3000; repeat:true; triggeredOnStart:!panel.setupMissed
        running:panel.waitingForApproval && panel.setupChecks<panel.setupCheckLimit
        onTriggered:{
            if (!running) return
            ++panel.setupChecks
            appHandoff.checkSetupOffer(true)
        }
    }
    Timer {
        // The original three-minute deadline bounds these read-only checks.
        interval:3000; repeat:true
        running:panel.approved && panel.opened && panel.host.active
        // Don't replace the opening check with a periodic probe.
        onTriggered:if (running && (!panel.reviewingInstall || panel.canConfirm)) appHandoff.checkHeldOffer(true)
        onRunningChanged:if (!running) appHandoff?.checkHeldOffer(false)
    }
    readonly property bool starting:television && status==="starting"
    readonly property bool running:television && status==="running"
    readonly property bool guideAvailable:television && !!appHandoff?.guideAvailable
    readonly property bool canResume:running && !!appHandoff?.canResume
    // The running client belongs to the TV session, even if the viewer has
    // closed this panel and returned through a different shelf.
    readonly property string runningClient:television ? appHandoff?.runningClient || "" : ""
    property string runningGameId:""
    property var pendingGameReturn:null
    onRunningClientChanged:{
        runningGameId=""
        if (runningClient) pendingGameReturn=null
    }
    readonly property string runningName:labels[runningClient] || "App"
    readonly property bool tvReady:status==="ready" || status==="returned"
    readonly property bool listing:television && checkedGames && hasLibrary
    readonly property string helper: {
        if (running) {
            if (appHandoff.resumeProblem) return runningName+" is still running."
            if (canResume) return "Back lets you browse Home. Quit "+runningName+" before opening another app."
            if (guideAvailable) return runningName+" is running. Press Guide to return to Home."
            return runningName+" is running. Quit the app to return to Home."
        }
        if (status==="unmounted") return "No Games folder mounted. Check sharing permissions in Library."
        if (status==="changed") return "Your game list changed. Refresh before continuing."
        if (status==="starting") return "Preparing to open "+labels[client]+". Press Back to cancel."
        if (status==="checking") return "Checking this computer…"
        if (approved) return approvalTime+" Choose Install to review this download."
        if (television && status==="approved") return gardenNav?.busy ?
            "Checking access to "+labels[client]+"…" :
            "Home couldn’t verify approval for "+labels[client]+". Check again when connected."
        if (otherInstall) {
            const partners=host.gardenNavPartners
            const shelf=partners.games?.includes(otherInstall) ? "Games" :
                partners.films?.includes(otherInstall) ? "Films" : partners.music?.includes(otherInstall) ? "Music" : ""
            const name=shelf ? labels[otherInstall] : "Another app"
            const progress=shelf && pendingRow<0 ? " Check progress in "+shelf+"." : ""
            return name+" is installing."+progress+" Owner setup for "+labels[client]+" will appear when it finishes."
        }
        if (expired) return "Owner approval expired. Ask the owner to approve "+labels[client]+" again, then choose Check again."
        if (approvalLost) return "Home couldn’t verify the owner’s approval for "+labels[client]+". Check again or ask the owner to review setup."
        if (installing) return games ?
            "Installation will continue if you browse other launchers or press Back. Reopen this panel to return to "+labels[client]+"." :
            "Press Back to leave. "+labels[client]+" will continue installing. Return here to check progress."
        if (television && status==="incomplete") return "Home found a record for "+labels[client]+
            " but couldn’t verify its files. Ask the owner to check with flatpak list --system --app on Ctrl+Alt+F2, then sign out. After repair, choose Check again."
        if (television && status==="installDenied") return "Setup declined the request to install "+labels[client]+". Check again or ask the owner for a new approval."
        if (television && status==="installFailed") return "Couldn’t confirm that "+labels[client]+" is installed. Check again or ask the owner to review setup."
        if (checkInstall) return "Couldn’t confirm installation. Check again or ask the owner to review setup."
        if (status==="unavailable") return "Home is unavailable. Reconnect and try again."
        if (status==="failed" && retryGameId) return "Couldn’t play this game in "+labels[client]+". Choose Try again to refresh the list."
        if (status==="failed") return "Couldn’t open "+labels[client]+". Check your installation."
        if (status==="missing") {
            if (television && !store) return "Ask the owner to approve or install the "+(client==="jellyfin" ? "Jellyfin Desktop" : labels[client])+" system Flatpak, then check again."
            if (client==="jellyfin") return "Start your local Jellyfin server on port 8096, then try again."
            if (client==="kiwix") return "Start Kiwix Serve with a ZIM archive on port 8080, then try again."
            return "Couldn’t find "+labels[client]+" in the usual installation locations."
        }
        if (status==="opened") return "Return to Home."
        if (store) return (television ? "Scan with your phone" : "Opens in your browser") +
            "  ·  " + (client==="gog" ? "gog.com" : "gog.com/account")
        if (listing && tvReady && tvGames.count>tvGames.pageSize && tvGames.currentIndex>=0)
            return (tvGames.currentIndex+1)+" of "+tvGames.count+"  ·  Use shoulder buttons to page"
        if (television) return "To return to Home, press Guide if available or quit "+labels[client]+"."
        return games ? "Opens the app on this computer." : "Opens in your browser."
    }

    property bool backupRequested:false
    property bool checkedGames:false
    property var titles:[]
    // Keep the native launch records unchanged. Compute collisions once
    // per scan, after excluding games that cannot be played on this TV.
    readonly property var duplicateTitles: {
        const seen=new Set(),duplicates=new Set()
        if (television) for (const game of titles) {
            if (seen.has(game.title)) duplicates.add(game.title)
            else seen.add(game.title)
        }
        return duplicates
    }
    function gameLabel(game) {
        if (!game) return ""
        return duplicateTitles.has(game.title) ?
            game.title+(steam ? "  ·  Steam ID " : "  ·  GOG ID ")+game.id : game.title
    }
    readonly property var library: {
        const term=search.text.trim().toLowerCase()
        return term ? titles.filter(game=>game.title.toLowerCase().includes(term)) : titles
    }
    readonly property var selectedGame:library[gameIndex] || null
    readonly property var cores:retro && selectedGame ? selectedGame.cores : []
    property int coreIndex:0
    // An exit chosen on the remote must survive late installer and player
    // replies. In particular, OK on Home must never launch another client.
    readonly property bool exitFocused:closeButton.focus || homeButton.focus
    property bool returnHome:false
    function goHome() {
        returnHome=true
        close()
    }
    // Keep the selected row across the launcher handoff. The process can
    // finish before Home is active again, or after focus has already returned.
    property bool fromTitle:false
    function reviewInstall() {
        if (!opened || !activeFocus || !host.active || !approved) return
        if (!appHandoff.approvedFor(role,client)) {
            appHandoff.select(role,client)
            focusInstallResult()
            return
        }
        appHandoff.checkHeldOffer(true,true)
        if (!approved) return
        reviewingInstall=true
        reviewGuide.forceLayout()
        body.forceLayout()
        view.contentY=0
        installCancel.forceActiveFocus(Qt.TabFocusReason)
    }
    function confirmInstall() {
        if (!canConfirm || !opened || !host.active) return
        if (appHandoff.approvedFor(role,client)) appHandoff.installApproved()
        else appHandoff.select(role,client)
        reviewingInstall=false
        focusInstallResult()
    }
    function focusInstallResult() {
        // Either Install button can race expiry. A new owner check may
        // finish later, so keep Up available and OK inert while it runs.
        if (status==="checking") checkSource=installConfirm
        // A last-moment deployment found by the native recheck bypasses
        // installation. Keep the next OK off Open or Check again.
        if (status==="ready" || status==="incomplete") {
            clientStatus.focus=true
            return
        }
        focusTV()
    }
    function back() {
        if (showingSetup) { showingSetup=false; setupClient=""; setupButton.forceActiveFocus(Qt.TabFocusReason); return }
        if (!reviewingInstall) { close(); return }
        reviewingInstall=false
        focusTV()
    }
    function restoreSetupAfterMiss() {
        if (checkSource!==setupCheck || status!=="missing" || appHandoff.installingClient || !opened ||
            setupClient!==client || !view.focus) return false
        checkSource=null
        // Returning from the owner console still needs an immediate check.
        setupMissed=host.active
        showingSetup=true
        focusTV()
        return true
    }
    function focusTV() {
        if (!television || !opened || !host.active) return
        if (showingSetup) { setupCheck.focus=true; return }
        if (installing && games) options.itemAt(current)?.forceActiveFocus(Qt.TabFocusReason)
        else if (status==="starting") {
            view.contentY=0
            launchStatus.forceActiveFocus(Qt.TabFocusReason)
        } else if (status==="checking" || (!games && installing)) {
            view.contentY=0
            view.forceActiveFocus(Qt.TabFocusReason)
        } else if (reviewingInstall) installCancel.forceActiveFocus(Qt.TabFocusReason)
        else if (running) {
            view.contentY=0
            // Keep OK off Back while switching windows.
            const target=canResume ? resumeButton : view
            target.forceActiveFocus(Qt.TabFocusReason)
        } else if (store) choose(current)
        // During child exit the item tree can still report the previous
        // view's visibility. Select the target from the session state.
        else if (status==="returned" && fromTitle && listing) {
            tvGames.forceActiveFocus(Qt.TabFocusReason)
            reveal(tvGames)
        } else action.forceActiveFocus(Qt.TabFocusReason)
    }
    // Local focus survives a temporary window switch. Keep OK on Back or a
    // read-only message even if the installation or player finished meanwhile.
    function followTVState() {
        if (!opened || !host.active) return
        // A client exit or lost Resume must not take focus from another
        // Home dialog. Recheck the latest state once this panel is active.
        if (!activeFocus) { deferredFocus=true; return }
        // A short screen also focuses the waiting text automatically.
        // Keep a deliberate reading stop distinct from that waiting state.
        const readingResume=(runningStatus.focus || resumeNotice.focus) &&
            (resumeFocus===runningStatus || resumeFocus===resumeNotice)
        const onResume=resumeFocus===resumeButton
        if (!running) resumeFocus=null
        if (onResume && !running) {
            // Keep an OK press intended for Resume from launching the client again.
            if (!exitFocused && !readingResume && (status==="returned" || status==="failed")) {
                clientStatus.forceActiveFocus(Qt.TabFocusReason)
                return
            }
        }
        if ((resumeVisit || readingResume) && !running) {
            // Keep the row through a late deployment or focus change until
            // the viewer navigates again. Media has only Back and the action.
            if (!games) resumeVisit=false
            if (!exitFocused) {
                const target=games ? options.itemAt(current) : closeButton
                target?.forceActiveFocus(Qt.TabFocusReason)
            }
        } else if (readingResume) {
            // A late window switch can clear the warning under the cursor.
            if (resumeNotice.focus && !resumeNotice.visible) runningStatus.forceActiveFocus(Qt.TabFocusReason)
            else if (runningStatus.focus && !runningStatus.visible) resumeNotice.forceActiveFocus(Qt.TabFocusReason)
        } else if (!exitFocused && !clientStatus.focus && !clientInstructions.focus &&
                   !(empty.visible && empty.focus)) focusTV()
    }
    // Even a brief interruption before the next layout must leave OK on
    // the installation result. Keep focus local under the newer dialog.
    property Item pendingOpen:null
    function interruptOpen() {
        if (pendingOpen?.focus && opened && status==="ready" && !listing) clientStatus.focus=true
        pendingOpen=null
    }
    // A status reply can arrive between a D-pad move and the next layout.
    // Move to the new action only if the viewer stayed on the same control.
    // Async replies set local focus so any dialog above keeps the remote.
    function focusAfterCheck(source) {
        const selection=client
        const rowChanges=options.focusChanges
        if (status==="ready" && !listing) pendingOpen=source
        Qt.callLater(()=>{
            if (panel.pendingOpen===source) panel.pendingOpen=null
            if (!panel.opened || !panel.host.active || panel.client!==selection || !source?.focus) return
            // Returning to the same row is a new selection, even within one input batch.
            if (source!==view && options.focusChanges!==rowChanges) return
            // The native scan emits libraryReady just after the ready status.
            // Choose one target after both replies and any intervening D-pad move.
            if (source===view && panel.listing && panel.tvReady) panel.focusGames()
            else if (action.visible && action.enabled) action.focus=true
        })
    }
    onRunningChanged:followTVState()
    onApprovedChanged:{
        // An existing offer can go straight to Install without visiting
        // Owner setup. Protect that selection across catalog refreshes too.
        if (approved) setupClient=client
        else if (reviewingInstall) {
            reviewingInstall=false
            followTVState()
        }
    }
    onInstallingChanged:{
        const sameClient=progressClient===client
        progressClient=installing ? client : ""
        if (!opened || !television) return
        // Removing the installation heading moves the result up. Start a
        // new message at its first line, even after paging through progress.
        if (!installing && clientStatus.focus) {
            clientStatus.showStart=true
            Qt.callLater(view.revealFocus)
        }
        // Leave a read-only result under another window or dialog. Keep
        // Back and deliberate moves away from installation progress intact.
        if ((!host.active || !activeFocus) && sameClient && !resumeVisit && status==="ready" &&
                (games ? options.selectedRow?.focus : view.focus)) {
            clientStatus.focus=true
            return
        }
        if (!host.active) return
        if (installing || resumeVisit) followTVState()
        else if (games && sameClient && ["ready","installFailed","installDenied","incomplete"].includes(status))
            focusAfterCheck(options.itemAt(current))
    }
    onClientChanged:{ reviewingInstall=false; showingSetup=false; checkSource=null }
    onRoleChanged:{ reviewingInstall=false; showingSetup=false; checkSource=null }
    onCanResumeChanged:if (running) followTVState()
    onStatusChanged:if (television && visible) {
        // Jellyfin can become ready during entry, before onOpened assigns
        // focus. Preserve the result when a dialog or window owns the remote.
        const interruptedReady=view.focus && status==="ready" && (!host.active || !activeFocus)
        if (!opened) {
            if (!games && interruptedReady) clientStatus.focus=true
            return
        }
        if (restoreSetupAfterMiss()) return
        // Scan and Play recheck the launcher before emitting checking or
        // starting. The retry binding can still reflect the previous status.
        const lostLauncher=(listing || scan.focus) &&
            (status==="missing" || status==="incomplete" || status==="unavailable")
        const leftLibrary=options.itemAt(current)?.focus
        const interrupted=reviewingInstall || showingSetup ||
            (!leftLibrary && (lostLauncher || (listing && (retry || approved))))
        // A manual check can finish after the viewer returned to the launcher
        // list. Keep Down and OK on that list if they left the waiting view.
        const checkingApproval=view.focus && (checkSource===setupCheck || checkSource===installConfirm)
        const foundDeployment=(showingSetup || checkingApproval) && setupClient===client &&
            (status==="ready" || status==="incomplete")
        // Games also waits here for library scans. Only an installation
        // check should interrupt returning to the list of titles.
        const interruptedCheck=interruptedReady && (!games || checkSource===action)
        if (status!=="checking") checkSource=null
        // A confirmed installation or launch has left the owner review.
        if (status==="installing" || status==="starting" || status==="running") setupClient=""
        showingSetup=false
        reviewingInstall=false
        // A failed Play or a missing launcher invalidates the visible library.
        // Retain only the game ID through repair, owner review and any retries.
        // Switching launchers clears it. Only a new scan can restore a row.
        if (status==="changed" || status==="incomplete" || status==="missing" ||
                (status==="failed" && (fromTitle || retryGameId)))
            forgetGames(retryGameId || titles[tvGames.currentIndex]?.id)
        // A repair can report ready before the retry binding clears.
        else if (status!=="checking" && status!=="ready" && (lostLauncher || retry || approved || installing))
            forgetGames(status==="unavailable" ? "" : retryGameId)
        // OK meant Check approval or Install. Discovered deployments
        // require a fresh selection of Open or Check again.
        if (foundDeployment || interruptedCheck) {
            if (!exitFocused) clientStatus.focus=true
            return
        }
        // Read status directly here and in focusTV. The starting binding can
        // still be stale when a quick Back needs to cancel a pending launch.
        if (interrupted || status==="starting" || launchStatus.focus ||
            status==="failed" || status==="changed") followTVState()
        else if (view.focus && status!=="checking") focusAfterCheck(view)
    }
    onSelectedGameChanged:coreIndex=0
    Connections {
        target:appHandoff
        function onChanged() {
            // Keep OK off Play until the compositor confirms the switch.
            // A lost window, timeout or client exit can all race Resume.
            if (panel.resumeFocus===resumeButton && appHandoff.clientActive)
                panel.resumeFocus=null
        }
        function onLibraryReady(games) {
            if (!panel.opened || !panel.hasLibrary || (television && !panel.tvReady)) return
            const selectedId=panel.retryGameId || panel.titles[tvGames.currentIndex]?.id
            panel.gameIndex=0
            panel.titles=television ? games.filter(game=>game.installed===true) : games
            panel.checkedGames=true
            if (television) {
                // Browsing launchers can cross this row several times. Consume
                // the game return only when this launcher's library arrives.
                if (panel.pendingGameReturn?.client===panel.client) panel.pendingGameReturn=null
                // An empty or incomplete scan can be followed by another
                // refresh. Keep the ID until it returns or a new game is chosen.
                tvGames.currentIndex=selectedId ? panel.titles.findIndex(game=>game.id===selectedId) : 0
                panel.retryGameId=tvGames.currentIndex<0 ? selectedId : ""
            } else if (games.length) search.forceActiveFocus(Qt.TabFocusReason)
            else Qt.callLater(()=>panel.reveal(empty))
        }
    }
    function refreshGames() {
        if (television && tvReady) setupClient=""
        appHandoff.loadGames()
        // The scan button becomes disabled until the library reply.
        if (television && status==="checking") view.forceActiveFocus(Qt.TabFocusReason)
    }
    function focusGames() {
        if (!opened || !host.active || exitFocused || !listing || !tvReady) return
        const target=tvGames.needsChoice ? clientStatus :
            tvGames.visible ? tvGames : empty.separate ? empty : scan
        target.focus=true
        reveal(target)
    }
    property int gameIndex:0
    property string retryGameId:""
    function forgetGames(retryId="") {
        retryGameId=retryId
        fromTitle=false
        checkedGames=false
        gameIndex=0
        titles=[]
        search.clear()
    }
    property Item returnTo:null
    function present(area,source=null) {
        if (visible || !host.gardenNavPartners[area]?.length) return
        returnTo=source
        role=area
        // Select the row the native exit watcher should recheck. A visit
        // that ends while Resume is still showing keeps the return for later.
        const playing=runningClient
        const target=choices.includes(returnInstallClient) ? returnInstallClient : playing || pendingGameReturn?.client
        current=television && games ? Math.max(0,choices.indexOf(target)) : 0
        if (games && !playing) returnInstallClient=""
        tvSelection=television ? choices[current] : ""
        appHandoff.select(role,client)
        resumeVisit=running
        restoreGameSelection()
        open()
    }
    function restoreGameSelection() {
        if (!games || pendingGameReturn?.client!==client) return
        if (running || tvReady || status==="incomplete" || installing || needsSetup || approved || status==="checking")
            retryGameId=pendingGameReturn.id
        else pendingGameReturn=null
    }
    function rememberInstallation() {
        if (!games || !choices.includes(client)) return
        // Return to an interrupted setup, never to its confirmation. Merely
        // passing an approved launcher in the list shouldn't select it later.
        const ownerStep=showingSetup || (status==="checking" && !!checkSource) ||
            (approved && (reviewingInstall || action.focus || exitFocused || retryGameId))
        // A repaired launcher can be ready before its library is rescanned.
        // Preserve the title through Back or the rows crossed on the way Home.
        const repairing=retryGameId && (status==="incomplete" || needsSetup || (status==="ready" && !listing))
        if (!installing && (appHandoff.installingClient || (!ownerStep && !repairing))) return
        returnInstallClient=client
        // The D-pad path to Home crosses other rows. Preserve the original
        // title for a manual scan just as Back would, never a Play request.
        if (retryGameId) pendingGameReturn={client:client,id:retryGameId}
    }
    function choose(i) {
        if (running || i<0 || i>=choices.length) return
        resumeVisit=false
        reviewingInstall=false
        if (current!==i) {
            setupClient=""
            rememberInstallation()
            // An empty or partial rescan can leave the previous title missing.
            // Keep its ID with the original launcher while browsing other rows.
            if (listing && retryGameId && !pendingGameReturn && choices.includes(client))
                pendingGameReturn={client:client,id:retryGameId}
            forgetGames()
            current=i
            if (television) tvSelection=choices[i]
            if (returnInstallClient===client) returnInstallClient=""
            appHandoff.select(role,client)
            restoreGameSelection()
            swap.replay()
        }
        options.itemAt(i)?.forceActiveFocus(Qt.TabFocusReason)
    }
    function reveal(item,focusOwner=item) {
        if (!focusOwner?.activeFocus || !visible) return
        // A game row can gain focus before its ListView finishes scrolling.
        // The outer viewport only needs to track the list itself.
        if (tvGames.activeFocus && item===tvGames.currentItem) item=tvGames
        const pos=item.mapToItem(body,0,0).y
        if (item.height>view.height && (item instanceof GuideStep || item===tvGames)) {
            // A late layout can move the game list upwards. Keep the
            // reader's place relative to the start of the selected title.
            const target=item===tvGames ? pos+tvGames.titleOffset :
                item===clientStatus && clientStatus.showStart ? pos : view.contentY
            view.contentY=Math.max(pos,Math.min(target,pos+item.height-view.height))
            return
        }
        // Show the result with Refresh games when both fit on the TV.
        const bottom=pos+(item===scan && empty.showWithScan ? empty.combinedHeight : item.height)
        // When Up skips a separate reading stop, bring the approval or
        // retry explanation back into view with its button.
        let top=pos
        if (item===setupCheck && setupFeedback.visible) top=setupFeedback.mapToItem(body,0,0).y
        else if (item===installCancel && !approvalTimeLabel.separate) top=approvalTimeLabel.mapToItem(body,0,0).y
        else if (item===action && clientStatus.actionNotice && !clientStatus.separate)
            top=clientStatus.mapToItem(body,0,0).y
        if (top<view.contentY) view.contentY=top
        if (bottom>view.contentY+view.height) view.contentY=bottom-view.height
    }
    // Keep a line of context when a paragraph or game title needs scrolling.
    function pageText(item,direction,fontSize) {
        if (item.height<=view.height) return false
        const top=item.mapToItem(view,0,0).y
        const remaining=direction<0 ? -top : top+item.height-view.height
        if (remaining<1) return false
        if (item===clientStatus) clientStatus.showStart=false
        // Scrolling an automatically focused exit message is a deliberate
        // reading stop, just like moving Down from Back to that message.
        if (item===runningStatus || item===resumeNotice) resumeFocus=item
        view.contentY+=direction*Math.min(remaining,Math.max(1,view.height-2*fontSize))
        return true
    }
    parent:C.Overlay.overlay
    // Popup lives outside the 960 × 540 scene. Keep its scaled bounds
    // centered even when switching clients changes the height on a TV.
    transformOrigin:Item.TopLeft
    readonly property real stageWidth:host.workspace?.width ?? parent.width
    x:(stageWidth-width*scale)/2
    y:(parent.height-height*scale)/2
    scale:television ? Math.max(1,Math.min(parent.width/960,parent.height/540)) : 1
    width:Math.min(stageWidth/scale-24,games && !running ? (television ? 820 : 676) : 470)
    // Navigation can run before the new client's content has been laid out.
    // Compare with the available height, not the previous client's message.
    readonly property real sheetLimit:parent.height/scale-24
    readonly property real viewportLimit:sheetLimit-topPadding-bottomPadding
    height:Math.min(viewportLimit,body.implicitHeight)+topPadding+bottomPadding
    padding:width<450 ? 16 : 24
    // Keep the result beside Check approval and the countdown beside
    // Cancel. Moving Down to Install must not resize the review.
    topPadding:{
        if (!showingSetup && !reviewingInstall) return padding
        const needed=reviewingInstall ? reviewGuide.cancelHeight : setupGuide.checkHeight
        return Math.max(4,Math.min(padding,Math.floor((sheetLimit-needed)/2)))
    }
    bottomPadding:topPadding
    modal:true; focus:true; clip:true
    onAboutToShow:if (television) {
        // Park focus on Back's key handler until the controls are usable.
        // Leaving a previously focused row here is not a browsing decision.
        view.focus=true
        if (installing) progressClient=client
    }
    onOpened:{
        // Another Home dialog can take the remote during the entry animation.
        if (television && !activeFocus) deferredOpen=true
        else focusOnOpen()
    }
    function focusOnOpen() {
        view.contentY=0
        if (running) focusTV()
        else if (resumeVisit) followTVState()
        else if (installing) focusTV()
        else if (games) choose(current)
        else if (television && clientStatus.focus && status==="ready") clientStatus.forceActiveFocus(Qt.TabFocusReason)
        else if (television) focusTV()
        else closeButton.forceActiveFocus(Qt.TabFocusReason)
        // A retained launcher or Resume may already have focus, so moving
        // the viewport to the top won't trigger its focus handler again.
        if (television) Qt.callLater(view.revealFocus)
    }
    Connections {
        target:panel.host
        property bool browsingLauncher:false
        function onGardenNavPartnersChanged() {
            const launchers=panel.host.gardenNavPartners.games || []
            if (panel.returnInstallClient && !launchers.includes(panel.returnInstallClient)) panel.returnInstallClient=""
            if (panel.runningGameId && !launchers.includes(panel.runningClient)) panel.runningGameId=""
            if (panel.pendingGameReturn && !launchers.includes(panel.pendingGameReturn.client)) panel.pendingGameReturn=null
        }
        function onActiveChanged() {
            if (television) {
                const onLauncher=list.visible && !!options.itemAt(panel.current)?.focus
                if (!panel.host.active) {
                    panel.interruptOpen()
                    // Browsing during a check is different from watching an
                    // installation, which can finish while Home is inactive.
                    browsingLauncher=onLauncher && panel.progressClient!==panel.client
                    panel.reviewingInstall=false
                } else if (panel.opened && panel.approved) appHandoff.checkHeldOffer(true)
                // A window switch while browsing must not turn the next OK
                // into Open or Play. An actual client exit still restores the title.
                const browsing=(onLauncher && browsingLauncher) ||
                    (panel.tvReady && (tvGames.focus || scan.focus || action.focus || onLauncher ||
                        (panel.store && (storeCode.focus || backup.focus))))
                // Keep OK on Owner setup or View installation instead of Check again.
                const onSetup=setupButton.visible && setupButton.focus
                // A scan may have finished while Home was inactive. Deliver
                // its result only if focus stayed on the waiting view.
                if (panel.host.active && panel.listing && panel.status==="ready" && view.focus)
                    panel.focusGames()
                else if (!browsing && !onSetup) panel.followTVState()
                if (panel.host.active && panel.opened) Qt.callLater(view.revealFocus)
                return
            }
            // After an external handoff the same panel and route are still here.
            if (panel.opened && panel.host.active && panel.status==="opened")
                (homeButton.visible ? homeButton : closeButton).forceActiveFocus(Qt.TabFocusReason)
        }
    }
    onAboutToHide:{
        deferredOpen=false
        deferredFocus=false
        rememberInstallation()
        if (running && fromTitle && client===runningClient && choices.includes(client))
            runningGameId=titles[tvGames.currentIndex]?.id || ""
        // Back can cancel a game before its player starts. Save only the
        // selection for the next manual scan, never the launch request.
        // An already running player can exit during the closing animation.
        if (games) {
            // A player can also finish between highlighting Home and pressing
            // OK. The running client is already gone, but the title is still here.
            const leavingTitle=fromTitle && (status==="starting" || (exitFocused && status==="returned"))
            // A crash clears the list before OK on Home or Back. Like a
            // cancelled rescan, it leaves only the original game ID.
            const cancelledScan=status==="checking" && !checkSource
            const retryId=cancelledScan || (exitFocused && status==="failed") ? retryGameId : ""
            const launcher=leavingTitle || retryId ? client : runningClient
            const gameId=leavingTitle ? titles[tvGames.currentIndex]?.id : retryId || runningGameId
            if (launcher || pendingGameReturn?.client!==returnInstallClient)
                pendingGameReturn=gameId && host.gardenNavPartners.games?.includes(launcher)
                    ? {client:launcher,id:gameId} : null
        }
        resumeFocus=null
        setupClient=""
        showingSetup=false
        checkSource=null
        reviewingInstall=false
        if (television ? ["checking","starting","approved","installing"].includes(status) :
                status==="checking" && hasLibrary) appHandoff.clear()
    }
    onClosed:{
        tvSelection=""
        forgetGames()
        if (returnHome) {
            returnHome=false
            // Films and Music live above the shell. Dismiss that shelf only
            // for Home. Back still restores focus to its Jellyfin button.
            if (!games && returnTo) returnTo.dismissShelf()
            returnTo=null
            Qt.callLater(()=>panel.host.showSection(0))
        }
        if (backupRequested) {
            backupRequested=false
            Qt.callLater(panel.host.backUpGog)
        }
        appHandoff?.clear()
        // A catalog withdrawal can close a review under a newer dialog.
        // Leave the remote there, including during an animated exit.
        const window=parent.Window.window
        if (returnTo?.visible && returnTo.enabled &&
                (!television || !window?.activeFocusItem || window.activeFocusItem===window.contentItem))
            returnTo.forceActiveFocus(Qt.BacktabFocusReason)
        returnTo=null
    }
    enter:RouteTransition { entering:true }
    exit:RouteTransition { entering:false }
    background:Rectangle { color:panel.host.finishColors.panel; radius:panel.host.sky.sheetRadius }
    component Ink: Text {
        font.family:outfitFamily; font.pixelSize:16
        textFormat:Text.PlainText; wrapMode:Text.WordWrap
        color:panel.host.ink
    }
    // On a short display, jumping from Back to the action can skip whole
    // lines. Give the D-pad a reading stop for each block. OK stays inert.
    component GuideStep: Ink {
        id:step
        property bool quiet:false
        width:parent.width
        padding:4
        color:activeFocus ? panel.host.finishColors.controlActiveInk : quiet ? panel.host.quietInk : panel.host.ink
        Accessible.role:Accessible.StaticText
        onActiveFocusChanged:if (activeFocus) panel.reveal(step)
        Keys.onUpPressed:e=>e.accepted=panel.pageText(step,-1,font.pixelSize)
        Keys.onDownPressed:e=>e.accepted=panel.pageText(step,1,font.pixelSize)
        Rectangle {
            z:-1; anchors.fill:parent; visible:step.activeFocus
            color:panel.host.finishColors.controlActive
            radius:Math.min(step.padding,panel.host.sky.tileRadius)
        }
    }
    component Choice: C.Button {
        id: button
        property string mark: ""
        property bool chosen:false
        property bool centered:false
        property bool remoteFocus:television ? activeFocus : visualFocus
        // A focused installation action must identify the app even when
        // the D-pad has scrolled the rest of its details offscreen.
        property bool wrapLabel:false
        implicitHeight:wrapLabel ? Math.max(44,contentItem.implicitHeight+topPadding+bottomPadding) : 44
        horizontalPadding:16
        onActiveFocusChanged:if (activeFocus) panel.reveal(button)
        Accessible.name:text
        Keys.onReturnPressed:e=>{if (!e.isAutoRepeat) click()}
        Keys.onEnterPressed:e=>{if (!e.isAutoRepeat) click()}
        Keys.onSelectPressed:e=>{if (!e.isAutoRepeat) click()}
        background:ControlFrost {
            mood:panel.host.finishColors; bright:false; chosen:button.chosen
            pressed:button.down; hovered:button.hovered; keyboard:button.remoteFocus
        }
        contentItem:ServiceLabel {
            text:button.text; service:button.mark
            wrapMode:button.wrapLabel ? Text.Wrap : Text.NoWrap
            elide:button.wrapLabel ? Text.ElideNone : Text.ElideRight
            font.family:outfitFamily; font.pixelSize:16
            color:button.background.ink
            horizontalAlignment:button.centered ? Text.AlignHCenter : Text.AlignLeft
        }
    }
    component ExitChoice: Choice {
        centered:true
        horizontalPadding:header.compact ? 6 : 16
        width:header.compact ? (header.width-8)/2 : implicitWidth
        Keys.onDownPressed:e=>{
            // Down from either exit returns to the instructions even
            // before Resume is available. Keep OK off a late action.
            if (panel.running && view.waitingStep) panel.resumeFocus=view.waitingStep
            e.accepted=false
        }
        KeyNavigation.down:panel.showingSetup ? (setupGuide.stepped ? setupIntro : setupCheck) :
            panel.reviewingInstall ? (reviewGuide.stepped ? installDetails : installCancel) :
            panel.starting ? launchStatus :
            view.waitingStep || (panel.running ? (runningStatus.separate ? runningStatus : resumeButton) :
            panel.games ? options.selectedRow :
            clientStatus.checking ? view : panel.installing ? null : action)
    }
    contentItem:Flickable {
        id:view
        // Accept Back during entry while keeping the actions disabled.
        enabled:!television || panel.host.active
        clip:true; contentWidth:width; contentHeight:body.implicitHeight
        boundsBehavior:Flickable.StopAtBounds
        readonly property Item waitingStep:contentHeight<=panel.viewportLimit ? null :
            panel.installing && !panel.games ? clientStatus :
            panel.running && !panel.canResume ? (resumeNotice.visible ? resumeNotice : runningStatus) : null
        // A newly focused control can move again as its text wraps.
        function revealFocus() {
            if (!television || !panel.activeFocus || !panel.host.active) return
            const target=view.Window.window?.activeFocusItem
            // Keep focus on the waiting view so a late approval or a miss
            // can return to its own control. Scroll the check into sight.
            if (target===view && clientStatus.showingClientCheck) {
                panel.reveal(clientStatus,view)
                return
            }
            if (target===view && waitingStep) {
                waitingStep.forceActiveFocus(Qt.TabFocusReason)
                return
            }
            for (let item=target; item; item=item.parent)
                if (item===body) { panel.reveal(target); return }
        }
        onContentHeightChanged:Qt.callLater(revealFocus)
        onHeightChanged:Qt.callLater(revealFocus)
        C.ScrollBar.vertical:C.ScrollBar {}
        // Leave OK inert while waiting. A D-pad can still reach Back.
        KeyNavigation.up:television && view.activeFocus ? closeButton : null
        // The global Home shortcut stays off while Files owns a shelf.
        // Match it here only while this TV player panel has the remote.
        Keys.onPressed:e=>{
            if (!television || panel.games || !panel.opened || !panel.activeFocus || e.modifiers) return
            if (e.key!==Qt.Key_HomePage && e.key!==Qt.Key_Home && e.key!==Qt.Key_F10) return
            e.accepted=true
            if (!e.isAutoRepeat) panel.goHome()
        }
        Keys.onBackPressed:e=>{if (!e.isAutoRepeat) panel.back()}
        Keys.onEscapePressed:e=>{if (!e.isAutoRepeat) panel.back()}
        Column {
            id:body
            enabled:!television || panel.opened
            width:view.width; spacing:16
            Item {
                id:header
                readonly property bool compact:television && width<260
                width:body.width; height:44
                RouteBar {
                    id:route; host:panel.host; role:panel.role
                    width:Math.max(0,parent.width-closeButton.width-6-(homeButton.visible ? homeButton.width+8 : 0))
                    visible:!!place && !header.compact && !panel.running && panel.games
                    onNavigate:id=>host.revealPlace(id,()=>panel.close())
                }
                ServiceLabel {
                    anchors.verticalCenter:parent.verticalCenter
                    visible:!header.compact && !route.visible
                    width:Math.max(0,parent.width-closeButton.width-6-(homeButton.visible ? homeButton.width+8 : 0))
                    font.family:outfitFamily; font.pixelSize:panel.host.sky.eventSize
                    color:panel.host.ink; service:panel.running ? panel.runningClient : panel.games ? "" : panel.client
                    text:panel.running ? panel.runningName : panel.games ? "Games" : panel.labels[panel.client] || ""
                }
                ExitChoice {
                    id:homeButton; objectName:"companionHome"
                    // A TV remote may have no Guide or Start key.
                    visible:television || (panel.games && panel.status==="opened")
                    anchors.right:closeButton.left; anchors.rightMargin:8
                    text:"Home"
                    onClicked:panel.goHome()
                    KeyNavigation.right:closeButton
                }
                ExitChoice {
                    id:closeButton; objectName:"companionBack"
                    anchors.right:parent.right
                    KeyNavigation.left:homeButton.visible ? homeButton : null
                    text:"Back"
                    onClicked:panel.back()
                }
            }
            Column {
                id:setupGuide
                readonly property real checkHeight:setupCheck.height+(setupFeedback.visible ? setupFeedback.height+spacing : 0)
                readonly property bool stepped:implicitHeight>view.height
                visible:panel.showingSetup
                enabled:visible
                width:body.width; spacing:12
                Ink {
                    width:parent.width; font.pixelSize:panel.host.sky.topicTitle
                    text:"Set up "+panel.labels[panel.client]
                }
                GuideStep {
                    id:setupIntro; objectName:"companionSetupIntro"
                    text:"Press Ctrl+Alt+F2 on a keyboard. Sign in as administrator. At the prompt, type"
                    KeyNavigation.up:closeButton
                    KeyNavigation.down:command
                }
                Rectangle {
                    width:parent.width; height:command.height+24
                    color:panel.host.finishColors.inset; radius:panel.host.sky.tileRadius
                    GuideStep {
                        id:command; objectName:"companionSetupCommand"
                        x:12; y:12; width:parent.width-24
                        text:panel.showingSetup && panel.canSetup ? "tvsetup" : ""
                        KeyNavigation.up:setupIntro
                        KeyNavigation.down:setupChoice
                    }
                }
                GuideStep {
                    id:setupChoice; objectName:"companionSetupChoice"
                    KeyNavigation.up:command
                    KeyNavigation.down:setupFinish.separate ? setupFinish : setupCheck
                    text:panel.showingSetup && panel.canSetup ?
                        "Choose "+panel.setupNumbers[panel.client]+" for "+panel.labels[panel.client]+
                        ". Review the source and permissions. After approval, press Ctrl+Alt+F1 and confirm here within three minutes." : ""
                }
                GuideStep {
                    id:setupFinish; objectName:"companionSetupFinish"
                    readonly property bool separate:height+setupGuide.spacing+setupGuide.checkHeight>view.height
                    quiet:true
                    KeyNavigation.up:setupChoice
                    KeyNavigation.down:setupCheck
                    text:(panel.catalogReady && panel.setupChecks<panel.setupCheckLimit ? "Focus Check approval for automatic checks. " : "")+
                         "If tvsetup is unavailable, run sudo crux-approve-client and sign out on Ctrl+Alt+F2 when finished."
                }
                // Leaving Check approval stops polling and clears a miss. Show
                // the result next to that button even on a short TV screen.
                Ink {
                    id:setupFeedback; objectName:"companionSetupFeedback"
                    width:parent.width; visible:!!text
                    horizontalAlignment:Text.AlignHCenter
                    readonly property bool ended:panel.setupChecks>=panel.setupCheckLimit
                    text:!panel.catalogReady ? (gardenNav?.busy ? "Waiting for Home…" : "Reconnect to Home.") :
                        panel.setupMissed ? (ended ? "No approval yet. Check manually." : "No approval yet.") :
                        ended ? "Automatic checks ended." : ""
                }
                Choice {
                    id:setupCheck; objectName:"companionCheckApproval"
                    Accessible.description:setupFeedback.text
                    width:parent.width; centered:true; chosen:panel.catalogReady; wrapLabel:true
                    text:panel.catalogReady ? "Check approval" : "Checks paused"
                    KeyNavigation.up:!setupGuide.stepped ? closeButton : setupFinish.separate ? setupFinish : setupChoice
                    onClicked:{
                        if (!panel.showingSetup || !panel.canSetup || !panel.catalogReady || !panel.host.active || !panel.opened) return
                        panel.showingSetup=false
                        view.forceActiveFocus(Qt.TabFocusReason)
                        panel.checkSource=setupCheck
                        appHandoff.select(panel.role,panel.client)
                        // No listener can return missing without changing status.
                        if (panel.restoreSetupAfterMiss()) return
                        panel.checkSource=panel.status==="checking" ? setupCheck : null
                        if (panel.status!=="checking") panel.focusAfterCheck(view)
                    }
                }
            }
            Column {
                id:reviewGuide
                FontMetrics { id:reviewFont; font:approvalTimeLabel.font }
                readonly property real cancelHeight:2*Math.ceil(reviewFont.height)+spacing+installCancel.height
                readonly property bool stepped:implicitHeight>view.height
                visible:panel.reviewingInstall
                enabled:visible
                width:body.width; spacing:14
                Ink {
                    width:parent.width; font.pixelSize:panel.host.sky.topicTitle
                    text:"Install "+panel.labels[panel.client]+"?"
                }
                GuideStep {
                    id:installDetails; objectName:"companionInstallDetails"
                    KeyNavigation.up:closeButton
                    KeyNavigation.down:approvalTimeLabel.separate ? approvalTimeLabel : installCancel
                    text:"The owner approved "+panel.labels[panel.client]+
                         ". Home will download this third-party app and its required files. Everyone using this TV can open it."
                }
                GuideStep {
                    id:approvalTimeLabel; objectName:"companionApprovalTime"
                    readonly property bool separate:height+reviewGuide.spacing+installCancel.height>view.height
                    padding:0
                    KeyNavigation.up:installDetails
                    KeyNavigation.down:installCancel
                    // Cancel keeps focus while the check runs. The entire
                    // second button can be below a short screen, even on success.
                    text:{
                        if (!panel.approved || !installCancel.activeFocus || !reviewGuide.stepped)
                            return panel.approvalTime
                        const name=panel.labels[panel.client]
                        // Reserve the clock width across ticks. Shorten the hint,
                        // never the app name, when larger text needs the room.
                        const suffix=reviewFont.advanceWidth(name+" · 8:88 left")<=width ? " left" : ""
                        const checking=reviewFont.advanceWidth("Checking approval")<=width ? "Checking approval" : "Checking…"
                        return name+" · "+panel.approvalClock+suffix+"\n"+(panel.canConfirm ? "Down for Install" : checking)
                    }
                }
                Choice {
                    id:installCancel; objectName:"companionInstallCancel"
                    visible:panel.reviewingInstall; width:parent.width; centered:true
                    text:"Cancel"
                    Accessible.description:approvalTimeLabel.text
                    onClicked:panel.back()
                    KeyNavigation.up:!reviewGuide.stepped ? closeButton : approvalTimeLabel.separate ? approvalTimeLabel : installDetails
                    Keys.onDownPressed:e=>{
                        if (!e.isAutoRepeat && installConfirm.enabled) installConfirm.forceActiveFocus(Qt.TabFocusReason)
                    }
                }
                Choice {
                    id:installConfirm; objectName:"companionInstallConfirm"
                    visible:panel.reviewingInstall; width:parent.width; centered:true
                    enabled:visible && panel.canConfirm
                    text:panel.canConfirm ? "Install "+panel.labels[panel.client] : "Checking approval…"
                    // Keep the exact app and deadline readable with Install focused.
                    // Measure the primary label alone so adding the clock cannot
                    // change the decision about whether the full countdown fits.
                    verticalPadding:Math.max(6,(installCancel.height-installLabel.implicitHeight)/2)
                    implicitHeight:contentItem.implicitHeight+topPadding+bottomPadding
                    Accessible.description:installTime.visible ? panel.approvalTime : ""
                    contentItem:Column {
                        Ink {
                            id:installLabel; objectName:"companionConfirmLabel"
                            width:parent.width; horizontalAlignment:Text.AlignHCenter
                            color:installConfirm.background.ink; wrapMode:Text.Wrap
                            text:installConfirm.text
                        }
                        Ink {
                            id:installTime; objectName:"companionConfirmTime"
                            width:parent.width; horizontalAlignment:Text.AlignHCenter
                            color:installConfirm.background.ink
                            visible:panel.canConfirm && approvalTimeLabel.height+2*reviewGuide.spacing+installCancel.height+
                                installLabel.implicitHeight+installConfirm.topPadding+installConfirm.bottomPadding>panel.viewportLimit
                            text:panel.approvalClock+" left"
                        }
                    }
                    onClicked:panel.confirmInstall()
                    KeyNavigation.up:installCancel
                }
            }
            // The launcher list can push the cancellation instructions below
            // the viewport. Keep the list mounted for return to the same game.
            GuideStep {
                id:launchStatus; objectName:"companionLaunchStatus"
                visible:panel.starting
                readonly property string title:visible && panel.fromTitle ? panel.gameLabel(panel.titles[tvGames.currentIndex]) : ""
                wrapMode:Text.Wrap
                text:panel.helper+(title ? "\n"+title : "")
                KeyNavigation.up:closeButton
            }
            Column {
                width:body.width; spacing:14
                visible:panel.running
                GuideStep {
                    id:runningStatus; objectName:"companionRunningStatus"
                    // Back and Resume can both scroll the exit instructions out of view.
                    readonly property bool separate:panel.canResume && !resumeNotice.visible &&
                        height+parent.spacing+resumeButton.height>panel.viewportLimit
                    onActiveFocusChanged:if (activeFocus && panel.canResume) panel.resumeFocus=runningStatus
                    visible:!header.compact || !resumeNotice.visible
                    onVisibleChanged:if (!visible && focus && panel.running) panel.followTVState()
                    text:panel.helper; padding:0
                    KeyNavigation.up:closeButton
                    KeyNavigation.down:resumeNotice.visible ? resumeNotice : resumeButton
                }
                GuideStep {
                    id:resumeNotice; objectName:"resumeProblem"; visible:!!text
                    quiet:true; padding:0
                    // A short viewport can leave just this warning visible.
                    // Name the actual player even when revisiting another shelf.
                    text:panel.running && appHandoff.resumeProblem ?
                        (header.compact ? panel.runningName+" · " : "")+appHandoff.resumeProblem : ""
                    onActiveFocusChanged:if (activeFocus && panel.canResume) panel.resumeFocus=resumeNotice
                    onVisibleChanged:if (!visible && focus && panel.running) panel.followTVState()
                    KeyNavigation.up:closeButton
                    KeyNavigation.down:resumeButton
                }
                Choice {
                    id:resumeButton; objectName:"companionResume"
                    visible:panel.canResume
                    width:parent.width; centered:true; chosen:true
                    wrapLabel:true
                    text:"Resume "+panel.runningName
                    onActiveFocusChanged:if (activeFocus && !panel.resumeVisit) panel.resumeFocus=resumeButton
                    KeyNavigation.up:runningStatus.separate ? runningStatus :
                        resumeNotice.visible && resumeNotice.height+parent.spacing+height>panel.viewportLimit ? resumeNotice : closeButton
                    onClicked:if (panel.canResume && panel.opened && panel.host.active) {
                        appHandoff.resume()
                    }
                }
            }
            Item {
                visible:!panel.starting && !panel.running && !panel.reviewingInstall && !panel.showingSetup
                enabled:visible
                width:body.width
                height:Math.max(list.height,details.y+details.height)
                Column {
                    id:list
                    onPositioningComplete:if (television && options.itemAt(panel.current)?.activeFocus)
                        Qt.callLater(view.revealFocus)
                    width:panel.narrow ? body.width : 202
                    visible:panel.games; spacing:5
                    Repeater {
                        id:options
                        // Key navigation needs the new delegate after a catalog
                        // refresh even if the selected index stayed the same.
                        readonly property Item selectedRow:count>panel.current ? itemAt(panel.current) : null
                        property int focusChanges:0
                        model:panel.games ? panel.choices : []
                        // Rebuilding the catalog destroys even an unchanged
                        // launcher row. Carry its focus into the replacement
                        // before Home can move OK to Open or Play on return.
                        property bool restoreFocus:false
                        onItemRemoved:(index,item)=>{
                            if (item.modelData===panel.tvSelection) restoreFocus=panel.opened && item.focus
                        }
                        onItemAdded:(index,item)=>{
                            if (restoreFocus && item.modelData===panel.tvSelection) {
                                restoreFocus=false
                                item.focus=true
                            }
                        }
                        Choice {
                            id:launcherRow
                            required property string modelData
                            required property int index
                            objectName:"companion_"+modelData
                            // A short two-column view can scroll the whole
                            // progress message above the focused launcher.
                            readonly property bool showProgress:television && modelData===appHandoff?.installingClient &&
                                (panel.narrow || view.contentHeight>panel.viewportLimit)
                            text:(panel.labels[modelData] || "")+(showProgress ? " · Installing" : "")
                            wrapLabel:showProgress
                            mark:modelData==="gogLibrary" ? "gog" : modelData
                            width:list.width
                            chosen:index===panel.current
                            Accessible.checked:chosen
                            onFocusChanged:if (focus) {
                                // A game can exit while Back still has focus. Keep
                                // the install return until its row is reached.
                                if (panel.opened && panel.status!=="running" && panel.returnInstallClient===modelData)
                                    panel.returnInstallClient=""
                            } else {
                                // Leaving this row cancels both the queued move to Open
                                // and its fallback if a dialog interrupts the move.
                                ++options.focusChanges
                                if (panel.pendingOpen===launcherRow) panel.pendingOpen=null
                                if (panel.progressClient===modelData) panel.progressClient=""
                            }
                            onClicked:{
                                panel.choose(index)
                                if (storeCode.visible) storeCode.forceActiveFocus(Qt.TabFocusReason)
                                else if (television && (action.visible || (panel.installing && showProgress))) showDetails()
                            }
                            Keys.onUpPressed:if (index) panel.choose(index-1); else closeButton.forceActiveFocus(Qt.TabFocusReason)
                            function showDetails() {
                                // A disabled action loses Back and can become Open under OK.
                                if (panel.installing || clientStatus.checking) clientStatus.forceActiveFocus(Qt.TabFocusReason)
                                else if (action.visible && action.enabled) action.forceActiveFocus(Qt.TabFocusReason)
                                else if (storeCode.visible && (!backup.visible || !backup.enabled || storeCode.separate))
                                    storeCode.forceActiveFocus(Qt.TabFocusReason)
                                else if (backup.visible) backup.forceActiveFocus(Qt.TabFocusReason)
                            }
                            Keys.onDownPressed:if (index+1<panel.choices.length) panel.choose(index+1); else showDetails()
                            Keys.onRightPressed:{panel.choose(index); showDetails()}
                        }
                    }
                }
                Rectangle {
                    id:details
                    x:panel.games && !panel.narrow ? list.width+18 : 0
                    y:panel.games && panel.narrow ? list.height+12 : 0
                    width:body.width-x; height:copy.implicitHeight+40
                    color:panel.host.finishColors.inset; radius:panel.host.sky.tileRadius
                    RouteMotion { id:swap }
                    Column {
                        id:copy
                        x:20; y:20+swap.offset; opacity:swap.progress
                        width:parent.width-40; spacing:panel.listing ? 9 : 14
                        // A newly focused action can replace an equally tall
                        // sibling, moving after focus without resizing the view.
                        onPositioningComplete:if (television) Qt.callLater(view.revealFocus)
                        Ink {
                            visible:panel.games || panel.installing
                            text:panel.installing ? "Installing "+panel.labels[panel.client]+"…" : panel.labels[panel.client] || ""
                            width:parent.width
                            font.pixelSize:panel.host.sky.topicTitle
                        }
                        GuideStep {
                            id:clientInstructions; objectName:"companionInstructions"
                            padding:0
                            visible:!panel.listing && !panel.approved && !panel.checkInstall && !panel.installing
                            text:panel.descriptions[panel.client] || ""
                            // Keep clipped instructions reachable both before launch
                            // and after quitting the app. Left remains a direct way out.
                            readonly property bool separate:television && panel.tvReady && visible &&
                                height+clientStatus.height+2*copy.spacing+action.height>panel.viewportLimit
                            KeyNavigation.up:action.KeyNavigation.left
                            KeyNavigation.left:KeyNavigation.up
                            KeyNavigation.down:storeCode.visible ? storeCode : clientStatus.separate ? clientStatus : action
                        }
                        // A short screen can hide the QR below the launchers
                        // or above Backup. Let the remote stop on the whole symbol.
                        Rectangle {
                            id:storeCode; objectName:"companionStoreCode"
                            visible:!!symbol.modules.length
                            width:parent.width; height:symbol.height+8
                            color:activeFocus ? panel.host.finishColors.controlActive : panel.host.finishColors.inset
                            radius:panel.host.sky.tileRadius
                            readonly property bool separate:height+clientStatus.height+backup.height+2*copy.spacing>panel.viewportLimit
                            Accessible.role:Accessible.Graphic
                            Accessible.name:panel.helper
                            onActiveFocusChanged:if (activeFocus) panel.reveal(storeCode)
                            Keys.onLeftPressed:panel.choose(panel.current)
                            KeyNavigation.up:clientInstructions
                            KeyNavigation.down:clientStatus
                            LocalCode {
                                id:symbol; objectName:"gogCode"; y:4
                                modules:television && panel.store ? gardenNav?.destinations?.gameCodes?.[panel.client] || [] : []
                                maxSize:Math.min(150,copy.width-8,panel.viewportLimit-8)
                            }
                        }
                        GuideStep {
                            id:clientStatus; objectName:"companionStatus"
                            property bool showStart:false
                            onFocusChanged:if (!focus) showStart=false
                            padding:0; quiet:true; font.pixelSize:15
                            readonly property bool checking:television && panel.status==="checking"
                            // Show the app and Back shortcut while checking installation.
                            // A game library scan uses the same status but keeps its list.
                            readonly property bool showingClientCheck:view.activeFocus && checking &&
                                (!panel.games || !!panel.checkSource)
                            onShowingClientCheckChanged:if (showingClientCheck) Qt.callLater(view.revealFocus)
                            readonly property bool returnToTitle:panel.status==="returned" && panel.fromTitle && panel.listing
                            readonly property bool actionNotice:television && (panel.approved || panel.retry || panel.status==="changed")
                            readonly property bool separate:(actionNotice || clientInstructions.separate) &&
                                height+copy.spacing+action.height>panel.viewportLimit
                            text:panel.store ? panel.helper :
                                (activeFocus && checking) || showingClientCheck ?
                                "Checking "+panel.labels[panel.client]+"… Press Up for Back." :
                                activeFocus && tvGames.needsChoice ? "The selected game is no longer listed. Press Down to choose another." :
                                activeFocus && panel.status==="returned" ? panel.labels[panel.client]+
                                " closed. Press Down to "+(returnToTitle ? "return to the game list." : "choose Open.") :
                                activeFocus && panel.status==="ready" ? panel.labels[panel.client]+" is ready. "+panel.helper+" Press Down to choose Open." : panel.helper
                            KeyNavigation.up:storeCode.visible ? storeCode : checking ? closeButton : clientInstructions.separate ? clientInstructions : KeyNavigation.left
                            KeyNavigation.left:panel.games ? options.selectedRow : closeButton
                            KeyNavigation.down:storeCode.visible && backup.visible ? backup :
                                returnToTitle || tvGames.needsChoice ? tvGames : action.visible && action.enabled ? action : null
                        }
                        Choice {
                            id:action; objectName:"companionOpen"
                            onActiveFocusChanged:if (activeFocus) panel.resumeVisit=false
                            visible:!television || (!panel.store && !panel.installing)
                            width:parent.width; centered:true; chosen:true
                            wrapLabel:television
                            text:panel.approved ? "Install "+panel.labels[panel.client] :
                                panel.checkInstall || (television && panel.status==="missing") ? "Check again" : panel.running ? "Running…" :
                                panel.retry || panel.status==="changed" ? "Try again" : panel.status==="checking" ? "Checking…" :
                                !television && (panel.store || !panel.games) ? "Open in browser" : "Open "+panel.labels[panel.client]
                            enabled:panel.opened && (television ? panel.tvReady || panel.approved || panel.retry ||
                                panel.status==="changed" : panel.status!=="checking")
                            onClicked:{
                                if (panel.approved) panel.reviewInstall()
                                else if (panel.status==="changed" || (panel.status==="failed" && panel.retryGameId))
                                    panel.refreshGames()
                                else if (panel.retry) {
                                    panel.forgetGames(panel.retryGameId)
                                    appHandoff.select(panel.role,panel.client)
                                    // Check again becomes disabled. Keep Back and Escape
                                    // inside the panel while waiting for a reply.
                                    if (television && panel.status==="checking") {
                                        panel.checkSource=action
                                        view.forceActiveFocus(Qt.TabFocusReason)
                                    }
                                } else {
                                    panel.fromTitle=false
                                    panel.retryGameId=""
                                    appHandoff.openSelected()
                                }
                            }
                            KeyNavigation.left:panel.games ? options.selectedRow : closeButton
                            KeyNavigation.up:clientStatus.separate ? clientStatus : clientInstructions.separate ? clientInstructions : KeyNavigation.left
                            KeyNavigation.down:setupButton.visible ? setupButton : website.visible ? website : backup.visible ? backup : scan.visible ? scan : null
                        }
                        Choice {
                            id:setupButton; objectName:"companionSetup"
                            visible:panel.canSetup || panel.pendingRow>=0
                            // The pending launcher's catalog row can disappear.
                            // Leave OK on the status without displacing a dialog.
                            onVisibleChanged:if (!visible && focus && panel.otherInstall && panel.pendingRow<0)
                                clientStatus.focus=true
                            width:parent.width; centered:true
                            wrapLabel:true
                            text:panel.pendingRow>=0 ? "View "+panel.labels[panel.otherInstall]+" installation" : "Owner setup"
                            KeyNavigation.up:action
                            KeyNavigation.left:panel.games ? options.selectedRow : closeButton
                            onClicked:{
                                if (!panel.host.active || !panel.opened) return
                                if (panel.pendingRow>=0) { panel.choose(panel.pendingRow); return }
                                if (!panel.canSetup) return
                                panel.setupChecks=0
                                panel.setupMissed=false
                                panel.setupClient=panel.client
                                panel.showingSetup=true
                                // Start at the first instruction when the whole
                                // guide won't fit. Returning from the console
                                // still focuses Check approval immediately.
                                setupGuide.forceLayout()
                                body.forceLayout()
                                view.contentY=0
                                if (setupGuide.stepped) setupIntro.forceActiveFocus(Qt.TabFocusReason)
                                else panel.focusTV()
                            }
                        }
                        Choice {
                            id:backup; objectName:"backupInstallers"
                            visible:panel.client==="gogLibrary"
                            readonly property bool available:panel.catalogReady
                            enabled:panel.opened && available
                            // Keep the D-pad working if Files goes away. Reconnecting
                            // must require a fresh Down before OK can start a backup.
                            onAvailableChanged:if (!available && television && panel.opened && focus)
                                clientStatus.focus=true
                            width:parent.width; centered:true; text:"Back up installers"
                            onClicked:{ panel.backupRequested=true; panel.close() }
                            KeyNavigation.left:options.selectedRow
                            KeyNavigation.up:storeCode.visible && storeCode.separate ? clientStatus :
                                action.visible ? action : options.selectedRow
                        }
                        Choice {
                            id:scan; objectName:panel.retro ? "scanRetro" : panel.steam ? "scanSteam" : "scanHeroic"
                            visible:panel.hasLibrary && !panel.retry && (!television || panel.tvReady || panel.status==="checking")
                            enabled:panel.opened && panel.status!=="checking" && !panel.running
                            width:parent.width; centered:true
                            wrapLabel:television
                            text:panel.checkedGames ? "Refresh games" : panel.retro ? "Show mounted games" : panel.steam || television ? "Show installed games" : "Show my GOG games"
                            onClicked:panel.refreshGames()
                            KeyNavigation.left:options.selectedRow
                            KeyNavigation.up:action
                            KeyNavigation.down:tvGames.visible ? tvGames : empty.separate ? empty : search.visible ? search : null
                        }
                        ListView {
                            id:tvGames; objectName:"tvGames"
                            property real titleOffset:0
                            readonly property bool needsChoice:visible && currentIndex<0
                            // Keep paging uniform while showing the full selected edition.
                            readonly property int rowHeight:Math.max(48,Math.ceil(currentItem?.implicitHeight || 0))
                            // Shoulder buttons always jump three titles. A short
                            // screen may only have room for one or two full rows.
                            readonly property int pageSize:Math.min(count,3)
                            readonly property int visibleRows:Math.min(pageSize,Math.max(1,Math.floor(panel.viewportLimit/rowHeight)))
                            visible:panel.listing && count>0
                            enabled:panel.opened && panel.tvReady
                            width:parent.width; height:visibleRows*rowHeight
                            clip:true; boundsBehavior:Flickable.StopAtBounds
                            model:panel.listing ? panel.titles : []
                            keyNavigationEnabled:false
                            highlightMoveDuration:0; highlightResizeDuration:0
                            C.ScrollBar.vertical:C.ScrollBar {}
                            function play() {
                                if (!visible || !enabled || currentIndex<0 || currentIndex>=count) return
                                panel.fromTitle=true
                                appHandoff.loadGames(panel.titles[currentIndex],"")
                            }
                            function page(event) {
                                if (event.key!==Qt.Key_PageUp && event.key!==Qt.Key_PageDown) return
                                event.accepted=true
                                if (event.isAutoRepeat || currentIndex<0 || !activeFocus || !enabled || !visible) return
                                const step=event.key===Qt.Key_PageUp ? -pageSize : pageSize
                                const next=Math.max(0,Math.min(count-1,currentIndex+step))
                                // Keep the highlighted row in the same slot across full pages.
                                const first=Math.round((contentY-originY)/rowHeight)
                                const slot=Math.max(0,Math.min(visibleRows-1,currentIndex-first))
                                currentIndex=next
                                forceLayout()
                                positionViewAtIndex(Math.max(0,next-slot),ListView.Beginning)
                                panel.reveal(tvGames)
                            }
                            function showSelection() {
                                if (!activeFocus || !visible || currentIndex<0) return
                                forceLayout()
                                positionViewAtIndex(currentIndex,ListView.Contain)
                                panel.reveal(tvGames)
                            }
                            function pageTitle(direction) {
                                // The panel may still be growing after a scan.
                                if (rowHeight<=panel.viewportLimit || !currentItem ||
                                        !panel.pageText(tvGames,direction,currentItem.contentItem.font.pixelSize)) return false
                                titleOffset=-mapToItem(view,0,0).y
                                return true
                            }
                            onCurrentIndexChanged:{
                                titleOffset=0
                                if (currentIndex>=0) panel.retryGameId=""
                                if (activeFocus && rowHeight>panel.viewportLimit) view.contentY=mapToItem(body,0,0).y
                            }
                            onHeightChanged:if (activeFocus) Qt.callLater(showSelection)
                            onActiveFocusChanged:if (activeFocus) {
                                if (needsChoice) currentIndex=0
                                showSelection()
                            }
                            Keys.onPressed:event=>page(event)
                            Keys.onUpPressed:{
                                if (pageTitle(-1)) return
                                if (currentIndex>0) decrementCurrentIndex()
                                else scan.forceActiveFocus(Qt.TabFocusReason)
                            }
                            Keys.onDownPressed:if (!pageTitle(1)) incrementCurrentIndex()
                            Keys.onLeftPressed:panel.choose(panel.current)
                            Keys.onBackPressed:e=>{ if (!e.isAutoRepeat) panel.choose(panel.current) }
                            Keys.onEscapePressed:e=>{ if (!e.isAutoRepeat) panel.choose(panel.current) }
                            Keys.onReturnPressed:e=>{ if (!e.isAutoRepeat) play() }
                            Keys.onEnterPressed:e=>{ if (!e.isAutoRepeat) play() }
                            Keys.onSelectPressed:e=>{ if (!e.isAutoRepeat) play() }
                            delegate:Choice {
                                required property var modelData
                                required property int index
                                width:tvGames.width-10; height:tvGames.rowHeight
                                focusPolicy:Qt.NoFocus
                                wrapLabel:index===tvGames.currentIndex
                                remoteFocus:tvGames.activeFocus && index===tvGames.currentIndex
                                text:"Play  ·  "+panel.gameLabel(modelData)
                                onClicked:{ tvGames.currentIndex=index; tvGames.play() }
                            }
                        }
                        C.TextField {
                            id:search; objectName:panel.retro ? "retroFilter" : panel.steam ? "steamFilter" : "heroicFilter"
                            visible:!television && panel.checkedGames && panel.titles.length>0
                            enabled:panel.status!=="checking"
                            width:parent.width; height:43; leftPadding:14; rightPadding:14
                            font.family:outfitFamily; font.pixelSize:16
                            placeholderText:"Find a game"
                            placeholderTextColor:background.secondary; color:background.ink
                            background:ControlFrost {
                                mood:panel.host.finishColors; bright:false; chosen:false
                                pressed:false; hovered:search.hovered; keyboard:search.activeFocus
                            }
                            onTextChanged:panel.gameIndex=0
                            onActiveFocusChanged:if (activeFocus) panel.reveal(search)
                            onAccepted:if (KeyNavigation.down) KeyNavigation.down.forceActiveFocus(Qt.TabFocusReason)
                            KeyNavigation.up:scan
                            KeyNavigation.down:coreChoice.visible ? coreChoice : playGame.visible ? playGame : previousGame.visible ? previousGame : null
                        }
                        GuideStep {
                            id:empty; objectName:"emptyGames"
                            visible:panel.checkedGames && panel.status!=="unmounted" && !tvGames.visible
                            padding:0
                            readonly property real combinedHeight:scan.height+parent.spacing+height
                            readonly property bool showWithScan:television && visible && combinedHeight<=panel.viewportLimit
                            readonly property bool separate:television && visible && !showWithScan
                            KeyNavigation.up:television ? scan : null
                            KeyNavigation.left:television ? options.selectedRow : null
                            text:panel.selectedGame ? panel.selectedGame.title+
                                (panel.steam ? "  ·  App "+panel.selectedGame.id : panel.retro ? "  ·  "+panel.selectedGame.system : "")+
                                "  ·  "+(panel.gameIndex+1)+" of "+panel.library.length :
                                panel.titles.length ? "No matching games." :
                                panel.retro ? "No compatible NES or Game Boy games found in this folder." :
                                panel.steam ? "No complete installations found. Check your library in Steam." :
                                television ? "No installed GOG games found. Open Heroic to install a game." :
                                "No local games found. Refresh your GOG library in Heroic, then try again."
                        }
                        Ink {
                            visible:panel.retro && !!panel.selectedGame && panel.cores.length<2
                            width:parent.width
                            text:panel.cores.length ? "Core  ·  "+panel.cores[0] :
                                "In RetroArch, install "+(panel.selectedGame?.system==="NES" ? "Nestopia or FCEUmm" :
                                    "Gambatte or SameBoy")+" in the default cores folder. Then refresh games."
                        }
                        Choice {
                            id:coreChoice; objectName:"retroCore"
                            visible:panel.cores.length>1; width:parent.width
                            enabled:panel.status!=="checking"
                            text:"Core  ·  "+(panel.cores[panel.coreIndex] || "")+"  ›"
                            onClicked:panel.coreIndex=(panel.coreIndex+1)%panel.cores.length
                            KeyNavigation.up:search
                            KeyNavigation.down:playGame
                        }
                        Choice {
                            id:playGame; objectName:panel.retro ? "retroPlay" : panel.steam ? "steamPlay" : "heroicPlay"
                            visible:!television && !!panel.selectedGame && (!panel.retro || panel.cores.length>0)
                            enabled:panel.opened && !panel.retry && panel.status!=="checking" && panel.status!=="changed"
                            width:parent.width; centered:true; chosen:true
                            text:panel.retro ? "Play in RetroArch" : panel.steam ? "Play in Steam" : panel.selectedGame?.installed ? "Play in Heroic" : "Install in Heroic"
                            onClicked:if (panel.selectedGame) appHandoff.loadGames(panel.selectedGame,panel.cores[panel.coreIndex] || "")
                            KeyNavigation.up:coreChoice.visible ? coreChoice : search
                            KeyNavigation.down:previousGame.visible ? previousGame : null
                            KeyNavigation.left:options.selectedRow
                        }
                        Row {
                            spacing:8
                            visible:!television && panel.library.length>1
                            enabled:panel.status!=="checking"
                            width:parent.width
                            Choice {
                                id:previousGame
                                width:(parent.width-8)/2; centered:true; text:"Previous"
                                onClicked:panel.gameIndex=(panel.gameIndex+panel.library.length-1)%panel.library.length
                                KeyNavigation.right:nextGame
                                KeyNavigation.up:playGame.visible ? playGame : search
                            }
                            Choice {
                                id:nextGame
                                width:(parent.width-8)/2; centered:true; text:"Next"
                                onClicked:panel.gameIndex=(panel.gameIndex+1)%panel.library.length
                                KeyNavigation.up:playGame.visible ? playGame : search
                            }
                        }
                        Choice {
                            id:website; objectName:"companionWebsite"
                            visible:!television && panel.games && !panel.store && panel.status==="missing"
                            width:parent.width; centered:true
                            text:"Visit "+panel.labels[panel.client]+" website"
                            enabled:panel.opened
                            onClicked:appHandoff.visitWebsite()
                            KeyNavigation.left:options.selectedRow
                            KeyNavigation.up:action
                        }
                    }
                }
            }
        }
    }
}
