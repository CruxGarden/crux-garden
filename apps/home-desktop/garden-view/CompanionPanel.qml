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
    readonly property bool steam: client==="steam"
    readonly property bool retro: client==="retroarch" && !!appHandoff?.directRetro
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
        heroic:"Sign in to GOG in Heroic. Show your local game list here to play or start installation in Heroic.",
        steam:"Show games installed in your default Steam library. For other drives, open Steam.",
        retroarch:retro ? "In Files, open a folder, choose More actions → Library access → RetroArch and mount Games. Choose a game here to play with an installed core." :
            "In Files, open a folder and choose More actions → Library access → RetroArch. In RetroArch, use Load Content to open a game from that folder.",
        jellyfin:"In Files, open a folder and choose More actions → Library access to share current and future media.",
        kiwix:"Search and read offline archives in Kiwix Serve on this computer."
    })
    readonly property string status: appHandoff?.status || ""
    readonly property bool retry: ["failed","unavailable","missing"].includes(status)
    readonly property string helper: {
        if (status==="unmounted") return "No Games folder mounted. Check Library access in Files."
        if (status==="changed") return "Your game list changed. Refresh before continuing."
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

    property bool backupRequested:false
    property bool checkedGames:false
    property var titles:[]
    readonly property var library: {
        const term=search.text.trim().toLowerCase()
        return term ? titles.filter(game=>game.title.toLowerCase().includes(term)) : titles
    }
    readonly property var selectedGame:library[gameIndex] || null
    readonly property var cores:retro && selectedGame ? selectedGame.cores : []
    property int coreIndex:0
    property bool returnHome:false
    onSelectedGameChanged:coreIndex=0
    Connections {
        target:appHandoff
        function onLibraryReady(games) {
            if (!panel.opened || !panel.hasLibrary) return
            panel.gameIndex=0
            panel.titles=games
            panel.checkedGames=true
            if (games.length) search.forceActiveFocus(Qt.TabFocusReason)
            else Qt.callLater(()=>panel.reveal(empty))
        }
    }
    property int gameIndex:0
    function forgetGames() {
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
        current=0
        appHandoff.select(role,client)
        open()
    }
    function choose(i) {
        if (i<0 || i>=choices.length) return
        if (current!==i) {
            forgetGames()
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
    Connections {
        target:panel.host
        function onActiveChanged() {
            // After an external handoff the same panel and route are still here.
            if (panel.opened && panel.host.active && panel.status==="opened")
                (homeButton.visible ? homeButton : closeButton).forceActiveFocus(Qt.TabFocusReason)
        }
    }
    onAboutToHide:if (status==="checking" && hasLibrary) appHandoff.clear()
    onClosed:{
        forgetGames()
        if (returnHome) {
            returnHome=false
            returnTo=null
            Qt.callLater(()=>panel.host.showSection(0))
        }
        if (backupRequested) {
            backupRequested=false
            Qt.callLater(panel.host.backUpGog)
        }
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
                    width:parent.width-closeButton.width-6-(homeButton.visible ? homeButton.width+8 : 0)
                    font.family:outfitFamily; font.pixelSize:panel.host.sky.eventSize
                    color:panel.host.ink; service:panel.games ? "" : panel.client
                    text:panel.games ? "Games" : panel.labels[panel.client] || ""
                }
                Choice {
                    id:homeButton; objectName:"companionHome"
                    visible:panel.games && panel.status==="opened"
                    anchors.right:closeButton.left; anchors.rightMargin:8
                    text:"Home"; centered:true
                    onClicked:{panel.returnHome=true;panel.close()}
                    KeyNavigation.right:closeButton
                    KeyNavigation.down:options.itemAt(panel.current)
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
                            Keys.onDownPressed:if (index+1<panel.choices.length) panel.choose(index+1); else if (action.visible) action.forceActiveFocus(Qt.TabFocusReason); else if (backup.visible) backup.forceActiveFocus(Qt.TabFocusReason)
                            Keys.onRightPressed:{
                                panel.choose(index)
                                if (action.visible) action.forceActiveFocus(Qt.TabFocusReason); else if (backup.visible) backup.forceActiveFocus(Qt.TabFocusReason)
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
                            text:panel.retry || panel.status==="changed" ? "Try again" : panel.status==="checking" ? "Checking…" :
                                panel.store || !panel.games ? "Open in browser" : "Open "+panel.labels[panel.client]
                            enabled:panel.status!=="checking" && panel.opened
                            onClicked:{
                                if (panel.status==="changed") appHandoff.loadGames()
                                else if (panel.retry) { panel.forgetGames(); appHandoff.select(panel.role,panel.client) }
                                else appHandoff.openSelected()
                            }
                            KeyNavigation.left:panel.games ? options.itemAt(panel.current) : closeButton
                            KeyNavigation.up:panel.games ? options.itemAt(panel.current) : closeButton
                            KeyNavigation.down:website.visible ? website : backup.visible ? backup : scan.visible ? scan : null
                        }
                        Choice {
                            id:backup; objectName:"backupInstallers"
                            visible:panel.client==="gogLibrary"
                            enabled:panel.opened && !gardenNav?.busy && !gardenNav?.error
                            width:parent.width; centered:true; text:"Back up installers"
                            onClicked:{ panel.backupRequested=true; panel.close() }
                            KeyNavigation.left:options.itemAt(panel.current)
                            KeyNavigation.up:action.visible ? action : options.itemAt(panel.current)
                        }
                        Choice {
                            id:scan; objectName:panel.retro ? "scanRetro" : panel.steam ? "scanSteam" : "scanHeroic"
                            visible:panel.hasLibrary && !panel.retry && !television
                            enabled:panel.opened && panel.status!=="checking"
                            width:parent.width; centered:true
                            text:panel.checkedGames ? "Refresh games" : panel.retro ? "Show mounted games" : panel.steam ? "Show installed games" : "Show my GOG games"
                            onClicked:appHandoff.loadGames()
                            KeyNavigation.left:options.itemAt(panel.current)
                            KeyNavigation.up:action
                            KeyNavigation.down:search.visible ? search : null
                        }
                        C.TextField {
                            id:search; objectName:panel.retro ? "retroFilter" : panel.steam ? "steamFilter" : "heroicFilter"
                            visible:panel.checkedGames && panel.titles.length>0
                            enabled:panel.status!=="checking"
                            width:parent.width; height:43; leftPadding:14; rightPadding:14
                            font.family:outfitFamily; font.pixelSize:16
                            placeholderText:"Find a game"
                            placeholderTextColor:panel.host.quietInk; color:panel.host.ink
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
                        Ink {
                            id:empty
                            visible:panel.checkedGames && panel.status!=="unmounted"
                            width:parent.width
                            text:panel.selectedGame ? panel.selectedGame.title+
                                (panel.steam ? "  ·  App "+panel.selectedGame.id : panel.retro ? "  ·  "+panel.selectedGame.system : "")+
                                "  ·  "+(panel.gameIndex+1)+" of "+panel.library.length :
                                panel.titles.length ? "No matching games." :
                                panel.retro ? "No compatible NES or Game Boy games found in this folder." :
                                panel.steam ? "No complete installations found. Check your library in Steam." :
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
                            visible:!!panel.selectedGame && (!panel.retro || panel.cores.length>0)
                            enabled:panel.opened && !panel.retry && panel.status!=="checking" && panel.status!=="changed"
                            width:parent.width; centered:true; chosen:true
                            text:panel.retro ? "Play in RetroArch" : panel.steam ? "Play in Steam" : panel.selectedGame?.installed ? "Play in Heroic" : "Install in Heroic"
                            onClicked:if (panel.selectedGame) appHandoff.loadGames(panel.selectedGame,panel.cores[panel.coreIndex] || "")
                            KeyNavigation.up:coreChoice.visible ? coreChoice : search
                            KeyNavigation.down:previousGame.visible ? previousGame : null
                            KeyNavigation.left:options.itemAt(panel.current)
                        }
                        Row {
                            spacing:8
                            visible:panel.library.length>1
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
                            KeyNavigation.left:options.itemAt(panel.current)
                            KeyNavigation.up:action
                        }
                    }
                }
            }
        }
    }
}
