import QtQuick
import QtQuick.Controls as C

// Follow the accepted route. Elided labels are presentation only: all
// navigation uses the owner's identities, even with duplicate Garden names.
Item {
    id: trail
    objectName: "gardenTrail"
    required property var host
    required property var navigation
    readonly property bool urls: !!host.nerdMode && !!navigation?.route
    readonly property var page: navigation?.page || ({})
    readonly property var destinations: navigation?.destinations || ({})
    readonly property var ids: destinations.ids || ({})
    readonly property var chain: page.chain || []
    readonly property var roots: [ids.home,ids.library,ids.apps]
    readonly property string currentId: page.item?.id || ""
    readonly property bool choosing: page.status==="choose"
    readonly property var owner: page.cruxId ? page.garden : chain[chain.length-2]
    readonly property string currentTitle: choosing ? "Choose a location" : titleOf(page.item)
    readonly property string parentTitle: !choosing && owner && currentId!==ids.home ? titleOf(owner) : ""
    readonly property bool menuVisible: places.visible
    readonly property bool actionable: host.headerEnabled && !host.changingGarden && !!navigation && !navigation.busy
    function titleOf(item) {
        const index=roots.indexOf(item?.id)
        if (index===0 && host.homeName) return host.homeName
        return (index>=0 ? destinations.tabs?.[index] : item?.title) || "Home"
    }
    readonly property var locations: {
        const items=[]
        for (let i=0;i<roots.length;i++)
            if (roots[i]) items.push({id:roots[i],title:titleOf({id:roots[i]}),tab:i})
        for (const garden of chain)
            if (!roots.includes(garden.id) && garden.id!==currentId)
                items.push({id:garden.id,title:garden.title,tab:-1})
        if (ids.gyro) items.push({title:"Gyro",action:"gyro"})
        if (ids.mood) items.push({title:"Mood",action:"mood"})
        if (ids.settings) items.push({title:"Settings",action:"settings"})
        if (ids.home) items.push({title:"Browse privately",privateView:true})
        return items
    }
    function openMenu() {
        if (!actionable) return
        choices.currentIndex=Math.max(0,roots.indexOf(currentId))
        places.open()
    }
    function closeMenu() { places.close() }
    function visit(index) {
        const item=locations[index]
        if (!places.opened || !item) return
        places.pendingAction=item.action || ""
        places.close()
        if (item.action) return
        if (item.privateView) { host.openMap(false,ids.home,true); return }
        if ((item.id===currentId && item.id!==ids.library) || !navigation || navigation.busy) return
        if (item.tab>=0) host.showSection(item.tab)
        else {
            navigation.remember(host.libraryIndex)
            navigation.visit(item.id,true)
        }
    }
    function goUp() {
        if (actionable && parentTitle) navigation.up()
    }
    Shortcut { sequence: "Alt+Down"; enabled:trail.visible && trail.actionable; onActivated:trail.openMenu() }
    component Name: Text {
        font.family:outfitFamily; font.pixelSize:trail.host.sky.railLabelSize
        color:trail.host.ink; verticalAlignment:Text.AlignVCenter
        elide:Text.ElideRight; textFormat:Text.PlainText
    }
    component Chevron: Image {
        property color ink:trail.host.finishColors.nightSelectedInk
        width:18; height:18; anchors.verticalCenter:parent.verticalCenter
        sourceSize:Qt.size(96,96); mipmap:true
        source:"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="'+
            trail.host.sky.icons.controls.back+'" fill="none" stroke="'+ink+
            '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>')
    }
    component Crumb: C.Button {
        id: button
        property bool current:false
        height:trail.height
        padding:0
        enabled:trail.actionable
        Accessible.name: text
        C.ToolTip.text:text
        C.ToolTip.visible:hovered && (current ? currentName.truncated : previousName.truncated)
        C.ToolTip.delay:600
        hoverEnabled:true
        Keys.onReturnPressed:click()
        Keys.onEnterPressed:click()
        background:ControlFrost {
            mood:trail.host.finishColors; bright:false
            chosen:button.current; hovered:button.hovered; pressed:button.down
            keyboard:button.visualFocus
        }
    }
    Row {
        id: row
        height:parent.height
        opacity:trail.host.tabAlpha
        transform:Translate { y:trail.host.sky.lift*(1-opacity) }
        Crumb {
            id: previous
            objectName: "trailParent"
            visible:!trail.urls && !!trail.parentTitle
            width:Math.min(previousName.implicitWidth+20,trail.width*.45)
            text:trail.parentTitle
            contentItem:Name { id:previousName; text:previous.text; color:previous.background.ink; horizontalAlignment:Text.AlignHCenter }
            onClicked:trail.goUp()
        }
        Item {
            visible:previous.visible; width:22; height:parent.height
            Chevron { rotation:180; ink:trail.host.finishColors.nightAccent }
        }
        LocationUrl {
            objectName:"trailUrl"
            visible:trail.urls
            finish:trail.host.finishColors
            text:visible ? trail.navigation.route : ""
            width:Math.max(0,trail.width-48); height:trail.height
        }
        Crumb {
            id: current
            objectName: "trailCurrent"
            current:true
            text:trail.urls ? "" : trail.currentTitle
            Accessible.name:trail.urls ? "Locations" : text
            width:trail.urls ? 44 : Math.min(currentName.implicitWidth+51,trail.width-(previous.visible?previous.width+22:0))
            contentItem:Item {
                Name {
                    id:currentName
                    x:16; width:Math.max(0,parent.width-47); height:parent.height
                    text:current.text; color:current.background.ink
                }
                Chevron {
                    ink:current.background.ink; rotation:places.visible?90:-90
                    anchors.right:parent.right; anchors.rightMargin:11
                    Behavior on rotation {
                        enabled:!systemStill
                        NumberAnimation { duration:trail.host.sky.tabSeconds*1000; easing.type:Easing.OutCubic }
                    }
                }
            }
            onClicked:trail.openMenu()
        }
    }
    C.Popup {
        id: places
        objectName:"gardenLocations"
        x:trail.urls ? 0 : current.x; y:trail.height+8
        width:226; height:Math.min(7,trail.locations.length)*42+16
        padding:8; modal:true; focus:true; dim:false
        scale:trail.parent.scale
        transformOrigin:Item.TopLeft
        enter:RouteTransition { entering:true }
        exit:RouteTransition { entering:false }
        property string pendingAction:""
        onOpened:choices.forceActiveFocus(Qt.TabFocusReason)
        onClosed: if (pendingAction) {
            const action=pendingAction
            pendingAction=""
            Qt.callLater(function() {
                if (!trail.actionable) return
                trail.host.visitView(action)
            })
        }
        background:Rectangle { radius:trail.host.sky.sheetRadius; color:trail.host.finishColors.panel }
        contentItem:ListView {
            id:choices
            clip:true; model:trail.locations
            boundsBehavior:Flickable.StopAtBounds
            keyNavigationWraps:true
            Keys.onReturnPressed:trail.visit(currentIndex)
            Keys.onEnterPressed:trail.visit(currentIndex)
            Keys.onSpacePressed:trail.visit(currentIndex)
            C.ScrollBar.vertical:C.ScrollBar {}
            delegate:C.Button {
                id:choice
                required property var modelData
                required property int index
                height:42; width:choices.width
                text:modelData.title; horizontalPadding:14
                contentItem:Name { text:choice.text; color:choice.background.ink }
                background:ControlFrost {
                    mood:trail.host.finishColors; bright:false
                    chosen:choice.modelData.id===trail.currentId
                    hovered:choice.hovered; pressed:choice.down
                    keyboard:choice.visualFocus || (choices.activeFocus && choice.ListView.isCurrentItem)
                }
                onClicked:trail.visit(index)
            }
        }
    }
}
