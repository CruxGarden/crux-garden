import QtQuick
import QtQuick.Controls as C

// Each pane owns its own rail, camera and return trail. Both read through the
// same Home session. A narrow window keeps both places but shows one at a time.
Item {
    id: desk
    objectName:"atlasWorkspace"
    required property var navigation
    required property var homeScene
    required property real routeProgress
    signal opened(string identity, bool garden)
    signal dismissed()
    signal forwardRequested()
    signal resumeReady(var shelf)

    property int activeIndex:0
    property bool preferSplit:true
    readonly property bool wide:width>=1180 && height>=630
    readonly property bool paired:!!extra.item
    readonly property bool divided:paired && wide && preferSplit
    readonly property var currentPane:activeIndex===1 && paired ? extra.item.map : first.map
    readonly property bool controlsReady:enabled && currentPane.canStep && !currentPane.blocked
    property var pendingPair:null
    onDividedChanged:if (visible) arrival.replay()
    onActiveIndexChanged:if (!divided && visible) arrival.replay()
    RouteMotion { id:arrival; kind:RouteMotion.Page; instant:first.map.immediate }


    function activate(index,focusRail=true) {
        if (index===1 && !paired) return
        activeIndex=index
        if (focusRail) currentPane.railFocus()
    }
    function addPane() {
        if (paired || !controlsReady) return
        const id=first.map.detail?.id || first.map.topicOrigin?.rows[first.map.topicOrigin.current].id || first.map.currentId
        if (!id) return
        extra.active=true
        activate(1)
        extra.item.map.begin(id,false)
    }
    function closeSecond() {
        activate(0)
        extra.active=false
    }
    function begin(id,search,context=null) {
        activeIndex=0
        pendingPair=null
        extra.active=false
        first.map.begin(id,search,context)
    }
    function tick(dt) {
        if (first.visible || !paired) first.map.tick(dt)
        if (paired && extra.visible) extra.item.map.tick(dt)
    }
    function snapshot(shelf) {
        const state=currentPane.snapshot(shelf)
        if (paired) {
            const other=activeIndex===1 ? first.map : extra.item.map
            state.pair={activeIndex,preferSplit,other:other.snapshot(null),forward:other.forwardTrail}
        }
        return state
    }
    // A folder is a temporary Files visit. Keep the two Atlas trails and
    // cameras separate. Re-read each branch before showing either preview.
    function folderOrigin() {
        return {first:first.map.position(),second:paired ? extra.item.map.position() : null}
    }
    function returnFromFolder(origin) {
        first.map.returnFromFolder(origin.first)
        if (paired && origin.second) extra.item.map.returnFromFolder(origin.second)
    }
    function resume(state) {
        pendingPair=state.pair || null
        extra.active=!!pendingPair
        activeIndex=pendingPair?.activeIndex || 0
        preferSplit=pendingPair?.preferSplit ?? true
        currentPane.resume(state)
    }
    function ready(index,shelf) {
        if (index!==activeIndex) return
        const pair=pendingPair
        pendingPair=null
        if (pair && paired) {
            const other=index===1 ? first.map : extra.item.map
            other.resumePeer(pair.other,pair.forward)
        }
        resumeReady(shelf)
    }
    Shortcut { sequence:"Ctrl+T"; autoRepeat:false; enabled:desk.controlsReady && !desk.paired; onActivated:desk.addPane() }
    Shortcut { sequence:"Ctrl+Tab"; autoRepeat:false; enabled:desk.controlsReady && desk.paired; onActivated:desk.activate(1-desk.activeIndex) }
    Shortcut { sequence:"Ctrl+W"; autoRepeat:false; enabled:desk.controlsReady && desk.paired && desk.activeIndex===1; onActivated:desk.closeSecond() }

    component Pane: FocusScope {
        id: pane
        required property int index
        property alias map:browser
        readonly property bool chosen:desk.activeIndex===index
        clip:true
        opacity:arrival.progress
        transform:Translate { y:arrival.offset }
        onActiveFocusChanged:if (activeFocus && !chosen) desk.activate(index,false)
        TapHandler {
            acceptedButtons:Qt.AllButtons
            onPressedChanged:if (pressed && !pane.chosen) desk.activate(pane.index)
        }
        HomeMap {
            id:browser
            anchors.fill:parent
            objectName:pane.index ? "secondaryAtlas" : "homeMap"
            navigation:desk.navigation; homeScene:desk.homeScene
            routeProgress:desk.routeProgress
            paneIndex:pane.index
            pairedPane:desk.paired
            selectedPane:pane.chosen
            backdropParent:desk
            paintsBackdrop:pane.index===0
            // The first pane paints one forest for the entire workspace.
            // In tabs both halves follow the visible pane, even on tab two.
            orbitAmount:desk.divided
                ? Qt.vector2d(first.map.orbitReveal,extra.item.map.orbitReveal)
                : Qt.vector2d(desk.currentPane.orbitReveal,desk.currentPane.orbitReveal)
            onNewPane:desk.addPane()
            onDismissed:desk.dismissed()
            onOpened:(identity,garden)=>{ desk.activate(pane.index,false); desk.opened(identity,garden) }
            onFolderRequested:identity=>{ desk.activate(pane.index,false); desk.homeScene.showInFolder(identity) }
            onForwardRequested:{ desk.activate(pane.index,false); desk.forwardRequested() }
            onResumeReady:shelf=>desk.ready(pane.index,shelf)
        }
    }
    readonly property int paneTop:paired ? 52 : 0
    readonly property real paneWidth:divided ? Math.floor(width/2) : width
    Pane {
        id:first; index:0
        visible:desk.divided || chosen
        y:desk.paneTop; width:desk.paneWidth; height:desk.height-y
        focus:true
    }
    Loader {
        id:extra; active:false
        x:desk.divided ? desk.paneWidth : 0; y:desk.paneTop
        width:desk.width-x; height:desk.height-y
        visible:desk.paired && (desk.divided || desk.activeIndex===1)
        sourceComponent:Pane { index:1 }
    }

    component Tool: C.Button {
        id:control
        property bool chosen:false
        height:38
        implicitWidth:caption.implicitWidth+32
        Keys.onReturnPressed:event=>{ if (!event.isAutoRepeat) click() }
        Keys.onEnterPressed:event=>{ if (!event.isAutoRepeat) click() }
        contentItem:Text {
            id:caption
            text:control.text; textFormat:Text.PlainText; elide:Text.ElideRight
            font.family:first.map.mood.family; font.pixelSize:16; color:control.background.ink
            horizontalAlignment:Text.AlignHCenter; verticalAlignment:Text.AlignVCenter
        }
        background:ControlFrost {
            mood:first.map.finishColors; bright:false; resting:true; chosen:control.chosen
            keyboard:control.visualFocus; hovered:control.hovered; pressed:control.down
        }
    }
    RouteMotion { id:motion; kind:RouteMotion.Pane; presented:desk.paired; instant:first.map.immediate }
    Row {
        id:bar
        x:14; y:12; spacing:6
        enabled:desk.paired && !desk.currentPane.blocked
        visible:opacity>0; opacity:motion.progress
        transform:Translate { y:-motion.offset }
        Repeater {
            model:2
            Tool {
                required property int index
                objectName:"atlasTab"+index
                readonly property var tab:index ? extra.item?.map : first.map
                width:Math.min(240,(desk.width-(desk.wide?202:92))/2)
                text:(index+1)+"   "+(tab?.available ? tab.selected.title || "Atlas" : "Atlas")
                Accessible.role:Accessible.PageTab
                Accessible.selected:chosen
                chosen:desk.activeIndex===index
                onClicked:desk.activate(index)
            }
        }
        Tool {
            objectName:"closeSecondPane"; text:"×"; width:38
            Accessible.name:"Close second pane"
            C.ToolTip.text:Accessible.name; C.ToolTip.visible:hovered; C.ToolTip.delay:600
            onClicked:desk.closeSecond()
        }
        Tool {
            objectName:"toggleAtlasSplit"
            visible:desk.wide; text:desk.divided ? "Tabs" : "Split"
            onClicked:desk.preferSplit=!desk.preferSplit
        }
    }
}
