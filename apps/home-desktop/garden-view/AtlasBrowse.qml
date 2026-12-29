import QtQuick
import "Classic.js" as Classic
import Crux.Map 1.0
import QtQuick.Controls as C

// Use the same authorized neighborhood, ordering and paging as the rail.
// Only visible cells are instantiated, even on a large Home.
Rectangle {
    id: pane
    objectName: "atlasBrowsePanel"
    required property var host
    x: host.narrow ? 14 : host.gutter+8
    y: 66
    width: parent.width-x-14
    height: Math.max(0,(host.narrow ? host.sidePanel.y-10 : parent.height-14)-y)
    property bool orbitView:false
    property bool listView:false
    readonly property real unfold:motion.progress
    // Keep GridView's logical cells and scrolling exact while the visible
    // controls settle into their new shape on a single transition clock.
    property real compact:listView ? 1 : 0
    Behavior on compact {
        enabled: pane.visible && !pane.host.immediate
        NumberAnimation { duration:motion.enterSeconds*1000; easing.type:motion.enterCurve }
    }
    // Keep the silhouettes visible while cells cross. Bring back the
    // labels and surfaces after the shapes have separated.
    readonly property real captionReveal: Math.max(0,unfold*2-1)*Math.pow(2*compact-1,2)
    function layoutAsList(value) {
        if (spatial) orbitView=false
        const first=grid.indexAt(2,grid.contentY+2)
        listView=value
        grid.forceLayout()
        if (first>=0) grid.positionViewAtIndex(first,GridView.Beginning)
    }
    property int offset:0
    readonly property bool spatial:!host.finishColors.classic && orbitView && width>=350 && height>=230 && entries.length>0
    readonly property var entries:visible ? host.results.filter(item=>host.finding || item.group==="Contents") : []
    onEntriesChanged:offset=0
    color:spatial ? "transparent" : host.finishColors.classic ? Classic.paper : Qt.alpha(host.mood.panel,unfold*.76); radius: host.mood.radius; border.color: host.mood.rule; border.width:spatial?0:1
    visible: opacity>0; enabled: host.showBrowse && host.available
    opacity: motion.progress
    transform: Translate { y:motion.offset+pane.host.routeOffset }
    RouteMotion { id:motion; kind:RouteMotion.Pane; presented:pane.host.showBrowse; instant:pane.host.immediate }
    component Toggle:C.Button {
        height:38; horizontalPadding:14
        background:ControlFrost {
            bright:false; resting:true; mood:pane.host.finishColors
            keyboard:parent.visualFocus; hovered:parent.hovered; pressed:parent.down
        }
        contentItem:Text {
            font.family:pane.host.mood.family; font.pixelSize:15
            text:parent.text; color:parent.background.ink; verticalAlignment:Text.AlignVCenter
        }
    }
    Row {
        id:mode
        x:10; y:8; spacing:6
        visible:pane.width>=160 && pane.height>=140 && pane.entries.length>0
        Toggle {
            objectName:"atlasOrbitToggle"
            visible:!pane.host.finishColors.classic && pane.width>=350 && pane.height>=230
            text:pane.spatial?(pane.listView?"List":"Grid"):"Orbit"
            onClicked:{ pane.orbitView=!pane.orbitView; if(pane.spatial) ring.focusTool() }
            Keys.onDownPressed:if(pane.spatial) ring.focusTool(); else grid.forceActiveFocus()
        }
        Toggle {
            objectName:"atlasListToggle"
            visible:!pane.spatial
            text:pane.listView?"Grid":"List"
            onClicked:pane.layoutAsList(!pane.listView)
            Keys.onDownPressed:grid.forceActiveFocus(Qt.TabFocusReason)
        }
        Toggle { text:"Previous"; visible:pane.spatial && pane.offset>0; onClicked:pane.offset-=5 }
        Toggle { text:"Next"; visible:pane.spatial && pane.offset+5<pane.entries.length; onClicked:pane.offset+=5 }
    }
    AtlasOrbit {
        id:ring; objectName:"atlasOrbit"
        anchors.fill:parent; anchors.topMargin:46
        visible:pane.spatial
        finish:pane.host.finishColors
        seconds:pane.host.homeScene?.fieldTime ?? pane.host.seconds
        choices:!visible ? [] : pane.entries.slice(pane.offset,pane.offset+5).map((entry,index)=>{
            const row=pane.host.rows[entry.index]
            return {label:entry.title,key:index,kind:row?.role || row?.builder || (row?.garden?"folder":"file"),entry}
        })
        onUp:mode.children[0].forceActiveFocus(Qt.TabFocusReason)
        onOpened:index=>pane.host.selectResult(choices[index].entry)
    }
    GridView {
        id: grid
        visible:!pane.spatial
        anchors.fill:parent; anchors.margins:12; anchors.topMargin:mode.visible?50:12
        clip:pane.unfold===1
        readonly property real columnWidth:width/Math.max(1,Math.floor(width/154))
        cellWidth:pane.listView ? width : columnWidth
        cellHeight:pane.listView?58:112
        model:pane.spatial?[]:pane.entries
        onModelChanged:positionViewAtBeginning()
        C.ScrollBar.vertical: C.ScrollBar {}
        Keys.onReturnPressed: if(currentItem) currentItem.click()
        Keys.onSelectPressed: if(currentItem) currentItem.click()
        delegate:C.Button {
            id: tile
            required property var modelData
            readonly property var node:pane.host.rows[modelData.index]
            text:modelData.title
            width:grid.columnWidth+(grid.width-grid.columnWidth)*pane.compact-6
            height:106-54*pane.compact
            onClicked:pane.host.selectResult(modelData)
            background:ControlFrost {
                opacity:pane.captionReveal
                bright:false; mood:pane.host.finishColors; resting:true
                keyboard:tile.visualFocus || (grid.activeFocus && tile.GridView.isCurrentItem)
                hovered:tile.hovered; pressed:tile.down
            }
            // A visible delegate travels from its actual graph point.
            // Nodes outside the loaded projection simply fade into place.
            readonly property var point:pane.unfold<1 && modelData.index>=0 &&
                (!modelData.id || modelData.id===node?.id) ? pane.host.screenPoints[modelData.index] : null
            property bool laidOut:false
            Component.onCompleted:Qt.callLater(()=>{laidOut=true})
            property real toX:x
            property real toY:y
            Behavior on toX { enabled:tile.laidOut && !pane.host.immediate; NumberAnimation { duration:motion.enterSeconds*1000; easing.type:Easing.OutCubic } }
            Behavior on toY { enabled:tile.laidOut && !pane.host.immediate; NumberAnimation { duration:motion.enterSeconds*1000; easing.type:Easing.OutCubic } }
            transform:Translate {
                x:tile.toX-tile.x+(tile.point?(1-pane.unfold)*(tile.point.x-pane.x-grid.x-tile.toX-tile.leftPadding-glyph.x-glyph.width/2):0)
                y:tile.toY-tile.y+(tile.point?(1-pane.unfold)*(tile.point.y-pane.y-grid.y-tile.toY+grid.contentY-tile.topPadding-glyph.y-glyph.height/2):0)
            }
            contentItem:Item {
                AtlasSculpture {
                    id:glyph
                    visible:!pane.host.finishColors.classic
                    width:64-24*pane.compact; height:width
                    x:10*pane.compact+(parent.width-width)/2*(1-pane.compact)
                    y:(parent.height-height)/2*pane.compact
                    readonly property string kind:tile.node?.role || tile.node?.builder || (tile.node?.garden?"folder":"file")
                    function refresh() {
                        const inks=pane.host.tones
                        pose(kind,-12,.5,[inks[1],inks[0],inks[2],inks[3],inks[4]])
                    }
                    Component.onCompleted:refresh()
                    onKindChanged:refresh()
                    Connections { target:pane.host; function onTonesChanged() { glyph.refresh() } }
                }
                Image {
                    visible:!glyph.visible && !!pane.host.finishColors.classic
                    width:32; height:32
                    x:glyph.x+(glyph.width-width)/2; y:glyph.y+(glyph.height-height)/2
                    source:visible ? Classic.icon(glyph.kind) : ""
                    smooth:false
                }
                Text {
                    opacity:pane.captionReveal
                    text:tile.text
                    x:64*pane.compact+(parent.width-width)/2*(1-pane.compact)
                    y:glyph.height*(1-pane.compact)
                    width:Math.max(0,Math.min(implicitWidth,parent.width-64*pane.compact))
                    height:parent.height-y
                    verticalAlignment:Text.AlignVCenter
                    color:tile.background.ink; font.family:pane.host.mood.family; font.pixelSize:16
                    textFormat:Text.PlainText; elide:Text.ElideRight
                }
            }
        }
    }
    Text {
        anchors.centerIn:parent
        visible:!pane.spatial && grid.count===0 && pane.enabled
        text:pane.host.finding ? "No matches" : "No items yet"
        color:pane.host.mood.secondary; font.family:pane.host.mood.family; font.pixelSize:16
    }
}
