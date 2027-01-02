import QtQuick
import "Classic.js" as Classic
import Crux.Map 1.0
import QtQuick.Controls as C
import "Map.js" as Graph
import "Library.js" as Library
import "Palettes.js" as Palette

Rectangle {
    id: win
    property bool navigator: false
    property var branchPage:null
    property var branchVisit:null
    property var branchStep:null
    objectName: navigator ? "homeMap" : "homeFiles"
    readonly property string currentId: rows[current]?.id || ""
    property var homeScene: null
    property var fileInspector: null
    readonly property bool embedded: !!homeScene
    property real routeProgress: 1
    readonly property real routeOffset: (1-routeProgress)*Palette.daylight.lift
    readonly property bool immediate: systemStill || fixedClock
    component PaneMotion: RouteMotion { kind: RouteMotion.Pane; instant: win.immediate }
    // A view is local to this pane. Only navigation changes the address.
    enum View { Meta, Browse, FlatGraph, SpatialGraph, Orbit }
    property int presentation: GardenView.SpatialGraph
    readonly property bool showPreview: navigator && presentation===GardenView.Meta
    readonly property bool showBrowse: navigator && presentation===GardenView.Browse
    readonly property bool showOrbit: navigator && presentation===GardenView.Orbit
    readonly property bool showingContents: showBrowse || showOrbit
    PaneMotion { id: graphMotion; presented: win.layoutMode!==0 && !win.showPreview && !win.showingContents }
    PaneMotion { id: browserMotion; presented: win.layoutMode!==2 }
    PaneMotion { id: sideMotion; presented: win.reversed }
    readonly property real graphReveal: graphMotion.progress
    readonly property real paneReveal: browserMotion.progress
    readonly property real paneSide: sideMotion.progress
    function goBack() { files.back() }
    function showInFolder(id,origin,libraryRoot=false) { return files.showInFolder(id,origin,libraryRoot) }
    function leaveFolder() { files.folderVisit=null; files.pendingReveal="" }
    function shelfOrigin() { return files.atlasReturn || files.shelfPosition() }
    function resumeFiles(entry) {
        if (!entry || entry.id!==currentId || entry.filter!==files.filterKey || files.offline) return false
        files.atlasReturn=entry
        return true
    }
    function checkShortcut() {
        if (files.busy || files.importing) return "waiting"
        if (files.gyroLimit==="off") return !files.searching && files.notice.includes("off") ? "ok" : "Gyro Off"
        return files.searching && files.items[0]===29 ? "ok" : "Find from Gyro failed"
    }
    signal dismissed()
    signal revealRequested(string identity, bool garden)
    function openMigration() { files.openMigration() }
    function openGogBackup() { files.openGogBackup() }
    function openCollection(app) { files.openCollection(app) }
    function revealInGarden() { files.revealInGarden() }
    function openDestination(id) { files.openDestination(id) }
    function openRequest(text) { files.openRequest(text) }
    function startGuideNote() { files.guideRequested=true; Qt.callLater(files.offerGuideNote) }
    function endGuideNote() { files.guideRequested=false; files.guideWriting=false }
    readonly property var sw: Palette.swatches[1]
    // Reuse Home's blended light and weather. The isolated viewer starts at Night.
    readonly property var finishColors: embedded ? homeScene.finishColors :
        Palette.surfaces(Palette.solar(Palette.lightHours[5]),0,0,0)
    readonly property var mood: ({
        ink:finishColors.nightSelectedInk, secondary:finishColors.nightAccent,
        panel:finishColors.panel, well:finishColors.inset,
        hover:finishColors.controlNightHover, selected:finishColors.nightSelection,
        focus:finishColors.nightAccent, link:"#fae3ad",
        rule:embedded ? homeScene.rule : Qt.alpha(finishColors.nightSelectedInk,.22),
        radius:finishColors.classic ? 0 : finishColors.art ? homeScene.sky.sheetRadius : Palette.daylight.sheetRadius,
        graph: {
            selected:1, child:.94, context:.39,
            branch:.84, thread:.32, reference:.44,
            veil:.27, depthFloor:.78, focusScale:1.3, seconds:Palette.daylight.chatSeconds
        },
        colors:[sw[5],"#68dccc","#b5a0fc","#ffab89","#87c5ff","#e5c573"],
        family:outfitFamily, type:Palette.daylight, speed:.145, fade:220
    })
    // Use one continuous forest across split panes. The second pane needs
    // only its transparent graph, controls and preview.
    property Item backdropParent:null
    property bool paintsBackdrop:true
    property vector2d orbitAmount:Qt.vector2d(0,0)
    color:backdropParent ? "transparent" : sw[1]
    property bool displayClock: false
    property bool paused: systemStill
    property bool clockPaused: false
    property real seconds: 0
    property var rows: JSON.parse(JSON.stringify(gardenSample))
    property var opened: ({0:true,1:true,6:true})
    property int current: 0
    readonly property bool previewing:!!rows[current].type
    property bool expanded:false
    readonly property bool modalVisible: reader.visible || files.dialogVisible || help.visible
    function showCrux(value) {
        if (value && !previewing) return
        expanded=value
        if (value) { if (fileMode) files.preview(current); reader.open() }
        else {
            reader.close()
            if (fileMode) {
                files.clearReader()
                files.focusOriginal()
            } else treeFocus.forceActiveFocus()
        }
    }
    property int hot: -1
    property int moving: -1
    property int target: -1
    property var undoStack: []
    property var journal: [0]
    property int cursor: 0
    readonly property bool compactView:fileMode && width<910
    property bool mapOnly:false
    // Atlas owns navigation. Embedded file actions only need the organizer.
    property int wanted: embedded && !navigator ? 0 : 1
    property int layoutMode:navigator?2:compactView?(mapOnly?2:0):wanted
    property real fileWidth:0
    readonly property bool editing:fileMode && files.editing
    property bool reversed: false
    property real preferred: 315
    property bool links: true
    readonly property var route: Graph.path(rows,current)
    readonly property var tree: navigator ? {list:[],matches:[]} : Graph.tree(rows,opened,search.text)
    // A newly arrived page and its edges must become visible together.
    readonly property var topology: {
        const model=rows, edges=Graph.edges(model), limit=compactView?36:80
        const cluster=GraphicsInfo.api===GraphicsInfo.Software ? null :
            Graph.topology(model,edges,model[0]?.topic?0:branchPage?12:limit)
        return {model,edges,cluster,limit}
    }
    readonly property var cluster: topology.cluster
    readonly property var nearbyMap: topology.cluster ||
        Graph.neighborhood(topology.model,topology.edges,
            topology.model.length<=topology.limit?0:current,topology.limit)
    readonly property var edges: nearbyMap.edges
    readonly property var mapIds: nearbyMap.ids
    readonly property var relations: edges.filter(e=>e.link && (e.from===current || e.to===current))
    // A view owns two independent, transient layouts. A drag is never a
    // placement command. The service remains the sole owner of the model.
    property int dimensions: 3
    readonly property bool flat: dimensions===2
    property var space: null
    property var plane: null
    readonly property var layout: flat ? plane : space
    property int grabbed: -1
    property bool orbit: false
    property real yaw: 0
    property real pitch: 0
    property real turnX: 0
    property real turnY: 0
    property Item sidePanel: fileMode ? files.sidePanel : side
    property bool overview: false
    property var pivot: null
    property real unit: 1
    property bool oriented:false
    property bool movingView: false
    property var cameraAim:null
    property bool dirty: true
    property var bounds: null
    readonly property string geometry: JSON.stringify([
        mapIds.map(i=>[i,rows[i]?.id]), edges.map(e=>[e.from,e.to,e.link])
    ])
    property string built: ""
    GraphWarmup { id: warmup }
    function updateGeometry() {
        if (built===geometry && layout) return
        if (built!==geometry) {
            releaseNode()
            built=geometry
            plane=space=null
        }
        const seed=flat && space ? Graph.project(space,yaw,pitch) : null
        const next=cluster ? Graph.clustered(cluster,dimensions,seed,warmup) :
                           Graph.simulation(mapIds,edges,dimensions,seed)
        // Start beyond the tightly packed initial spiral. Let the rest
        // converge in real time, except in fixed captures and reduced motion.
        const warm=cluster ? 0 : immediate || paused ? 120 : 55
        if (warm) Graph.settle(next,warm,warmup)
        if (!flat && !oriented && mapIds.length>1) {
            const start=Graph.opening(next.core || next,(width-gutter)/Math.max(1,height-150))
            yaw=start.yaw
            pitch=start.pitch
            oriented=true
        }
        if (flat) plane=next
        else space=next
        bounds=null
        dirty=true
    }
    function switchView(d) {
        presentation=d
        if (showPreview || showingContents) { releaseNode(); hot=-1; return }
        if (dimensions===d || (d!==2 && d!==3)) return
        const wasOverview=overview
        stopOrbit()
        releaseNode()
        dimensions=d
        updateGeometry()
        if (wasOverview) fitAll()
        else resetCamera()
    }
    function stopOrbit() {
        orbit=false
        turnX=turnY=0
    }
    function zoomAt(factor,x,y) {
        if (!isFinite(factor) || factor<=0) return
        const next=Math.max(.3,Math.min(cluster ? 24 : 8,zoom*factor))
        if (next===zoom) return
        const ratio=next/zoom
        // A pinch has a physical anchor. The remote and keyboard have
        // none, so bring the selected Crux into the center of the viewport.
        const focus=navigator && !flat && x===undefined ? screenPoints[current] : null
        if (focus && grabbed<0) {
            const anchor=movingView && cameraAim ? cameraAim : focus
            moveCamera(centerX-ratio*anchor.x,centerY-ratio*anchor.y,ratio)
            movingView=true
            cameraAim=Qt.point(centerX,centerY)
        } else moveCamera((1-ratio)*(x??centerX),(1-ratio)*(y??centerY),ratio)
    }
    function turnCamera(dx,dy) {
        if (flat || grabbed>=0) return
        stopOrbit()
        yaw+=dx*.006
        pitch=Math.max(-1.5,Math.min(1.5,pitch-dy*.006))
    }
    function moveCamera(dx,dy,ratio=1) {
        if (grabbed>=0 || (!dx && !dy && ratio===1)) return
        stopOrbit()
        panX=dx+(centerX+panX)*ratio-centerX
        panY=dy+(centerY+panY)*ratio-centerY
        zoom*=ratio
        dirty=true
    }
    readonly property real defaultZoom:current===0?1:(navigator && !flat ? 1.48 : rows[current]?.garden?1.22:1.15)
    function resetCamera() {
        stopOrbit()
        overview=false
        panX=panY=0
        zoom=defaultZoom
        cameraAim=null
        bounds=null
        movingView=true
        dirty=true
    }
    function fitAll() {
        resetCamera()
        zoom=1
        overview=true
    }
    function dragNode(i,dx,dy) {
        if (!layout || !layout.points[i] || !screenPoints[i]) return
        stopOrbit()
        grabbed=i
        hot=i
        Graph.pullNode(layout,i,dx,dy,yaw,pitch,unit*screenPoints[i].k)
        dirty=true
    }
    function releaseNode() {
        if (layout) layout.held=-1
        if (grabbed<0) return
        grabbed=-1
        hot=-1
        dirty=true
        movingView=true
    }
    property real zoom: 1
    property real panX: 0
    property real panY: 0
    property var screenPoints: []
    readonly property real split: paneReveal
    readonly property real paneWidth:fileMode?Math.min(width*.55,Math.max(370,fileWidth || width*.39)):Math.min(preferred,width*.41)
    readonly property real gutter: navigator ? (width>=800 ? Math.min(360,width*.35) : 0) : fileMode && compactView?0:split*(paneWidth+26)
    readonly property real centerX: width/2+(1-2*paneSide)*gutter/2
    readonly property real centerY: (navigator && width<800 ? height*.35 : height*.475)-(previewing && (!fileMode || layoutMode===2)?66:0)
    readonly property real fit: navigator ? Math.min((width-gutter)/650,(height-(width<800?220:80))/580) : Math.min((width-gutter)/850,(height-120)/715)
    // Light the graph, connectors and folder dyes with the same diffuse sky
    // as the forest. Keep the text on the contrast-protected ink tokens.
    readonly property var tones: mood.colors.map(value=>{
        const c=Palette.iconColor(value,finishColors.silver), light=finishColors.light
        const y=.2126*c.r+.7152*c.g+.0722*c.b
        return Qt.rgba(c.r*(1-light.w)+light.x*y,c.g*(1-light.w)+light.y*y,
                       c.b*(1-light.w)+light.z*y,c.a)
    })
    function tone(i) {
        if (!i || !rows[i]) return tones[0]
        const root=Graph.path(rows,i)[1]
        return tones[1+(root-1)%5]
    }
    // The parent field represents placement. A cross-link or a breadcrumb
    // never makes its destination a child. Null means no active query.
    property var searchMatches: fileMode ? files.searchMatches :
        search.text.trim() ? tree.matches : null
    function directChild(i) { return rows[i]?.parent===current }
    function illuminated(i) {
        return i===current || i===hot ||
            (searchMatches!==null ? searchMatches.includes(i) : directChild(i))
    }
    component LightChange: NumberAnimation {
        duration: win.immediate ? 0 : win.mood.graph.seconds*1000
        easing.type: Easing.InOutSine
    }
    function choose(i, remember=true) {
        if (i<0 || i>=rows.length || Library.hidden(rows,i)) return
        if (remember && branchVisit && (navigator || branchPage || rows[0]?.topic)) { branchVisit(rows[i].id); return }
        if (remember && current!==i) {
            journal=journal.slice(0,cursor+1).concat(i)
            ++cursor
        }
        current=i
        search.text=""
        if (navigator) { resetCamera(); return }
        const next=Object.assign({},opened)
        for (const n of route) next[n]=true
        opened=next
        resetCamera()
        if (fileMode && !navigator) files.selected()
        else { treeFocus.forceActiveFocus(); Qt.callLater(reveal) }
    }
    function reveal() {
        const at=tree.list.findIndex(x=>x.id===current)
        if (at>=0) browser.positionViewAtIndex(at,ListView.Contain)
    }
    function step(direction) {
        if (branchStep) { branchStep(direction); return }
        if (fileMode && !navigator && embedded && files.offline) {
            if (direction<0) files.back()
            return
        }
        if (expanded) { showCrux(false); return }
        if (fileMode && !navigator && direction<0 && files.folderVisit) { files.back(); return }
        if (fileMode && !navigator && files.page) { files.stepPage(direction); return }
        if (cursor+direction<0 || cursor+direction>=journal.length) return
        let at=cursor+direction
        while(at>=0 && at<journal.length && Library.hidden(rows,journal[at])) at+=direction
        if(at>=0 && at<journal.length){cursor=at; choose(journal[cursor],false)}
    }
    function toggle(i) {
        if (!rows[i].garden) return
        const next=Object.assign({},opened)
        next[i]=!next[i]
        opened=next
    }
    function move(i, dst) {
        if (!Graph.canMove(rows,i,dst)) return false
        undoStack=undoStack.concat([{id:i,parent:rows[i].parent}])
        relocate(i,dst)
        return true
    }
    function relocate(i,dst) {
        const next=rows.slice()
        next[i]=Object.assign({},rows[i],{parent:dst})
        rows=next
        choose(i)
    }
    function undo() {
        if (fileMode && !fixedClock) { files.undo(); return }
        if (!undoStack.length) return
        const change=undoStack[undoStack.length-1]
        undoStack=undoStack.slice(0,-1)
        relocate(change.id,change.parent)
    }
    onLinksChanged:{ bounds=null; movingView=true; dirty=true }
    onYawChanged:dirty=true
    onPitchChanged:dirty=true
    onCenterXChanged:dirty=true
    onCenterYChanged:dirty=true
    onFitChanged:dirty=true
    onWidthChanged:dirty=true
    onHeightChanged:dirty=true
    function tick(delta) {
        if (!paused) seconds+=delta
        if ((fileMode || navigator) && graphReveal===0) return
        if (!mapIds.includes(current)) return
        updateGeometry()
        if (!flat && !paused && !expanded) {
            if (orbit) yaw+=delta*.13
            else if (Math.abs(turnX)+Math.abs(turnY)>.01) {
                const decay=Math.exp(-delta*9)
                yaw+=turnX*(1-decay)/9
                pitch=Math.max(-1.5,Math.min(1.5,pitch+turnY*(1-decay)/9))
                turnX*=decay; turnY*=decay
            }
        }
        if (!paused && Graph.advance(layout,delta)) dirty=true
        if (!dirty && !movingView && delta>0) return
        dirty=false
        const projected=Graph.project(layout,yaw,pitch)
        projected.length=rows.length
        const roomX=Math.max(110,width-gutter-122)
        const roomY=Math.max(100,2*Math.min(centerY-86,
            height-centerY-(navigator ? (width<800 ? Math.min(270,height*.44)+40 : 60) : 115)))
        if (!bounds) {
            const all=Graph.frame(projected,mapIds)
            pivot=overview || current===0 || flat ? null : {
                large:!!cluster, nodes:[Object.assign({},layout.points[current])],
                origin:Qt.point(projected[current].x,projected[current].y)
            }
            if (rows[0]?.topic) {
                // Keep the tag centered even when there is a single match.
                const hub=projected[0]
                bounds={x:hub.x,y:hub.y,w:all.w+2*Math.abs(all.x-hub.x),
                        h:all.h+2*Math.abs(all.y-hub.y)}
            } else if (overview || current===0) bounds=all
            else {
                // On selection, fit this branch, its way back and any
                // visible Grafts. Freeze the frame until the next action.
                const parent=rows[current].parent
                const includeParent=!cluster || !cluster.children[current]?.length
                const ids=mapIds.filter(i=>directChild(i) || i===current || (includeParent && i===parent))
                if (links) for (const e of relations) ids.push(e.from===current ? e.to : e.from)
                const local=Graph.frame(projected,ids)
                const weight=navigator && !flat ? .25 : .75
                const x=weight*local.x+(1-weight)*projected[current].x
                const y=weight*local.y+(1-weight)*projected[current].y
                // Limit the approach on a leaf and leave room for labels.
                bounds={x,y, w:Math.max(all.w*(cluster ? .075 : .64),defaultZoom*(local.w+2*Math.abs(local.x-x))),
                             h:Math.max(all.h*(cluster ? .075 : .64),defaultZoom*(local.h+2*Math.abs(local.y-y)))}
            }
        }
        unit=zoom*Math.min(6*Math.max(.55,fit),roomX/Math.max(1,bounds.w),roomY/Math.max(1,bounds.h))
        // Orbit around the focused location, never around a distant root.
        // Capture the pivot, so pulling the selection cannot pull the camera.
        const aim=pivot ? Graph.project(pivot,yaw,pitch)[current] : null
        const framingX=unit*((aim ? pivot.origin.x-aim.x : 0)-bounds.x)
        const framingY=unit*((aim ? pivot.origin.y-aim.y : 0)-bounds.y)
        const blend=movingView && !immediate && delta>0 && grabbed<0 ?
            1-Math.exp(-delta/mood.speed) : 1
        const last=screenPoints, factor=unit, cx=centerX+panX+framingX, cy=centerY+panY+framingY
        const goal=projected[current]
        if (goal && movingView) cameraAim=Qt.point(goal.x*factor+cx,goal.y*factor+cy)
        let moving=false
        for (const i of mapIds) {
            const p=projected[i]
            p.x=p.x*factor+cx
            p.y=p.y*factor+cy
            if (blend===1) continue
            const from=last[i] || last[rows[i].parent]
            if (!from) continue
            if (Math.abs(p.x-from.x)+Math.abs(p.y-from.y)>.25 || Math.abs(p.z-from.z)>.25) {
                moving=true
                for (const k of ["x","y","k","z"]) p[k]=from[k]+(p[k]-from[k])*blend
            }
        }
        movingView=moving
        screenPoints=projected
    }
    Component.onCompleted: {
        updateGeometry()
        if (fileMode && !navigator) files.restore()
        tick(0)
    }
    // Exercised only by --files-check with a disposable owner and fixture.
    property int checkStep:0
    function checkFiles() {
        if (files.busy || files.importing) return "waiting"
        if (files.offline || !files.revision) return "No service"
        switch (checkStep++) {
        case 0: files.apply("create",1,{title:"Test",description:"Seed"},-1); break
        case 1:
            if (current!==27 || rows[27].description!=="Seed") return "create "+files.notice
            files.apply("edit",27,"Opened",27); break
        case 2:
            if (rows[27].description!=="Opened") return "edit "+files.notice
            files.apply("grow",27,true,27); break
        case 3:
            if (!rows[27].garden) return "grow "+files.notice
            files.apply("move",7,27,27); break
        case 4:
            if (rows[7].parent!==27) return "move "+files.notice
            files.layout("Gallery"); break
        case 5:
            if (files.mode!=="Gallery") return "layout "+files.notice
            files.apply("duplicate",7,27,-1); break
        case 6:
            if (current!==28 || rows[28].parent!==27) return "copy "+files.notice
            files.apply("trash",28,null,-1); break
        case 7:
            if (!rows[28].trashed || current!==27) return "trash "+files.notice
            files.undo(); break
        case 8:
            if (rows[28].trashed) return "undo "+files.notice
            files.apply("inspect",27,{urls:[checkSource],folder:false}); break
        case 9:
            if (!files.job || files.job.count!==1) return "inspect "+files.notice
            files.apply("migrate",27,null)
            files.pauseMigration()
            if (!files.pausing) return "pause request"
            break
        case 10:
            if (!files.job?.started || files.job.completed!==0 || files.pausing || rows.length!==29)
                return "pause "+files.notice
            files.apply("migrate",27,null); break
        case 11:
            if (files.job || rows.length!==30 || rows[29].parent!==27 || rows[29].size!==7)
                return "migrate "+files.notice
            files.visit(29); showCrux(true); break
        case 12:
            if (files.previewText!=="fixture") return "preview "+files.notice
            showCrux(false)
            files.visit(27)
            files.toggle(7)
            files.toggle(28,true)
            if (files.selection.length!==2) return "range"
            files.runBatch("trash",27); break
        case 13:
            if (!rows[7].trashed || !rows[28].trashed || rows[29].trashed) return "group "+files.notice
            files.undo(); break
        case 14:
            if (rows[7].trashed || rows[28].trashed || !files.canRedo) return "group undo"
            files.apply("redo",27,null,-1); break
        case 15:
            if (!rows[7].trashed || !rows[28].trashed || files.canRedo) return "group redo"
            files.undo(); break
        case 16:
            files.openRequest("find fixture"); break
        case 17:
            if (checkShortcut()!=="ok") return "find "+files.notice
            files.selected()
            files.openRequest("create note Confirm me"); break
        case 18:
            if (rows.length!==30) return "unconfirmed write"
            if (files.gyroLimit!=="drafts") {
                if (files.draftToken || !files.notice) return "draft permission"
                files.visit(0)
                return "ok"
            }
            if (!files.hasDraft("Confirm me") || !files.draftToken) return "draft "+files.notice
            files.closeDraft(); break
        case 19:
            if (files.draftToken || rows.length!==30) return "discard"
            files.openRequest("create garden Studio"); break
        case 20:
            if (!files.hasDraft("Studio") || !files.draftToken) return "garden draft"
            files.save(); break
        case 21:
            if (rows.length!==31 || rows[30].parent!==0 || rows[30].title!=="Studio" || !rows[30].garden)
                return "confirm "+files.notice
            files.visit(0)
            return "ok"
        }
        return "waiting"
    }
    function fileFrame(i,still) {
        if(i===120) files.visit(1)
        if(i===240) files.layout("List")
        if(i===360) files.visit(2)
        if(i===480) files.apply("grow",2,true,2)
        if(i===600) files.apply("move",7,2,2)
        if(i===720) files.layout("Gallery")
        if(i===840) files.visit(0)
        tick(still?0:1/60)
        return i!==600 || (rows[2].garden && rows[7].parent===2 && rows[2].type==="Film")
    }
    function exercise() {
        choose(2)
        showCrux(true)
        const detail=[reader.visible,rows[current].title]
        showCrux(false)
        detail.push(reader.visible,current)
        const film = relations.map(e=>rows[e.to].title)
        choose(relations[0].to)
        const music = route.map(i=>rows[i].title)
        step(-1)
        const back = rows[current].title
        const cycle = move(6,10)
        move(2,11)
        const moved = rows[rows[2].parent].title
        undo()
        const restored = rows[rows[2].parent].title
        search.text="estuary"
        const found = tree.list.map(e=>rows[e.id].title)
        search.clear()
        choose(0)
        journal=[0]; cursor=0; opened={0:true,1:true,6:true}
        tick(0)
        return JSON.stringify({"preview":detail,"links":film,"path":music,"back":back,"move":[cycle,moved,restored],"search":found})
    }
    function tourFrame(i,still) {
        if (orbitCapture) {
            if (i===0) layoutMode=2
            yaw=2*Math.PI*i/900
            tick(0)
            if (!paused) seconds+=1/60
            return current===0
        }
        const jump=i>0 && i%120===0
        if (i===120) choose(2)
        if (i===240) showCrux(true)
        if (i===360) { showCrux(false); choose(7) }
        if (i===450) step(-1)
        if (i===480) { choose(0); layoutMode=2 }
        if (i>=480 && i<=720) {
            const t=(i-480)/240
            yaw=.83*Math.sin(Math.PI*t)**2
            pitch=.36*Math.sin(t*2*Math.PI)
        }
        if (i===720) { layoutMode=1; reversed=true; choose(11) }
        if (i===840) { reversed=false; choose(0) }
        tick(still && jump?0:1/60)
        return route[route.length-1]===current && screenPoints.length===rows.length &&
            (i!==120 || (relations.length===2 && tree.list.some(r=>r.id===2))) &&
            (i!==240 || (expanded && current===2)) &&
            (i!==360 || (current===7 && relations[0].from===2)) && (i!==840 || current===0)
    }

    // Same forest and lighting palette as Home. The camera moves in
    // graph space while the understory stays quiet behind it.
    readonly property var rootPoint: screenPoints[0] || ({x:centerX,y:centerY})
    readonly property vector2d origin: Qt.vector2d(.5+(rootPoint.x/width-.5)*graphReveal,
                                                  .46+(rootPoint.y/height-.46)*graphReveal)
    component Forest: Garden {
        anchors.fill: parent
        framing: 0
        dawn: win.embedded ? win.homeScene.dawn : 0
        morning: win.embedded ? win.homeScene.smooth(.5-win.homeScene.sunlight.bearing) : 0
        bearing: win.embedded ? win.homeScene.sunlight.bearing : 0
        midnight: win.embedded ? win.homeScene.sunlight.blue : 0
        silver: win.finishColors.silver || 0
        snowfall: win.embedded ? win.homeScene.snowfall : 0
        squall: win.embedded ? win.homeScene.squall : 0
        windLeft: win.embedded ? win.homeScene.windLeft : Qt.vector4d(0,0,0,0)
        windRight: win.embedded ? win.homeScene.windRight : Qt.vector4d(0,0,0,0)
        clockTime: win.embedded ? win.homeScene.cycle : win.seconds
        travel: 0
        bloom: win.embedded ? win.homeScene.flowering : 0
        weather: win.embedded ? win.homeScene.weather : Qt.vector4d(0,0,0,0)
        lamp: Qt.vector4d(win.origin.x,win.origin.y,.86,1)
        resolution: Qt.vector2d(backdrop.textureSize.width,backdrop.textureSize.height)
    }
    Item {
        parent:win.backdropParent || win
        // Atlas shares the forest behind transparent panes. Files owns an
        // opaque fallback Rectangle, so paint over it before the controls.
        z:win.backdropParent ? -1 : 0
        anchors.fill:parent; visible:win.paintsBackdrop && !win.finishColors.classic && !win.finishColors.art
        Forest { id:deep; rear:1 }
        ShaderEffectSource {
            id: distant
            visible:false; sourceItem:deep; hideSource:true; smooth:true
            textureSize: Qt.size(Math.round(backdrop.textureSize.width/4), Math.round(backdrop.textureSize.height/4))
        }
        Forest { id: understory; objectName: "gardenForest"; farField:distant }
        ShaderEffectSource {
            id: backdrop
            anchors.fill:parent; sourceItem:understory; hideSource:true; smooth:true
            visible: false
            readonly property int pixels: Math.max(1,Math.round(Math.min(win.embedded && win.homeScene.softerForest ? Math.min(640,maxGardenWidth) : maxGardenWidth,width*Screen.devicePixelRatio)))
            textureSize: Qt.size(pixels,Math.max(1,Math.round(pixels*height/Math.max(1,width))))
        }
        // Home applies the weather grade in Gyro's final composite. Graph routes
        // have no Gyro. Grade only the forest here, leaving preview textures raw.
        ForestAtmosphere {
            objectName: "gardenAtmosphere"
            anchors.fill: parent
            panorama: backdrop
            weatherLight: win.finishColors.light
            monochrome: win.embedded ? win.homeScene.sunlight.midnight : 0
            orbitAmount: win.orbitAmount
        }
        Rectangle {
            anchors.fill:parent
            color:win.mood.well
            opacity:win.mood.graph.veil*win.graphReveal
        }
    }
    Rectangle {
        anchors.fill:parent; parent:win.backdropParent || win
        z:win.backdropParent ? -1 : 0
        visible:win.paintsBackdrop && !!win.finishColors.classic
        color:Classic.desktop
    }
    MoodArt {
        anchors.fill:parent; parent:win.backdropParent || win
        z:win.backdropParent ? -1 : 0
        art:win.paintsBackdrop ? win.finishColors.art || null : null
    }
    component Label: Text {
        color:win.mood.ink; font.family:win.mood.family; font.pixelSize:16
        textFormat:Text.PlainText
        verticalAlignment:Text.AlignVCenter
    }
    component Panel: Rectangle { radius:win.mood.radius; color:win.mood.panel; border.color:win.mood.rule }
    component Chip: C.Button {
        id:btn
        property bool chosen:false
        property bool plain:false
        property string hint:""
        height:40
        implicitWidth:Math.max(40,caption.implicitWidth+28)
        Accessible.name:hint || text
        C.ToolTip.visible:hovered && hint.length>0
        C.ToolTip.text:hint
        C.ToolTip.delay:700
        contentItem:Label {
            id:caption; horizontalAlignment:Text.AlignHCenter; text:btn.text
            color:btn.enabled?btn.background.ink:win.mood.secondary
        }
        background: ControlFrost {
            mood:win.finishColors
            bright:false; chosen:btn.chosen; hovered:btn.hovered; pressed:btn.down
            keyboard:btn.visualFocus; resting:!btn.plain
        }
    }
    Item {
        id: mapArea
        anchors.fill: parent
        visible: opacity>0
        enabled: graphMotion.presented
        opacity: win.showingContents ? win.graphReveal*win.graphReveal : win.graphReveal
        transform: Translate { y: win.routeOffset+graphMotion.offset }
        function overPanel(x,y) {
            const panel=win.sidePanel
            return panel && panel.visible && panel.contains(panel.mapFromItem(mapArea,x,y))
        }
        readonly property var pageIds: win.branchPage ? new Set(win.branchPage.ids) : null
        readonly property var detail: win.cluster ?
            Graph.detailIds(win.cluster,win.current,win.searchMatches ||
                (pageIds ? win.cluster.children[win.current]?.filter(i=>pageIds.has(win.rows[i].id)) : null),
                win.branchPage ? 12 : win.compactView?16:32) : win.mapIds
        readonly property var threads: win.cluster ? win.edges.filter(e=>
            (e.from===win.current || e.to===win.current) && detail.includes(e.from) && detail.includes(e.to)) : win.edges
        // All distant items share a drawing surface. Only nearby names, pearl
        // shaders and interactive controls need individual scene objects.
        PearlField {
            id:field
            anchors.fill:parent
            visible:!!win.cluster
            function refresh() {
                const graph=win.cluster, pts=win.screenPoints, rows=win.rows
                if (!graph || pts.length!==rows.length) return
                const matches=win.searchMatches ? new Set(win.searchMatches) : null
                const scale=Math.sqrt(win.zoom), data=[], children=graph.children
                for (let i=0;i<pts.length;i++) {
                    const p=pts[i]
                    if (!p) { data.push(0,0,0,-1,0,0); continue }
                    const level=matches?.has(i) ? 2 : children[i].length || rows[i].folded ? 1 : 0
                    const radius=(level===0 ? 2.2 : 4)*Math.max(.75,Math.min(1.6,p.k*scale))
                    data.push(p.x,p.y,radius,rows[i].parent,level,rows[i].folded || 0)
                }
                const ink=win.tones[1], light=win.tones[0], style=win.mood.graph
                draw(data,Qt.alpha(ink,style.veil),Qt.alpha(ink,style.context),
                     Qt.alpha(light,style.child),Qt.alpha(light,style.selected))
            }
            Connections {
                target:win
                function onScreenPointsChanged() {
                    field.refresh()
                    Qt.callLater(mapArea.placeLabels)
                }
                function onHotChanged() { Qt.callLater(mapArea.placeLabels) }
                function onCurrentChanged() { Qt.callLater(mapArea.placeLabels) }
                function onTonesChanged() { field.refresh() }
                function onSearchMatchesChanged() { field.refresh() }
            }
        }
        PinchHandler {
            id:pinch
            target:null
            onScaleChanged:delta=>{
                const p=centroid.position
                if (!mapArea.overPanel(p.x,p.y)) win.zoomAt(delta,p.x,p.y)
            }
            onRotationChanged:delta=>{
                const p=centroid.position
                if (win.flat || win.grabbed>=0 || !delta || mapArea.overPanel(p.x,p.y)) return
                win.stopOrbit()
                win.yaw+=delta*Math.PI/180
            }
        }
        MouseArea {
            anchors.fill: parent
            hoverEnabled:!!win.cluster
            property int picked:-1
            property bool hauling:false
            property real startX
            property real startY
            property bool pan
            property real lastMove
            property real vx:0
            property real vy:0
            acceptedButtons:Qt.LeftButton|Qt.RightButton
            cursorShape:pressed ? Qt.ClosedHandCursor : win.hot>=0 ? Qt.PointingHandCursor : Qt.OpenHandCursor
            onExited:if (win.cluster && !pressed) win.hot=-1
            onCanceled:{ if (hauling) win.releaseNode(); picked=-1; hauling=false }
            onClicked:if (picked>=0 && !hauling) win.choose(picked)
            onPressed: mouse=>{
                win.stopOrbit()
                hauling=false
                picked=win.cluster && mouse.button===Qt.LeftButton ? Graph.closest(win.screenPoints,mouse.x,mouse.y,9) : -1
                lastMove=Date.now(); vx=vy=0
                startX=mouse.x; startY=mouse.y
                pan=win.flat || (mouse.modifiers & Qt.ShiftModifier)!==0 || mouse.button===Qt.RightButton
            }
            onPositionChanged: mouse=>{
                if (!pressed) {
                    if (win.cluster && !pinch.active && win.grabbed<0) win.hot=Graph.closest(win.screenPoints,mouse.x,mouse.y,9)
                    return
                }
                if (pinch.active) return
                const dx=mouse.x-startX, dy=mouse.y-startY
                if (picked>=0) {
                    if (!hauling && Math.hypot(dx,dy)<Qt.styleHints.startDragDistance) return
                    hauling=true
                    win.dragNode(picked,dx,dy)
                    startX=mouse.x; startY=mouse.y
                    return
                }
                if (pan) win.moveCamera(dx,dy)
                else {
                    const now=Date.now(), dt=Math.max(8,now-lastMove)
                    lastMove=now
                    win.turnCamera(dx,dy)
                    vx=.45*vx+.55*dx*6/dt
                    vy=.45*vy-.55*dy*6/dt
                }
                startX=mouse.x; startY=mouse.y
            }
            onReleased: {
                if (hauling) win.releaseNode()
                if (picked<0 && !pan && !win.immediate && !win.paused && Date.now()-lastMove<64) {
                    win.turnX=Math.max(-3,Math.min(3,vx))
                    win.turnY=Math.max(-3,Math.min(3,vy))
                }
            }
            onDoubleClicked:mouse=>{
                if (!mapArea.overPanel(mouse.x,mouse.y)) win.fitAll()
            }
            onWheel:event=>{
                if (mapArea.overPanel(event.x,event.y)) {
                    event.accepted=false
                    return
                }
                // Cocoa supplies pixel deltas even for a notched mouse wheel.
                // Native scroll deltas already include direction and momentum.
                if (event.device.type===PointerDevice.TouchPad) {
                    if (pinch.active) return
                    const d=event.pixelDelta
                    const distance=(d.x || d.y) ? d : event.angleDelta
                    const origin=mapArea.mapFromItem(null,0,0)
                    const end=mapArea.mapFromItem(null,distance.x,distance.y)
                    win.moveCamera(end.x-origin.x,end.y-origin.y)
                } else win.zoomAt(Math.exp(event.angleDelta.y*.001),event.x,event.y)
            }
        }
        Repeater {
            model:win.screenPoints.length===win.rows.length ? mapArea.threads.length : 0
            delegate: ShaderEffect {
                required property int index
                readonly property var edge:mapArea.threads[index] || ({from:0,to:0,link:false})
                readonly property var p:win.screenPoints[edge.from] || win.screenPoints[0]
                readonly property var q:win.screenPoints[edge.to] || win.screenPoints[0]
                readonly property bool hovered:win.hot===edge.from || win.hot===edge.to
                readonly property bool branch: !edge.link && win.current===edge.from && win.illuminated(edge.to)
                readonly property bool reference: edge.link && win.links &&
                    (win.current===edge.from || win.current===edge.to)
                property real light: hovered && (!edge.link || win.links) ? win.mood.graph.selected :
                    edge.link ? (reference ? win.mood.graph.reference : 0) :
                    branch ? win.mood.graph.branch : win.mood.graph.thread
                Behavior on light { LightChange {} }
                readonly property real dist:Math.hypot(p.x-q.x,p.y-q.y)
                visible:width>0 && light>0
                readonly property real inset:mapArea.clearance[edge.from] || 0
                x:p.x + (dist ? (q.x-p.x)*inset/dist : 0)
                y:p.y + (dist ? (q.y-p.y)*inset/dist : 0) - height/2
                width:Math.max(0,dist-inset-(mapArea.clearance[edge.to] || 0))
                height:span
                transformOrigin:Item.Left
                rotation:Math.atan2(q.y-p.y,q.x-p.x)*180/Math.PI
                property real linked:edge.link?1:0
                property real span:6
                property color tint:edge.link?win.mood.link:win.tone(edge.to)
                opacity: light*Math.max(win.mood.graph.depthFloor,Math.min(1,.85+(p.z+q.z)*.0012))
                fragmentShader:"qrc:/thread.frag.qsb"
            }
        }
        Label {
            readonly property var point:win.screenPoints[win.hot]
            visible:!!win.cluster && !!point && !mapArea.detail.includes(win.hot)
            text:visible ? win.rows[win.hot]?.title || "" : ""
            textFormat:Text.PlainText
            elide:Text.ElideRight
            width:Math.min(implicitWidth,win.width*.28)
            x:Math.min(parent.width-width,Math.max(0,(point?.x||0)-width/2))
            y:Math.max(0,(point?.y||0)-height-12)
            padding:6; z:1600; font.pixelSize:15
            Rectangle { anchors.fill:parent; z:-1; radius:height/2; color:win.mood.selected }
        }
        // A projection moves every pearl. A binding on all their positions
        // repeats collision testing for each changed x, y and radius. Place
        // labels once after the delegates have received the whole frame.
        // Keep the large graph on its batched pearl renderer. Only the
        // selected Crux and a bounded set of its children can own models.
        readonly property var featured:{
            if (!win.navigator || win.flat || !visible || win.overview) return []
            const list=[win.current]
            for (const i of detail) {
                if (list.length>=7) break
                if (i!==win.current && win.directChild(i) && win.illuminated(i)) list.push(i)
            }
            return list
        }
        property var slotsById: ({})
        // Keep threads out of the glass. Only the featured models need room.
        property var clearance: ({})
        function placeLabels() {
            const nodes=[], radii={}
            for (let j=0;j<pearls.count;j++) {
                const n=pearls.itemAt(j)
                if (!n || !win.screenPoints[n.identity]) continue
                if (n.featured) radii[n.identity]=n.extent/2
                nodes.push({id:n.identity,x:n.x,y:n.y,r:n.reach,w:n.caption.width,h:n.caption.height,
                            lit:n.lit,previous:n.caption.previous})
            }
            if (featured.length || Object.keys(clearance).length) clearance=radii
            slotsById=Graph.labelSlots(nodes,win.current,win.hot,width,height)
        }
        Repeater {
            id:pearls
            model:win.screenPoints.length?mapArea.detail.length:0
            delegate:Item {
                id:node
                visible:!fileMode || !Library.hidden(win.rows,identity)
                required property int index
                readonly property int identity:mapArea.detail[index] ?? 0
                readonly property var dataRow:win.rows[identity] || ({})
                readonly property var p:win.screenPoints[identity] || win.screenPoints[0]
                readonly property bool focusNode:identity===win.current
                readonly property bool over:identity===win.hot
                readonly property bool group:!!dataRow.garden
                readonly property bool lit: win.illuminated(identity)
                onLitChanged:Qt.callLater(mapArea.placeLabels)
                onSizeChanged:Qt.callLater(mapArea.placeLabels)
                readonly property bool match: win.searchMatches!==null && win.searchMatches.includes(identity)
                readonly property alias caption: name
                property real light: focusNode || over || match ? win.mood.graph.selected :
                    lit ? win.mood.graph.child : win.mood.graph.context
                Behavior on light { LightChange {} }
                property real emphasis: focusNode || over || match ? 1 : 0
                Behavior on emphasis { LightChange {} }
                readonly property real size:(identity===0 ? 29 : group ? 22 : 14)*
                    Math.max(.76,Math.min(1.65,win.fit*p.k*Math.sqrt(win.zoom)))*
                    (1+emphasis*(win.mood.graph.focusScale-1))
                readonly property string figure: dataRow.role ||
                    dataRow.builder || (group?"folder":dataRow.note?"file":"")
                readonly property bool featured:!!figure && mapArea.featured.includes(identity)
                property real extent:focusNode ?
                    Math.min(310,win.height*.46,Math.max(80,Math.min(120,size*3.2))*Math.pow(win.zoom/win.defaultZoom,.8)) :
                    Math.min(96, Math.max(50,size*2.85))
                Behavior on extent { LightChange {} }
                readonly property real reach:Math.max(size*.68,featured?extent*.46:0)
                onReachChanged:Qt.callLater(mapArea.placeLabels)
                x:p.x; y:p.y
                z:focusNode?1500:over?1400:600+p.z
                Loader {
                    id:sculpture
                    opacity:node.featured?node.light:0
                    Behavior on opacity { LightChange {} }
                    active:opacity>0 && mapArea.visible
                    anchors.centerIn:parent
                    // Only transform the texture as the camera dollies. Keep the
                    // backing surface stable during projection and wheel zoom.
                    width:112; height:width
                    scale:node.extent/width
                    sourceComponent:AtlasSculpture {
                        contours: Palette.daylight.icons.figures[node.figure] || Palette.daylight.icons.figures.generic
                        objectName:"atlasShape_"+node.figure
                        readonly property real phase:(win.embedded ? win.homeScene.fieldTime : win.seconds)*.35+node.identity*1.72
                        readonly property real angle:Math.sin(win.yaw)*22+11*Math.sin(phase)
                        function refresh() {
                            const i=node.identity%5
                            pose(node.figure,angle,phase,[win.tones[1+i],win.tones[0],win.tones[1+(i+1)%5],win.tones[1+(i+2)%5],win.tones[4]])
                        }
                        onAngleChanged:refresh()
                        Connections {
                            target:node
                            function onFigureChanged() { sculpture.item?.refresh() }
                        }
                        Component.onCompleted:refresh()
                    }
                }
                // Original pearl stays available for context, 2D and zoomed-out views.
                readonly property real depthLight: Math.max(win.mood.graph.depthFloor,Math.min(1,.86+p.z*.0017))
                ShaderEffect {
                    anchors.centerIn: parent
                    width:node.size*3.5; height:width
                    property color tint:win.tone(node.identity)
                    property real phase:node.identity*1.8+win.seconds*.30
                    property real emphasis:node.emphasis
                    opacity: (1-sculpture.opacity)*node.light*(node.depthLight+(1-node.depthLight)*node.emphasis)
                    fragmentShader:"qrc:/bloom.frag.qsb"
                }
                Label {
                    id:name
                    readonly property var slot: mapArea.slotsById[node.identity]
                    onWidthChanged:Qt.callLater(mapArea.placeLabels)
                    onHeightChanged:Qt.callLater(mapArea.placeLabels)
                    // Stay beside the old pearl while its label fades away.
                    property int previous:-1
                    onSlotChanged: if (slot) {
                        x=slot.dx; y=slot.dy
                        previous=slot.choice
                    }
                    opacity: slot ? 1 : 0
                    Behavior on opacity { LightChange {} }
                    visible:opacity>0
                    textFormat:Text.PlainText; elide:Text.ElideRight; width:Math.min(implicitWidth,win.width*.28)
                    text:node.dataRow.title || ""
                    font.pixelSize:node.focusNode ? 17 : 15
                    leftPadding:9; rightPadding:9; topPadding:3; bottomPadding:4
                    Rectangle {
                        anchors.fill:parent; z:-1; radius:height/2
                        color:node.focusNode || node.over ? win.mood.selected : win.mood.well
                    }
                }
                MouseArea {
                    id:pick
                    readonly property real reach:Math.max(21,node.featured?node.reach:node.size*.55)
                    x:name.slot ? Math.min(-reach,name.x-4) : -reach
                    y:name.slot ? Math.min(-reach,name.y) : -reach
                    width:(name.slot ? Math.max(reach,name.x+name.width+4) : reach)-x
                    height:(name.slot ? Math.max(reach,name.y+name.height) : reach)-y
                    // The bounding rectangle also contains empty corners
                    // beside a long caption. Let other pearls receive them.
                    containmentMask: QtObject {
                        function contains(point: point): bool {
                            const x=point.x+pick.x, y=point.y+pick.y
                            const distance=x*x+y*y
                            const caption=name.slot && x>=name.x && x<=name.x+name.width &&
                                y>=name.y && y<=name.y+name.height
                            if (win.cluster) return caption || (distance<=pick.reach*pick.reach &&
                                Graph.closest(win.screenPoints,node.x+x,node.y+y,Math.sqrt(distance)+.01)===node.identity)
                            if (!caption && distance>pick.reach*pick.reach) return false
                            // Overlapping hit slop belongs to the closer center,
                            // even when the selected node is painted in front.
                            for (const i of win.mapIds) {
                                const p=win.screenPoints[i]
                                if (!p || i===node.identity) continue
                                const d=(node.x+x-p.x)**2+(node.y+y-p.y)**2
                                if (d<Math.min(distance,21*21)) return false
                            }
                            return true
                        }
                    }
                    hoverEnabled:true
                    cursorShape:pressed && dragging ? Qt.ClosedHandCursor : Qt.PointingHandCursor
                    property point last
                    property bool dragging:false
                    onEntered:if (!fixedClock && win.grabbed<0) win.hot=node.identity
                    onExited:if (win.hot===node.identity && !dragging) win.hot=-1
                    onPressed:m=>{
                        win.stopOrbit()
                        dragging=false
                        last=mapToItem(mapArea,m.x,m.y)
                    }
                    onPositionChanged:m=>{
                        if (!pressed || pinch.active) return
                        const pos=mapToItem(mapArea,m.x,m.y)
                        const dx=pos.x-last.x, dy=pos.y-last.y
                        if (!dragging && Math.hypot(dx,dy)<Qt.styleHints.startDragDistance) return
                        dragging=true
                        win.dragNode(node.identity,dx,dy)
                        last=pos
                    }
                    onReleased:if (dragging) win.releaseNode()
                    onCanceled:if (dragging) win.releaseNode()
                    onClicked:if (!dragging) win.choose(node.identity)
                    Accessible.role:Accessible.Button
                    Accessible.name:node.dataRow.title || ""
                    Accessible.onPressAction:win.choose(node.identity)
                }
            }
        }
    }
    Panel {
        id:side
        x:win.layoutMode===0?(win.width-width)/2:win.reversed?win.width-width-22:22
        y:22
        width:win.layoutMode===0?Math.min(650,win.width-100):win.paneWidth
        height:win.height-44-(win.layoutMode===0?(win.previewing?208:80):0)
        visible:!fileMode && win.layoutMode!==2
        MouseArea { anchors.fill:parent; onWheel:event=>event.accepted=true }
        Rectangle {
            x:17; y:17; width:parent.width-34; height:45; radius:23; color:win.mood.well
            border.color:win.mood.focus; border.width:search.activeFocus?1:0
            Rectangle {
                x:17; y:14; width:14; height:14; radius:7; color:"transparent"
                border.width:1.5; border.color:win.mood.secondary
                Rectangle { x:10; y:12; width:7; height:1.7; rotation:45; color:win.mood.secondary }
            }
            C.TextField {
                id:search
                x:40; width:parent.width-80; height:parent.height
                placeholderText:"Search"; Accessible.name:"Search items"
                font.family:win.mood.family; font.pixelSize:16
                color:win.mood.ink; placeholderTextColor:win.mood.secondary
                background:null
                onAccepted:if (win.tree.matches.length) win.choose(win.tree.matches[0])
                Keys.onEscapePressed: { clear(); treeFocus.forceActiveFocus() }
            }
            Chip {
                anchors.right:parent.right; anchors.verticalCenter:parent.verticalCenter
                visible:search.text.length>0; text:"×"; hint:"Clear search"; plain:true
                onClicked:search.clear()
            }
        }
        Item {
            id:treeFocus
            focus:true
            Keys.onPressed:event=>{
                const list=win.tree.list, i=list.findIndex(x=>x.id===win.current)
                if (!list.length) return
                if (event.key===Qt.Key_Up && i>0) win.choose(list[i-1].id)
                else if (event.key===Qt.Key_Down && i+1<list.length) win.choose(list[i+1].id)
                else if (event.key===Qt.Key_Right && win.rows[win.current].garden) {
                    if (!win.opened[win.current]) win.toggle(win.current)
                    else if (i>=0 && list[i+1] && list[i+1].depth>list[i].depth) win.choose(list[i+1].id)
                } else if (event.key===Qt.Key_Left) {
                    if (win.opened[win.current] && win.rows[win.current].garden) win.toggle(win.current)
                    else win.choose(win.rows[win.current].parent)
                } else return
                event.accepted=true
            }
        }
        ListView {
            id:browser
            x:12; y:82; width:parent.width-24; height:parent.height-y-59
            clip:true; model:fileMode ? null : win.tree.list
            boundsBehavior:Flickable.StopAtBounds
            C.ScrollBar.vertical:C.ScrollBar {}
            Label { visible:!browser.count; x:15; y:10; text:"No matches" }
            delegate:Rectangle {
                id:entry
                required property var modelData
                readonly property int key:modelData.id
                readonly property var row:win.rows[key]
                readonly property int indent:7+modelData.depth*17
                readonly property bool accepts:win.target===key && Graph.canMove(win.rows,win.moving,key)
                width:browser.width; height:Math.max(36,Math.min(44,(browser.height-1)/13))
                radius:height/2
                color:key===win.current || accepts?win.mood.selected:
                      key===win.hot || hit.containsMouse?win.mood.hover:"transparent"
                Accessible.role:Accessible.TreeItem
                Accessible.name:row.title
                Accessible.onPressAction:win.choose(key)
                Label {
                    x:entry.indent; height:parent.height; width:23; horizontalAlignment:Text.AlignHCenter
                    text:entry.row.garden?"›":""; font.pixelSize:23
                    rotation:win.opened[entry.key] || search.text.length?90:0
                    color:win.mood.secondary
                }
                ShaderEffect {
                    x:entry.indent+13; anchors.verticalCenter:parent.verticalCenter
                    width:38; height:38
                    property color tint:win.tone(entry.key)
                    property real phase:entry.key
                    property real emphasis:0
                    fragmentShader:"qrc:/bloom.frag.qsb"
                }
                Label {
                    x:entry.indent+48; width:parent.width-x-14; height:parent.height
                    font.pixelSize:entry.row.garden?17:16; elide:Text.ElideRight
                    text:entry.row.title
                    color:entry.row.garden || entry.key===win.current?win.mood.ink:win.mood.secondary
                }
                MouseArea {
                    id:hit
                    anchors.fill:parent; hoverEnabled:true; cursorShape:Qt.PointingHandCursor
                    preventStealing:true
                    property point first
                    onEntered:if (!fixedClock) win.hot=entry.key
                    onExited:if(win.hot===entry.key) win.hot=-1
                    onPressed:m=>first=Qt.point(m.x,m.y)
                    onPositionChanged:m=>{
                        if (!pressed || !entry.key || Math.hypot(m.x-first.x,m.y-first.y)<7) return
                        const pos=mapToItem(browser.contentItem,m.x,m.y)
                        const dst=browser.indexAt(pos.x,pos.y)
                        win.moving=entry.key
                        win.target=dst<0?-1:win.tree.list[dst].id
                    }
                    onCanceled:win.target=win.moving=-1
                    onReleased:m=>{
                        if (win.moving>0) win.move(win.moving,win.target)
                        else if (containsMouse) {
                            if (entry.row.garden && m.x<entry.indent+26 && !search.text.length) win.toggle(entry.key)
                            else win.choose(entry.key)
                        }
                        win.target=win.moving=-1
                    }
                }
            }
        }
        Label {
            x:25; y:side.height-46; height:30
            color:win.mood.secondary; font.pixelSize:14
            text:win.moving>0?"Move "+win.rows[win.moving].title:
                 search.text.length?win.tree.matches.length+" matches":(win.rows.length-1)+" items"
        }
        Chip {
            anchors.right:parent.right; anchors.rightMargin:14; y:parent.height-51
            visible:win.undoStack.length>0 && win.moving<0; text:"Undo"; plain:true; onClicked:win.undo()
        }
        MouseArea {
            visible:win.layoutMode===1
            x:win.reversed?-9:parent.width-6; width:15; height:parent.height
            cursorShape:Qt.SizeHorCursor
            onPositionChanged:m=>{
                if (!pressed) return
                const pos=mapToItem(win,m.x,m.y)
                win.preferred=Math.max(265,Math.min(win.width*.41,(win.reversed?win.width-pos.x:pos.x)-22))
            }
        }
    }
    Row {
        visible:!fileMode && win.layoutMode!==0 && (win.current!==0 || win.journal.length>1)
        x:win.reversed?28:win.gutter+28; y:26; spacing:5
        Chip { text:"‹"; hint:"Back"; visible:win.cursor>0; onClicked:win.step(-1) }
        Chip { text:"›"; hint:"Forward"; visible:win.cursor<win.journal.length-1; onClicked:win.step(1) }
        Repeater {
            model:win.route
            delegate:Row {
                required property int index
                required property int modelData
                Label { height:40; text:"›"; visible:index>0; color:win.mood.secondary }
                Chip {
                    plain:true; text:win.rows[modelData].title
                    visible:win.width-win.gutter>805 || index===win.route.length-1
                    onClicked:win.choose(modelData)
                }
            }
        }
    }
    Row {
        visible:!fileMode && win.layoutMode!==0
        x:win.width-width-24-(win.reversed?win.gutter:0); y:26; spacing:7
        Chip { text:win.paused?"Play":"Pause"; onClicked:win.paused=!win.paused }
        Chip { text:"?"; hint:"Controls"; onClicked:help.open() }
    }
    component Artwork: ShaderEffect {
        property real corner:16
        property real gauge:0
        property vector4d region:Qt.vector4d(0,0,width,height)
        property vector4d camera:Qt.vector4d(win.width,win.height,2,win.seconds)
        property variant panorama:backdrop
        property real edgeMix:0
        property real sheen:0
        property color pearl:win.sw[5]
        property color dark:win.sw[1]
        property vector4d weatherLight:win.finishColors.light
        property real silver:win.finishColors.silver || 0
        property real artwork:win.rows[win.current].art || 12
        fragmentShader:"qrc:/silver.frag.qsb"
    }
    Panel {
        id:preview
        readonly property bool hasLinks:win.links && win.relations.length>0
        readonly property bool compact:width<575
        RouteMotion {
            id: previewMotion
            instant: win.immediate
            presented: !win.navigator && win.previewing && !win.expanded && (!fileMode || win.layoutMode===2)
        }
        enabled: previewMotion.presented
        visible: opacity>0
        opacity: previewMotion.progress
        transform: Translate { y: previewMotion.offset }
        readonly property real room:win.layoutMode===0?win.width:win.width-win.gutter
        width:Math.min(640,room-30); height:hasLinks?124:103
        x:win.centerX-width/2; y:win.height-91-height
        MouseArea { anchors.fill:parent; onClicked:win.showCrux(true); cursorShape:Qt.PointingHandCursor }
        Artwork {
            x:11; y:11; width:preview.compact?86:149; height:preview.height-22
        }
        Item {
            id:previewText
            x:preview.compact?110:178; y:10
            width:preview.width-x-12; height:preview.height-20
            Label {
                text:win.rows[win.current].type || ""
                font.pixelSize:14; color:win.mood.secondary; y:preview.hasLinks?0:8
            }
            Label {
                text:win.rows[win.current].title
                y:preview.hasLinks?17:27; width:parent.width-94; elide:Text.ElideRight
                font.pixelSize:preview.compact?win.mood.type.coverSize:win.mood.type.titleSize
            }
            Chip {
                anchors.right:parent.right; y:preview.hasLinks?6:18
                text:"Open"; chosen:true; onClicked:win.showCrux(true)
            }
            Row {
                id:connections
                y:63; spacing:6; visible:preview.hasLinks && width<=parent.width
                Label {
                    height:36; color:win.mood.secondary; font.pixelSize:14
                    text:win.relations.length && win.relations[0].from===win.current?"Uses":"Used by"
                }
                Repeater {
                    model:win.relations
                    delegate:Chip {
                        required property var modelData
                        readonly property int other:modelData.from===win.current?modelData.to:modelData.from
                        height:36; text:win.rows[other].title
                        onClicked:win.choose(other)
                    }
                }
            }
        }
    }
    C.Popup {
        enter: RouteTransition { entering: true; instant: win.immediate }
        exit: RouteTransition { entering: false; instant: win.immediate }
        id:reader
        width:win.width; height:win.height; padding:0
        modal:true; focus:true
        closePolicy:C.Popup.NoAutoClose
        background:Rectangle { color:win.sw[1] }
        contentItem:Item {
            focus:true
            Keys.onPressed:event=>{
                if (event.key!==Qt.Key_Back && event.key!==Qt.Key_Escape) return
                event.accepted=true
                if (!event.isAutoRepeat) win.showCrux(false)
            }
            Artwork { visible:!mediaReader.active; anchors.fill:parent; corner:0 }
            Rectangle {
                anchors.fill:parent
                gradient:Gradient {
                    GradientStop { position:.43; color:"transparent" }
                    GradientStop { position:1; color:win.sw[1] }
                }
            }
            Chip { visible:!mediaReader.active; x:30; y:28; text:"‹   Back"; onClicked:win.showCrux(false) }
            Loader {
                id:mediaReader
                anchors.fill:parent
                active:win.expanded && !!files.previewMedia
                focus:true
                sourceComponent:files.previewMedia?.document ? pageReader : playback
            }
            Component {
                id:pageReader
                HomeDocument {
                    session:fileSession; media:files.previewMedia
                    targetWidth:reader.width
                    title:win.rows[win.current]?.title ?? ""
                    mood:win.mood; finishColors:win.finishColors
                    onBackRequested:win.showCrux(false)
                }
            }
            Component {
                id:playback
                HomeMedia {
                    host:win; media:files.previewMedia
                    onBackRequested:win.showCrux(false)
                }
            }
            HomeText {
                id:noteReader
                visible:fileMode && files.previewText!==null
                x:Math.max(14,(parent.width-width)/2); y:82
                width:Math.min(790,parent.width-28); height:parent.height-y-25
                background:Panel {}
                title:visible ? win.rows[win.current]?.title ?? "" : ""
                titleSize:win.mood.type.titleSize
                family:win.mood.family; ink:win.mood.ink; textSize:18
                text:files.previewText??""
                footer: Component {
                    NoteLinks {
                        colors:win.finishColors
                        family:win.mood.family
                        links:files.previewLinks
                        onChosen:(link,slot)=>files.followNoteLink(link)
                    }
                }
                onBackRequested:win.showCrux(false)
            }
            Column {
                visible:!noteReader.visible && !mediaReader.active
                x:win.width*.082; y:win.height-height-win.height*.1; spacing:9
                Label { text:win.rows[win.current].type || ""; color:win.mood.secondary; font.pixelSize:19 }
                Label { text:win.rows[win.current].title; font.pixelSize:Math.min(66,Math.max(win.mood.type.topicTitle,win.width*.055)); width:win.width*.83; elide:Text.ElideRight }
                Label {
                    text:win.rows[win.current].description || ""
                    width:win.width*.83; wrapMode:Text.Wrap; maximumLineCount:6; elide:Text.ElideRight; font.pixelSize:win.width<520?17:21
                }
            }
        }
    }
    Panel {
        visible:!fileMode
        height:52; width:tools.width+12; y:win.height-76
        x:win.centerX-width/2
        Row {
            id:tools
            x:6; y:6; spacing:3
            Repeater {
                model:["Tree","Split","Map"]
                delegate:Chip {
                    required property string modelData
                    required property int index
                    text:modelData; chosen:win.layoutMode===index; plain:true
                    onClicked:win.layoutMode=index
                }
            }
            Chip { visible:win.layoutMode===1; text:"⇄"; hint:"Swap sides"; plain:true; onClicked:win.reversed=!win.reversed }
            Chip { visible:win.layoutMode!==0; text:win.flat?"3D":"2D"; onClicked:win.switchView(win.flat?3:2) }
            Chip {
                visible:!win.flat && win.layoutMode!==0 && win.width-win.gutter>690
                text:"Orbit"; chosen:win.orbit; plain:true
                onClicked:{win.orbit=!win.orbit; if(win.orbit)win.paused=false}
            }
            Chip { visible:win.layoutMode!==0; text:"Links"; chosen:win.links; plain:true; onClicked:win.links=!win.links }
            Chip { visible:win.layoutMode!==0; text:"−"; hint:"Zoom out"; plain:true; onClicked:win.zoomAt(1/1.22) }
            Chip { visible:win.layoutMode!==0; text:"+"; hint:"Zoom in"; plain:true; onClicked:win.zoomAt(1.22) }
            Chip { visible:win.layoutMode!==0; text:"Reset"; hint:"Reset view"; plain:true; onClicked:win.resetCamera() }
        }
    }
    readonly property string fileAddress: files.locationAddress
    readonly property var conversationItem: files.conversationItem
    readonly property bool conversationReady: !files.offline && !files.externalChange
    GardenFiles {
        id:files
        visible:fileMode && !win.navigator
        anchors.fill:parent
        host:win
        field:backdrop
    }
    C.Popup {
        enter: RouteTransition { entering: true; instant: win.immediate }
        exit: RouteTransition { entering: false; instant: win.immediate }
        id:help
        anchors.centerIn:parent; modal:true; focus:true; padding:28
        background:Panel {}
        contentItem:Column {
            spacing:14
            Label { text:"Atlas"; font.pixelSize:win.mood.type.eventSize }
            Label { text:"Select an item to open it." }
            Label { text:"Gold lines show related items." }
            Label { text:"Drag a pearl to rearrange. Drag the background to orbit in 3D or pan in 2D." }
            Label { text:"Drag items into folders to move them." }
            Label { text:"All changes stay in this sample until you close it."; color:win.mood.secondary }
            Chip { text:"Got it"; onClicked:help.close() }
        }
    }
    Shortcut { sequence:"Return"; enabled:!win.navigator && win.visible && win.enabled && !fileMode && win.previewing && !win.expanded && !search.activeFocus && !help.opened; onActivated:win.showCrux(true) }
    Shortcut { sequence:StandardKey.Find; enabled:!win.navigator && win.visible && win.enabled && !fileMode && !win.expanded; onActivated:{if(win.layoutMode===2) win.layoutMode=1; search.forceActiveFocus()} }
    Shortcut { sequences:[StandardKey.Undo]; enabled:!win.navigator && win.visible && win.enabled && !win.editing && !win.expanded && !search.activeFocus; onActivated:win.undo() }
    Shortcut { sequences:win.fileInspector?.backKeys || [StandardKey.Back]; autoRepeat:false; enabled:!win.navigator && win.visible && win.enabled && !win.editing; onActivated:win.step(-1) }
    Shortcut { sequences:win.fileInspector?.forwardKeys || [StandardKey.Forward]; autoRepeat:false; enabled:!win.navigator && win.visible && win.enabled && !win.editing; onActivated:win.step(1) }
    Shortcut { sequence:"Escape"; enabled:!win.navigator && win.visible && win.enabled && !win.editing && !search.activeFocus && !help.opened; onActivated:win.expanded?win.showCrux(false):fileMode?(files.folderVisit?files.back():files.up()):win.choose(0) }
}
