import QtQuick
import QtQuick.Controls as C

// Global navigation uses the same force solver, camera and pearl shaders as
// Files. Only the trusted owner resolves an identity to a native destination.
GardenView {
    id: atlas
    readonly property bool privateView: !!navigation?.privateAtlas
    property int paneIndex:0
    property int mapSerial:0
    property bool selectedPane:true
    property bool pairedPane:false
    readonly property bool blocked:reviewing || marking || saved.visible || filters.showing || camera.showing
    signal newPane()
    function railFocus() { list.forceActiveFocus(Qt.TabFocusReason) }
    navigator: true
    sidePanel: rail
    searchMatches: query.text.trim() ? results.map(item=>item.index).filter(i=>i>=0) : null
    property var hits: null
    // Completing a count must not rebuild the rail or reset selection.
    property var hitRows: null
    property int countSerial: 0
    onHitsChanged: {
        if (hits?.items !== hitRows) hitRows=hits?.items ?? null
        if (hits?.counting) countLater.restart()
        else {
            countLater.stop()
            countSerial=0
        }
    }
    onEnabledChanged: {
        if (!enabled) return
        if (hits?.counting && !countSerial) countLater.restart()
        // An owner notification can arrive with Builder still covering both panes.
        if (awaitingRevision) Qt.callLater(refreshOnReturn)
    }
    function refreshOnReturn() {
        if (enabled && awaitingRevision && revision && !loading && !navigation?.busy)
            refreshBranch()
    }
    Timer { id:countLater; interval:35; onTriggered:atlas.continueCount() }
    function continueCount() {
        if (!hits?.counting || hits.query!==query.text || !enabled || awaitingRevision ||
                loading || mapSerial || countSerial || within) return
        // One bounded owner request. A new query or visit cancels the rest.
        countSerial=navigation.mapCommand(
            {op:"map",windowed:true,query:query.text,countOnly:true,revision},paneIndex)
    }
    // A topic is a temporary projection. Never pass its hub to navigation or
    // change a real membership edge. Save one bounded branch for the way back.
    property var topicOrigin: null
    readonly property bool inTopic: topicOrigin!==null
    function projectTopic(data) {
        hits=data
        if (!data.items.length) return
        const name=data.query.trim().toLowerCase()
        if (!inTopic) {
            releaseNode()
            if (showingContents) switchView(dimensions)
            topicOrigin={rows,current,yaw,pitch,panX,panY,zoom,overview,orbit,dimensions,
                         plane,space,built}
        }
        const model=[{id:name,title:name,topic:true,garden:true,modifiable:false,parent:-1,uses:[],neighbors:[],
                      folded:data.total-data.items.length}]
        for (const r of data.items)
            model.push({id:r.id,title:r.title,garden:!!r.garden,parent:0,uses:[]})
        transitionGraph(model,0,null)
        list.positionViewAtBeginning()
    }
    function leaveTopic() {
        if (!inTopic) return
        const saved=topicOrigin
        topicOrigin=null
        transitionGraph(saved.rows,saved.current,saved)
    }
    function transitionGraph(model,target,saved) {
        const before=byIdentity, points=screenPoints
        const anchor=points[current] || {x:centerX,y:centerY,z:0,k:1}
        releaseNode()
        hot=-1
        current=0
        rows=model
        current=target
        resetCamera()
        if (saved) {
            // Preserve a manual drag as well as the camera on return.
            plane=saved.plane; space=saved.space; built=saved.built
            yaw=saved.yaw; pitch=saved.pitch
            if (saved.dimensions===dimensions) {
                panX=saved.panX; panY=saved.panY; zoom=saved.zoom
                orbit=saved.orbit; overview=saved.overview
            }
        } else {
            yaw=0; pitch=0
        }
        screenPoints=model.map(r=>points[before.get(r.id)] || anchor)
        if (immediate) tick(0)
        if (routeProgress===1) neighborsMotion.replay()
    }
    // Use the same two visible folder names as paged Atlas searches.
    function localGroup(source,row) {
        const parent=source[row.parent]
        const ancestor=source[parent?.parent]
        return (ancestor ? ancestor.title+" › " : "")+(parent?.title || "Home")
    }
    function localTopic(offset) {
        const name=query.text.trim().toLowerCase()
        const source=topicOrigin?.rows || rows
        const matches=source.filter(r=>r.tags?.includes(name.slice(1)))
        // Small libraries already have the complete, authorized tag set.
        for (const id of returnAnchors()) {
            const index=matches.findIndex(row=>row.id===id)
            if (index>=0) { offset=index-index%24; break }
        }
        if (offset>=matches.length) offset=0
        const base=offset-offset%144
        const items=matches.slice(base,base+144).map(r=>({id:r.id,title:r.title,
            garden:r.garden,group:localGroup(source,r)}))
        projectTopic({query:query.text,start:offset,base,total:matches.length,items})
    }
    // A temporary tag hub is never a scope. Here stays anchored to the
    // underlying container, even while inspecting a result elsewhere.
    property string within:""
    readonly property var searchFolder: {
        const source=topicOrigin?.rows || rows
        const row=topicOrigin ? source[topicOrigin.current] : selected
        return row?.garden ? row : source[row?.parent]
    }
    readonly property bool remoteSearch: !!branchPage || filters.filtering || !!within
    property var editOrigin:null
    readonly property bool addressing: query.text.trim().startsWith("/")
    // The current placement supplies Up even after a cold address lookup.
    // Gate context belongs to one visit, never to the entire pane or a label.
    // Tags change the visible neighborhood. The synthetic tag hub can
    // never be the subject of a link, even while it has graph focus.
    readonly property var routeRows:topicOrigin?.rows || rows
    readonly property var routeItem:topicOrigin ? routeRows[topicOrigin.current] : selected
    property var contextIds:({})
    property var requestedContext:({})
    function location(id,parentId,version,containerId) {
        const context=id===routeItem?.id ? Object.assign({},contextIds) : {}
        if (version) context.growthId=id
        return [version ? parentId : id,version ? containerId : parentId,context]
    }
    function copyLink(item) {
        const ancestors=item.ancestors || []
        const place=location(item.id,item.parent || "",item.version,ancestors[ancestors.length-2]?.id || "")
        return navigation.copyAddress(place[0],place[1],place[2])
    }
    function sectionName(name) {
        return name==="Growth" ? "Versions" : name==="Grafts" ? "Related" : name
    }
    readonly property var ownerRow: inTopic ? null : rows[selected.parent]
    readonly property var containerRow: selected.version ? rows[ownerRow?.parent] : ownerRow
    readonly property bool urls: !!homeScene?.nerdMode && !privateView
    readonly property string address: {
        if (!navigation || !available || !routeItem || privateView) return ""
        const owner=routeRows[routeItem.parent]
        const container=routeItem.version ? routeRows[owner?.parent] : owner
        const place=location(routeItem.id,routeItem.parentId || "",routeItem.version,container?.id || "")
        return navigation.addressFor(place[0],place[1],place[2])
    }
    function upOneLevel() {
        if (canStep && containerRow?.id) jump(containerRow.id)
    }
    property bool addressPending:false
    property bool addressFailed:false
    function submitAddress() {
        if (!addressing || !canStep) return
        const address=navigation.parseAddress(query.text.trim())
        if (address.invalid) { addressFailed=true; return }
        const context={}
        for (const key of ["gateId","graftId"]) if (address[key]) context[key]=address[key]
        requestedContext=context
        addressPending=true
        addressFailed=false
        request({op:"map",revision,address})
    }
    function focusLocation(link) {
        query.forceActiveFocus(Qt.ShortcutFocusReason)
        if (urls && link && !finding) query.text=link
        query.selectAll()
    }
    Shortcut {
        sequence:"Ctrl+L"; enabled:atlas.selectedPane && atlas.canStep
        onActivated:atlas.focusLocation(atlas.address)
    }
    Shortcut {
        sequence:"Alt+Up"; enabled:atlas.selectedPane && atlas.canStep && !!atlas.containerRow?.id
        onActivated:atlas.upOneLevel()
    }
    property bool focusResults:false
    function clearSearch() {
        query.clear()
        within=""
        editOrigin=null
        focusResults=false
    }
    function beginSearch() {
        if (!editOrigin) editOrigin=position()
    }
    function changeScope(id) {
        if (within===id) return
        beginSearch()
        leaveTopic()
        within=id
        hits=null; returning=null; lookupOffset=0
        lookup.stop()
        if (!finding) return
        if (remoteSearch) lookup.restart()
        else if (/^#[a-z0-9-]+$/i.test(query.text.trim())) localTopic(0)
    }
    // Enter commits the request once. Individual keystrokes and previews
    // never push visits. Opening a result is a second, deliberate action.
    function submitSearch() {
        if (!finding) return
        if (editOrigin && (editOrigin.query!==query.text || editOrigin.within!==within)) {
            backTrail=backTrail.concat(editOrigin).slice(-50)
            forwardTrail=[]
            resumed=false
        }
        editOrigin=null
        focusResults=true
        settleSearch()
    }
    function settleSearch() {
        if (!focusResults || (remoteSearch && (!hits || hits.progress))) return
        focusResults=false
        if (!results.length) return
        list.currentIndex=0
        list.positionViewAtBeginning()
        if (selectedPane) {
            if (showOrbit && ring.choices.length) focusOrbit()
            else railFocus()
        }
        if (showPreview) highlight(results[0])
    }
    // Advanced searches belong to the owner. Small local maps only
    // compare a title or a tag. A bare # opens the tag directory.
    readonly property string matchReason: {
        if (!finding || addressing || !enabled || awaitingRevision) return ""
        const text=query.text.trim()
        if (text==="#") return ""
        if (!remoteSearch) return text.startsWith("#") ? "Tag" : "Title"
        if (hits?.query!==query.text || (hits.within || "")!==within || !hits.matchFields) return ""
        const label=hits.matchFields.join(" + ")
        return label.charAt(0).toUpperCase()+label.slice(1)
    }
    readonly property bool finding: !!query.text.trim()
    readonly property var paging: finding ? hits : branchPage
    readonly property bool pages: !!paging && (paging.counting || paging.total>24)
    readonly property var byIdentity: new Map(rows.map((r,i)=>[r.id,i]))
    function turnPage(direction) {
        if (!available || !paging) return
        const start=Math.max(0,paging.start+24*direction)
        if (!paging.counting && start>=paging.total) return
        if (inTopic && start>=hits.base && start<hits.base+hits.items.length) {
            hits=Object.assign({},hits,{start})
            list.positionViewAtBeginning()
        } else if (inTopic && !remoteSearch) localTopic(start)
        else if (finding) searchPage(start)
        else browse(currentId,start)
    }
    property int lookupOffset:0
    function searchPage(offset) {
        if (addressing || !finding || !enabled || awaitingRevision) return
        if (!remoteSearch) return
        lookupOffset=offset
        if (loading) { lookup.restart(); return }
        const data={op:"map",windowed:true,query:query.text,topic:true,offset,firstRows:!returning,anchors:returnAnchors()}
        if (within) data.within=within
        request(data)
    }
    // Debounce edits once. Continue an unfinished read on the next event
    // loop turn without waiting for another animation tick per slice.
    function continueLookup() {
        if (!hits?.progress || hits.query!==query.text || (hits.within || "")!==within ||
                loading || mapSerial || lookup.running) return
        searchPage(lookupOffset)
    }
    Timer { id:lookup; interval:35; onTriggered:atlas.searchPage(atlas.lookupOffset) }
    // Normalized to the view, so the return trip also works after a resize.
    property point entryPoint:Qt.point(.5,.5)
    function selectResult(item, point=Qt.point(.5,.5)) {
        if (!item || !available) return
        if (item.label) {
            query.text="#"+item.label
            if (remoteSearch) { lookup.stop(); searchPage(0) }
            list.forceActiveFocus(Qt.TabFocusReason)
            return
        }
        if (!item.id && item.index<0) return
        entryPoint=point
        // A pointer click need not have moved keyboard focus first.
        const index=results.indexOf(item)
        if (index>=0) list.currentIndex=index
        if ((inTopic || branchPage) && item.id) jump(item.id)
        else inspect(item.index)
    }
    // A page of graph nodes is disposable. Record the real branch underneath a
    // tag projection and re-read it before resolving the saved result offset.
    property var backTrail:[]
    property var forwardTrail:[]
    // Only store identifiers and viewport numbers. A trail must not retain
    // a QML delegate, a search response or an entire force simulation.
    property var returning: null
    // Seek by identity inside the owner's current projection. A tag or the
    // pinned Up row on an ordinary branch is independent of child paging.
    function returnAnchors() {
        const visit=returning
        if (!visit?.anchor || visit.query!==query.text || !visit.pagedRow) return []
        return [visit.anchor,visit.next,visit.previous]
    }
    function anchorAt(index) {
        const item=results[index]
        return item?.label ? "#"+item.label : rowId(item)
    }
    function position() {
        // A pasted address is transient. Back returns to the last real visit.
        if (addressing && editOrigin) return editOrigin
        const i=list.currentIndex
        const y=list.currentItem ? list.currentItem.y-list.contentY : 0
        return {id:inTopic ? topicOrigin.rows[topicOrigin.current].id : currentId,
                start:branchPage?.start || 0, query:addressing ? "" : query.text, within, result:hits?.start ?? lookupOffset,
                mode:dimensions, meta:showPreview, browsing:showBrowse,
                carousel:showOrbit, front:showOrbit ? carousel.front : "", entryPoint,
                context:contextIds, contextRevision:revision, highlighted:!!highlightedId, zoom,panX,panY,yaw,pitch,orbit,overview,
                pagedRow:finding || !!branchPage?.ids.includes(anchorAt(i)),
                anchor:anchorAt(i), next:anchorAt(i+1), previous:anchorAt(i-1), y}
    }
    function restoreView(to) {
        entryPoint=to.entryPoint || Qt.point(.5,.5)
        switchView(to.mode)
        if (to.meta) switchView(GardenView.Meta)
        else if (to.carousel && !finishColors.classic) switchView(GardenView.Orbit)
        else if (to.browsing || to.carousel) switchView(GardenView.Browse)
    }
    function restoreVisit() {
        const to=returning
        if (!to || loading || !enabled || reviewing || marking) return
        if (finding && remoteSearch && (hits?.query!==query.text || hits.progress)) return
        returning=null
        const branch=inTopic ? topicOrigin.rows[topicOrigin.current].id : currentId
        if (branch!==to.id || query.text!==to.query) return
        contextIds=to.contextRevision===revision ? to.context || {} : {}
        stopOrbit()
        panX=to.panX; panY=to.panY; yaw=to.yaw; pitch=to.pitch
        zoom=to.zoom; orbit=to.orbit; overview=to.overview
        dirty=true
        if (showOrbit) carousel.populate(to.front)
        if (to.collection && selectedPane) saved.present(to.collection)
        if (!to.anchor) { if (selectedPane) railFocus(); return }
        let index=-1
        for (const key of [to.anchor,to.next,to.previous]) {
            if (key) index=results.findIndex((_,i)=>anchorAt(i)===key)
            if (index>=0) break
        }
        if (!results.length) { if (selectedPane) query.forceActiveFocus(Qt.TabFocusReason); return }
        list.cancelFlick()
        list.forceLayout()
        list.currentIndex=Math.max(0,index)
        list.positionViewAtIndex(list.currentIndex,ListView.Contain)
        list.forceLayout()
        const row=list.currentItem
        if (index>=0 && row) {
            const y=Math.max(0,Math.min(to.y,list.height-row.height))
            const bottom=list.originY+Math.max(0,list.contentHeight-list.height)
            list.contentY=Math.max(list.originY,Math.min(bottom,row.y-y))
        }
        if (selectedPane) {
            if (showOrbit && ring.choices.length) focusOrbit()
            else railFocus()
        }
        if (showPreview && to.highlighted) highlight(results[list.currentIndex])
    }
    readonly property bool canStep: enabled && visible && available && !blocked
    readonly property bool fromFiles:embedded && homeScene.filesOpen
    property bool resumed:false
    property var pendingResume:null
    readonly property bool shellForward:resumed && !!navigation?.canForward && !navigation.busy
    signal resumeReady(var shelf)
    signal forwardRequested()
    function snapshot(shelf) {
        return {place:position(),trail:backTrail,shelf:shelf}
    }
    // Re-read the branch before showing the overlay. Do not let a missing
    // or newly hidden identity silently turn into the root or an old preview.
    function resume(state) {
        pendingResume=state
        restorePlace(state.place)
    }
    function restorePlace(place) {
        highlightedId=""
        leaveTopic()
        clearSearch()
        hits=null
        lookup.stop()
        restored.stop()
        returning=place
        browse(place.id,place.start)
    }
    // The sibling never reopens the shell or inherits its Forward action.
    function resumePeer(state,forward) {
        resumed=false; pendingResume=null
        highlightedId=""
        clearSearch()
        backTrail=state.trail
        forwardTrail=forward
        const to=state.place
        restoreView(to)
        returning=to
        awaitingRevision=true
        browse(to.id,to.start)
    }
    function returnFromFolder(place) {
        awaitingRevision=true
        restorePlace(place)
    }
    function finishResume() {
        const state=pendingResume
        pendingResume=null
        if (currentId!==state.place.id || navigation.busy) { returning=null; return }
        resumed=true
        backTrail=state.trail
        forwardTrail=[]
        const to=state.place
        restoreView(to)
        resumeReady(state.shelf)
        applyVisit(to)
    }
    function applyVisit(to) {
        within=to.within || ""
        query.text=to.query
        lookupOffset=to.result
        returning=to
        if (inTopic && !remoteSearch) localTopic(to.result)
    }
    function unavailableVisit() {
        returning=null
        pendingResume=null
        hits=null
        clearSearch()
        highlightedId=""
        notice.restart()
    }
    Timer { id:notice; interval:3500 }
    branchStep: direction=>{
        if (!canStep) return
        const back=direction<0
        const from=back ? backTrail : forwardTrail
        if (!from.length) {
            if (back && (fromFiles || resumed)) dismissed()
            else if (!back && shellForward) forwardRequested()
            return
        }
        const to=from[from.length-1]
        if (back) {
            forwardTrail=forwardTrail.concat(position()).slice(-50)
            backTrail=from.slice(0,-1)
        } else {
            backTrail=backTrail.concat(position()).slice(-50)
            forwardTrail=from.slice(0,-1)
        }
        clearSearch()
        restoreView(to)
        if (branchPage) {
            // Keep text and scope off screen until the owner's fresh page
            // confirms this visit. A missing branch may resolve to Home.
            returning=to
            browse(to.id,to.start)
        } else {
            // The complete graph already contains every authorized identity.
            if (!byIdentity.has(to.id) || (to.within && !rows[byIdentity.get(to.within)]?.garden)) {
                unavailableVisit()
                return
            }
            choose(byIdentity.get(to.id),false)
            applyVisit(to)
            restoreVisit()
        }
        if (returning) list.forceActiveFocus(Qt.TabFocusReason)
    }
    Shortcut { sequences:atlas.navigation?.backKeys || []; autoRepeat:false; enabled:atlas.selectedPane && atlas.canStep && !query.activeFocus; onActivated:atlas.step(-1) }
    Shortcut { sequences:atlas.navigation?.forwardKeys || []; autoRepeat:false; enabled:atlas.selectedPane && atlas.canStep && !query.activeFocus; onActivated:atlas.step(1) }
    function projectCreated(id) {
        // The new Crux cannot be in the current graph. Always ask the owner,
        // even if its revision notification arrived before the save reply.
        jump(id,null,null,true)
    }
    function jump(id,collection,context=null,forceRead=false) {
        if (!available && !forceRead) return
        returning=null
        if (!collection && inTopic && id===currentId) { fitAll(); return }
        // A second click on the current node must not strip the context
        // of the link that brought us here.
        if (!collection && !forceRead && id===currentId && !finding && !context) return
        if (collection || id!==currentId || finding) {
            const origin=position()
            if (collection) origin.collection=collection
            backTrail=backTrail.concat(origin).slice(-50)
            forwardTrail=[]
            resumed=false
        }
        const app=rows[byIdentity.get(id)]
        contextIds=context || (selected.role==="apps" && app?.pinned ? {graftId:currentId} : {})
        highlightedId=""
        clearSearch()
        if (branchPage || forceRead) browse(id)
        else {
            choose(byIdentity.get(id) ?? 0,false)
            if (showingContents && !selected.garden) switchView(0)
        }
        if (!forceRead) list.forceActiveFocus(Qt.TabFocusReason)
    }
    branchVisit: id=>jump(id)
    required property var navigation
    signal opened(string identity, bool garden)
    signal folderRequested(string identity)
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
    readonly property bool available: !!revision && !loading && !awaitingRevision
    // Preview keeps the current branch and camera intact. The highlighted row
    // can even be a search hit outside the loaded graph.
    property string highlightedId: ""
    property var detail: null
    property bool previewFailed: false
    // The previous request can finish while a new highlight is still
    // debouncing. Failures have no detail identity to compare.
    property int inspection: 0
    // Hide the previous graph until the refreshed owner confirms visibility.
    property bool awaitingRevision:false
    visible:!awaitingRevision
    readonly property string previewId: {
        if (addressing || !showPreview || !enabled || !available) return ""
        if (highlightedId) return highlightedId
        if (inTopic || finding && query.text.trim()!=="#") return rowId(results[0])
        return currentId
    }
    readonly property string previewKey: previewId ? revision+"|"+previewId : ""
    function rowId(item) {
        return !item || item.label ? "" : item.id || rows[item.index]?.id || ""
    }
    function highlight(item) {
        if (!showPreview || !item) return
        if (item.label) { highlightedId=""; return }
        const index=results.indexOf(item)
        if (index>=0 && list.currentIndex!==index) list.currentIndex=index
        highlightedId=rowId(item)
    }
    function activate(item) {
        if (!showPreview || item?.label) { selectResult(item); return }
        highlight(item)
        if (detail?.id===previewId) openSelection()
    }
    onResultsChanged: highlightedId=""
    onShowPreviewChanged: if (!showPreview) highlightedId=""
    onPreviewKeyChanged: {
        inspection=0
        detail=null
        previewFailed=false
        inspectDelay.stop()
        if (previewKey) {
            // Start an isolated step on the next tick. While scrubbing,
            // wait for the last selection instead of decoding every row.
            inspectDelay.interval=immediate || !recentStep.running ? 0 : recentStep.interval
            inspectDelay.start()
            recentStep.restart()
        }
    }
    Timer { id:recentStep; interval:65 }
    Timer {
        id:inspectDelay
        onTriggered:if (atlas.previewId) {
            atlas.inspection=atlas.navigation.inspectCrux(atlas.previewId,atlas.revision,atlas.paneIndex)
            if (!atlas.inspection) atlas.previewFailed=true
        }
    }
    function browsePreview() {
        if (!showPreview || !detail?.garden || !available) return
        const id=detail.id
        highlightedId=""
        jump(id)
    }
    function begin(id,search,context=null) {
        contextIds=context || {}
        switchView(dimensions)
        resumed=false; pendingResume=null
        returning=null
        backTrail=[]; forwardTrail=[]
        highlightedId=""
        lookup.stop()
        clearSearch()
        hits=null
        restored.stop()
        browse(id)
        if(search) query.forceActiveFocus()
    }
    function tagRow(tag) {
        return {group:"Tags",label:tag.label,title:"#"+tag.label,index:-1,uses:tag.uses}
    }
    readonly property var results: {
        if (addressing) return []
        const q=query.text.trim().toLowerCase()
        if (inTopic && hits?.query===query.text) {
            const first=hits.start-hits.base
            return hits.items.slice(first,first+24).map((r,i)=>({
                group:r.group,title:r.title,id:r.id,index:first+i+1}))
        }
        const topics=(selected.tags||[]).map(label=>tagRow({label}))
        if (branchPage || (q && remoteSearch)) {
            if (q) return hitRows ? hitRows.map(r=>r.label?tagRow(r):({
                group:r.group,title:r.title,id:r.id,index:byIdentity.get(r.id) ?? -1})) : []
            const pageIds=new Set(branchPage.ids)
            return topics.concat(neighbors.filter(n=>n.index===selected.parent || pageIds.has(rows[n.index]?.id)))
        }
        if(!q) return topics.concat(neighbors)
        if(!available) return []
        if(q==="#") {
            const counts=new Map()
            for (const row of rows)
                for (const label of new Set(row.tags||[])) counts.set(label,(counts.get(label)||0)+1)
            return Array.from(counts.keys()).sort().map(label=>tagRow({label,uses:counts.get(label)}))
        }
        const found=[]
        rows.forEach((row,index)=>{
            if(q.startsWith("#") ? !row.tags?.includes(q.slice(1)) : !row.title.toLowerCase().includes(q)) return
            found.push({group:localGroup(rows,row),index,title:row.title})
        })
        return found
    }
    function inspect(index) {
        const source=topicOrigin?.rows || rows
        if (!source[index]) return
        jump(source[index].id)
        if (selected.version) openAction.forceActiveFocus(Qt.TabFocusReason)
        else list.forceActiveFocus(Qt.TabFocusReason)
    }
    // A successful write can start a new branch read just before the owner
    // announces the revision change. Retry that destination, never its reply.
    property var branchRead:null
    function request(data) {
        countLater.stop()
        countSerial=0
        branchRead=data.op==="map" && !data.query && !data.address ? data : null
        loading=true
        notice.stop()
        feedback=""
        mapSerial=navigation.mapCommand(data,paneIndex)
    }
    function browse(id,offset=0) {
        targetId=id
        const data={op:"map",windowed:true,focus:id,offset,anchors:finding ? [] : returnAnchors()}
        const scope=returning?.within || within
        if (scope) data.within=scope
        request(data)
    }
    function showGraph(data) {
        leaveTopic()
        const nodes=data.nodes
        // Page through a stable neighborhood without tearing down the camera,
        // the simulations, or the currently visible pearl delegates.
        if (!finding && branchPage && data.window?.focus===currentId && data.revision===revision &&
                nodes.length===rows.length && nodes.every((node,i)=>node.id===rows[i].id)) {
            branchPage=data.window
            awaitingRevision=false
            list.positionViewAtBeginning()
            return
        }
        const ids=new Map()
        nodes.forEach((node,i)=>ids.set(node.id,i))
        // Keep relationship types in the API. The rail describes where each link goes.
        const groups=["Up","Contents","Growth","Grafts"]
        // The signal delivers a detached JSON value. Use one JS object per row.
        const model=nodes
        for (const node of model) {
            node.parent=ids.get(node.parentId) ?? -1
            node.uses=[]
            node.neighbors=[]
        }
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
        const previous=byIdentity, points=screenPoints
        const nextId=data.window?.focus || targetId
        const retained=data.window && branchPage && model[0].id===rows[0]?.id
        const wasCurrent=current
        const enteringFolder=selected.garden && currentId!==nextId && model[ids.get(nextId)]?.garden
        const movingUp=rows[selected.parent]?.id===nextId
        const start=points[previous.get(nextId)] || points[current]
        releaseNode()
        hot=-1
        // Keep a valid selection during replacement. Avoid building the root
        // shelf between visits when the next index is already in range.
        const target=ids.get(nextId) ?? 0
        if (current>=model.length) current=target<rows.length ? target : 0
        if (!retained) screenPoints=[]
        branchPage=data.window || null
        rows=model
        revision=data.revision
        awaitingRevision=false
        journal=[0]; cursor=0
        choose(target,false)
        if (showingContents && !selected.garden) switchView(0)
        if (showingContents && enteringFolder && routeProgress===1) {
            folderMotion.outward=movingUp
            folderMotion.replay()
        }
        if (retained && target===wasCurrent && routeProgress===1) neighborsMotion.replay()
        if (retained && start && !immediate) {
            screenPoints=model.map(r=>points[previous.get(r.id)] || start)
            movingView=true
        }
        list.positionViewAtBeginning()
        if (selectedPane && !reviewing && !marking) {
            if (searching) query.forceActiveFocus()
            else if (selected.note && !privateView) markAction.forceActiveFocus(Qt.TabFocusReason)
            else if (selected.version) openAction.forceActiveFocus(Qt.TabFocusReason)
            else list.forceActiveFocus(Qt.TabFocusReason)
        }
        // A branch replacement already has a projection inherited by identity.
        // Let the next display tick advance it, once, alongside the scene.
        if (!retained || immediate) tick(0)
        const q=query.text.trim()
        if (q && remoteSearch) lookup.restart()
        else if (!branchPage && q.startsWith("#") && q.length>1) localTopic(lookupOffset)
    }
    function refreshBranch() {
        const place=returning || position()
        if (!query.activeFocus && list.activeFocus) returning=place
        lookupOffset=place.result
        hits=null
        leaveTopic()
        browse(place.id,place.start)
    }
    function markVersion() {
        if (privateView || !available || !selected.note) return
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
        if (privateView) {
            if (!showPreview) switchView(0)
            else if (detail && detail.id===previewId) {
                const id=detail.id
                if (id!==currentId) jump(id)
                switchView(dimensions)
            }
            return
        }
        const target=showPreview ? rows[byIdentity.get(previewId)] : selected
        if (target?.builder==="app" && (!showPreview || detail?.id===previewId)) {
            const apps=navigation.destinations.ids.apps
            homeScene.runBuilderApp(target.id,!!(target.pinned && currentId===apps) ||
                (target.id===currentId && contextIds.graftId===apps))
            return
        }
        if (showPreview) {
            if (!detail || detail.id!==previewId) return
            if (detail.version)
                request({op:"version",revision,cruxId:detail.parent,snapshotId:detail.id})
            else opened(detail.id,!!detail.garden)
            return
        }
        if(inTopic) { clearSearch(); return }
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
        function onProjectInvited(pane,error) {
            if (pane!==atlas.paneIndex || atlas.privateView) return
            atlas.feedback=error || "Choose someone in Connect."
            inviteNotice.restart()
        }
        function onAtlasInvalidated(droppedRead) {
            atlas.awaitingRevision=true
            atlas.contextIds={}
            atlas.countSerial=0
            countLater.stop()
            if (atlas.addressPending) atlas.addressFailed=true
            atlas.addressPending=false
            saved.discard()
            filters.discard()
            lookup.stop()
            if (droppedRead & (1<<atlas.paneIndex)) { atlas.mapSerial=0; atlas.loading=false }
            if (version.visible) version.close()
            atlas.review=null
        }
        function onPreviewResult(data) {
            if (!atlas.previewKey || !atlas.inspection || atlas.inspection!==data.requestId) return
            atlas.inspection=0
            if (!data.detail) { atlas.previewFailed=true; return }
            if (data.revision===atlas.revision && data.detail.id===atlas.previewId)
                atlas.detail=data.detail
        }
        function onMapResult(data) {
            if (atlas.countSerial && data.requestId===atlas.countSerial) {
                atlas.countSerial=0
                if (!atlas.hits?.counting || atlas.awaitingRevision || !atlas.enabled ||
                    data.revision!==atlas.revision || data.hits?.query!==query.text ||
                    atlas.hits.query!==query.text || atlas.within) return
                if (data.hits.progress) Qt.callLater(atlas.continueCount)
                else atlas.hits=Object.assign({},atlas.hits,{counting:false,total:data.hits.total})
                return
            }
            if (!atlas.mapSerial || data.requestId!==atlas.mapSerial) return
            atlas.mapSerial=0
            atlas.branchRead=null
            atlas.loading=false
            if (data.resolved!==undefined) {
                if (!atlas.addressPending || !atlas.addressing || !atlas.enabled) return
                atlas.addressPending=false
                if (!data.resolved || data.revision!==atlas.revision ||
                        (!atlas.branchPage && !atlas.byIdentity.has(data.resolved))) {
                    atlas.addressFailed=true
                    return
                }
                atlas.jump(data.resolved,null,atlas.requestedContext)
            } else if(data.hits) {
                if ((data.hits.within || "")!==atlas.within) return
                if (data.hits.query===query.text && atlas.revision===data.revision) {
                    if(data.hits.base!==undefined) atlas.projectTopic(data.hits)
                    else {
                        atlas.hits=data.hits
                        if (data.hits.progress) Qt.callLater(atlas.continueLookup)
                        else if (data.hits.skipped) atlas.feedback=data.hits.skipped+" unreadable or non-text items skipped"
                    }
                    list.positionViewAtBeginning()
                    atlas.restoreVisit()
                    atlas.settleSearch()
                } else if (atlas.revision!==data.revision) atlas.refreshBranch()
            }
            else if(data.nodes) {
                atlas.showGraph(data)
                if (data.scopeUnavailable || (atlas.targetId && atlas.currentId!==atlas.targetId)) {
                    atlas.unavailableVisit()
                    return
                }
                if (atlas.pendingResume) atlas.finishResume()
                else if (atlas.returning && !atlas.finding) atlas.applyVisit(atlas.returning)
                atlas.restoreVisit()
            }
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
                atlas.returning=null
                atlas.pendingResume=null
                atlas.feedback="Contents changed. Reopen Atlas."
            }
        }
        function onChanged() {
            if (atlas.navigation.error) {
                saved.discard()
                filters.discard()
                atlas.awaitingRevision=true
                atlas.branchRead=null
                atlas.pendingResume=null
                atlas.returning=null
                atlas.loading=false
                atlas.feedback=atlas.navigation.error
                if (atlas.enabled) atlas.dismissed()
            } else if (!atlas.loading && !atlas.navigation.busy && atlas.navigation.page.revision) {
                if (atlas.pendingResume && atlas.awaitingRevision)
                    atlas.resume(atlas.pendingResume)
                else if (atlas.enabled && (atlas.awaitingRevision || atlas.revision!==atlas.navigation.page.revision)) {
                    if (atlas.branchRead) atlas.browse(atlas.branchRead.focus,atlas.branchRead.offset)
                    else if (!atlas.revision) atlas.browse(atlas.targetId)
                    else atlas.refreshBranch()
                }
            }
        }
    }
    component Caption: Text {
        font.family:atlas.mood.family; font.pixelSize:16
        color:atlas.mood.ink; textFormat:Text.PlainText
        elide:Text.ElideRight; verticalAlignment:Text.AlignVCenter
    }
    component Action: C.Button {
        id:button
        Keys.onSelectPressed:event=>{if(!event.isAutoRepeat) click()}
        Keys.onReturnPressed:event=>{if(!event.isAutoRepeat) click()}
        Keys.onEnterPressed:event=>{if(!event.isAutoRepeat) click()}
        height:40; implicitWidth:Math.max(58,label.implicitWidth+30)
        contentItem:Caption { id:label; text:button.text; color:button.background.ink; horizontalAlignment:Text.AlignHCenter }
        background:ControlFrost {
            bright:false; mood:atlas.finishColors; resting:true; hovered:button.hovered; pressed:button.down
            keyboard:button.visualFocus
        }
    }
    readonly property var contents: showingContents || browser.visible ? results.filter(item=>finding || item.group==="Contents" ||
        (selected.role==="apps" && item.group==="Grafts" && rows[item.index]?.pinned)) : []
    function focusOrbit() {
        if (!showOrbit) return
        carousel.focusRequested=true
        Qt.callLater(carousel.takeFocus)
    }
    // One clock for both sides of a depth change. The view behind Meta
    // moves closer as the detail expands from the chosen shape.
    RouteMotion {
        id:folderMotion; kind:RouteMotion.Pane; instant:atlas.immediate
        property bool outward:false
    }
    readonly property real depth:metaPane.opacity*(mood.graph.focusScale-1)
    readonly property real folderReveal:folderMotion.progress
    readonly property real folderScale:1+(folderMotion.outward?1:-1)*(1-folderMotion.progress)*(mood.graph.focusScale-1)
    readonly property real orbitReveal:orbitMotion.progress
    readonly property bool classicView:!!finishColors.classic
    onClassicViewChanged:if (classicView && showOrbit) switchView(GardenView.Browse)
    AtlasBrowse { id:browser; host:atlas; z:2 }
    Item {
        id:carousel
        anchors.fill:browser
        z:2; clip:true
        enabled:atlas.showOrbit && atlas.available && !!atlas.selected.garden
        visible:opacity>0
        opacity:orbitMotion.progress*atlas.folderReveal
        RouteMotion { id:orbitMotion; kind:RouteMotion.Pane; presented:atlas.showOrbit; instant:atlas.immediate }
        // Hold only the five visible shapes while departing. Resolve a click
        // against the current authorized page, never the outgoing model.
        property int offset:0
        readonly property int batch:5
        property var cards:[]
        readonly property string front:cards[ring.current]?.id || ""
        // The owner may replace all five delegates on arrival. Transfer
        // keyboard focus only once the new page is visible and interactive.
        property bool focusRequested:false
        property bool refreshQueued:false
        function scheduleRefresh() {
            refreshQueued=true
            Qt.callLater(refresh)
        }
        function takeFocus() {
            if (!focusRequested || refreshQueued || !enabled || !visible || !atlas.selectedPane) return
            focusRequested=false
            if (cards.length) ring.focusTool()
            else viewModes.focusOrbit()
        }
        function refresh() {
            refreshQueued=false
            if (!enabled) return
            populate(atlas.returning?.front || front)
            Qt.callLater(takeFocus)
        }
        function populate(front="", start=0) {
            if (!enabled) return
            const index=front ? atlas.contents.findIndex(entry=>atlas.rowId(entry)===front) : -1
            offset=index>=0 ? Math.floor(index/batch)*batch : start
            ring.initial=Math.max(0,index-offset)
            cards=atlas.contents.slice(offset,offset+batch).map((entry,key)=>{
                const row=atlas.rows[entry.index]
                return {label:entry.title,key,id:atlas.rowId(entry),
                        kind:row?.role || row?.builder || (row?.garden?"folder":"file")}
            })
        }
        // A page reply installs rows, selection and groups together. Wait for
        // the entire reply before replacing the five shapes (also on Back).
        onEnabledChanged:if (enabled) scheduleRefresh()
        onVisibleChanged:{
            if (visible) Qt.callLater(takeFocus)
            else if (!atlas.showOrbit) cards=[]
        }
        Connections {
            target:atlas
            function onContentsChanged() { if (atlas.showOrbit) carousel.scheduleRefresh() }
            function onShowOrbitChanged() { if (!atlas.showOrbit) carousel.focusRequested=false }
        }
        Row {
            id:pages
            spacing:6
            Action { text:"Previous"; visible:carousel.offset>0; onClicked:carousel.populate("",carousel.offset-carousel.batch) }
            Action { text:"Next"; visible:carousel.offset+carousel.batch<atlas.contents.length; onClicked:carousel.populate("",carousel.offset+carousel.batch) }
        }
        AtlasOrbit {
            id:ring; objectName:"atlasOrbit"
            anchors.fill:parent
            visible:choices.length>0
            finish:atlas.finishColors
            seconds:atlas.homeScene?.fieldTime ?? atlas.seconds
            choices:carousel.cards
            // The forward sculpture and the incoming detail share a focal point.
            transform:Scale {
                origin.x:ring.width/2; origin.y:ring.height*ring.frontY
                xScale:atlas.folderScale+atlas.depth
                yScale:xScale
            }
            onDown:atlas.railFocus()
            onUp:if (pages.width>0) pages.nextItemInFocusChain().forceActiveFocus(Qt.TabFocusReason); else viewModes.focusOrbit()
            onOpened:index=>{
                const entry=atlas.contents[carousel.offset+index]
                if (!entry || choices[index]?.id!==atlas.rowId(entry)) return
                carousel.focusRequested=!entry.label
                atlas.selectResult(entry,Qt.point(.5,ring.frontY))
            }
        }
        Caption {
            anchors.centerIn:parent
            visible:carousel.enabled && !ring.choices.length
            text:atlas.finding ? "No matches" : "No items yet"
        }
    }
    AtlasPreview { id:metaPane; host:atlas; z:2 }
    AtlasSaved { id:saved; host:atlas; objectName:"savedPlaces" }
    Row {
        id: views
        z:4
        transform: Translate { y: -atlas.routeOffset }
        x:atlas.narrow ? 14 : atlas.gutter+8; y:14; spacing:6
        Action { id:exitMap; objectName:"atlasClose"; text:atlas.privateView?"End private":"Close"; onClicked:atlas.dismissed(); KeyNavigation.down:query }
        readonly property real room:atlas.width-x-14
        GraphMode { id:viewModes; host:atlas; atlasViews:true; availableWidth:views.room-exitMap.width-views.spacing }
        Action {
            id:addPane; objectName:"atlasAddPane"; text:"+"; width:40
            visible:!atlas.pairedPane && views.room>=exitMap.width+viewModes.width+width+12; enabled:atlas.canStep
            Accessible.name:"Open a second Atlas pane"
            C.ToolTip.text:Accessible.name; C.ToolTip.visible:hovered; C.ToolTip.delay:600
            onClicked:atlas.newPane()
        }
        Action { objectName:"atlasHome"; text:"Home"; visible:atlas.selected.parent>0 && views.room>=exitMap.width+viewModes.width+width+12+(addPane.visible?46:0); onClicked:{atlas.jump(atlas.navigation.destinations.ids.home); atlas.fitAll()} }
    }
    Row {
        id: graphTools
        z:4
        anchors.right:parent.right; anchors.rightMargin:14
        readonly property real room: atlas.width-14-views.x-views.width-12-camera.width-spacing
        y:room<dimension.width ? views.y+views.height+6 : views.y
        transform: Translate { y: -atlas.routeOffset }
        opacity:atlas.graphReveal; visible:opacity>0; enabled:!atlas.showPreview && !atlas.showingContents
        spacing:6
        Action { visible:!atlas.flat && graphTools.room>=dimension.width+fitButton.width+width+12; text:atlas.orbit?"Pause":"Spin"; onClicked:{atlas.orbit=!atlas.orbit;atlas.paused=false} }
        Action { id:fitButton; text:"Fit"; visible:graphTools.room>=dimension.width+width+6; onClicked:atlas.fitAll() }
        GraphCamera { id:camera; objectName:"atlasCamera"; host:atlas; enabled:atlas.available }
        GraphMode { id:dimension; objectName:"atlasDimension"; host:atlas }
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
        Row {
            id:historyButtons
            anchors.right:parent.right; anchors.rightMargin:14; y:13; spacing:5
            Action {
                objectName:"atlasBack"; text:"‹"; Accessible.name:"Back"; width:40
                visible:atlas.backTrail.length>0 || atlas.fromFiles || atlas.resumed; enabled:atlas.canStep; onClicked:atlas.step(-1)
            }
            Action {
                objectName:"atlasForward"; text:"›"; Accessible.name:"Forward"; width:40
                visible:atlas.forwardTrail.length>0 || atlas.shellForward; enabled:atlas.canStep; onClicked:atlas.step(1)
            }
            Action {
                id:savedButton; objectName:"atlasSaved"; visible:!atlas.privateView
                width:40; Accessible.name:"Saved in Atlas"
                C.ToolTip.visible:hovered; C.ToolTip.text:"Saved in Atlas"; C.ToolTip.delay:620
                Image {
                    anchors.centerIn:parent; width:20; height:20
                    sourceSize.width:48; sourceSize.height:48
                    source:"data:image/svg+xml;charset=utf-8,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M5 20.5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v15.5L12 16Z" stroke="'+savedButton.background.ink+'" stroke-width="1.8" stroke-linejoin="round" fill="none"/></svg>')
                }
                enabled:atlas.available
                KeyNavigation.down:query
                onClicked:saved.present()
            }
        }
        LocationUrl {
            objectName:"atlasUrl"
            visible:atlas.urls
            finish:atlas.finishColors
            text:visible ? atlas.address : ""
            x:14; y:13; width:Math.max(0,parent.width-34-historyButtons.width); height:40
        }
        Row {
            id:breadcrumb
            visible:!atlas.urls
            x:18; y:12; width:parent.width-36-historyButtons.width; height:42
            Action {
                id:parentCrumb
                objectName:"atlasParent"
                visible:!!atlas.containerRow?.id
                text:atlas.containerRow?.title || ""
                width:Math.min(implicitWidth,breadcrumb.width*.46)
                Accessible.name:"Up to "+text
                enabled:atlas.canStep
                onClicked:atlas.upOneLevel()
            }
            Caption {
                visible:parentCrumb.visible
                width:20; height:42; text:"›"; horizontalAlignment:Text.AlignHCenter
            }
            Caption {
                id:title
                width:Math.max(0,breadcrumb.width-(parentCrumb.visible ? parentCrumb.width+20 : 0)); height:42
            text:atlas.inTopic && atlas.hits ?
                    atlas.hits.total.toLocaleString(Qt.locale(),"f",0)+(atlas.hits.total===1?" item":" items") :
                    atlas.selected.title || "Atlas"
                font.pixelSize:atlas.mood.type.titleSize
                fontSizeMode:Text.HorizontalFit; minimumPixelSize:16
            }
        }
        Action {
            id:tagButton; objectName:"atlasTags"; y:56; height:38; anchors.right:parent.right; anchors.rightMargin:14
            enabled:atlas.addressing ? atlas.canStep : !atlas.finding || !!atlas.within || !!atlas.searchFolder?.id
            text:atlas.addressing ? "Go" : atlas.finding || atlas.within ? (atlas.within ? "Here" : "All") : "Tags"
            Accessible.name:atlas.addressing ? "Open link" : atlas.within ? "Here. Search everywhere I can access" :
                atlas.finding ? "Everywhere I can access. Search here" : "Browse tags"
            C.ToolTip.text:atlas.addressing ? "Open link" : atlas.finding || atlas.within ? "Switch between Here and everywhere I can access" : "Browse tags"
            C.ToolTip.visible:hovered && !pressed; C.ToolTip.delay:620
            onClicked:{
                if (atlas.addressing) { atlas.submitAddress(); return }
                if (atlas.finding || atlas.within) {
                    atlas.changeScope(atlas.within ? "" : atlas.searchFolder?.id || "")
                    query.forceActiveFocus(Qt.OtherFocusReason)
                    return
                }
                query.text="#"
                list.forceActiveFocus(Qt.TabFocusReason)
            }
        }
        C.TextField {
            id:query; objectName:"mapSearch"
            x:14; y:56; width:parent.width-36-tagButton.width; height:38
            KeyNavigation.down:list; KeyNavigation.up:atlas.privateView ? exitMap : savedButton
            inputMethodHints:atlas.privateView ? Qt.ImhSensitiveData | Qt.ImhNoPredictiveText : Qt.ImhNone
            placeholderText:notice.running ? (width<222 ? "Unavailable" : "Location unavailable") :
                width<222 ? "Find or paste" : "Find or paste a link"
            Accessible.name:placeholderText
            font.family:atlas.mood.family; font.pixelSize:16
            color:atlas.mood.ink; placeholderTextColor:atlas.mood.secondary
            leftPadding:14; rightPadding:40; maximumLength:320
            LibraryFilters {
                id:filters; objectName:"atlasFilters"; visible:!atlas.addressing; host:atlas; field:query; atlasSearch:true
                anchors.right:parent.right; anchors.verticalCenter:parent.verticalCenter
            }
            background:Rectangle {
                radius:height/2; color:atlas.mood.well
                border.width:query.activeFocus?1:0; border.color:atlas.mood.focus
            }
            onActiveFocusChanged:if (activeFocus) atlas.beginSearch()
            onTextChanged: {
                notice.stop()
                atlas.addressPending=false; atlas.addressFailed=false
                atlas.focusResults=false
                atlas.returning=null
                atlas.leaveTopic()
                atlas.lookupOffset=0
                atlas.hits=null
                lookup.stop()
                if (!atlas.remoteSearch && /^#[a-z0-9-]+$/i.test(text.trim())) atlas.localTopic(0)
                else if (text.trim() && !atlas.addressing) lookup.restart()
            }
            onAccepted:atlas.addressing ? atlas.submitAddress() : atlas.submitSearch()
        }
        Caption {
            x:22; y:98; height:36; width:parent.width-44
            visible:atlas.addressing || atlas.finding && (!atlas.remoteSearch || !!atlas.hits) && !atlas.results.length
            text:atlas.addressing ? (atlas.addressFailed ? "Link unavailable" :
                atlas.addressPending ? "Checking link…" : "Open link in Home") :
                atlas.hits?.progress ? "Searching  "+atlas.hits.progress.done+" of "+atlas.hits.progress.total :
                atlas.hits?.hint || (query.text.trim()==="#"?"Add tags in Library":"No matches")
        }
        Row {
            id: pager
            x:14; y:actions.y-44; spacing:4
            visible:atlas.pages
            Action { text:"‹"; Accessible.name:"Previous page"; enabled:atlas.available && atlas.paging?.start>0; onClicked:atlas.turnPage(-1) }
            Caption {
                objectName:"atlasPageRange"
                width:rail.width-152; height:40; horizontalAlignment:Text.AlignHCenter
                text: {
                    const page=atlas.paging
                    if (!page || !atlas.pages) return ""
                    const range=(page.start+1)+"–"+(page.start+24)
                    if (page.counting) return range
                    return (page.start+1)+"–"+Math.min(page.start+24,page.total)+" of "+page.total
                }
            }
            Action { text:"›"; Accessible.name:"Next page"; enabled:atlas.available && (atlas.paging?.counting || atlas.paging?.start+24<atlas.paging?.total); onClicked:atlas.turnPage(1) }
        }
        ListView {
            id:list
            objectName: "mapNeighbors"
            boundsBehavior: Flickable.StopAtBounds
            cacheBuffer: Math.ceil(height/2)
            PanelScroll { id: neighborScroll; view: list }
            opacity: neighborsMotion.progress
            transform: Translate { y: neighborsMotion.offset }
            x:12; y:98; width:parent.width-24; height:Math.max(0,actions.y-y-(atlas.pages?50:6))
            clip:true; model:atlas.results
            onCurrentIndexChanged:if(activeFocus && currentIndex>=0 && atlas.showPreview)
                atlas.highlight(atlas.results[currentIndex])
            Keys.onReturnPressed:if(currentItem)atlas.activate(currentItem.modelData)
            Keys.onEnterPressed:if(currentItem)atlas.activate(currentItem.modelData)
            Keys.onSelectPressed:event=>{if(currentItem && !event.isAutoRepeat)atlas.activate(currentItem.modelData)}
            Keys.onPressed:event=>camera.handleKey(event)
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
                objectName:"atlasResultGroup"
                x:8; width:list.width-16; height:32
                text:atlas.matchReason ? atlas.matchReason+" · "+section : atlas.sectionName(section)
                elide:Text.ElideMiddle
                color:atlas.mood.secondary; font.pixelSize:14
            }
            delegate:C.Button {
                id:neighbor
                required property var modelData
                required property int index
                width:list.width; height:39; horizontalPadding:10
                text:modelData.title
                Accessible.description:[atlas.matchReason ? "Matched "+atlas.matchReason : "",
                    query.text.trim() && !modelData.label ? atlas.sectionName(modelData.group) : ""].filter(Boolean).join(". ")
                onClicked:{
                    if (!atlas.showPreview || modelData.label) { atlas.selectResult(modelData); return }
                    list.currentIndex=index
                    atlas.highlight(modelData)
                    list.forceActiveFocus(Qt.MouseFocusReason)
                }
                onDoubleClicked:if(atlas.showPreview && !modelData.label) atlas.activate(modelData)
                readonly property bool previewing: hovered && !neighborScroll.scrolling
                onPreviewingChanged: {
                    if (previewing) atlas.hot=modelData.index
                    else if (atlas.hot===modelData.index) atlas.hot=-1
                }
                contentItem:Item {
                    readonly property int count:neighbor.modelData.uses || atlas.rows[neighbor.modelData.index]?.descendants || 0
                    Caption {height:parent.height; width:parent.width-total.width; text:neighbor.text; color:neighbor.background.ink}
                    Caption {
                        id:total; anchors.right:parent.right; height:parent.height
                        text:parent.count ? "  "+parent.count.toLocaleString(Qt.locale(),"f",0) : ""
                        color:neighbor.background.secondary; font.pixelSize:14
                    }
                }
                background:ControlFrost {
                    chosen:atlas.showOrbit ? !!carousel.front && atlas.rowId(neighbor.modelData)===carousel.front :
                        atlas.showPreview && !!atlas.previewId && atlas.rowId(neighbor.modelData)===atlas.previewId
                    bright:false; mood:atlas.finishColors; hovered:neighbor.previewing && !atlas.showOrbit; pressed:neighbor.down
                    keyboard:neighbor.visualFocus || (list.activeFocus && neighbor.ListView.isCurrentItem &&
                        (!atlas.showPreview || chosen || !!neighbor.modelData.label))
                }
            }
            C.ScrollBar.vertical:C.ScrollBar {}
        }
        Flow {
            id:actions
            x:14; width:parent.width-28; y:parent.height-height-14; spacing:6
            Action {
                id:openAction
                objectName:"atlasOpen"
                text:atlas.showBrowse && atlas.selected.canCreate && !atlas.privateView ? "Organize" : atlas.privateView ? (atlas.showPreview ? "Show on graph" : "Inspect") :
                    atlas.showPreview ? (atlas.detail?.version?"Read version":"Open") : atlas.inTopic?"Back":atlas.selected.version?"Read version":"Open"
                enabled:atlas.available && !atlas.addressing && (!atlas.showPreview || !!atlas.detail)
                onClicked:atlas.openSelection()
                KeyNavigation.up:list; KeyNavigation.left:list
                KeyNavigation.right:newCrux.visible ? newCrux : editProject.visible ? editProject :
                    metaPane.folderButton.visible && metaPane.folderButton.enabled ? metaPane.folderButton : markAction
            }
            Action {
                id:newCrux
                objectName:"atlasNewCrux"; text:"New Crux"
                readonly property string destination:atlas.currentId===atlas.navigation?.destinations?.ids?.home ?
                    atlas.navigation.destinations.ids.library : atlas.selected.canCreate ? atlas.currentId : ""
                visible:!!destination && !atlas.privateView && !atlas.inTopic && !atlas.finding &&
                    (!atlas.showPreview || atlas.previewId===atlas.currentId)
                enabled:atlas.canStep && !atlas.navigation?.busy
                onClicked:atlas.homeScene.createInAtlas(atlas,destination)
                KeyNavigation.up:list; KeyNavigation.left:openAction
                KeyNavigation.right:metaPane.folderButton.visible && metaPane.folderButton.enabled ? metaPane.folderButton : null
            }
            Action {
                text:"Browse"; visible:atlas.showPreview && !!atlas.detail?.garden && atlas.previewId!==atlas.currentId
                onClicked:atlas.browsePreview()
            }
            Action {
                id:editProject
                objectName:"atlasBuilder"; text:"Builder"
                visible:!atlas.privateView && !!atlas.selected.note && (!atlas.showPreview || atlas.previewId===atlas.currentId)
                enabled:atlas.available && !atlas.navigation?.busy
                onClicked:atlas.homeScene.visitView("builder",atlas.currentId)
                KeyNavigation.up:list; KeyNavigation.left:openAction
                KeyNavigation.right:invite.visible ? invite : markAction
            }
            Action {
                id:invite
                objectName:"atlasInvite"; text:"Invite to build"
                visible:editProject.visible && !!atlas.selected.builder && !!atlas.homeScene?.canVisit && !atlas.homeScene.television
                enabled:atlas.canStep && !atlas.navigation?.busy
                onClicked:{
                    if (!atlas.navigation.inviteProject(atlas.currentId,atlas.revision,atlas.paneIndex)) {
                        atlas.feedback="Connect is busy. Try again."
                        inviteNotice.restart()
                    }
                }
                KeyNavigation.up:list; KeyNavigation.left:editProject; KeyNavigation.right:markAction
            }
            Action {
                id:markAction; visible:editProject.visible
                KeyNavigation.up:list; KeyNavigation.left:invite.visible ? invite : editProject
                text:"Mark version"; enabled:atlas.available
                onClicked:atlas.markVersion()
            }
        }
    }
    Timer { id:restored; interval:3500 }
    Timer { id:inviteNotice; interval:4200; onTriggered:atlas.feedback="" }
    onFeedbackChanged:inviteNotice.stop()
    Rectangle {
        z:5; anchors.horizontalCenter:parent.horizontalCenter; y:64
        width:Math.min(parent.width-28,statusText.implicitWidth+36); height:44
        visible:!!atlas.feedback || restored.running
        radius:height/2; color:atlas.mood.panel
        Caption {
            id:statusText; anchors.fill:parent; horizontalAlignment:Text.AlignHCenter
            text:atlas.feedback || "Version restored. Undo is available in Library."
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
                font.pixelSize:atlas.mood.type.topicTitle; height:36; width:parent.width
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
                width:parent.width;height:34;font.pixelSize:atlas.mood.type.topicTitle
                text:version.confirming?"Restore this version?":version.current?"Current note":atlas.selected.title || "Versions"
            }
            Caption {
                width:parent.width; height:42; wrapMode:Text.WordWrap
                color:atlas.mood.secondary
                text:atlas.stale?"This note changed. Close and review the version again.":
                     version.confirming?"This replaces the note text. You can undo it in Library.":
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
    Shortcut {sequence:"Escape";enabled:atlas.selectedPane && atlas.enabled && !atlas.blocked; onActivated:(query.text || atlas.within)?atlas.clearSearch():atlas.dismissed()}
}
