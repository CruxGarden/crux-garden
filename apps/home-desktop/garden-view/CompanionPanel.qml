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
    readonly property string client: choices[current] || ""
    readonly property bool games: role==="games"
    readonly property bool store: client==="gog" || client==="gogLibrary"
    readonly property bool narrow: availableWidth<550
    readonly property var labels: ({
        gog:"GOG Store", gogLibrary:"My GOG games", heroic:"Heroic",
        steam:"Steam", retroarch:"RetroArch", jellyfin:"Jellyfin", kiwix:"Kiwix"
    })
    readonly property var descriptions: ({
        gog:"Discover DRM-free games. Check the game’s supported systems before you buy.",
        gogLibrary:television
            ? "View your GOG library on your phone. Download offline installers from GOG on the computer you’ll play on."
            : "Choose a game in your GOG library and download its offline installer. Keep all parts together in one folder.",
        heroic:"Install and play games from your GOG library with Heroic Games Launcher.",
        steam:"Open the Steam client to browse your library and play installed games.",
        retroarch:"Use RetroArch to choose a core and load your own games.",
        jellyfin:"Play from the Jellyfin library on this computer. Your Garden files stay separate.",
        kiwix:"Search and read offline archives in Kiwix Serve on this computer."
    })
    readonly property string status: appHandoff?.status || ""
    readonly property bool retry: ["failed","unavailable","missing"].includes(status)
    readonly property string helper: {
        if (status==="checking") return "Checking this computer…"
        if (status==="unavailable") return "Home is unavailable. Reconnect and try again."
        if (status==="failed") return "Couldn’t open "+labels[client]+". Check your installation."
        if (status==="missing") {
            if (client==="jellyfin") return "Start your local Jellyfin server on port 8096, then try again."
            if (client==="kiwix") return "Start Kiwix Serve with a ZIM archive on port 8080, then try again."
            return "Couldn’t find "+labels[client]+" in the usual installation locations."
        }
        if (status==="opened") return "Switch back to Crux Garden to return here."
        if (store) return (television ? "Scan with your phone" : "Opens in your browser") +
            "  ·  " + (client==="gog" ? "gog.com" : "gog.com/account")
        return games ? "Opens the app on this computer." : "Opens in your browser."
    }

    property Item returnTo:null
    function present(area,source=null) {
        if (visible || !host.gardenNavPartners[area]?.length) return
        returnTo=source
        role=area
        current=0
        appHandoff.select(role,client)
        open()
    }
    function choose(i) {
        if (i<0 || i>=choices.length) return
        if (current!==i) {
            current=i
            appHandoff.select(role,client)
            swap.replay()
        }
        options.itemAt(i)?.forceActiveFocus(Qt.TabFocusReason)
    }
    function reveal(item) {
        if (!item || !item.activeFocus || !visible) return
        const pos=item.mapToItem(body,0,0).y
        if (pos<view.contentY) view.contentY=pos
        if (pos+item.height>view.contentY+view.height) view.contentY=pos+item.height-view.height
    }
    parent:C.Overlay.overlay
    anchors.centerIn:parent
    width:Math.min(parent.width-24,games ? 676 : 470)
    height:Math.min(parent.height-24,body.implicitHeight+2*padding)
    padding:width<450 ? 16 : 24
    modal:true; focus:true; clip:true
    onOpened:{
        view.contentY=0
        if (games) choose(0)
        else closeButton.forceActiveFocus(Qt.TabFocusReason)
    }
    onClosed:{
        appHandoff?.clear()
        if (returnTo?.visible && returnTo.enabled)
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
    component Choice: C.Button {
        id: button
        property string mark: ""
        property bool chosen:false
        property bool centered:false
        implicitHeight:44; horizontalPadding:16
        onActiveFocusChanged:if (activeFocus) panel.reveal(button)
        Accessible.name:text
        Keys.onReturnPressed:e=>{if (!e.isAutoRepeat) click()}
        Keys.onEnterPressed:e=>{if (!e.isAutoRepeat) click()}
        Keys.onSelectPressed:e=>{if (!e.isAutoRepeat) click()}
        background:ControlFrost {
            mood:panel.host.finishColors; bright:false; chosen:button.chosen
            pressed:button.down; hovered:button.hovered; keyboard:button.visualFocus
        }
        contentItem:ServiceLabel {
            text:button.text; service:button.mark
            font.family:outfitFamily; font.pixelSize:16
            color:button.background.ink
            horizontalAlignment:button.centered ? Text.AlignHCenter : Text.AlignLeft
        }
    }
    contentItem:Flickable {
        id:view
        clip:true; contentWidth:width; contentHeight:body.implicitHeight
        boundsBehavior:Flickable.StopAtBounds
        C.ScrollBar.vertical:C.ScrollBar {}
        Keys.onBackPressed:e=>{if (!e.isAutoRepeat) panel.close()}
        Keys.onEscapePressed:e=>{if (!e.isAutoRepeat) panel.close()}
        Column {
            id:body
            width:view.width; spacing:16
            Item {
                width:body.width; height:44
                ServiceLabel {
                    anchors.verticalCenter:parent.verticalCenter
                    width:parent.width-closeButton.width-6
                    font.family:outfitFamily; font.pixelSize:panel.host.sky.eventSize
                    color:panel.host.ink; service:panel.games ? "" : panel.client
                    text:panel.games ? "Games" : panel.labels[panel.client] || ""
                }
                Choice {
                    id:closeButton; objectName:"companionBack"
                    anchors.right:parent.right
                    text:"Back"; centered:true
                    onClicked:panel.close()
                    KeyNavigation.down:panel.games ? options.itemAt(panel.current) : action
                }
            }
            Item {
                width:body.width
                height:Math.max(list.height,details.y+details.height)
                Column {
                    id:list
                    width:panel.narrow ? body.width : 202
                    visible:panel.games; spacing:5
                    Repeater {
                        id:options
                        model:panel.games ? panel.choices : []
                        Choice {
                            required property string modelData
                            required property int index
                            objectName:"companion_"+modelData
                            text:panel.labels[modelData] || ""
                            mark:modelData==="gogLibrary" ? "gog" : modelData
                            width:list.width
                            chosen:index===panel.current
                            Accessible.checked:chosen
                            onClicked:panel.choose(index)
                            Keys.onUpPressed:if (index) panel.choose(index-1); else closeButton.forceActiveFocus(Qt.TabFocusReason)
                            Keys.onDownPressed:if (index+1<panel.choices.length) panel.choose(index+1); else if (action.visible) action.forceActiveFocus(Qt.TabFocusReason)
                            Keys.onRightPressed:{
                                panel.choose(index)
                                if (action.visible) action.forceActiveFocus(Qt.TabFocusReason)
                            }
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
                        width:parent.width-40; spacing:14
                        Ink {
                            visible:panel.games
                            text:panel.labels[panel.client] || ""; width:parent.width
                            font.pixelSize:panel.host.sky.topicTitle
                        }
                        Ink { width:parent.width; text:panel.descriptions[panel.client] || "" }
                        LocalCode {
                            visible:television && panel.store && !!modules.length
                            objectName:"gogCode"
                            modules:television && panel.store ? gardenNav?.destinations.gameCodes?.[panel.client] || [] : []
                            maxSize:Math.min(150,copy.width)
                        }
                        Ink {
                            width:parent.width; text:panel.helper
                            color:panel.host.quietInk; font.pixelSize:15
                            Accessible.role:Accessible.StaticText
                        }
                        Choice {
                            id:action; objectName:"companionOpen"
                            visible:!television; width:parent.width; centered:true; chosen:true
                            text:panel.retry ? "Try again" : panel.status==="checking" ? "Checking…" :
                                panel.store || !panel.games ? "Open in browser" : "Open "+panel.labels[panel.client]
                            enabled:panel.status!=="checking" && panel.opened
                            onClicked:if (panel.retry) appHandoff.select(panel.role,panel.client); else appHandoff.openSelected()
                            KeyNavigation.left:panel.games ? options.itemAt(panel.current) : closeButton
                            KeyNavigation.up:panel.games ? options.itemAt(panel.current) : closeButton
                            KeyNavigation.down:website.visible ? website : null
                        }
                        Choice {
                            id:website; objectName:"companionWebsite"
                            visible:!television && panel.games && !panel.store && panel.status==="missing"
                            width:parent.width; centered:true
                            text:"Visit "+panel.labels[panel.client]+" website"
                            enabled:panel.opened
                            onClicked:appHandoff.visitWebsite()
                            KeyNavigation.left:options.itemAt(panel.current)
                            KeyNavigation.up:action
                        }
                    }
                }
            }
        }
    }
}
