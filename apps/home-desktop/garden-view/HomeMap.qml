import QtQuick
import QtQuick.Controls as C

// Global navigation uses the same force solver, camera and pearl shaders as
// Files. Only the trusted owner resolves an identity to a native destination.
GardenView {
    id: atlas
    navigator: true
    sidePanel: rail
    searchMatches: query.text.trim() ? results.map(item=>item.index) : null
    required property var navigation
    signal opened(string identity, bool garden)
    property string revision: ""
    property string targetId: ""
    property string feedback: ""
    property var review: null
    readonly property bool reviewing: version.visible
    readonly property bool marking: mark.visible
    readonly property bool stale: !!review && review.revision!==revision
    property bool loading: false
    readonly property var selected: rows[current] || ({})
    readonly property var neighbors: selected.neighbors || []
    readonly property bool narrow: width<800
    readonly property bool available: !!revision && !loading
    function begin(id,search) {
        query.clear()
        restored.stop()
        browse(id)
        if(search) query.forceActiveFocus()
    }
    readonly property var results: {
        const q=query.text.trim().toLowerCase()
        if(!q) return neighbors
        if(!available) return []
        const found=[]
        rows.forEach((row,index)=>{
            if(!row.title.toLowerCase().includes(q)) return
            const parent=rows[row.parent]
            found.push({group:parent?.title || "Home",index,title:row.title})
        })
        return found
    }
    function inspect(index) {
        query.clear()
        choose(index)
        if (selected.version) openAction.forceActiveFocus(Qt.TabFocusReason)
        else list.forceActiveFocus(Qt.TabFocusReason)
    }
    function request(data) {
        loading=true
        feedback=""
        navigation.mapCommand(data)
    }
    function browse(id) {
        targetId=id
        request({op:"map"})
    }
    function showGraph(data) {
        const nodes=data.nodes
        const ids=new Map()
        nodes.forEach((node,i)=>ids.set(node.id,i))
        const groups=["Gates","Gardens","Growth","Grafts"]
        const model=nodes.map(node=>Object.assign({},node,{
            parent:ids.get(node.parentId) ?? -1, uses:[], neighbors:[]}))
        function connect(from,to,group) {
            model[from].neighbors.push({group:groups[group],index:to,title:model[to].title})
        }
        for (const edge of data.edges) {
            const from=ids.get(edge.src), to=ids.get(edge.dst)
            if (edge.type==="growth") {
                connect(from,to,2); connect(to,from,2)
            } else if (edge.type==="graft") {
                connect(from,to,3); connect(to,from,3)
            } else {
                const gate=edge.type==="gate"
                connect(from,to,gate?0:1); connect(to,from,gate?1:0)
            }
            if (!edge.placement && edge.type!=="growth") model[from].uses.push(to)
        }
        for(const row of model) row.neighbors.sort((a,b)=>groups.indexOf(a.group)-groups.indexOf(b.group))
        const searching=query.activeFocus
        current=0
        screenPoints=[]
        rows=model
        revision=data.revision
        journal=[0]; cursor=0
        choose(ids.get(targetId) ?? 0,false)
        if (!reviewing && !marking) {
            if (searching) query.forceActiveFocus()
            else if (selected.note) markAction.forceActiveFocus(Qt.TabFocusReason)
            else if (selected.version) openAction.forceActiveFocus(Qt.TabFocusReason)
            else list.forceActiveFocus(Qt.TabFocusReason)
        }
        tick(0)
    }
    function markVersion() {
        if (!available || !selected.note) return
        mark.noteId=currentId
        mark.base=revision
        labelInput.text="Version "+(neighbors.filter(n=>n.group==="Growth").length+1)
        mark.open()
    }
    function saveVersion() {
        if(!mark.visible || mark.base!==revision || mark.noteId!==currentId || !available || !labelInput.text.trim()) return
        mark.close()
        request({op:"mark",revision,cruxId:currentId,title:labelInput.text.trim()})
    }
    function restoreVersion() {
        if(!reviewing || !available || stale || !version.confirming || review.text===review.current) return
        // Use the revision and identities the person actually reviewed, even
        // if another client refreshes the map while the dialog is open.
        request({op:"restoreVersion",revision:review.revision,cruxId:review.cruxId,snapshotId:review.snapshotId})
    }
    function openSelection() {
        if(!available) return
        if(selected.version)
            request({op:"version",revision,cruxId:selected.parentId,snapshotId:selected.id})
        else opened(selected.id,!!selected.garden)
    }
    onCurrentChanged: {
        hot=-1
        list.positionViewAtBeginning()
        feedback=""
        if (routeProgress===1) neighborsMotion.replay()
    }
    RouteMotion { id: neighborsMotion; kind: RouteMotion.Page; instant: atlas.immediate }
    Connections {
        target:atlas.navigation
        function onMapResult(data) {
            atlas.loading=false
            if(data.nodes) atlas.showGraph(data)
            else if(data.text!==undefined) {
                atlas.review=data
                version.confirming=false
                version.current=false
                version.open()
            } else if(data.snapshotId) atlas.browse(data.snapshotId)
            else if(data.id) {
                version.close()
                atlas.browse(data.id)
                restored.restart()
            } else {
                if (version.visible) version.close()
                atlas.feedback="Garden changed. Reopen the map."
            }
        }
        function onChanged() {
            if(atlas.navigation.error) { atlas.loading=false; atlas.feedback=atlas.navigation.error }
            else if(atlas.enabled && atlas.available && atlas.navigation.page.revision &&
                    atlas.revision!==atlas.navigation.page.revision) atlas.browse(atlas.currentId)
        }
    }
    component Caption: Text {
        font.family:atlas.mood.family; font.pixelSize:16
        color:atlas.mood.ink; textFormat:Text.PlainText
        elide:Text.ElideRight; verticalAlignment:Text.AlignVCenter
    }
    component Action: C.Button {
        id:button
        Keys.onReturnPressed:event=>{if(!event.isAutoRepeat) click()}
        Keys.onEnterPressed:event=>{if(!event.isAutoRepeat) click()}
        height:40; implicitWidth:Math.max(58,label.implicitWidth+30)
        contentItem:Caption { id:label; text:button.text; horizontalAlignment:Text.AlignHCenter }
        background:ControlFrost {
            bright:false; mood:atlas.finishColors; resting:true; hovered:button.hovered; pressed:button.down
            keyboard:button.visualFocus
        }
    }
    Row {
        z:4
        transform: Translate { y: -atlas.routeOffset }
        x:atlas.narrow ? 14 : atlas.gutter+8; y:14; spacing:6
        Action { id:exitMap; text:"Close"; onClicked:atlas.dismissed(); KeyNavigation.down:query }
        GraphMode { host:atlas }
        Action { text:"Fit"; visible:atlas.width-atlas.gutter>330; onClicked:atlas.fitAll() }
        Action { text:"Home"; onClicked:{atlas.inspect(0); atlas.fitAll()} }
        Action { visible:!atlas.flat && atlas.width-atlas.gutter>435; text:atlas.orbit?"Pause":"Orbit"; onClicked:{atlas.orbit=!atlas.orbit;atlas.paused=false} }
    }
    Rectangle {
        id:rail
        z:3
        transform: Translate {
            x: atlas.narrow ? 0 : -atlas.routeOffset
            y: atlas.narrow ? atlas.routeOffset : 0
        }
        x:14; y:atlas.narrow ? parent.height-height-14 : 14
        width:atlas.narrow ? parent.width-28 : atlas.gutter-20
        height:atlas.narrow ? Math.min(270,parent.height*.44) : parent.height-28
        radius:atlas.mood.radius; color:atlas.mood.panel; border.color:atlas.mood.rule
        Caption {
            id:title
            x:18; y:12; width:parent.width-36; height:42
            text:atlas.selected.title || "Garden"
            font.family:atlas.mood.display; font.pixelSize:32
        }
        C.TextField {
            id:query; objectName:"mapSearch"
            x:14; y:56; width:parent.width-28; height:38
            KeyNavigation.down:list; KeyNavigation.up:exitMap
            placeholderText:"Find in Garden"; Accessible.name:placeholderText
            font.family:atlas.mood.family; font.pixelSize:16
            color:atlas.mood.ink; placeholderTextColor:atlas.mood.secondary
            leftPadding:14; rightPadding:14
            background:Rectangle {
                radius:height/2; color:atlas.mood.well
                border.width:query.activeFocus?1:0; border.color:atlas.mood.focus
            }
            onAccepted:if(atlas.results.length)atlas.inspect(atlas.results[0].index)
        }
        Caption {
            x:22; y:98; height:36; width:parent.width-44
            visible:atlas.available && !!query.text.trim() && !atlas.results.length
            text:"No matches"
        }
        ListView {
            id:list
            objectName: "mapNeighbors"
            boundsBehavior: Flickable.StopAtBounds
            cacheBuffer: Math.ceil(height)
            PanelScroll { id: neighborScroll; view: list }
            opacity: neighborsMotion.progress
            transform: Translate { y: neighborsMotion.offset }
            x:12; y:98; width:parent.width-24; height:Math.max(0,parent.height-y-60)
            clip:true; model:atlas.results
            Keys.onReturnPressed:if(currentItem)atlas.inspect(currentItem.modelData.index)
            Keys.onEnterPressed:if(currentItem)atlas.inspect(currentItem.modelData.index)
            KeyNavigation.right:openAction
            Keys.onUpPressed:event=>{
                if(currentIndex<=0) query.forceActiveFocus(Qt.TabFocusReason)
                else event.accepted=false
            }
            Keys.onDownPressed:event=>{
                if(currentIndex>=count-1) openAction.forceActiveFocus(Qt.TabFocusReason)
                else event.accepted=false
            }
            section.property:"group"
            section.delegate:Caption {
                required property string section
                x:8; height:32; text:section; color:atlas.mood.secondary; font.pixelSize:14
            }
            delegate:C.Button {
                id:neighbor
                required property var modelData
                width:list.width; height:39; horizontalPadding:10
                text:modelData.title; onClicked:atlas.inspect(modelData.index)
                readonly property bool previewing: hovered && !neighborScroll.scrolling
                onPreviewingChanged: {
                    if (previewing) atlas.hot=modelData.index
                    else if (atlas.hot===modelData.index) atlas.hot=-1
                }
                contentItem:Caption {text:neighbor.text}
                background:ControlFrost {
                    bright:false; mood:atlas.finishColors; hovered:neighbor.previewing; pressed:neighbor.down
                    keyboard:neighbor.visualFocus || (list.activeFocus && neighbor.ListView.isCurrentItem)
                }
            }
            C.ScrollBar.vertical:C.ScrollBar {}
        }
        Row {
            x:14; y:parent.height-54; spacing:6
            Action {
                id:openAction
                text:atlas.selected.version?"Read version":"Open"; enabled:atlas.available; onClicked:atlas.openSelection()
                KeyNavigation.up:list; KeyNavigation.left:list; KeyNavigation.right:markAction
            }
            Action {
                id:markAction; visible:!!atlas.selected.note
                KeyNavigation.up:list; KeyNavigation.left:openAction
                text:"Mark version"; enabled:atlas.available
                onClicked:atlas.markVersion()
            }
        }
    }
    Timer { id:restored; interval:3500 }
    Rectangle {
        z:5; anchors.horizontalCenter:parent.horizontalCenter; y:64
        width:Math.min(parent.width-28,statusText.implicitWidth+36); height:44
        visible:!!atlas.feedback || restored.running
        radius:height/2; color:atlas.mood.panel
        Caption {
            id:statusText; anchors.fill:parent; horizontalAlignment:Text.AlignHCenter
            text:atlas.feedback || "Version restored. Undo is available in Files."
        }
    }
    C.Popup {
        enter: RouteTransition { entering: true; instant: atlas.immediate }
        exit: RouteTransition { entering: false; instant: atlas.immediate }
        id:mark
        property string noteId
        property string base
        anchors.centerIn:parent; modal:true; focus:true; padding:20
        width:Math.min(440,parent.width-32); height:200
        background:Rectangle {color:atlas.mood.panel; radius:atlas.mood.radius; border.color:atlas.mood.rule}
        onOpened:{labelInput.forceActiveFocus();labelInput.selectAll()}
        contentItem:Column {
            spacing:12
            Caption {
                text:mark.base===atlas.revision?"Mark version":"Note changed. Reopen to mark."
                font.family:atlas.mood.display; font.pixelSize:26; height:36; width:parent.width
            }
            C.TextField {
                id:labelInput; objectName:"growthTitle"; width:parent.width; height:46
                Accessible.name:"Version name"; maximumLength:120
                font.family:atlas.mood.family; font.pixelSize:17; leftPadding:14
                color:atlas.mood.ink; background:Rectangle {
                    radius:16; color:atlas.mood.well
                    border.width:labelInput.activeFocus?1:0; border.color:atlas.mood.focus
                }
                onAccepted:atlas.saveVersion()
                KeyNavigation.down:saveMark
            }
            Row {
                spacing:8
                Action { id:cancelMark; text:"Cancel"; onClicked:mark.close(); KeyNavigation.right:saveMark; KeyNavigation.up:labelInput }
                Action {
                    id:saveMark; text:"Mark version"; onClicked:atlas.saveVersion()
                    enabled:!!labelInput.text.trim() && mark.base===atlas.revision
                    KeyNavigation.left:cancelMark; KeyNavigation.up:labelInput
                }
            }
        }
    }
    C.Popup {
        enter: RouteTransition { entering: true; instant: atlas.immediate }
        exit: RouteTransition { entering: false; instant: atlas.immediate }
        id:version
        property bool current:false
        property bool confirming:false
        anchors.centerIn:parent; modal:true; focus:true; padding:18
        width:Math.min(560,parent.width-28)
        height:Math.min(500,parent.height-28,Math.max(280,210+body.contentHeight))
        background:Rectangle {color:atlas.mood.panel; radius:atlas.mood.radius; border.color:atlas.mood.rule}
        onOpened:closeVersion.forceActiveFocus(Qt.TabFocusReason)
        onClosed:if(atlas.enabled && atlas.selected.version) openAction.forceActiveFocus(Qt.TabFocusReason)
        contentItem:Column {
            spacing:8
            Caption {
                width:parent.width;height:34;font.family:atlas.mood.display;font.pixelSize:28
                text:version.confirming?"Restore this version?":version.current?"Current note":atlas.selected.title || "Growth"
            }
            Caption {
                width:parent.width; height:42; wrapMode:Text.WordWrap
                color:atlas.mood.secondary
                text:atlas.stale?"Garden changed. Close and review the version again.":
                     version.confirming?"This replaces the note text. You can undo it in Files.":
                     atlas.review?.text===atlas.review?.current?"Already matches the current note.":
                     atlas.rows[atlas.selected.parent]?.title || ""
            }
            C.ScrollView {
                id:reader
                width:parent.width; height:parent.height-140
                background:Rectangle {color:atlas.mood.well; radius:16}
                C.TextArea {
                    id:body
                    Accessible.name:version.current?"Current note":"Saved version"
                    text:(version.current?atlas.review?.current:atlas.review?.text) ?? ""
                    padding:14; color:atlas.mood.ink; wrapMode:TextEdit.Wrap
                    font.family:atlas.mood.family; font.pixelSize:17; readOnly:true
                    textFormat:TextEdit.PlainText; selectByMouse:true
                    Keys.onDownPressed:event=>{
                        const scroll=reader.contentItem
                        if (scroll.atYEnd) closeVersion.forceActiveFocus(Qt.TabFocusReason)
                        else scroll.contentY=Math.min(scroll.contentHeight-scroll.height,scroll.contentY+40)
                    }
                    Keys.onUpPressed:reader.contentItem.contentY=Math.max(0,reader.contentItem.contentY-40)
                }
            }
            Row {
                spacing:6
                Action {
                    id:closeVersion
                    text:version.confirming?"Cancel":"Close"
                    onClicked:if(version.confirming) version.confirming=false; else version.close()
                    KeyNavigation.right:compare.visible?compare:restore
                    KeyNavigation.up:body
                }
                Action {
                    id:compare
                    visible:!version.confirming && !atlas.stale && atlas.review?.text!==atlas.review?.current
                    text:version.current?"View saved":"View current"
                    onClicked:{version.current=!version.current;reader.contentItem.contentY=0}
                    KeyNavigation.left:closeVersion; KeyNavigation.right:restore
                }
                Action {
                    id:restore; objectName:"restoreGrowth"
                    visible:!version.current && !atlas.stale && atlas.review?.text!==atlas.review?.current
                    enabled:atlas.available
                    text:version.confirming?"Restore note":"Restore"
                    onClicked:{
                        if(version.confirming) atlas.restoreVersion()
                        else {version.confirming=true;closeVersion.forceActiveFocus(Qt.TabFocusReason)}
                    }
                    KeyNavigation.left:compare.visible?compare:closeVersion
                }
            }
        }
    }
    Shortcut {sequence:"Escape";enabled:atlas.enabled && !version.visible && !mark.visible; onActivated:query.text?query.clear():atlas.dismissed()}
}
