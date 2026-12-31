pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

// A local call runs in a separate, temporary window with its own media
// approvals. Linking a computer still requires the computer's permission.
C.Popup {
    id: panel
    objectName: "visitLink"
    required property var host
    required property var link
    signal connected()
    signal ring()
    property bool allowPrompt: false
    property bool allowBackground: false
    // Keep the authenticated invitation in the helper while the viewer
    // finishes another task. Only expose a yes/no indication to Home.
    readonly property bool standby: (allowPrompt || allowBackground) && !visible && !!link &&
                                    !garden.invitation && !waiting && !invited && !pending && !showingSetup
    readonly property bool canReview: allowPrompt && host.active && !visible
    readonly property bool backgroundRing: allowBackground && !canReview && !visible && !calling &&
                                           !waiting && !invited && !pending && !showingSetup &&
                                           (!!link?.directPending || (!!garden.invitation && garden.invitation!==garden.handled))
    property bool safeNotice: false
    property var launcher: null
    readonly property bool notifyViewer: safeNotice && backgroundRing
    // The kiosk shows one client at a time. Use Guide's focus bridge
    // once per ring, and only for a game or player that Home launched.
    property bool recalled: false
    onBackgroundRingChanged: if (!backgroundRing) recalled=false
    readonly property bool recallHome: notifyViewer && !host.active && !!launcher?.clientActive &&
                                       !!launcher?.guideAvailable
    onRecallHomeChanged: {
        if (!recallHome || recalled) return
        recalled=true
        launcher.returnToHome()
    }
    function refreshDoorbell() {
        if (link && typeof link.directAvailability === "function")
            link.directAvailability(standby, standby && canReview)
    }
    onStandbyChanged: refreshDoorbell()
    onCanReviewChanged: refreshDoorbell()
    Timer {
        running: panel.standby
        interval: 3000
        repeat: true
        triggeredOnStart: true
        onTriggered: panel.refreshDoorbell()
    }
    readonly property bool hasTrio: !!link?.hasTrio
    readonly property bool trioSelected: !!link?.trioSelected
    property bool showingSetup: false
    property bool showingGuide: false
    property bool setupFailed: false
    readonly property bool menu: !garden.primary && choosing && !calling && !prompt && !showingSetup
    readonly property bool offerSetup: menu && !waiting && !invited && !pending
    readonly property bool offerAudience: hasTrio && offerSetup
    readonly property int groupSeat: link?.groupSeat || 0
    readonly property bool guest: groupSeat===2 || groupSeat===3
    // Only TV 1 can ring the group. Private calls have no seat number.
    readonly property string family: (guest || !groupSeat) ? (link?.familyHost || "") : ""
    readonly property string relay: link?.familyRelay || ""
    readonly property string lookup: link?.familyLookup || ""
    readonly property bool offerRoutes: !!family && offerSetup
    readonly property bool offerRelay: offerRoutes && !!relay
    readonly property bool offerLookup: offerRoutes && !!lookup
    readonly property bool waiting: !!link?.listening
    readonly property bool invited: !!link?.invited
    property bool prompt: false
    property string missed: ""
    onMissedChanged: ++inputRevision
    Timer {
        running:!!panel.missed
        interval:60000
        onTriggered:panel.missed=""
    }
    property int reviewedSeat: 0
    property string caller: ""
    property string callerEndpoint: ""
    readonly property bool withLookup: callerEndpoint.startsWith("stun:")
    readonly property bool canPrompt: invited && allowPrompt && host.active && !visible && !calling
    onCanPromptChanged: if (canPrompt) Qt.callLater(present)
    function present() {
        if (!canPrompt || !family || !link.canCallFromTV()) return
        open()
    }
    onInvitedChanged: {
        if (!invited && prompt) close()
        else if (invited && family && visible && choosing && !calling) {
            // If the viewer is on this menu, discard the current button
            // press before showing the invitation in its place.
            leaveSetup()
            prompt=true
            reviewedSeat=groupSeat
            caller=family
            callerEndpoint=lookup || relay
            reset()
            dismiss.forceActiveFocus(Qt.TabFocusReason)
            if (host.active && opened) ring()
        }
    }
    // Require a fresh choice after the audience or available profiles change.
    onTrioSelectedChanged: if (visible && menu) reset()
    onHasTrioChanged: if (visible && menu) reset()
    onGroupSeatChanged: if (visible && choosing) ++inputRevision
    onLookupChanged: if (visible && choosing) ++inputRevision
    onRelayChanged: if (visible && choosing) ++inputRevision
    onFamilyChanged: if (visible && choosing) ++inputRevision
    onWaitingChanged: if (visible && choosing) {
        ++inputRevision
        if (!waiting && !link?.invited) {
            // Expiry clears the route. Discard the old press immediately and
            // let any launch or switch to computer controls finish first.
            reset()
            Qt.callLater(refreshAudience)
        }
    }
    function refreshAudience() {
        if (opened && offerSetup)
            link?.checkFamily()
    }

    property string address: ""
    property string prefix: ""
    property string warning: ""
    readonly property string retryHint: "Couldn’t link. If setup ended, restart it on the computer. Check the address and port and try again."
    readonly property bool canChangePort: editing && !pending && warning===retryHint && validAddress()
    readonly property string spentHint: "Link closed. Restart setup on the computer. If the address matches, enter the new port after the colon. Otherwise choose Clear."
    property bool choosing: false
    readonly property bool calling: !!link?.tvCalling
    property bool typing: false
    property bool pending: false
    property bool manual: false
    property bool returning: false
    property bool handedOff: false
    property int inputRevision: 0
    property Item returnTo: null
    readonly property string phase: link?.state || "idle"
    readonly property bool shortcut: !choosing && (phase==="idle" || phase==="failed") && !manual && !!link?.remembered
    readonly property bool editing: !choosing && !shortcut && (phase==="idle" || phase==="failed")
    readonly property var options: calling ? [cancel] : prompt ? [dismiss,join] :
                                  choosing ? [call,audience,computer,waitHere,waitLookup,waitRelay,setup,guide,recheck,cancel].filter(item=>item.visible) :
                                  shortcut ? [recent,enterAddress,forget,cancel] : editing ? [pair,cancel] : [cancel]
    readonly property string digits: pending && phase==="compare" &&
        /^[0-9]{8}$/.test(link.code) ? link.code : ""

    parent: C.Overlay.overlay
    modal: true
    focus: true
    clip: true
    closePolicy: C.Popup.NoAutoClose
    transformOrigin: Item.TopLeft
    // Match VisitDisplay through the setup-to-call handoff. Only Home
    // supplies a dock. Isolated TV hosts still own the whole screen.
    readonly property real dockWidth: Math.min(parent.width,host.conversations?.visitWidth ?? 0)
    scale: Math.max(1,Math.min(parent.width/960,parent.height/540))
    width: dockWidth ? dockWidth/scale : Math.min(460,parent.width/scale-24)
    padding: width<340 ? 12 : 24
    topPadding: padding+(preview.visible ? preview.implicitHeight+6 : 0)
    height: dockWidth ? parent.height/scale : Math.min(parent.height/scale-24,body.implicitHeight+2*padding)
    x: dockWidth ? parent.width-dockWidth : (parent.width-width*scale)/2
    y: dockWidth ? 0 : (parent.height-height*scale)/2
    background: Rectangle {
        color:panel.host.finishColors.panel
        radius:panel.dockWidth ? 0 : panel.host.sky.sheetRadius
        // Keep the typed port in sight when the keypad needs to scroll.
        Line {
            id:preview
            objectName:"visitLinkPreview"
            readonly property Item key:panel.parent.Window.window?.activeFocusItem || null
            visible:((panel.editing && !!panel.address) || garden.entering) && key?.parent===pad &&
                pad.height+entry.implicitHeight+body.spacing>panel.height-2*panel.padding &&
                implicitHeight+6+key.height<=panel.height-2*panel.padding
            x:panel.padding; y:panel.padding
            width:panel.availableWidth
            text:garden.entering ? garden.entry : panel.address
        }
    }
    enter: RouteTransition { entering:true }
    // The controls popup needs to remember the Apps shelf as its return
    // target. Finish closing this popup before that one starts opening.
    exit: RouteTransition { entering:false; instant:panel.handedOff || systemStill }

    // Garden invitations are independent of the manually configured TV
    // profiles below. The native service owns identity, expiry and consent.
    QtObject {
        id:garden
        readonly property var data:panel.link?.gardens || ({})
        // The owner starts the five minutes before sending its request.
        // Recheck the wall clock on wake even while a reply is in flight.
        readonly property double codeUntil:data.state==="invite" || data.state==="trioInvite" ? data.codeUntil || 0 : 0
        property double codeClock:0
        onCodeUntilChanged:codeClock=Date.now()
        readonly property int minutesLeft:Math.ceil((codeUntil-Math.max(Date.now(),codeClock))/60000)
        readonly property bool supported:!!data.state
        readonly property bool enabled:supported && !!data.enabled
        readonly property bool available:enabled && !!data.available
        readonly property var contacts:enabled ? (data.contacts || []) : []
        readonly property bool primary:supported && panel.choosing && !advanced && !panel.prompt &&
            !panel.waiting && !panel.invited && !panel.showingSetup
        property bool advanced:false
        property string page:"home"
        property string checkOrigin:"settings"
        property string pairCheck:""
        property string localOrigin:"home"
        property string localNotice:""
        property string selected:""
        property string editSource:""
        property string callTarget:""
        property bool returnToSaved:false
        readonly property var lastTV:callTarget ? contacts.find(person=>person.id===callTarget) : null
        property string typed:""
        property string aliasName:""
        property int avatar:0
        property string compared:""
        property string reviewing:""
        property string handled:""
        property bool automatic:false
        property bool interruptedDraft:false
        readonly property bool drafting:page==="enter" || page==="trioEnter" || !!editSource
        property string pendingAction:""
        readonly property bool sending:!!pendingAction
        readonly property var contact:contacts.find(person=>person.id===selected)
        readonly property var caller:contacts.find(person=>person.id===data.contactId)
        readonly property string invitation:data.state==="incoming" && available && caller && !caller.silenced && data.inviteId ?
            JSON.stringify([data.contactId,data.inviteId]) : ""
        // A repeated owner snapshot should leave the remote alone. A changed
        // audience or route requires the viewer to choose Answer again.
        readonly property string reviewDetails:invitation && caller ? JSON.stringify([
            who(caller),caller.avatar,caller.group,caller.seat,data.callerSeat,
            data.groupRelay,data.relayOffered,data.relay
        ]) : ""
        onReviewDetailsChanged:if (incoming) focusDecline()
        // A saved TV can keep its ID while its displayed identity changes.
        // Require a fresh choice before calling, granting relay access
        // or forgetting that TV. Unrelated snapshots keep remote focus.
        readonly property string targetDetails:contact ? JSON.stringify([
            contact.id,who(contact),contact.avatar,!!contact.group,contact.seat,
            !!contact.silenced,!contact.group && !!data.relay
        ]) : ""
        onTargetDetailsChanged:if (panel.visible && primary &&
            ["contact","forget","fallback","groupRelay"].includes(screen)) panel.reset()
        readonly property bool canFallback:!caller?.group && data.relayOffered===true && !data.relay
        readonly property bool incoming:!!reviewing && reviewing===invitation && reviewing!==handled
        readonly property bool canRing:!!invitation && !reviewing && invitation!==handled &&
            panel.host.active && !panel.calling && !panel.invited && !panel.waiting &&
            !sending && !panel.pending && !panel.showingSetup &&
            (panel.visible ? panel.opened && panel.activeFocus && primary && (page==="home" || drafting) : panel.allowPrompt)
        readonly property string phase:data.state==="incoming" ? (incoming ? "incoming" : "idle") : data.state || "idle"
        readonly property string safety:/^[0-9]{8}$/.test(data.safety || "") ? data.safety : ""
        readonly property string screen:phase==="idle" ? page :
            phase==="verify" && compared && compared===safety ? page : phase
        readonly property bool entering:primary && (screen==="enter" || screen==="trioEnter" || screen==="name")
        readonly property var keyLabels:screen==="name" ?
            "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").concat(["-","'","Space","Delete"]) :
            ["1","2","3","4","5","6","7","8","9","Delete","0","Clear"]
        readonly property string entry:screen==="name" ? (typed || "Name") : digits(typed.padEnd(8,"·"))
        readonly property string identity:JSON.stringify([data.state,data.safety,data.code,data.contactId,data.inviteId,enabled])
        readonly property var portraits:["Sun","Moon","Bloom","Leaf","Star","Wave","Dawn","Pearl"]
        // The TV image has only text fonts. Keep portraits independent of
        // symbol and emoji font coverage on the device.
        readonly property var icons:[
            "M12 7 A5 5 0 1 0 12 17 A5 5 0 1 0 12 7 M12 2V4 M12 20V22 M2 12H4 M20 12H22 M5 5L6.5 6.5 M17.5 17.5L19 19 M5 19L6.5 17.5 M17.5 6.5L19 5",
            "M19 17 A9 9 0 1 1 9 3 A10 10 0 0 0 19 17Z",
            "M12 12 C1 6 11 -5 12 12 C18 1 29 11 12 12 C23 18 13 29 12 12 C6 23 -5 13 12 12Z",
            "M5 19 Q1 5 21 3 Q20 22 5 19 M3 21L15 9",
            "M12 2L15 9L22 10L17 15L18 22L12 18L6 22L7 15L2 10L9 9Z",
            "M2 9 Q7 5 12 9 T22 9 M2 15 Q7 11 12 15 T22 15",
            "M2 16H22 M4 20H20 M5 16 A7 7 0 0 1 19 16 M12 3V6 M4 6L6 8 M20 6L18 8",
            "M12 3 A9 9 0 1 0 12 21 A9 9 0 1 0 12 3 M7 12 A5 5 0 0 1 12 7"
        ]
        readonly property var cardView:primary ? content() : ({choices:[]})
        // Hold focus while typing or when the service repeats an unchanged view.
        readonly property string rows:JSON.stringify(cardView?.choices || [])
        readonly property var choices:JSON.parse(rows || '[]')
        // A conflicting label or connection change can remove a focused
        // action. Keep the remote on the explanation instead.
        onRowsChanged:if (panel.visible && primary && ["label","names","connection"].includes(screen)) panel.reset()
        function digits(s) { return s.slice(0,4)+" "+s.slice(4) }
        function labelKey(name) { return name.trim().replace(/\s+/g," ").toLowerCase() }
        function taken(name) {
            const key=labelKey(name)
            return contacts.some(p=>(!editSource || p.id!==selected) && labelKey(p.name)===key)
        }
        function suggestion(base) {
            let name=base
            for (let i=2;taken(name);++i) name=base+" "+i
            return name
        }
        function who(person) {
            if (!person) return "Saved TV"
            // Older local profiles can have identical labels. Keep both
            // visible and distinguish the same TV on the incoming screen.
            const key=labelKey(person.name)
            const same=contacts.filter(p=>labelKey(p.name)===key)
            return same.length<2 ? person.name : person.name+" (TV "+(same.findIndex(p=>p.id===person.id)+1)+")"
        }
        function content() {
            function card(title,hint,choices=[],code="") { return {title,hint,choices,code} }
            const back=["Back","Back"]
            const cancel=["Cancel","Cancel"]
            const check=["Check","Check connection"]
            const local=["Local","Call directly"]
            const pairing=[["Create","Create invitation"],["Enter","Enter code"]]
            const pair=["Pair",enabled ? "Pair a TV" : "Connect TVs"]
            const current=who(contact)
            switch (screen) {
            case "home": {
                const list=contacts.map((person,i)=>["Saved"+i,
                    who(person)+(person.group ? " (3 TVs)" : "")+(person.silenced ? " (silenced)" : ""),person.avatar,person.id])
                list.push(local,pair)
                if (enabled) list.push(["Trio","Meet on three TVs"],["Settings","Call settings"])
                list.push(["Advanced","Advanced"],["Close","Close"])
                return card("Visit family",!enabled ?
                    "Try a direct visit first. If the networks block it, Connect TVs offers an optional introduction service." :
                    data.online===false ? "Offline. Check the connection before calling." :
                    !available ? "Incoming calls are off." :
                    contacts.length && contacts.every(person=>person.silenced) ? "All saved TVs are silenced. Choose a TV to allow calls." :
                    "Saved TVs can ring while Home is running unless silenced.",list)
            }
            case "local":
                if (panel.calling) return card("TV call","Use the call window to manage your visit.",[["Close","Close"]])
                return card("Call directly",localNotice ||
                    "For another home, choose Direct visit on both TVs. On the same network, host a visit and join with seven digits. No service or relay needed.",
                    [["OpenLocal","Open TV calls"],pair,back])
            case "enable":return card("Connect TVs",
                "Optional service. connect.crux.garden helps saved TVs ring and sees connection details. "+
                (data.available===false ? "Incoming calls are off. " : "Saved TVs can ring while Home runs. You choose whether to answer. ")+
                (data.relay ? "Your saved relay setting allows connect.crux.garden to forward encrypted calls." :
                              "Calls are direct unless you allow a relay."),
                [["Enable","Enable and continue"],back])
            case "pair":return card("Pair a TV",
                "Create an invitation on one TV. Enter its eight digits on the other.",
                [...pairing,["Trio","Meet on three TVs"],check,back])
            case "trio":return card("Meet on three TVs",
                "Create or enter a code for one call. Choose Set up repeat calls to save a group.",
                [["CreateTrio","Create group code"],["EnterTrio","Enter group code"],["RelayTrio","Try a relay"],["SaveGroup","Set up repeat calls"],back])
            case "saveGroup":return card("Set up repeat calls",
                "Share a new code with both households. They choose Enter group code. If all three agree, anyone in the group can ring the other two.",
                [["CreateSavedTrio","Create setup code"],back])
            case "saveTrioVerify":return card("Save these three TVs?",
                "Check the digits with both households. If all three save, either home can ring the group. No call starts now. You can silence or forget the group.",
                safety && data.contactId ? [cancel,["SaveTrio","All match · save group",null,data.contactId,safety]] : [cancel],
                safety ? digits(safety) : "")
            case "fallback":return card("Allow a relay for this call?",
                "Try "+current+" directly first. If both TVs agree and direct fails, connect.crux.garden may forward the encrypted call. It sees addresses and timing. Your settings stay the same.",
                [back,["CallFallback","Allow once and call",null,selected]])
            case "groupRelay":return card("Call "+current+" through a relay?",
                "For this call, connect.crux.garden forwards encrypted media and sees addresses and timing. Both other TVs must agree.",
                [["RingRelay","Ring both via relay",null,selected],back])
            case "relayTrio":return card("Can’t connect directly?",
                "A new code lets connect.crux.garden forward this encrypted call. It sees addresses and timing. All three TVs must agree.",
                [["CreateRelayTrio","Create relay code"],back])
            case "relayVerify":return card("Compare all three TVs",
                "Only agree if the digits match. For this call, connect.crux.garden forwards encrypted media and sees addresses and timing. Mic and camera stay off.",
                safety && data.contactId ? [cancel,["ApproveRelayTrio","All match · use relay",null,data.contactId,safety]] : [cancel],
                safety ? digits(safety) : "")
            case "trioEnter":return card("Enter group code","Enter the eight digits shared by the host.",
                typed.length===8 ? [["JoinTrio","Continue"],back] : [back])
            case "invite":
            case "trioInvite": {
                if (minutesLeft<=0 || !/^[0-9]{8}$/.test(data.code || ""))
                    return card("Code expired","Cancel and create a new code.",[cancel])
                const pair=screen==="invite"
                const title=pair ? "Invitation code" : data.codeKind==="save" ? "Group setup code" :
                            data.codeKind==="relay" ? "Group relay code" : "Group code"
                const remaining=minutesLeft===1 ? "Less than a minute left." : minutesLeft+" minutes left."
                const how=pair ? "Share privately. On the other TV choose Pair a TV, then Enter code." :
                    "Share privately with both households. They choose Enter group code."
                return card(title,how+" "+remaining,[cancel],digits(data.code))
            }
            case "trioJoining":return card("Joining three TVs","Waiting for the other TVs.",[cancel])
            case "trioVerify":return card("Compare all three TVs",
                "Check these digits with both households. Continue only if all three match. Your microphone and camera stay off.",
                safety && data.contactId ? [cancel,["ApproveTrio","All three match",null,data.contactId,safety]] : [cancel],
                safety ? digits(safety) : "")
            case "trioWaiting":return card("Waiting for everyone","Each TV must confirm the same digits.",[cancel],
                safety ? digits(safety) : "")
            case "enter":return card("Enter code","Use the invitation from the other TV.",
                typed.length===8 ? [["Join","Continue"],back] : [back])
            case "creating":return card("Creating invitation…","Keep this screen open.",[cancel])
            case "joining":return card("Connecting…","Waiting for the other TV.",[cancel])
            case "verify":return card("Compare both TVs",
                "Read these safety digits to each other. Continue only if all eight match on both TVs.",
                safety ? [cancel,["Match","Digits match"]] : [cancel],safety ? digits(safety) : "")
            case "label": {
                const fields=[["Name",aliasName || "Choose a name"],["Portrait",portraits[avatar],avatar]]
                if (taken(aliasName)) return card("Choose another name",
                    "A saved TV already uses this name. Choose a different one.",
                    [fields[0],editSource ? back : cancel])
                if (editSource && contact) {
                    if (aliasName!==contact.name || avatar!==contact.avatar) fields.push(["Rename","Save changes"])
                    return card("Edit saved TV","The name and portrait change only on this TV.",fields.concat([back]))
                }
                return card("Save this TV","Choose a name and picture for the other TV. They stay here. Anyone using this TV can call it.",
                    fields.concat([["Confirm","Save TV"],cancel]))
            }
            case "names": {
                const names=["Family","Parents","Grandparents","Friends"].map((v,i)=>["Name"+i,suggestion(v)])
                if (editSource) names.unshift(["Correct","Edit current name"])
                return card("Choose a name","For this TV only.",names.concat([["Custom","Type a name"],back]))
            }
            case "name": {
                const used=taken(typed)
                return card("Type a name",used ? "A saved TV already uses this name. Keep typing or choose another." :
                    "Up to 32 characters.",typed.trim() && !used ? [["UseName","Use name"],back] : [back])
            }
            case "portraits":return card("Choose a portrait","For this TV only.",
                portraits.map((v,i)=>["Avatar"+i,v,i]).concat([back]))
            case "confirming":return card("Waiting for confirmation","The other TV must confirm too.",[cancel])
            case "contact": {
                const quiet=!!contact?.silenced
                const incomingHint=!available ? "Incoming calls are off in Call settings. " :
                    quiet ? "Calls from this TV are silenced. " : ""
                if (contact?.group) return card(current+(contact.seat ? " · You’re TV "+contact.seat : ""),incomingHint+"Both other TVs must answer. Your mic and camera start off.",
                    [["RingGroup","Ring both TVs",contact.avatar,selected],["GroupRelay","Try a relay"],check,["Edit","Edit name or portrait"],
                     [quiet ? "AllowTV" : "Silence",quiet ? "Allow group calls" : "Silence group calls",null,selected],["Forget","Forget group"],back])
                return card(current,incomingHint+(data.relay ? "Relay permitted. " : "Direct call. ")+
                    "Your microphone and camera start off.",
                    [["Call","Call",contact?.avatar]].concat(data.relay ? [["CallDirect","Call direct only",null,selected]] : [["Fallback","Try a relay",null,selected]],[
                     check,["Edit","Edit name or portrait"],
                     [quiet ? "AllowTV" : "Silence",quiet ? "Allow calls from this TV" : "Silence calls from this TV",null,selected],
                     ["Forget","Forget TV"],back]))
            }
            case "forget":return contact?.group ? card("Forget "+current+"?",
                "This TV will stop getting group calls. Private calls stay separate. To rejoin, set up a new group together.",
                [["Keep","Keep group"],["Remove","Forget group"]]) : card("Forget "+current+"?","You’ll need a new invitation to pair again.",
                [["Keep","Keep TV"],["Remove","Forget this TV"]])
            case "settings":return card("Call settings",
                "connect.crux.garden introduces saved TVs. Turning calls off keeps your saved TVs here.",
                [["Availability",available ? "Stop incoming calls" : "Allow incoming calls"],
                 ["Relay",data.relay ? "Turn off relay" : "Allow relay"],check,["Disable","Turn off TV connections"],back])
            case "connection": {
                if (sending || data.serviceCheck==="checking")
                    return card("Checking connection","Contacting the TV service. No call will be placed.",[back])
                const results=[
                    ["direct","TV service reached","You can try pairing. This service offers direct calls only. Calls remain untested."],
                    ["relay","TV service reached","You can try pairing. A relay is configured. Calls and relay access remain untested."],
                    ["clock","Check the clock","The TV and service clocks differ by over two minutes. Check the date and time before calling."],
                    ["restricted","Network unavailable","The TV service does not allow this network. Ask the person who set up calling."],
                    ["busy","Service busy","Wait a minute before checking again."]
                ]
                const row=results.find(r=>r[0]===data.serviceCheck)
                const again=["Check","Check again"]
                if (checkOrigin==="pair" && ["direct","relay"].includes(data.serviceCheck)) {
                    if (enabled && data.state==="idle" && data.online!==false && pairCheck===data.serviceCheck)
                        return card(row[1],row[2],[back,...pairing,again,local])
                    return card("Check again","Check the TV service again before pairing.",[back,again,local])
                }
                return card(row ? row[1] : "Service unavailable",row ? row[2] :
                    "Check Wi-Fi or Ethernet and try again. The TV service may be offline.",[back,again,local])
            }
            case "availability":return card("Allow incoming calls?",
                "Saved TVs can ring through connect.crux.garden while Home runs. TVs you silenced stay silenced.",
                [["Allow","Allow incoming calls"],back])
            case "relay":return card("Allow a relay?",
                "For private calls, connect.crux.garden can forward encrypted calls and see connection details. Group calls ask separately.",
                [["AllowRelay","Allow relay"],back])
            case "disable":return card("Turn off TV connections?",
                "Incoming calls stop and saved TVs stay hidden until you enable connections again.",
                [["KeepOn","Keep on"],["TurnOff","Turn off"]])
            case "incoming":return caller?.group ? card(who(caller)+" · 3 TVs",
                (data.callerSeat ? "TV "+data.callerSeat+" is calling. " : "")+(
                data.groupRelay ? "For this call, connect.crux.garden forwards encrypted media and sees addresses and timing. Mic and camera stay off." :
                    "Direct group call. Your mic and camera stay off until you choose."),
                [["Decline","Decline"],["Answer",data.groupRelay ? "Answer via relay" : "Answer group",caller.avatar]]) : card(who(caller)+" is calling",
                (canFallback ? "Try direct first. If it fails, you can let connect.crux.garden forward this encrypted call. It sees addresses and timing. " :
                 data.relay && data.relayOffered ? "Relay permitted if direct fails. " : "Direct call. ")+
                "Mic and camera start off.",
                [["Decline","Decline"],["Answer",canFallback ? "Answer direct" : "Answer",caller?.avatar]].concat(
                    canFallback ? [["AnswerFallback","Allow relay once",null,data.inviteId]] :
                    data.relay && data.relayOffered ? [["AnswerDirect","Answer direct",null,data.inviteId]] : []))
            case "calling":return card("Calling "+who(caller)+"…","Waiting for an answer.",[cancel])
            case "starting":return card("TV call",caller?.group ? "Waiting for all three TVs…" : "Opening the call window…",[cancel])
            case "active":return card("TV call","Use the call window to manage your visit.",[["Close","Close"]])
            default: {
                // Only local messages from the TV service can be displayed here.
                const known=["The group call ended before everyone joined.","The group relay is unavailable. Try again later.","This service is unavailable. Check your connection or try a direct code.","That code expired. Get a new one.","That TV is busy. Try again shortly.",
                    "Please wait a minute and try again.","TV connections are unavailable on this network.",
                    "No answer. Try calling again.","This call expired. Try again.","The other TV didn’t answer.",
                    "Remove a saved TV before pairing another.","Could not open saved TVs. Check the owner profile.",
                    "Could not start the call. Please try again."]
                const hint=known.includes(data.message) ? data.message : "Check the connection and try again."
                if (screen==="error" && enabled && data.message==="Could not save TV changes. Check storage and try again.")
                    return card("Couldn’t save changes","Check storage and try again.",[["Cancel","All saved TVs"]])
                if (screen==="error" && lastTV)
                    return card("Call didn’t connect",hint,[["Return","Back to "+who(lastTV),lastTV.avatar,lastTV.id],
                        ["Cancel","All saved TVs"]])
                return card("Couldn’t connect",hint,enabled ? [["Cancel","Back"]] :
                    [["Advanced","Advanced"],["Close","Close"]])
            }
            }
        }
        function navigate(next) {
            panel.missed=""
            page=next
            panel.reset()
        }
        function endEdit() {
            editSource=typed=aliasName=""
            avatar=0
            navigate(contact ? "contact" : "home")
        }
        function labelFor(person) { return JSON.stringify([person.id,person.name,person.avatar]) }
        function clear() {
            interruptedDraft=false
            callTarget=editSource=""
            returnToSaved=false
            page="home"
            selected=typed=aliasName=compared=reviewing=""
            avatar=0
            automatic=false
        }
        function send(action,fields={}) {
            if (sending || !supported || !panel.link) return
            pendingAction=action
            panel.reset()
            panel.link.gardenAction(Object.assign({action},fields))
        }
        function activate(row) {
            if (sending || !row || !primary || !choices.some(v=>v[0]===row[0] && v[1]===row[1] && v[3]===row[3])) return
            const key=row[0]
            if (key==="Back") return back()
            if (key==="Close") return panel.close()
            if (key==="Local") {
                localOrigin=page
                localNotice=""
                navigate("local")
                // Focus the chooser only on deliberate entry. Opening it
                // still requires a fresh press, even if OK is held down.
                const openLocal=choicesList.itemAt(0)
                if (panel.opened && panel.host.active && screen==="local" && openLocal?.key==="OpenLocal")
                    openLocal.forceActiveFocus(Qt.TabFocusReason)
            } else if (key==="OpenLocal" && screen==="local" && !panel.calling) {
                // Open only the private Host/Join chooser. Never reuse the
                // audience from an earlier three-TV setup or enable pairing.
                panel.reset()
                localNotice=""
                if (!panel.link?.canCallFromTV() ||
                    (panel.trioSelected && !panel.link.chooseTrio(false)) ||
                    panel.trioSelected || !panel.link.callFromTV())
                    localNotice="Home couldn’t open calls. Check the TV installation."
            } else if (key==="Advanced") {
                advanced=true
                panel.reset()
                panel.refreshAudience()
            } else if (key.startsWith("Saved")) {
                selected=row[3]
                if (contact) navigate("contact")
            } else if (key==="Pair") navigate(enabled ? "pair" : "enable")
            else if (key==="Enable") { navigate("pair"); send("enable") }
            else if (key==="Trio") navigate("trio")
            else if (key==="SaveGroup") navigate("saveGroup")
            else if (key==="CreateSavedTrio") send("create-saved-trio")
            else if (key==="SaveTrio" && screen==="saveTrioVerify" && safety && row[4]===safety && row[3]===data.contactId)
                send("save-trio",{id:data.contactId,safety})
            else if (key==="GroupRelay" && contact?.group) navigate("groupRelay")
            else if ((key==="RingGroup" || key==="RingRelay") && contact?.group && row[3]===selected)
                send(key==="RingRelay" ? "call-group-relay" : "call-group",{id:selected})
            else if (key==="RelayTrio") navigate("relayTrio")
            else if (key==="CreateRelayTrio") send("create-relay-trio")
            else if (key==="ApproveRelayTrio" && screen==="relayVerify" && safety && row[4]===safety && row[3]===data.contactId)
                send("approve-relay-trio",{id:data.contactId,safety})
            else if (key==="CreateTrio") send("create-trio")
            else if (key==="EnterTrio") { typed=""; navigate("trioEnter") }
            else if (key==="JoinTrio" && /^[0-9]{8}$/.test(typed)) send("join-trio",{code:typed})
            else if (key==="ApproveTrio" && safety && row[4]===safety && row[3]===data.contactId)
                send("approve-trio",{id:data.contactId,safety})
            else if (key==="Create") {
                if (screen==="connection") navigate("pair")
                send("create")
            }
            else if (key==="Enter") { typed=""; navigate("enter") }
            else if (key==="Join" && /^[0-9]{8}$/.test(typed)) send("join",{code:typed})
            else if (key==="Match" && safety) {
                aliasName=suggestion("Family")
                compared=safety
                navigate("label")
            } else if (key==="Name") navigate("names")
            else if (key==="Portrait") navigate("portraits")
            else if (key==="Custom" || key==="Correct") { typed=key==="Correct" ? aliasName : ""; navigate("name") }
            else if (key==="UseName" || key.startsWith("Name")) {
                aliasName=key==="UseName" ? typed.trim() : row[1]
                typed=""
                navigate("label")
            } else if (key.startsWith("Avatar")) { avatar=row[2]; navigate("label") }
            else if (key==="Confirm" && compared && compared===safety && aliasName)
                send("confirm",{name:aliasName,avatar,safety:compared})
            else if (key==="Edit" && contact) {
                editSource=labelFor(contact)
                aliasName=contact.name
                avatar=contact.avatar
                navigate("label")
            } else if (key==="Rename" && contact && editSource===labelFor(contact) && aliasName.trim())
                send("rename",{id:selected,name:aliasName.trim(),avatar})
            else if ((key==="Silence" || key==="AllowTV") && contact && row[3]===selected)
                send("silence",{id:selected,value:key==="Silence"})
            else if (key==="Call" && contact) send("call",{id:selected})
            else if (key==="CallDirect" && contact && !contact.group && row[3]===selected) send("call-direct",{id:selected})
            else if (key==="Fallback" && contact && !contact.group && row[3]===selected) navigate("fallback")
            else if (key==="CallFallback" && contact && !contact.group && row[3]===selected)
                send("call-fallback",{id:selected})
            else if (key==="Return" && lastTV && row[3]===lastTV.id) back()
            else if (key==="Forget" && contact) navigate("forget")
            else if (key==="Keep" && contact) navigate("contact")
            else if (key==="Remove" && contact) send("forget",{id:selected})
            else if (key==="Settings") navigate("settings")
            else if (key==="Check") {
                pairCheck=""
                if (page!=="connection") checkOrigin=page
                navigate("connection")
                send("check")
            }
            else if (key==="Availability") available ? send("availability",{value:false}) : navigate("availability")
            else if (key==="Relay") data.relay ? send("relay",{value:false}) : navigate("relay")
            else if (key==="Allow" || key==="AllowRelay") {
                navigate("settings")
                send(key==="Allow" ? "availability" : "relay",{value:true})
            } else if (key==="Disable") navigate("disable")
            else if (key==="KeepOn") navigate("settings")
            else if (key==="TurnOff") send("disable")
            else if (key==="Answer" || key==="Decline") respond(key==="Answer")
            else if (key==="AnswerFallback" && row[3]===data.inviteId && canFallback) respond(true,"answer-fallback")
            else if (key==="AnswerDirect" && row[3]===data.inviteId && !caller?.group) respond(true,"answer-direct")
            else if (key==="Cancel") send("cancel")
        }
        function edit(key) {
            if (!entering || sending) return
            ++panel.inputRevision
            if (key==="Delete") typed=typed.slice(0,-1)
            else if (key==="Clear") typed=""
            else if ((screen==="enter" || screen==="trioEnter") && /^[0-9]$/.test(key) && typed.length<8) typed+=key
            else if (screen==="name" && typed.length<32) {
                if (key==="Space") typed+=" "
                else if (/^[a-zA-Z'-]$/.test(key)) typed+=!typed || /[ '-]$/.test(typed) ? key.toUpperCase() : key.toLowerCase()
            }
        }
        function respond(answer,privateAnswer="answer") {
            if (!incoming || sending) return
            const args={id:data.contactId,inviteId:data.inviteId}
            const dismiss=!answer && automatic
            const approval=caller?.group ? (data.groupRelay ? "answer-group-relay" : "answer-group") : privateAnswer
            handled=reviewing
            reviewing=""
            send(answer ? approval : "decline",args)
            if (dismiss && panel.opened) panel.close()
        }
        function back() {
            if (screen==="active" || (screen==="error" && !enabled)) return panel.close()
            if (sending) return
            if (incoming) return respond(false)
            if (screen==="home") return panel.close()
            if (screen==="local") return navigate(localOrigin)
            if (screen==="name") return navigate("names")
            if (screen==="names" || screen==="portraits") return navigate("label")
            if (screen==="relayTrio" || screen==="saveGroup") return navigate("trio")
            if (screen==="groupRelay" || screen==="fallback") return navigate("contact")
            if (screen==="trioEnter") { typed=""; return navigate("trio") }
            if (screen==="enter") { typed=""; return navigate("pair") }
            if (screen==="label" && editSource) return endEdit()
            if (screen==="forget") return navigate("contact")
            if (screen==="connection") return navigate(checkOrigin==="contact" && !contact ? "home" : checkOrigin)
            if (["availability","relay","disable"].includes(screen)) return navigate("settings")
            // Back reviews the saved TV. Redial always takes a fresh press.
            if (screen==="error" && lastTV) returnToSaved=true
            if (phase!=="idle") return send("cancel")
            clear()
            panel.reset()
        }
        function present() {
            if (!canRing || !panel.link?.canCallFromTV()) return
            reviewing=invitation
            automatic=!panel.visible
            if (automatic) panel.open()
            else announce()
        }
        function focusDecline() {
            if (!incoming || !panel.opened || !panel.host.active) return
            panel.reset()
            const decline=choicesList.itemAt(0)
            if (decline && choices[0]?.[0]==="Decline") decline.forceActiveFocus(Qt.TabFocusReason)
        }
        function announce() {
            if (!incoming || !panel.opened || !panel.host.active) return
            focusDecline()
            panel.ring()
        }
        onCanRingChanged:if (canRing) Qt.callLater(present)
        onInvitationChanged:if (reviewing && invitation!==reviewing) {
            reviewing=""
            if (automatic && !panel.calling && data.state!=="starting") panel.close()
            automatic=false
        }
        onIdentityChanged: {
            pendingAction=""
            if (data.state==="idle" && automatic && !reviewing && panel.opened) panel.close()
            if (enabled && data.state==="calling" && data.contactId===selected) callTarget=selected
            // Keep the caller's place after hanging up. On failure, let the
            // viewer choose between this TV and the whole list instead.
            if (data.state==="active" && callTarget && data.contactId===callTarget) returnToSaved=true
            if (data.state==="error") returnToSaved=false
            // A ring can interrupt typing before an invitation was submitted.
            // Restore only the local draft. Never restore a confirmation or focus.
            const resume=interruptedDraft && data.state==="idle" && enabled
            interruptedDraft=data.state==="incoming" && enabled && drafting && panel.visible && primary
            if (interruptedDraft || resume) {
                panel.reset()
                return
            }
            if (page!=="pair" || !enabled || data.state!=="idle" || (data.contacts || []).length) {
                selected=typed=aliasName=compared=editSource=""
                avatar=0
                page="home"
            }
            if (data.state==="idle" && returnToSaved && enabled && callTarget &&
                (data.contacts || []).some(person=>person.id===callTarget)) {
                selected=callTarget
                page="contact"
            }
            if (!enabled || (data.state!=="error" &&
                !(["calling","active"].includes(data.state) && data.contactId===callTarget))) {
                callTarget=""
                returnToSaved=false
            }
            if (panel.visible && primary) panel.reset()
        }
        onDataChanged: {
            // An ordinary poll may repeat an old result. Only use a check
            // started here and never revive it after going offline.
            if (page!=="connection" || checkOrigin!=="pair" || !data.enabled || data.state!=="idle")
                pairCheck=""
            else if (data.serviceCheck==="checking" && pendingAction==="check")
                pairCheck="checking"
            else if (pairCheck==="checking" && data.online!==false && ["direct","relay"].includes(data.serviceCheck))
                pairCheck=data.serviceCheck
            else if (data.serviceCheck!==pairCheck || (data.online===false && pairCheck!=="checking"))
                pairCheck=""
            pendingAction=""
            if (!data.state) handled=""
            if (panel.visible && primary && selected) {
                const latest=(data.contacts || []).find(p=>p.id===selected)
                if (!latest) {
                    selected=""
                    endEdit()
                } else if (editSource && labelFor(latest)!==editSource) {
                    // Saved edits and changes from the service both invalidate the draft.
                    endEdit()
                }
            }
        }
    }
    Timer {
        running:panel.visible && panel.host.active && garden.primary && garden.codeUntil>0 && garden.minutesLeft>0
        triggeredOnStart:true
        interval:1000
        repeat:true
        onTriggered:garden.codeClock=Math.max(garden.codeClock,Date.now())
    }
    // A native guard can reject a request if another window became busy.
    // Restore the controls without automatically retrying the action.
    Timer {
        running:garden.sending
        interval:3000
        onTriggered: {
            garden.pendingAction=""
            if (panel.visible && garden.primary) panel.reset()
        }
    }
    function reset() {
        ++inputRevision
        typing=false
        status.focus=true
        view.contentY=0
    }
    onAboutToShow: {
        garden.advanced=waiting || invited
        choosing=calling || !!link?.canCallFromTV()
        prompt=choosing && invited && !!family
        reviewedSeat=prompt ? groupSeat : 0
        caller=prompt ? family : ""
        callerEndpoint=prompt ? (lookup || relay) : ""
        if (choosing && !prompt && !calling && !garden.primary) link.checkFamily()
        prefix=choosing ? "" : link?.addressPrefix() || ""
        handedOff=false
        manual=false
        returning=false
        returnTo=parent.Window.window?.activeFocusItem || null
        reset()
    }
    onOpened: {
        reset()
        if (garden.incoming) garden.announce()
        else if (prompt && invited && host.active) {
            dismiss.forceActiveFocus(Qt.TabFocusReason)
            ring()
        } else showMissed()
    }
    function showMissed() {
        // The menu stays open behind a local visit. Focus can return before
        // or after the helper exits. Consume the anonymous notice only when
        // the viewer can read it, without turning it into an invitation.
        if (!opened || !host.active || calling || prompt || garden.invitation ||
            !(offerSetup || (garden.primary && garden.screen==="home"))) return
        const kind=link.takeMissedInvitation()
        if (kind==="saved") missed="Missed a call from a saved TV."
        else if (kind==="group") missed="Missed a three-TV invitation. Start waiting with your group, then ask TV 1 to ring again."
        else if (kind==="private") missed="Missed a private invitation. Wait for a private call, then ask them to ring again."
    }
    onShortcutChanged: if (visible) reset()
    onPhaseChanged: if (visible) {
        reset()
        // The computer closes its listener on the first connection. Once
        // digits appear that port is spent, even if comparison times out.
        if (phase==="compare") address=address.slice(0,address.indexOf(":")+1)
        if (phase==="remembered") address=""
        if (phase==="ready" && pending) {
            pending=false
            handedOff=true
            connected()
        } else if (phase==="idle" || phase==="failed") {
            if (pending) warning=address.endsWith(":") ? spentHint : retryHint
            pending=false
        }
    }
    onActiveFocusChanged: if (opened && !activeFocus) reset()
    Connections {
        target:panel.host
        function onActiveChanged() {
            if (!panel.visible) return
            if (panel.host.active) return panel.showMissed()
            panel.missed=""
            if (panel.prompt || garden.incoming) panel.close()
            else panel.reset()
        }
    }
    Connections {
        target:panel.link
        function onDirectRing() {
            // Native active state can make allowPrompt false just before
            // this signal. The review is already authorized at that point.
            if (panel.host.active && !panel.visible && (panel.allowPrompt || panel.calling)) panel.ring()
        }
        function onTvCallFinished(ok, result) {
            if (!panel.visible || !panel.choosing) return
            // Fixed messages for the installed helper's startup stages.
            const reason = {
                20: "Home couldn’t create temporary storage for this call.",
                21: "The call screen files are missing or unreadable.",
                22: "Secure connections are unavailable on this TV.",
                23: "Home couldn’t start the local call service.",
                24: "Home couldn’t create the call window.",
                25: "The call window didn’t get focus. Try again.",
                26: "The call display stopped unexpectedly.",
                27: "Home couldn’t load the local call screen.",
                28: "The call app stopped unexpectedly.",
                29: "Home couldn’t open the installed call app.",
                30: "The call engine stopped while starting.",
                31: "Calls stopped while connecting to the TV display.",
                32: "Calls stopped while preparing the local call service.",
                33: "Calls stopped while building the call screen.",
                34: "Calls stopped while opening the call screen.",
                35: "Home couldn’t start the protected call window."
            }
            panel.warning=ok ? "" : reason[result] || "Home couldn’t start or keep the call open. Try again."
            if (garden.primary && garden.screen==="local") {
                garden.localNotice=panel.warning
                // Setup is a new decision. Don't reuse a direct address or
                // guess that a saved contact is the same person.
                if (ok && result===43)
                    garden.navigate(!garden.enabled ? "enable" : garden.contacts.length ? "home" : "pair")
            }
            panel.reset()
            panel.showMissed()
            panel.refreshAudience()
        }
    }
    onAboutToHide: {
        if (!activeFocus) returnTo=null
        leaveSetup()
        missed=""
        pending=false
        address=""
        prefix=""
        warning=""
        if (prompt) {
            prompt=false
            reviewedSeat=0
            caller=""
            callerEndpoint=""
            if (invited) link?.stopWaiting()
        }
        if (garden.incoming) garden.respond(false)
        // Global Home or Back can close the popup without going through
        // the selected button. Revoke a pending launch on explicit exit.
        else if (garden.primary && host.active && !calling && garden.phase!=="active" &&
                 (["call","answer","call-direct","answer-direct","call-fallback","answer-fallback","call-group","answer-group","call-group-relay","answer-group-relay","create-saved-trio","save-trio","create","join","confirm","create-trio","create-relay-trio","join-trio","approve-trio","approve-relay-trio"].includes(garden.pendingAction) ||
                  ["creating","invite","joining","verify","confirming","calling","starting","trioInvite","trioJoining","trioVerify","relayVerify","saveTrioVerify","trioWaiting"].includes(garden.phase)))
            link?.gardenAction({action:"cancel"})
        garden.clear()
        if (!handedOff && !garden.primary) link?.cancel()
    }
    onClosed: {
        const window=parent.Window.window
        if (returnTo?.visible && returnTo.enabled && panel.host.active &&
                (!window?.activeFocusItem || window.activeFocusItem===window.contentItem))
            returnTo.forceActiveFocus(Qt.BacktabFocusReason)
        returnTo=null
    }

    // Give immediate feedback for typing errors. The service independently
    // checks the permitted network and port before making a connection.
    function validAddress() {
        const parts=address.split(":")
        if (parts.length!==2 || !/^[1-9][0-9]{3,4}$/.test(parts[1]) ||
                Number(parts[1])<1024 || Number(parts[1])>65535) return false
        const ip=parts[0].split(".")
        if (ip.length!==4 || !ip.every(n=>/^(0|[1-9][0-9]{0,2})$/.test(n) && Number(n)<=255)) return false
        return ip[0]==="10" || (ip[0]==="192" && ip[1]==="168") ||
            (ip[0]==="172" && Number(ip[1])>=16 && Number(ip[1])<=31)
    }
    function edit(value) {
        if (!editing || pending) return
        ++inputRevision
        warning=""
        returning=false
        if (value==="Clear") address=""
        else if (value==="Change port") address=address.slice(0,address.indexOf(":")+1)
        else if (value==="Delete") address=address.slice(0,-1)
        else if (address.length<22) address+=value
        if (address.length>21) warning="Address too long. Delete the extra digits."
    }
    function start(remember=false) {
        if (!editing || pending || !link) return
        reset()
        if (!validAddress()) {
            if (!warning) warning="Check the local IP address and port on the computer."
            return
        }
        warning=""
        pending=true
        returning=false
        if (remember) link.pair(address)
        else link.start(address)
        // A failed write on retry can return to failed synchronously,
        // without a change of phase for QML to observe.
        if (pending && (link.state==="failed" || link.state==="idle")) {
            pending=false
            warning=retryHint
        }
    }
    function invitationHint() {
        if (reviewedSeat) return "You’re TV "+reviewedSeat+". TV 1 invited TVs 2 and 3 through "+caller+". "+
            (withLookup ? "Ask "+callerEndpoint+" for your public address to try a direct call." :
             callerEndpoint ? "Audio and video go via "+callerEndpoint+"." : "Calls go directly between the TVs.")+
            " Review first, then choose Start together. Your microphone and camera stay off until you approve each. "+
            (link?.ringSeconds || 0)+"s left."
        const route=withLookup ? "Use "+callerEndpoint+" to find your public address for a direct call?" :
            callerEndpoint ? "Send audio and video via "+callerEndpoint+"?" : "Join directly?"
        return "Invitation through "+caller+". "+route+
            " Check the other TV, then approve your microphone and camera separately. "+(link?.ringSeconds || 0)+"s left."
    }
    function waitingHint() {
        const group=guest ? "You’re TV "+groupSeat+". TV 1 can invite TVs 2 and 3. " : ""
        if (waiting) {
            const route=lookup ? " with lookup at "+lookup : relay ? " via "+relay : " for a direct call"
            return group+"Waiting through "+family+route+". "+Math.ceil(link.ringSeconds/60)+" min left."
        }
        return (warning ? warning+" " : "")+group+"Wait for one invitation through "+family+" for 15 minutes."+
            (guest ? " Choose the same connection on all three TVs." : "")+
            (offerLookup ? " Lookup asks "+lookup+" for your public address." : "")+
            (offerRelay ? " Relay sends audio and video via "+relay+"." : "")+
            (!offerLookup && !offerRelay ? " Nothing answers automatically." : "")
    }
    function inspectSetup() {
        if ((!offerSetup && !showingSetup) || waiting || invited || calling || prompt) return
        showingSetup=true
        warning=""
        reset()
        setupFailed=!link.checkCallSetup()
    }
    function leaveSetup() {
        if (!showingSetup) return
        link.closeCallSetup()
        showingGuide=showingSetup=setupFailed=false
    }
    function back() {
        if (garden.primary) return garden.back()
        if (garden.supported && garden.advanced && offerSetup) {
            garden.advanced=false
            reset()
            return
        }
        if (!showingSetup) { close(); return }
        if (showingGuide) showingGuide=false
        else {
            leaveSetup()
            refreshAudience()
        }
        reset()
    }
    function setupSummary() {
        if (showingGuide) return "Use a keyboard. Press Ctrl+Alt+F2 and sign in as administrator. Insert this TV’s private USB drive. Type tvfamily and press Enter.\n\n"+
            "With family.json and relay.json, choose 10 for private calls or 11 for three TVs. Check the addresses and approve the relay separately.\n\n"+
            "Calls only · 1 private or 6 group\nRelay only · 2 private or 7 group\nCheck settings · 3\n\n"+
            "Remove the relay pass before the setup. Use 4 then 5 for private calls, or 8 then 9 for the group.\n\n"+
            "Remove the drive. Type exit and press Enter, then Ctrl+Alt+F1."
        const value=setupFailed ? "" : link?.callSetup || ""
        if (value==="checking") return "Checking settings on this TV…"
        // Use only known local status codes. Never put helper output on screen.
        const lines=value.split("\n")
        const format=/^(empty|invalid|manual|pair|group[123]) (direct|lookup) (none|ready|expired|invalid)$/
        if (lines.length!==2 || !lines.every(line=>format.test(line)) || /^(manual|pair) /.test(lines[1]))
            return "Couldn’t check settings on this TV. Try again or use the setup guide."
        if (lines.every(line=>line==="empty direct none"))
            return "TVs on the same network can call without setup. To call another home, open Setup guide."
        // An original group already occupies the primary setup. Avoid a
        // second “not set up” group row for the unused separate slot.
        if (lines[0].startsWith("group") && lines[1]==="empty direct none") lines.pop()
        const sections=lines.map((line,index)=>{
            const [mode,route,pass]=line.split(" ")
            const original=!index && mode.startsWith("group")
            const title=original ? "Original group" : index ? "Three-TV group" : "Private calls"
            const state={empty:"Not set up",invalid:"Check setup",pair:"Paired",manual:"Compare digits",
                         group1:"TV 1",group2:"TV 2",group3:"TV 3"}[mode]
            const connection=mode==="empty" || mode==="invalid" ? "" :
                route==="lookup" ? " · Address lookup available" : " · Direct"
            const relay={none:connection ? "No relay pass" : "",ready:"Relay pass ready",expired:"Relay pass expired. Replace it.",
                         invalid:"Relay pass invalid. Check it."}[pass]
            return title+"\n"+state+connection+(relay ? "\n"+relay : "")+
                (original ? "\nUse the private menu numbers." : "")
        })
        return sections.join("\n\n")+"\n\nLocal settings only. No connection tested."
    }
    function choose(button) {
        if (!opened || !activeFocus || !host.active || !button.visible || !button.enabled) return
        missed=""
        if (garden.primary) {
            if (button.parent===pad) garden.edit(button.modelData)
            else garden.activate(button.row)
            return
        }
        if (button===cancel || button===dismiss) back()
        else if (button===setup || button===recheck) inspectSetup()
        else if (button===guide) { showingGuide=true; reset() }
        else if (button===join && prompt) {
            const seat=reviewedSeat
            const reviewed=caller
            const endpoint=callerEndpoint
            prompt=false
            reviewedSeat=0
            caller=""
            callerEndpoint=""
            reset()
            if (!invited || seat!==groupSeat || !link?.answerCall(reviewed,endpoint)) {
                link?.stopWaiting()
                warning="This invitation has ended."
            }
        } else if (button===waitHere || button===waitRelay || button===waitLookup) {
            if ((button===waitRelay && !offerRelay) || (button===waitLookup && !offerLookup)) return
            if (waiting) {
                link.stopWaiting()
                reset()
                warning="Stopped waiting."
            } else if (link.waitForCall(family,button===waitLookup ? lookup : button===waitRelay ? relay : "")) close()
            else {
                warning="Couldn’t wait for a call. Try again."
                reset()
            }
        } else if (button===audience && offerAudience) {
            warning=link.chooseTrio(!trioSelected) ? "" : "Couldn’t switch calls. Close and try again."
            reset()
        } else if (button===call) {
            reset()
            warning=""
            if (!link?.callFromTV()) warning="Home couldn’t open calls. Check the TV installation."
        } else if (button===computer) {
            link.stopWaiting()
            warning=""
            prefix=link?.addressPrefix() || ""
            choosing=false
            reset()
        } else if (button===prefixKey) {
            edit(canChangePort ? "Change port" : prefix)
            keys.itemAt(0).forceActiveFocus(Qt.TabFocusReason)
            reveal()
        } else if (button===recent && !pending) {
            reset()
            pending=true
            returning=true
            address=""
            link.resume()
            if (link.state==="failed" || link.state==="idle") pending=false
        } else if (button===enterAddress) {
            manual=true
            reset()
        } else if (button===forget) {
            reset()
            link.forget()
        } else if (button===pair) start(true)
        else if (button.text==="Connect") start()
        else edit(button.text)
    }
    function reveal() {
        const item=parent.Window.window?.activeFocusItem
        if (!opened || !activeFocus || !item) return
        // Long instructions page with the D-pad. A delayed layout must
        // neither skip the first page nor undo the reader’s last step.
        if (item===status && status.height>view.height) {
            view.contentY=Math.max(0,Math.min(view.contentY,status.height-view.height))
            return
        }
        const top=item.mapToItem(body,0,0).y
        if (top<view.contentY) view.contentY=top
        else if (top+item.height>view.contentY+view.height) view.contentY=top+item.height-view.height
    }
    function visibleOptions() {
        if (!garden.primary) return options
        const buttons=[]
        for (let i=0;i<choicesList.count;i++) {
            const button=choicesList.itemAt(i)
            if (button?.visible) buttons.push(button)
        }
        return buttons
    }
    function move(dx,dy) {
        ++inputRevision
        typing=false
        if (status.activeFocus && dy && status.height>view.height) {
            const next=Math.max(0,Math.min(status.height-view.height,
                view.contentY+dy*Math.max(1,view.height-host.sky.chatText)))
            if (Math.abs(next-view.contentY)>1) { view.contentY=next; return }
        }
        let target
        const forward=dx+dy>0
        const buttons=visibleOptions()
        if (!buttons.length) return
        const option=buttons.findIndex(item=>item.activeFocus)
        const firstKey=prefixKey.visible ? prefixKey : keys.itemAt(0)
        if (status.activeFocus || (!pad.visible && option<0)) target=forward ? (pad.visible ? firstKey : buttons[0]) : buttons[buttons.length-1]
        else if (prefixKey.activeFocus) target=forward ? keys.itemAt(0) : status
        else if (option>=0) target=forward ? (buttons[option+1] || status) :
            (buttons[option-1] || (pad.visible ? keys.itemAt(keys.count-1) : status))
        else {
            const current=parent.Window.window?.activeFocusItem
            const index=current?.index ?? -1
            const next=index+dx+dy*pad.columns
            target=next<0 ? (prefixKey.visible ? prefixKey : status) :
                next>=keys.count ? buttons[0] : keys.itemAt(next)
        }
        if (target===status) view.contentY=0
        target.forceActiveFocus(Qt.TabFocusReason)
        reveal()
    }
    function handle(event) {
        const key=event.key
        event.accepted=true
        if (key===Qt.Key_Escape || key===Qt.Key_Back) {
            if (!event.isAutoRepeat) back()
        } else if (!opened || !host.active) return
        // A held direction must not move Dismiss to Join or cross audiences.
        else if ((prompt || garden.incoming || (choosing && status.activeFocus)) && event.isAutoRepeat) return
        else if (key===Qt.Key_Down) move(0,1)
        else if (key===Qt.Key_Up) move(0,-1)
        else if (key===Qt.Key_Left) move(-1,0)
        else if (key===Qt.Key_Right) move(1,0)
        else if (event.isAutoRepeat) return
        else if (key===Qt.Key_Return || key===Qt.Key_Enter || key===Qt.Key_Select || key===Qt.Key_Space) {
            const option=visibleOptions().find(item=>item.activeFocus)
            if (prefixKey.activeFocus) choose(prefixKey)
            else if (option) choose(option)
            else if (status.activeFocus) {
                if (prompt) close()
                else if (typing && (key===Qt.Key_Return || key===Qt.Key_Enter)) start()
            } else {
                for (let i=0;i<keys.count;++i)
                    if (keys.itemAt(i).activeFocus) choose(keys.itemAt(i))
            }
        } else if (garden.entering) {
            if (key===Qt.Key_Backspace || key===Qt.Key_Delete) garden.edit("Delete")
            else if ((key>=Qt.Key_0 && key<=Qt.Key_9) || (key>=Qt.Key_A && key<=Qt.Key_Z))
                garden.edit(String.fromCharCode(key))
        } else if (editing) {
            let value=""
            if (key>=Qt.Key_0 && key<=Qt.Key_9) value=String(key-Qt.Key_0)
            else if (key===Qt.Key_Period) value="."
            else if (key===Qt.Key_Colon || event.text===":") value=":"
            else if (key===Qt.Key_Backspace || key===Qt.Key_Delete) value="Delete"
            if (value) {
                reset()
                typing=true
                edit(value)
            }
        }
    }
    component Line: Text {
        font.family:outfitFamily
        font.pixelSize:panel.host.sky.chatText
        color:panel.host.ink
        textFormat:Text.PlainText
        wrapMode:Text.Wrap
        horizontalAlignment:Text.AlignHCenter
    }
    component Choice: C.Button {
        id:button
        readonly property color textInk:frost.ink
        horizontalPadding:6
        verticalPadding:10
        property int pressRevision:-1
        onPressed:pressRevision=panel.inputRevision
        onCanceled:pressRevision=-1
        onClicked:{
            if (pressRevision<0 || pressRevision===panel.inputRevision) panel.choose(button)
            pressRevision=-1
        }
        onActiveFocusChanged:if (activeFocus) panel.reveal()
        Keys.onPressed:event=>panel.handle(event)
        background:ControlFrost {
            id:frost
            bright:false; resting:true; mood:panel.host.finishColors
            keyboard:button.activeFocus; hovered:button.hovered; pressed:button.down
        }
        contentItem:Line { text:button.text; color:frost.ink }
    }
    contentItem:Flickable {
        id:view
        clip:true
        boundsBehavior:Flickable.StopAtBounds
        contentWidth:width
        contentHeight:body.implicitHeight
        Keys.onPressed:event=>panel.handle(event)
        onHeightChanged:Qt.callLater(panel.reveal)
        C.ScrollBar.vertical:C.ScrollBar {}
        Column {
            id:body
            width:view.width
            spacing:garden.primary && garden.screen==="portraits" ? 6 : 10
            onPositioningComplete:Qt.callLater(panel.reveal)
            Column {
                id:status
                objectName:"visitLinkStatus"
                width:body.width
                spacing:8
                Accessible.role:Accessible.StaticText
                Accessible.name:title.text+" "+notice.text+" "+hint.text+" "+(panel.editing || garden.entering ? entry.text : code.text)
                RouteBar {
                    host:panel.host; role:"visit"; width:status.width
                    visible:!!place && garden.primary && garden.screen==="home" && !panel.prompt && !panel.calling
                    onNavigate:id=>host.revealPlace(id,()=>panel.close())
                }
                Line {
                    id:title
                    width:status.width
                    font.pixelSize:panel.host.sky.topicTitle
                    bottomPadding:6
                    text:garden.primary ? garden.cardView.title : panel.calling ? "TV call" : panel.prompt ? (panel.reviewedSeat ? "Three-TV call" : "Incoming visit") :
                         panel.showingSetup ? (panel.showingGuide ? "Setup guide" : "Call setup") :
                         panel.choosing && panel.hasTrio ? (panel.trioSelected ? "Three-TV call" : "Private call") :
                         panel.choosing ? "Visit family" :
                         panel.shortcut ? "Link again" : panel.editing ? "Link call controls" :
                         panel.phase==="returning" || panel.phase==="compare" ? "Confirm on the computer" :
                         panel.phase==="remembered" ? "Computer remembered" :
                         panel.phase==="ready" ? "Controls linked" : "Connecting…"
                    Rectangle {
                        visible:status.activeFocus
                        anchors.horizontalCenter:parent.horizontalCenter
                        anchors.bottom:parent.bottom
                        width:panel.host.sky.topicTitle*2
                        height:3; radius:height/2
                        color:panel.host.finishColors.controlActive
                    }
                }
                Line {
                    id:notice
                    width:status.width
                    visible:!!text
                    text:panel.menu || (garden.primary && garden.screen==="home") ? panel.missed : ""
                }
                Line {
                    id:hint
                    width:status.width
                    color:panel.host.quietInk
                    text:garden.primary ? garden.cardView.hint : panel.calling ? "Opening the call window…" :
                         panel.prompt ? panel.invitationHint() :
                         panel.showingSetup ? panel.setupSummary() :
                         panel.choosing && panel.groupSeat===1 ? panel.warning ||
                         "You’re TV 1. Invite TVs 2 and 3 or start together on all three TVs." :
                         panel.choosing && panel.family ? panel.waitingHint() :
                         panel.choosing && panel.hasTrio ? panel.warning ||
                         "Use a join code to call one other TV on this network." :
                         panel.choosing ? panel.warning ||
                         "Call another TV on the same network or use a connection your household set up. Saved contacts and history stay private." :
                         panel.shortcut ? "Ask the recent computer to connect once within 30 minutes of pairing. It must approve again." :
                         panel.editing && panel.returning ? "Couldn’t reconnect. Restart setup on the computer and enter the new address and port." :
                         panel.editing ? panel.warning ||
                         "Enter the address and port shown on the computer. Connect once or request one return." :
                         panel.phase==="compare" ? "Enter these digits on the computer to allow one connection. Check the timer there." :
                         panel.phase==="returning" ? "Waiting for approval on the computer. Back cancels." :
                         panel.phase==="remembered" ? "One return within 30 minutes. Waiting for approval on the computer." :
                         "Press Back to cancel."
                }
                Line {
                    id:entry
                    objectName:"visitLinkValue"
                    visible:(panel.editing || garden.entering) && !preview.visible
                    width:status.width
                    font.pixelSize:panel.host.sky.topicTitle
                    text:garden.entering ? garden.entry : panel.address || "IP address and port"
                }
                Line {
                    id:code
                    objectName:"visitLinkCode"
                    visible:!!text
                    width:status.width
                    font.pixelSize:panel.host.sky.topicTitle*2
                    fontSizeMode:Text.HorizontalFit
                    minimumPixelSize:panel.host.sky.chatText
                    text:garden.primary ? garden.cardView.code || "" : panel.digits ? panel.digits.slice(0,4)+" "+panel.digits.slice(4) : ""
                }
            }
            Choice {
                id:call
                objectName:"visitLinkCall"
                visible:panel.menu
                width:body.width
                text:panel.trioSelected ? "Open three-TV call" : "Call from TV"
            }
            Choice {
                id:audience
                objectName:"visitLinkAudience"
                visible:panel.offerAudience
                width:body.width
                text:panel.trioSelected ? "Switch to private calls" : "Switch to three TVs"
            }
            Choice {
                id:computer
                objectName:"visitLinkComputer"
                visible:panel.menu
                width:body.width
                text:"Link to computer"
            }
            Choice {
                id:waitHere
                objectName:"visitLinkWait"
                visible:panel.menu && !!panel.family
                width:body.width
                text:panel.waiting ? "Stop waiting" : panel.guest ? "Wait direct" : "Wait for a call"
            }
            Choice {
                id:waitLookup
                objectName:"visitLinkWaitLookup"
                visible:panel.offerLookup
                width:body.width
                text:"Wait with lookup"
                Accessible.description:panel.lookup
            }
            Choice {
                id:waitRelay
                objectName:"visitLinkWaitRelay"
                visible:panel.offerRelay
                width:body.width
                text:"Wait via relay"
                Accessible.description:panel.relay
            }
            Choice {
                id:setup
                objectName:"visitLinkSetup"
                visible:panel.offerSetup
                width:body.width
                text:"Call setup"
            }
            Choice {
                id:guide
                objectName:"visitLinkGuide"
                visible:panel.showingSetup && !panel.showingGuide
                width:body.width
                text:"Setup guide"
            }
            Choice {
                id:recheck
                objectName:"visitLinkRecheck"
                visible:guide.visible && (panel.setupFailed || panel.link?.callSetup!=="checking")
                width:body.width
                text:"Check again"
            }
            Choice {
                id:dismiss
                objectName:"visitLinkDismiss"
                visible:panel.prompt
                width:body.width
                text:"Dismiss"
            }
            Choice {
                id:join
                objectName:"visitLinkJoin"
                visible:panel.prompt
                width:body.width
                text:panel.reviewedSeat ? (panel.withLookup ? "Review with lookup" : panel.callerEndpoint ?
                     "Review via relay" : "Review direct call") :
                     panel.withLookup ? "Join with lookup" : panel.callerEndpoint ? "Join via relay" : "Join direct"
                Accessible.description:panel.callerEndpoint
            }
            Choice {
                id:recent
                objectName:"visitLinkRecent"
                visible:panel.shortcut
                width:body.width
                text:"Use recent computer"
            }
            Choice {
                id:enterAddress
                objectName:"visitLinkManual"
                visible:panel.shortcut
                width:body.width
                text:"Enter an address"
            }
            Choice {
                id:forget
                objectName:"visitLinkForget"
                visible:panel.shortcut
                width:body.width
                text:"Forget on this TV"
            }
            Choice {
                id:prefixKey
                objectName:"visitLinkPrefix"
                visible:panel.canChangePort || (panel.editing && !panel.address && !!panel.prefix)
                width:body.width
                text:panel.canChangePort ? "Change port" : "Start with "+panel.prefix
            }
            Grid {
                id:pad
                visible:panel.editing || garden.entering
                width:body.width
                columns:garden.entering && garden.screen==="name" ? (width>=350 ? 6 : width>=280 ? 5 : 3) : 3
                spacing:6
                Repeater {
                    id:keys
                    model:garden.entering ? garden.keyLabels : ["1","2","3","4","5","6","7","8","9",".","0",":","Delete","Clear","Connect"]
                    delegate:Choice {
                        required property int index
                        required property string modelData
                        width:(pad.width-pad.spacing*(pad.columns-1))/pad.columns
                        text:garden.entering && modelData==="Delete" ? "Del" : modelData
                        objectName:garden.entering ? "visitLinkGardenKey"+modelData : index<12 ? "visitLinkKey"+(text==="." ? "Dot" : text===":" ? "Colon" : text)
                                            : "visitLink"+text
                        Accessible.name:garden.entering ? modelData : text==="." ? "Dot" : text===":" ? "Colon" : text
                    }
                }
            }
            Choice {
                id:pair
                objectName:"visitLinkPair"
                visible:panel.editing
                width:body.width
                text:panel.link?.remembered ? "Connect and replace recent computer" : "Connect and remember for 30 minutes"
            }
            Repeater {
                id:choicesList
                model:garden.choices
                delegate:Choice {
                    id:option
                    required property var modelData
                    readonly property var row:modelData
                    readonly property string key:row[0]
                    readonly property int avatar:typeof row[2]==="number" ? row[2] : -1
                    objectName:"visitLinkGarden"+key
                    text:row[1]
                    width:body.width
                    leftPadding:avatar>=0 ? 48 : horizontalPadding
                    rightPadding:leftPadding
                    Accessible.description:avatar>=0 ? garden.portraits[avatar] : ""
                    Canvas {
                        anchors.left:parent.left
                        anchors.leftMargin:16+(panel.host.sky.topicTitle-width)/2
                        anchors.verticalCenter:parent.verticalCenter
                        visible:option.avatar>=0
                        width:72; height:width
                        scale:panel.host.sky.topicTitle/width
                        readonly property color ink:option.textInk
                        onAvailableChanged:if (available) requestPaint()
                        onInkChanged:requestPaint()
                        onPaint:{
                            if (!visible) return
                            const ctx=getContext("2d")
                            ctx.reset()
                            ctx.scale(3,3)
                            ctx.path=garden.icons[option.avatar]
                            ctx.strokeStyle=ink
                            ctx.lineWidth=1.8
                            ctx.lineCap="round"
                            ctx.lineJoin="round"
                            ctx.stroke()
                        }
                    }
                }
            }
            Choice {
                id:cancel
                objectName:"visitLinkCancel"
                visible:!panel.prompt && !garden.primary
                width:body.width
                text:panel.showingSetup || (garden.supported && garden.advanced && panel.offerSetup) ? "Back" : "Cancel"
            }
        }
    }
}
