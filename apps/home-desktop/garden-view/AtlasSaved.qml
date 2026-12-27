import QtQuick
import QtQuick.Controls as C

// Labels and parent names exist only while this private, local sheet is open.
// The owner re-resolves the saved identities for every page.
C.Popup {
    id:sheet
    required property var host
    property var page:null
    property int requestId:0
    property string base:""
    property string target:""
    property string title:""
    property string editing:""
    property string filter:""
    property string warning:""
    property var restore:null
    property bool tiled:false
    property int zoom:0
    readonly property bool grid:members && tiled
    readonly property string order:page?.sort || "added"
    RouteMotion { id:reflow; kind:RouteMotion.Page; instant:sheet.host.immediate }

    readonly property bool directory:!!page?.directory
    readonly property bool members:!!page?.collection
    readonly property bool pending:requestId!==0
    readonly property bool ready:!!page && !pending && base===host.revision
    readonly property bool small:height<320
    anchors.centerIn:parent
    modal:true; focus:true; padding:small ? 12 : 20
    width:Math.min(500,parent.width-28)
    height:Math.min(parent.height-28,Math.max(280,Math.min(570,(members ? 286 : 186)+56*(page?.items.length || 1))))
    Behavior on height {
        enabled:sheet.visible && !sheet.restore && !sheet.host.immediate
        NumberAnimation { duration:sheet.host.mood.graph.seconds*1000; easing.type:Easing.OutCubic }
    }
    enter:RouteTransition { entering:true; instant:sheet.host.immediate }
    exit:RouteTransition { entering:false; instant:sheet.host.immediate }
    background:Rectangle {
        color:sheet.host.mood.panel; radius:sheet.host.mood.radius; border.color:sheet.host.mood.rule
    }

    function present(place) {
        if (!host.available || host.awaitingRevision || visible) return
        const source=host.showPreview ? host.detail : host.inTopic ? null : host.selected
        base=host.revision
        target=source?.id || ""
        title=source?.title || ""
        restore=place || null
        filter=place?.query || ""
        tiled=place?.grid || false
        zoom=place?.zoom || 0
        open()
        if (place) load(place.start,undefined,{id:place.id,anchors:place.anchors,query:filter,sort:place.sort})
        else load(0)
    }
    function edit(action) {
        warning=""
        editing=action
        draft.text=action==="rename" ? page.collection.title : ""
        if (action==="delete") cancel.forceActiveFocus(Qt.TabFocusReason)
        else { draft.forceActiveFocus(Qt.TabFocusReason); draft.selectAll() }
    }
    function submit() {
        if (!ready || !editing || (editing!=="delete" && !draft.text.trim())) return
        const command={action:editing}
        if (members) command.id=page.collection.id
        if (editing!=="delete") command.title=draft.text
        if (editing==="rename") command.query=filter
        load(editing==="rename" ? page.start : 0,undefined,command)
    }
    function up() {
        if (pending) { close(); return }
        if (editing) {
            editing=""; draft.text=""; warning=""
            closeButton.forceActiveFocus(Qt.TabFocusReason)
        } else if (members) load(0,undefined,{})
        else if (directory) load(0,undefined,null)
        else close()
    }
    function load(offset,save,command) {
        if (pending || !visible || base!==host.revision) return
        const data={revision:base,offset}
        if (target) data.cruxId=target
        if (save!==undefined) data.saved=save
        if (command===undefined) {
            if (members) command={id:page.collection.id,query:filter}
            else if (directory) command={}
        }
        if (command) {
            if (members && command.id===page.collection.id && !command.sort) command.sort=order
            data.collection=command
        }
        requestId=host.navigation.savedPlaces(data,host.paneIndex)
        if (!requestId) page=null
    }
    function resetPage() {
        tiled=false; zoom=0; restore=null; filter=""; editing=""; draft.text=""; search.text=""; warning=""
        requestId=0; page=null; target=""; title=""; base=""
    }
    function discard() {
        resetPage()
        if (visible) close()
    }
    function placeAt(index) {
        if (!members || !page.items[index]) return null
        return {id:page.collection.id,start:page.start,query:filter,sort:order,grid:tiled,zoom,
            anchors:[page.items[index].id,page.items[index+1]?.id || "",page.items[index-1]?.id || ""],
            y:entries.topOf(index)+entries.originY-entries.contentY}
    }
    function changeLayout(gridMode,level) {
        if (!ready) return
        restore=placeAt(entries.currentIndex)
        tiled=gridMode
        zoom=level
        reflow.replay()
        Qt.callLater(restoreRow)
    }
    function changeOrder() {
        if (!ready) return
        restore=placeAt(entries.currentIndex)
        const sort=order==="added" ? "newest" : order==="newest" ? "name" : "added"
        load(page.start,undefined,{id:page.collection.id,query:filter,sort,anchors:restore?.anchors || []})
    }
    function visit(index) {
        if (!ready || !page.items[index] || !host.available || host.awaitingRevision) return
        const id=page.items[index].id
        if (directory) { load(0,undefined,{id}); return }
        const place=placeAt(index)
        close()
        host.jump(id,place)
    }
    function restoreRow() {
        if (!restore || !ready || !opened || !members) return
        const place=restore
        restore=null
        for (const key of place.anchors) {
            const index=page.items.findIndex(item=>item.id===key)
            if (index<0) continue
            entries.forceLayout()
            entries.currentIndex=index
            const y=Math.max(0,Math.min(place.y,entries.height-entries.cellHeight))
            entries.contentY=entries.originY+Math.max(0,Math.min(entries.topOf(index)-y,entries.contentHeight-entries.height))
            break
        }
        entries.forceActiveFocus(Qt.TabFocusReason)
    }
    onOpened:{
        closeButton.forceActiveFocus(Qt.TabFocusReason)
        Qt.callLater(restoreRow)
    }
    onAboutToHide:requestId=0
    onClosed:resetPage()
    Connections {
        target:sheet.host
        function onEnabledChanged() { if (!sheet.host.enabled) sheet.discard() }
    }
    Connections {
        target:sheet.host.navigation
        function onSavedResult(data) {
            if (!sheet.visible || !sheet.pending || data.requestId!==sheet.requestId) return
            sheet.requestId=0
            if (data.conflict && data.revision===sheet.base && sheet.base===sheet.host.revision) {
                sheet.warning="Name already in use"
                draft.forceActiveFocus(Qt.TabFocusReason)
                return
            }
            if (!data.items || data.revision!==sheet.base || sheet.base!==sheet.host.revision) {
                sheet.resetPage()
                return
            }
            const changed=sheet.page?.collection?.id!==data.collection?.id || sheet.directory!==!!data.directory || !!sheet.editing
            sheet.warning=""; sheet.editing=""; draft.text=""
            if (!data.collection) { sheet.filter=""; sheet.tiled=false; sheet.zoom=0; sheet.restore=null }
            if (sheet.members && data.sort!==sheet.order) reflow.replay()
            search.text=sheet.filter
            sheet.page=data
            if (changed && sheet.opened) closeButton.forceActiveFocus(Qt.TabFocusReason)
            entries.currentIndex=data.items.length ? 0 : -1
            entries.positionViewAtBeginning()
            Qt.callLater(sheet.restoreRow)
        }
    }

    component Label:Text {
        font.family:sheet.host.mood.family; font.pixelSize:16
        color:sheet.host.mood.ink; elide:Text.ElideRight
        textFormat:Text.PlainText; verticalAlignment:Text.AlignVCenter
    }
    component Button:C.Button {
        id:control
        height:40; implicitWidth:Math.max(40,caption.implicitWidth+28)
        Keys.onSelectPressed:event=>{if (!event.isAutoRepeat) click()}
        Keys.onReturnPressed:event=>{if (!event.isAutoRepeat) click()}
        Keys.onEnterPressed:event=>{if (!event.isAutoRepeat) click()}
        contentItem:Label { id:caption; text:control.text; color:control.background.ink; horizontalAlignment:Text.AlignHCenter }
        background:ControlFrost {
            bright:false; mood:sheet.host.finishColors; resting:true; hovered:control.hovered
            keyboard:control.visualFocus; pressed:control.down
        }
    }

    component Field:C.TextField {
        id:field
        height:40; leftPadding:14; rightPadding:12
        font.family:sheet.host.mood.family; font.pixelSize:16
        color:sheet.host.mood.ink; placeholderTextColor:sheet.host.mood.secondary
        Accessible.name:placeholderText
        background:Rectangle {
            radius:height/2; color:sheet.host.mood.well
            border.width:field.activeFocus ? 1 : 0; border.color:sheet.host.mood.focus
        }
    }
    contentItem:Item {
        Shortcut {
            sequences:sheet.host.navigation?.backKeys || []
            autoRepeat:false; enabled:sheet.visible
            onActivated:sheet.up()
        }
        Label {
            text:sheet.members ? sheet.page.collection.title : sheet.directory ? "Collections" : "Saved"
            width:(sections.visible ? sections.x : closeButton.x)-4; height:40
            font.pixelSize:sheet.host.mood.type.titleSize
        }
        Button {
            id:sections; objectName:"collectionSection"
            text:sheet.directory ? "Saved" : "Collections"
            anchors.right:closeButton.left; anchors.rightMargin:6
            visible:!sheet.editing; enabled:sheet.ready
            onClicked:sheet.load(0,undefined,sheet.directory ? null : {})
            KeyNavigation.down:tools.visible ? primary : current.visible ? toggle : entries
            KeyNavigation.right:closeButton
        }
        Button {
            id:closeButton; objectName:"closeSaved"; anchors.right:parent.right
            text:"Close"; onClicked:sheet.close()
            KeyNavigation.down:sheet.editing ? cancel : tools.visible ? primary : current.visible ? toggle : entries
            KeyNavigation.left:sections
        }
        Row {
            id:tools; y:46; spacing:6; visible:(sheet.directory || sheet.members) && !sheet.editing
            Button {
                id:primary; objectName:"collectionEdit"
                enabled:sheet.ready; text:sheet.directory ? "New collection" : "Rename"
                onClicked:sheet.edit(sheet.directory ? "create" : "rename")
                KeyNavigation.up:sections; KeyNavigation.right:remove
                KeyNavigation.down:current.visible ? toggle : entries
            }
            Button {
                id:remove; objectName:"collectionDelete"
                visible:sheet.members; enabled:sheet.ready; text:"Delete"
                onClicked:sheet.edit("delete")
                KeyNavigation.up:closeButton; KeyNavigation.down:current.visible ? toggle : entries
                KeyNavigation.right:sizing.visible && !sizing.stacked ? (smaller.enabled ? smaller : larger) : layoutButton
            }
        }
        Item {
            id:editor; height:136; y:48; width:parent.width; visible:!!sheet.editing
            Field {
                id:draft; objectName:"collectionName"; width:parent.width
                visible:sheet.editing!=="delete"; maximumLength:80
                placeholderText:"Collection name"; onAccepted:sheet.submit()
                KeyNavigation.down:confirm
            }
            Label {
                width:parent.width; y:draft.visible ? 42 : 0; height:46; wrapMode:Text.Wrap
                text:draft.visible ? sheet.warning : "Delete this collection? The originals will stay in place."
            }
            Button {
                id:cancel; y:90; text:"Cancel"; onClicked:sheet.up()
                enabled:sheet.ready; KeyNavigation.right:confirm; KeyNavigation.up:draft
            }
            Button {
                id:confirm; objectName:"collectionConfirm"; y:90; anchors.right:parent.right
                text:sheet.editing==="delete" ? "Delete" : sheet.editing==="create" ? "Create" : "Rename"
                enabled:sheet.ready && (!draft.visible || !!draft.text.trim())
                onClicked:sheet.submit(); KeyNavigation.up:draft
            }
        }
        Rectangle {
            id:current
            y:tools.visible ? 92 : sheet.small ? 44 : 56; width:parent.width; height:sheet.small ? 48 : 58
            visible:!!sheet.target && !sheet.directory && !sheet.editing; radius:height/2; color:sheet.host.mood.well
            Label {
                x:16; width:toggle.x-22; height:parent.height
                text:sheet.title
            }
            Button {
                id:toggle; objectName:"toggleSaved"; enabled:sheet.ready
                text:sheet.members ? (sheet.page.current ? "Remove" : "Add") : sheet.page?.current ? "Unsave" : "Save"
                Accessible.name:text+" "+sheet.title+(sheet.members ? (sheet.page.current ? " from " : " to ")+sheet.page.collection.title : "")
                anchors.right:parent.right; anchors.rightMargin:(parent.height-height)/2
                anchors.verticalCenter:parent.verticalCenter
                onClicked:{
                    if (sheet.members) sheet.load(sheet.page.start,undefined,{id:sheet.page.collection.id,
                        action:sheet.page.current ? "remove" : "add",query:sheet.filter})
                    else sheet.load(0,!sheet.page.current)
                }
                KeyNavigation.down:search.visible ? search : entries; KeyNavigation.up:tools.visible ? primary : closeButton
            }
        }
        Field {
            id:search; objectName:"collectionSearch"
            KeyNavigation.right:sortButton
            y:current.visible ? current.y+current.height+6 : 92
            visible:sheet.members && !sheet.editing && (!sheet.small || !!sheet.filter)
            width:Math.max(0,sortButton.x-6); maximumLength:128
            placeholderText:width<180 ? "Find" : "Find in collection"
            onAccepted:if (sheet.ready) { sheet.filter=text; sheet.load(0) }
            KeyNavigation.up:current.visible ? toggle : primary; KeyNavigation.down:entries
        }
        Button {
            id:layoutButton; objectName:"collectionView"
            visible:tools.visible && sheet.members
            anchors.right:parent.right; y:tools.y
            text:sheet.grid ? "List" : "Grid"
            enabled:sheet.ready
            Accessible.name:"Show as "+text.toLowerCase()
            onClicked:sheet.changeLayout(!sheet.tiled,sheet.zoom)
            KeyNavigation.up:closeButton; KeyNavigation.down:current.visible ? toggle : sortButton
            KeyNavigation.left:sizing.visible && !sizing.stacked ? (larger.enabled ? larger : smaller) : remove
        }
        Row {
            id:sizing; spacing:4; visible:layoutButton.visible && sheet.grid
            readonly property bool stacked:layoutButton.x-width-4<=tools.width
            anchors.right:stacked ? parent.right : layoutButton.left
            anchors.rightMargin:stacked ? 0 : 4
            y:stacked ? search.y : tools.y
            Button {
                id:smaller; objectName:"collectionSmaller"; text:"−"; width:40
                Accessible.name:"Smaller tiles"; enabled:sheet.ready && sheet.zoom>-1
                onClicked:sheet.changeLayout(true,sheet.zoom-1)
                KeyNavigation.right:larger; KeyNavigation.down:entries
            }
            Button {
                id:larger; objectName:"collectionLarger"; text:"+"; width:40
                Accessible.name:"Larger tiles"; enabled:sheet.ready && sheet.zoom<1
                onClicked:sheet.changeLayout(true,sheet.zoom+1)
                KeyNavigation.right:layoutButton; KeyNavigation.down:entries
            }
        }
        Button {
            id:sortButton; objectName:"collectionSort"
            visible:search.visible; y:search.y; enabled:sheet.ready
            x:(sizing.visible && sizing.y===search.y ? sizing.x-4 : parent.width)-width
            text:sheet.order==="name" ? "Name" : sheet.order==="newest" ? "Newest" : "Added"
            Accessible.name:"Sort by "+text.toLowerCase()+". Change order"
            onClicked:sheet.changeOrder()
            KeyNavigation.right:sizing.visible && sizing.stacked ? (smaller.enabled ? smaller : larger) : null
            KeyNavigation.up:current.visible ? toggle : layoutButton
            KeyNavigation.down:entries
        }
        GridView {
            id:entries; objectName:"savedEntries"; visible:!sheet.editing
            readonly property int columns:sheet.grid ? Math.max(1,Math.min(3-sheet.zoom,Math.floor(width/108))) : 1
            cellWidth:Math.max(1,Math.floor(width/columns))
            cellHeight:sheet.grid ? 90+sheet.zoom*16 : sheet.small ? 44 : 56
            function topOf(index) { return Math.floor(index/columns)*cellHeight }
            opacity:reflow.progress
            transform:Translate { y:reflow.offset }
            keyNavigationEnabled:true
            anchors.top:search.visible ? search.bottom : current.visible ? current.bottom : tools.visible ? tools.bottom : closeButton.bottom
            anchors.topMargin:sheet.small ? 4 : 12
            anchors.bottom:pager.visible ? pager.top : parent.bottom
            width:parent.width; clip:true; boundsBehavior:Flickable.StopAtBounds
            PanelScroll { view:entries }
            model:sheet.page?.items || []
            KeyNavigation.up:search.visible ? search : current.visible ? toggle : tools.visible ? primary : closeButton
            KeyNavigation.down:pager.visible ? (next.enabled ? next : previous) : closeButton
            Keys.onSelectPressed:event=>{if (!event.isAutoRepeat) sheet.visit(currentIndex)}
            Keys.onReturnPressed:event=>{if (!event.isAutoRepeat) sheet.visit(currentIndex)}
            Keys.onEnterPressed:event=>{if (!event.isAutoRepeat) sheet.visit(currentIndex)}
            C.ScrollBar.vertical:C.ScrollBar {}
            delegate:C.Button {
                id:entry
                required property var modelData
                required property int index
                width:entries.cellWidth; height:entries.cellHeight
                padding:0
                leftInset:sheet.grid ? 3 : 0; rightInset:leftInset
                topInset:leftInset; bottomInset:leftInset
                text:modelData.title
                Accessible.name:modelData.location ? text+", "+modelData.location : text
                onClicked:sheet.visit(index)
                contentItem:Item {
                    Label {
                        x:14; width:parent.width-28
                        height:entry.modelData.location ? parent.height*.55 : parent.height
                        text:entry.text; color:entry.background.ink
                        elide:sheet.grid ? Text.ElideMiddle : Text.ElideRight
                        horizontalAlignment:sheet.grid ? Text.AlignHCenter : Text.AlignLeft
                        verticalAlignment:sheet.grid ? Text.AlignBottom : Text.AlignVCenter
                    }
                    Label {
                        x:14; width:parent.width-28; y:parent.height*.55; height:parent.height-y
                        font.pixelSize:14; color:entry.background.secondary
                        text:entry.modelData.location || ""
                        horizontalAlignment:sheet.grid ? Text.AlignHCenter : Text.AlignLeft
                        verticalAlignment:sheet.grid ? Text.AlignTop : Text.AlignVCenter
                    }
                }
                background:ControlFrost {
                    mood:sheet.host.finishColors; bright:false; hovered:entry.hovered; pressed:entry.down
                    resting:sheet.grid; radius:sheet.grid ? Math.min(sheet.host.mood.radius,height/4) : height/2
                    keyboard:entry.visualFocus || (entries.activeFocus && entry.GridView.isCurrentItem)
                }
            }
        }
        Label {
            anchors.centerIn:entries; width:entries.width; horizontalAlignment:Text.AlignHCenter
            visible:entries.visible && !entries.count; color:sheet.host.mood.secondary
            text:sheet.pending ? "Loading…" : !sheet.ready ? "Saved places unavailable" :
                sheet.members ? (sheet.filter ? "No matches" : "Empty collection") :
                sheet.directory ? "No collections yet" : "No saved places yet"
        }
        Row {
            id:pager; anchors.bottom:parent.bottom; width:parent.width
            visible:entries.visible && (sheet.page?.total || 0)>24
            Button {
                id:previous; text:"‹"; Accessible.name:"Previous page"
                enabled:sheet.ready && sheet.page.start>0
                onClicked:sheet.load(Math.max(0,sheet.page.start-24))
                KeyNavigation.up:entries; KeyNavigation.right:next
            }
            Label {
                width:pager.width-previous.width-next.width; height:40
                horizontalAlignment:Text.AlignHCenter
                text:pager.visible ? (sheet.page.start+1)+"–"+(sheet.page.start+entries.count)+" of "+sheet.page.total : ""
            }
            Button {
                id:next; text:"›"; Accessible.name:"Next page"
                enabled:sheet.ready && sheet.page.start+24<sheet.page.total
                onClicked:sheet.load(sheet.page.start+24)
                KeyNavigation.up:entries; KeyNavigation.left:previous
            }
        }
    }
}
