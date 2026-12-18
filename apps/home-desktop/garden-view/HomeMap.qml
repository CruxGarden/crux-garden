import QtQuick
import QtQuick.Controls as C

// Global navigation uses the same force solver, camera and pearl shaders as
// Files. Only the trusted owner resolves an identity to a native destination.
GardenView {
    id: atlas
    navigator: true
    required property var navigation
    signal opened(string identity, bool garden)
    property string revision: ""
    property string targetId: ""
    property string feedback: ""
    property string versionText: ""
    property bool loading: false
    readonly property var selected: rows[current] || ({})
    readonly property var neighbors: selected.neighbors || []
    readonly property bool narrow: width<800
    readonly property bool available: !!revision && !loading
    function begin(id,search) {
        query.clear()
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
        list.forceActiveFocus()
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
        current=0
        screenPoints=[]
        rows=model
        revision=data.revision
        journal=[0]; cursor=0
        choose(ids.get(targetId) ?? 0,false)
        tick(0)
    }
    function openSelection() {
        if(!available) return
        if(selected.version)
            request({op:"version",revision,cruxId:selected.parentId,snapshotId:selected.id})
        else opened(selected.id,!!selected.garden)
    }
    onCurrentChanged: { list.positionViewAtBeginning(); versionText=""; feedback="" }
    Connections {
        target:atlas.navigation
        function onMapResult(data) {
            atlas.loading=false
            if(data.nodes) atlas.showGraph(data)
            else if(data.snapshotId) atlas.browse(data.snapshotId)
            else if(data.text!==undefined) {
                atlas.versionText=data.text
                version.open()
            } else atlas.feedback="Garden changed. Reopen the map."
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
        height:40; implicitWidth:Math.max(58,label.implicitWidth+30)
        contentItem:Caption { id:label; text:button.text; horizontalAlignment:Text.AlignHCenter }
        background:ControlFrost {
            bright:false; resting:true; hovered:button.hovered; pressed:button.down
            keyboard:button.visualFocus
        }
    }
    Row {
        z:4
        x:atlas.narrow ? 14 : atlas.gutter+8; y:14; spacing:6
        Action { text:"Close"; onClicked:atlas.dismissed() }
        Action { text:atlas.orbit?"Pause":"Orbit"; onClicked:{atlas.orbit=!atlas.orbit;atlas.paused=false} }
        Action { text:"Home"; onClicked:atlas.inspect(0) }
    }
    Rectangle {
        z:3
        x:14; y:atlas.narrow ? parent.height-height-14 : 14
        width:atlas.narrow ? parent.width-28 : atlas.gutter-20
        height:atlas.narrow ? Math.min(270,parent.height*.44) : parent.height-28
        radius:24; color:atlas.mood.panel
        Caption {
            id:title
            x:18; y:12; width:parent.width-36; height:42
            text:atlas.selected.title || "Garden"
            font.family:atlas.mood.display; font.pixelSize:32
        }
        C.TextField {
            id:query; objectName:"mapSearch"
            x:14; y:56; width:parent.width-28; height:38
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
            x:12; y:98; width:parent.width-24; height:Math.max(0,parent.height-y-60)
            clip:true; model:atlas.results
            Keys.onReturnPressed:if(currentItem)atlas.inspect(currentItem.modelData.index)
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
                contentItem:Caption {text:neighbor.text}
                background:ControlFrost {
                    bright:false; hovered:neighbor.hovered; pressed:neighbor.down
                    keyboard:neighbor.visualFocus
                }
            }
            C.ScrollBar.vertical:C.ScrollBar {}
        }
        Row {
            x:14; y:parent.height-54; spacing:6
            Action { text:atlas.selected.version?"Read version":"Open"; enabled:atlas.available; onClicked:atlas.openSelection() }
            Action {
                visible:!!atlas.selected.note
                text:"Mark version"; enabled:atlas.available
                onClicked:atlas.request({op:"mark",revision:atlas.revision,cruxId:atlas.currentId,
                    title:("Version "+(atlas.neighbors.filter(n=>n.group==="Growth").length+1))})
            }
        }
        Caption { anchors.centerIn:parent; visible:!!atlas.feedback; text:atlas.feedback }
    }
    C.Popup {
        id:version
        anchors.centerIn:parent; modal:true; focus:true; padding:20
        width:Math.min(560,parent.width-32);height:Math.min(500,parent.height-32)
        background:Rectangle {color:atlas.mood.panel;radius:24}
        contentItem:Column {
            spacing:12
            C.ScrollView {
                width:parent.width; height:parent.height-52
                C.TextArea {
                    text:atlas.versionText; color:atlas.mood.ink; wrapMode:TextEdit.Wrap
                    font.family:atlas.mood.family; font.pixelSize:17; readOnly:true
                    textFormat:TextEdit.PlainText; selectByMouse:true
                }
            }
            Action {text:"Close";onClicked:version.close()}
        }
    }
    Shortcut {sequence:"Escape";enabled:atlas.enabled && !version.visible; onActivated:query.text?query.clear():atlas.dismissed()}
}
