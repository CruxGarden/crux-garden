pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

// The owner chooses the person and handles approval on the private screen.
// TV speech needs its own approval on both screens. Leaving releases it.
C.Popup {
    id: panel
    objectName: "visitDisplay"
    required property var host
    required property var session
    property var link: null
    readonly property bool requested: link?.requested ?? false
    readonly property bool watching: requested && (link?.receiving ?? false)
    readonly property string mic: link?.micState ?? ""
    readonly property bool speaking: mic==="live"
    readonly property bool picture: watching && (link?.player?.active ?? false)
    readonly property real room: parent.width/scale-24
    readonly property real movieWidth: picture && room>590 ? room-Math.min(410,room*0.4) : 0
    readonly property string stage: session?.stage || "idle"
    readonly property bool busy: !!session?.busy
    readonly property bool videoControls: stage==="liveVideo" || stage==="mutedVideo"
    readonly property bool callControls: videoControls ||
        ["live","muting","muted","mutingVideo","switching","ending"].includes(stage)
    readonly property bool incoming: ["incomingAudio","incomingVideo","incomingBoth"].includes(stage)
    readonly property var buttons: [ring,decline,ask,requestAudio,requestVideo,declineCall,mute,playHere,askMic,confirmMic,muteTV,audioOnly,endCall,cancel]
    property Item returnTo: null
    property bool wasCall: false
    property int inputRevision: 0

    parent: C.Overlay.overlay
    modal: true
    focus: true
    clip: true
    closePolicy: C.Popup.NoAutoClose
    transformOrigin: Item.TopLeft
    scale: Math.max(1,Math.min(parent.width/960,parent.height/540))
    width: movieWidth ? room : Math.min(460,room)
    padding: width<340 ? 12 : 24
    leftPadding: padding + movieWidth
    height: Math.min(parent.height/scale-24,Math.max(body.implicitHeight,movieWidth*9/16)+topPadding+padding)
    x: (parent.width-width*scale)/2
    y: (parent.height-height*scale)/2
    background: Rectangle { color:panel.host.finishColors.panel; radius:panel.host.sky.sheetRadius }
    Item {
        id:movie
        objectName:"visitMovie"
        parent:panel.background
        visible:panel.picture
        x:panel.padding
        width:panel.movieWidth ? panel.movieWidth-panel.padding : panel.availableWidth
        height:panel.movieWidth ? panel.availableHeight : Math.min(width*9/16, (panel.parent?.height ?? 0)/panel.scale*0.35)
        y:panel.padding
    }
    Binding {
        target:panel.link?.player ?? null
        property:"sink"
        value:movie
        when:!!panel.link?.player
        restoreMode:Binding.RestoreNone
    }
    Line {
        id:liveIndicator
        objectName:"visitMicLive"
        parent:panel.background
        visible:panel.speaking
        x:panel.leftPadding
        width:panel.availableWidth
        y:panel.padding
        text:"TV mic live · Back to stop"
        Accessible.role:Accessible.StaticText
        Accessible.name:text
    }
    topPadding: padding+(speaking ? liveIndicator.implicitHeight+8 : 0)+(picture && !movieWidth ? movie.height+8 : 0)
    enter: RouteTransition { entering:true }
    exit: RouteTransition { entering:false }

    // Set local focus only. A late reply must not take the remote from a
    // dialog that opened above this one, or turn a pending OK into a choice.
    function reset() {
        ++inputRevision
        status.focus=true
        view.contentY=0
    }
    onAboutToShow: {
        wasCall=callControls
        returnTo=parent.Window.window?.activeFocusItem || null
        reset()
    }
    onOpened: reset()
    onSessionChanged: if (visible) reset()
    onMicChanged: if (visible && opened) reset()
    onStageChanged: if (visible) {
        if (stage!=="closed") wasCall=callControls
        reset()
    }
    onBusyChanged: if (visible && busy && !cancel.focus) reset()
    onActiveFocusChanged: if (opened && !activeFocus) {
        // Focus may move before aboutToHide. Defer the close until
        // Qt has finished any exit already triggered by Back.
        if (speaking) link.silence()
        if (requested) Qt.callLater(function() {
            if (panel.opened && !panel.activeFocus && panel.requested) panel.close()
        })
        else reset()
    }
    onAboutToHide: {
        if (!activeFocus) returnTo=null
        if (requested) link.cancel()
        session?.leave()
    }
    onClosed: {
        const window=parent.Window.window
        // Qt normally restores the previous control. Do not override a
        // dialog that acquired focus during the closing transition.
        if (returnTo?.visible && returnTo.enabled && panel.host.active &&
                (!window?.activeFocusItem || window.activeFocusItem===window.contentItem))
            returnTo.forceActiveFocus(Qt.BacktabFocusReason)
        returnTo=null
    }
    Connections {
        target:panel.host
        function onActiveChanged() {
            if (panel.visible && !panel.host.active) {
                if (panel.requested) panel.close()
                else panel.reset()
            }
        }
    }
    function choose(button) {
        if (!opened || !activeFocus || !host.active || !button.visible || !button.enabled) return
        if (button===cancel) { close(); return }
        if (button===muteTV) { link.cancel(); close(); return }
        if (!session || busy) return
        if (button===askMic) { link.requestMic(); return }
        if (button===confirmMic) { link.confirmMic(); return }
        if (speaking && (button===audioOnly || button===endCall)) link.silence()
        if (button===playHere) {
            reset()
            link.watch()
            return
        }
        reset()
        session.act(button.choice)
    }
    function reveal() {
        if (!opened || !activeFocus) return
        const item=parent.Window.window.activeFocusItem
        if (item?.parent!==body) return
        if (item.y<view.contentY || item.height>view.height) view.contentY=item.y
        else if (item.y+item.height>view.contentY+view.height)
            view.contentY=item.y+item.height-view.height
    }
    function move(direction) {
        ++inputRevision
        if (status.activeFocus && status.height>view.height) {
            const next=Math.max(0,Math.min(status.height-view.height,
                view.contentY+direction*Math.max(1,view.height-host.sky.chatText)))
            if (Math.abs(next-view.contentY)>1) { view.contentY=next; return }
        }
        const stops=[status,...buttons].filter(item=>item.visible && item.enabled)
        const index=stops.findIndex(item=>item.activeFocus)
        const next=index<0 ? 0 : (index+direction+stops.length)%stops.length
        stops[next].forceActiveFocus(Qt.TabFocusReason)
        reveal()
    }
    function handle(event) {
        const key=event.key
        event.accepted=true
        if (key===Qt.Key_Escape || key===Qt.Key_Back || key===Qt.Key_Backspace) {
            if (!event.isAutoRepeat) close()
        } else if (!opened) return
        else if (key===Qt.Key_Down || key===Qt.Key_Right) move(1)
        else if (key===Qt.Key_Up || key===Qt.Key_Left) move(-1)
        else if (key===Qt.Key_Return || key===Qt.Key_Enter || key===Qt.Key_Select || key===Qt.Key_Space) {
            if (event.isAutoRepeat) return
            for (const button of buttons)
                if (button.activeFocus) { choose(button); return }
        } else event.accepted=false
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
        property string choice:""
        width:body.width
        horizontalPadding:12
        verticalPadding:12
        enabled:!choice || !panel.busy
        // A pointer can stay down across a new grant, a covering dialog or
        // remote navigation. A release must still belong to the same choice.
        property int pressRevision: -1
        onPressed:pressRevision=panel.inputRevision
        onCanceled:pressRevision=-1
        onClicked: {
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
        // Back can cancel a request as soon as the panel starts opening.
        enabled:panel.host.active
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
                objectName:"visitStatus"
                width:body.width
                spacing:6
                bottomPadding:6
                Accessible.role:Accessible.StaticText
                Accessible.name:title.text+" "+hint.text
                Line {
                    id:title
                    width:status.width
                    font.pixelSize:panel.host.sky.topicTitle
                    bottomPadding:6
                    Rectangle {
                        visible:status.activeFocus
                        anchors.horizontalCenter:parent.horizontalCenter
                        anchors.bottom:parent.bottom
                        width:panel.host.sky.topicTitle*2
                        height:3; radius:height/2
                        color:panel.host.finishColors.controlActive
                    }
                    text:{
                        if (panel.mic==="compare") return panel.link.micDigits
                        if (panel.link?.state==="micUnavailable") return "TV mic unavailable"
                        if (panel.mic==="waiting") return "TV mic off"
                        if (panel.speaking) return panel.videoControls ? "Video call" : "Audio call"
                        switch (panel.stage) {
                        case "prepared": return "Ready to visit"
                        case "asking": return "Waiting for a reply"
                        case "waiting": return "Waiting for a visit"
                        case "request": return "Incoming visit request"
                        case "review": return "Waiting for approval"
                        case "chooseCall": return "Request a call"
                        case "incomingAudio": return "Incoming audio call"
                        case "incomingBoth":
                        case "incomingVideo": return "Incoming video call"
                        case "decliningCall": return "Declining call…"
                        case "reviewAudio": return "Audio call requested"
                        case "reviewVideo": return "Video call requested"
                        case "live": return "Call in progress"
                        case "liveVideo": return "Video call in progress"
                        case "mutedVideo": return "Video call · Microphone muted"
                        case "mutingVideo":
                        case "muting": return "Muting microphone…"
                        case "muted": return "Microphone muted"
                        case "switching": return "Switching to audio…"
                        case "ending": return "Ending call…"
                        case "closed": return panel.wasCall ? "Controls closed" : "TV link closed"
                        default: return "Visit on this TV"
                        }
                    }
                }
                Line {
                    id:hint
                    width:status.width
                    color:panel.host.quietInk
                    text:{
                        if (panel.link?.state==="micUnavailable") return "Check your TV microphone, then link again. Your call continues on the computer with its microphone muted."
                        if (panel.mic==="waiting") return "Allow this TV’s microphone on the computer. Back cancels."
                        if (panel.mic==="compare") return "Use headphones to prevent echo. Only start if these digits match the computer. People near this TV will be heard."
                        if (panel.speaking) return "Only the TV microphone is on. The camera stays on the computer."
                        if (panel.mic==="stopped") return "TV microphone off. Check the computer."
                        if (panel.callControls && panel.requested) return panel.watching ?
                            "Playing here. Your microphone and camera stay on the computer. Back returns the call there." :
                            "Choose Play call on TV on the computer. Back cancels."
                        if (panel.callControls) return "The call stays in the browser. Back closes only these controls."+
                            (panel.videoControls ? " "+audioOnly.Accessible.description : "")
                        if (panel.busy) return "Checking the request…"
                        if (panel.incoming) return "The owner must approve on the computer. Back closes controls without declining."
                        switch (panel.stage) {
                        case "prepared": return "Ring the person chosen on the computer."
                        case "asking": return "Press Back to cancel the request."
                        case "waiting": return "Requests will appear here."
                        case "request": return "Only the owner can approve on the computer."
                        case "review": return "The owner can review this request on the computer."
                        case "chooseCall": return "Choose audio or video. The owner must approve on the computer."
                        case "decliningCall": return "Waiting for the computer to confirm."
                        case "reviewAudio":
                        case "reviewVideo": return "Waiting for the owner to approve on the computer. Press Back to withdraw."
                        case "closed": return panel.wasCall ?
                            "The call may still be active. Check the browser on the computer." :
                            "Continue in Home on the computer."
                        default: return "Prepare a TV request in Home on the computer."
                        }
                    }
                }
            }
            Choice {
                id:ring; objectName:"visitRing"
                visible:panel.stage==="prepared"
                choice:"ring"; text:"Ring now"
            }
            Choice {
                id:decline; objectName:"visitDecline"
                visible:panel.stage==="request"
                choice:"decline"; text:"Decline visit"
            }
            Choice {
                id:ask; objectName:"visitAsk"
                visible:panel.stage==="request"
                choice:"ask"; text:"Ask owner"
            }
            Choice {
                id:requestAudio; objectName:"visitRequestAudio"
                visible:panel.stage==="chooseCall" || (panel.incoming && panel.stage!=="incomingVideo")
                choice:"requestAudio"; text:"Request audio"
            }
            Choice {
                id:requestVideo; objectName:"visitRequestVideo"
                visible:panel.stage==="chooseCall" || (panel.incoming && panel.stage!=="incomingAudio")
                choice:"requestVideo"; text:"Request video"
            }
            Choice {
                id:declineCall; objectName:"visitDeclineCall"
                visible:panel.incoming
                choice:"declineCall"; text:"Decline call"
            }
            Choice {
                id:mute; objectName:"visitMute"
                visible:!panel.mic && (panel.stage==="live" || panel.stage==="liveVideo")
                choice:"mute"; text:"Mute"
            }
            Choice {
                id:playHere; objectName:"visitWatch"
                visible:!!panel.link && !panel.requested &&
                    (panel.stage==="live" || panel.stage==="muted" || panel.videoControls)
                choice:"watch"; text:"Play on this TV"
            }
            Choice {
                id:askMic; objectName:"visitAskMic"
                visible:panel.callControls && panel.watching && !panel.mic
                choice:"askMic"; text:"Request TV mic"
            }
            Choice {
                id:confirmMic; objectName:"visitConfirmMic"
                visible:panel.callControls && panel.mic==="compare"
                choice:"confirmMic"; text:"Digits match · Start TV mic"
            }
            Choice {
                id:muteTV; objectName:"visitMuteTV"
                visible:panel.speaking
                text:"Mute and disconnect TV"
            }
            Choice {
                id:audioOnly; objectName:"visitAudio"
                visible:panel.videoControls
                choice:"audio"; text:"Switch to audio"
                Accessible.description:"Switching to audio stops both cameras for the rest of this call."
            }
            Choice {
                id:endCall; objectName:"visitEnd"
                visible:panel.stage==="live" || panel.stage==="muted" || panel.videoControls
                choice:"end"; text:"End call"
            }
            Choice {
                id:cancel; objectName:"visitClose"
                text:panel.mic==="compare" ? "Cancel and return to computer" :
                     panel.requested ? "Return to computer" : panel.callControls || panel.incoming ? "Close controls" :
                     panel.stage==="reviewAudio" || panel.stage==="reviewVideo" ? "Withdraw request" :
                     panel.stage==="prepared" || panel.stage==="asking" ? "Cancel request" : "Close"
            }
        }
    }
}
