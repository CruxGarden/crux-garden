pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

// The owner chooses the person and handles approval on the private screen.
// Only the stage and the three remote actions belong on this panel.
C.Popup {
    id: panel
    objectName: "visitDisplay"
    required property var host
    required property var session
    readonly property string stage: session?.stage || "idle"
    readonly property bool busy: !!session?.busy
    property Item returnTo: null

    parent: C.Overlay.overlay
    modal: true
    focus: true
    clip: true
    closePolicy: C.Popup.NoAutoClose
    transformOrigin: Item.TopLeft
    scale: Math.max(1,Math.min(parent.width/960,parent.height/540))
    width: Math.min(460,parent.width/scale-24)
    padding: width<340 ? 12 : 24
    height: Math.min(parent.height/scale-24,body.implicitHeight+2*padding)
    x: (parent.width-width*scale)/2
    y: (parent.height-height*scale)/2
    background: Rectangle { color:panel.host.finishColors.panel; radius:panel.host.sky.sheetRadius }
    enter: RouteTransition { entering:true }
    exit: RouteTransition { entering:false }

    // Set local focus only. A late reply must not take the remote from a
    // dialog that opened above this one, or turn a pending OK into a choice.
    function reset() {
        status.focus=true
        view.contentY=0
    }
    onAboutToShow: {
        returnTo=parent.Window.window?.activeFocusItem || null
        reset()
    }
    onOpened: reset()
    onSessionChanged: if (visible) reset()
    onStageChanged: if (visible) reset()
    onBusyChanged: if (visible && busy && !cancel.focus) reset()
    onActiveFocusChanged: if (opened && !activeFocus) reset()
    onAboutToHide: {
        if (!activeFocus) returnTo=null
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
            if (panel.visible && !panel.host.active) panel.reset()
        }
    }
    function choose(button) {
        if (!opened || !activeFocus || !host.active || !button.visible || !button.enabled) return
        if (button===cancel) { close(); return }
        if (!session || busy) return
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
        if (status.activeFocus && status.height>view.height) {
            const next=Math.max(0,Math.min(status.height-view.height,
                view.contentY+direction*Math.max(1,view.height-host.sky.chatText)))
            if (Math.abs(next-view.contentY)>1) { view.contentY=next; return }
        }
        const stops=[status,ring,decline,ask,cancel].filter(item=>item.visible && item.enabled)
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
        } else if (key===Qt.Key_Down || key===Qt.Key_Right) move(1)
        else if (key===Qt.Key_Up || key===Qt.Key_Left) move(-1)
        else if (key===Qt.Key_Return || key===Qt.Key_Enter || key===Qt.Key_Select || key===Qt.Key_Space) {
            if (event.isAutoRepeat) return
            for (const button of [ring,decline,ask,cancel])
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
        onClicked:panel.choose(button)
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
        enabled:panel.opened && panel.host.active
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
                        switch (panel.stage) {
                        case "prepared": return "Ready to visit"
                        case "asking": return "Waiting for a reply"
                        case "waiting": return "Waiting for a visit"
                        case "request": return "Incoming visit request"
                        case "review": return "Waiting for approval"
                        case "closed": return "TV link closed"
                        default: return "Visit on this TV"
                        }
                    }
                }
                Line {
                    id:hint
                    width:status.width
                    color:panel.host.quietInk
                    text:{
                        if (panel.busy) return "Checking the request…"
                        switch (panel.stage) {
                        case "prepared": return "Ring the person chosen on the computer."
                        case "asking": return "Press Back to cancel the request."
                        case "waiting": return "Requests will appear here."
                        case "request": return "Only the owner can approve on the computer."
                        case "review": return "The owner can review this request on the computer."
                        case "closed": return "Continue in Home on the computer."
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
                id:cancel; objectName:"visitClose"
                text:panel.stage==="prepared" || panel.stage==="asking" ? "Cancel request" : "Close"
            }
        }
    }
}
