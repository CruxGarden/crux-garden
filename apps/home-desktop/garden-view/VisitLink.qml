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
    readonly property bool hasTrio: !!link?.hasTrio
    readonly property bool trioSelected: !!link?.trioSelected
    property bool showingSetup: false
    property bool showingGuide: false
    property bool setupFailed: false
    readonly property bool menu: choosing && !calling && !prompt && !showingSetup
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
    scale: Math.max(1,Math.min(parent.width/960,parent.height/540))
    width: Math.min(460,parent.width/scale-24)
    padding: width<340 ? 12 : 24
    topPadding: padding+(preview.visible ? preview.implicitHeight+6 : 0)
    height: Math.min(parent.height/scale-24,body.implicitHeight+2*padding)
    x: (parent.width-width*scale)/2
    y: (parent.height-height*scale)/2
    background: Rectangle {
        color:panel.host.finishColors.panel
        radius:panel.host.sky.sheetRadius
        // Keep the typed port in sight when the keypad needs to scroll.
        Line {
            id:preview
            objectName:"visitLinkPreview"
            readonly property Item key:panel.parent.Window.window?.activeFocusItem || null
            visible:panel.editing && !!panel.address && key?.parent===pad &&
                pad.height+entry.implicitHeight+body.spacing>panel.height-2*panel.padding &&
                implicitHeight+6+key.height<=panel.height-2*panel.padding
            x:panel.padding; y:panel.padding
            width:panel.availableWidth
            text:panel.address
        }
    }
    enter: RouteTransition { entering:true }
    // The controls popup needs to remember the Apps shelf as its return
    // target. Finish closing this popup before that one starts opening.
    exit: RouteTransition { entering:false; instant:panel.handedOff || systemStill }

    function reset() {
        ++inputRevision
        typing=false
        status.focus=true
        view.contentY=0
    }
    onAboutToShow: {
        choosing=calling || !!link?.canCallFromTV()
        prompt=choosing && invited && !!family
        reviewedSeat=prompt ? groupSeat : 0
        caller=prompt ? family : ""
        callerEndpoint=prompt ? (lookup || relay) : ""
        if (choosing && !prompt && !calling) link.checkFamily()
        prefix=choosing ? "" : link?.addressPrefix() || ""
        handedOff=false
        manual=false
        returning=false
        returnTo=parent.Window.window?.activeFocusItem || null
        reset()
    }
    onOpened: {
        reset()
        if (prompt && invited && host.active) {
            dismiss.forceActiveFocus(Qt.TabFocusReason)
            ring()
        } else if (offerSetup && host.active) {
            // Read once. Never select a previous audience, reopen a route or
            // assume that a changed setup still reaches the original caller.
            const kind=link.takeMissedInvitation()
            if (kind==="group") missed="Missed a three-TV invitation. Start waiting with your group, then ask TV 1 to ring again."
            else if (kind==="private") missed="Missed a private invitation. Wait for a private call, then ask them to ring again."
        }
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
            if (!panel.visible || panel.host.active) return
            panel.missed=""
            if (panel.prompt) panel.close()
            else panel.reset()
        }
    }
    Connections {
        target:panel.link
        function onTvCallFinished(ok) {
            if (!panel.visible || !panel.choosing) return
            panel.warning=ok ? "" : "Home couldn’t start or keep the call open. Try again."
            panel.reset()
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
        if (!handedOff) link?.cancel()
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
        const option=options.findIndex(item=>item.activeFocus)
        const firstKey=prefixKey.visible ? prefixKey : keys.itemAt(0)
        if (status.activeFocus) target=forward ? (editing ? firstKey : options[0]) : options[options.length-1]
        else if (prefixKey.activeFocus) target=forward ? keys.itemAt(0) : status
        else if (option>=0) target=forward ? (options[option+1] || status) :
            (options[option-1] || (editing ? keys.itemAt(keys.count-1) : status))
        else {
            const current=parent.Window.window?.activeFocusItem
            const index=current?.index ?? -1
            const next=index+dx+dy*3
            target=next<0 ? (prefixKey.visible ? prefixKey : status) :
                next>=keys.count ? options[0] : keys.itemAt(next)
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
        else if ((prompt || (choosing && status.activeFocus)) && event.isAutoRepeat) return
        else if (key===Qt.Key_Down) move(0,1)
        else if (key===Qt.Key_Up) move(0,-1)
        else if (key===Qt.Key_Left) move(-1,0)
        else if (key===Qt.Key_Right) move(1,0)
        else if (event.isAutoRepeat) return
        else if (key===Qt.Key_Return || key===Qt.Key_Enter || key===Qt.Key_Select || key===Qt.Key_Space) {
            const option=options.find(item=>item.activeFocus)
            if (prefixKey.activeFocus) choose(prefixKey)
            else if (option) choose(option)
            else if (status.activeFocus) {
                if (prompt) close()
                else if (typing && (key===Qt.Key_Return || key===Qt.Key_Enter)) start()
            } else {
                for (let i=0;i<keys.count;++i)
                    if (keys.itemAt(i).activeFocus) choose(keys.itemAt(i))
            }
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
            spacing:10
            onPositioningComplete:Qt.callLater(panel.reveal)
            Column {
                id:status
                objectName:"visitLinkStatus"
                width:body.width
                spacing:8
                Accessible.role:Accessible.StaticText
                Accessible.name:title.text+" "+notice.text+" "+hint.text+" "+(panel.editing ? entry.text : code.text)
                Line {
                    id:title
                    width:status.width
                    font.pixelSize:panel.host.sky.topicTitle
                    bottomPadding:6
                    text:panel.calling ? "TV call" : panel.prompt ? (panel.reviewedSeat ? "Three-TV call" : "Incoming visit") :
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
                    text:panel.menu ? panel.missed : ""
                }
                Line {
                    id:hint
                    width:status.width
                    color:panel.host.quietInk
                    text:panel.calling ? "Opening the call window…" :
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
                    visible:panel.editing && !preview.visible
                    width:status.width
                    font.pixelSize:panel.host.sky.topicTitle
                    text:panel.address || "IP address and port"
                }
                Line {
                    id:code
                    objectName:"visitLinkCode"
                    visible:!!panel.digits
                    width:status.width
                    font.pixelSize:panel.host.sky.topicTitle*2
                    text:panel.digits ? panel.digits.slice(0,4)+" "+panel.digits.slice(4) : ""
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
                visible:panel.editing
                width:body.width
                columns:3
                spacing:6
                Repeater {
                    id:keys
                    model:["1","2","3","4","5","6","7","8","9",".","0",":","Delete","Clear","Connect"]
                    delegate:Choice {
                        required property int index
                        required property string modelData
                        width:(pad.width-pad.spacing*2)/3
                        text:modelData
                        objectName:index<12 ? "visitLinkKey"+(text==="." ? "Dot" : text===":" ? "Colon" : text)
                                            : "visitLink"+text
                        Accessible.name:text==="." ? "Dot" : text===":" ? "Colon" : text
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
            Choice {
                id:cancel
                objectName:"visitLinkCancel"
                visible:!panel.prompt
                width:body.width
                text:panel.showingSetup ? "Back" : "Cancel"
            }
        }
    }
}
