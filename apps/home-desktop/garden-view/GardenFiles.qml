import QtQuick
import "Palettes.js" as Palette
import QtQuick.Controls as C
import QtQuick.Dialogs as Native
import "Library.js" as Lib

Item {
    id: ui
    objectName:"fileManager"
    required property var host
    readonly property alias sidePanel: pane
    required property var field
    readonly property var theme:host.mood
    readonly property var rows:host.rows
    readonly property int chosen:host.current
    readonly property int folder:rows[chosen].garden?chosen:rows[chosen].parent
    readonly property bool small:host.compactView
    readonly property int gap:small?10:20
    // Columns is a browsing session across folders. Leave each folder's
    // preferred layout alone until a regular layout is explicitly picked.
    property bool columns:false
    readonly property string mode:trash?"List":columns?"Columns":rows[folder].layout || "Grid"
    readonly property bool linear:mode==="List" || mode==="Columns"
    readonly property bool dialogVisible: liveLibrary.visible || mediaCopy.visible || exportLocations.visible || remotePicker.picking || camera.showing || sheet.visible || review.visible
    readonly property bool dialogReady: exportLocations.opened || (sheet.opened && !review.visible) || (review.opened && !sheet.visible)
    // A dismissed sheet can still be fading. It no longer owns the draft
    // or blocks a new request, but Qt still routes pointer input to it.
    readonly property bool editing: liveLibrary.visible || mediaCopy.visible || !!host.homeScene?.inCompanions || exportLocations.visible || remotePicker.picking || camera.showing || filters.showing || find.activeFocus || (sheet.visible && !sheet.exit.running) ||
                                    (review.visible && !review.exit.running)
    readonly property var searchMatches: find.text.trim() ? items : null
    property string requestedId:""
    property var page:null
    // Only update the pager when the count finishes. Replacing the page
    // would reset delegates, keyboard focus and the scroll position.
    property string requestedFilter:""
    property string countingFilter:""
    property int countRequest:0
    property int countedTotal:-1
    readonly property bool counting:!!page?.counting && countedTotal<0
    readonly property int pageTotal:page?.total ?? countedTotal
    readonly property bool canCount:counting && countingFilter===filterKey && !offline &&
            !externalChange && !busy && visible && !host.navigator && !draftToken && recoverySlot<0
    // Give Qt a chance to present and accept input on the first shelf.
    Timer { id:firstCount; interval:35; onTriggered:ui.continueCount() }
    onCanCountChanged: if (canCount) firstCount.restart()
    function continueCount() {
        if (!canCount || countRequest) return
        countRequest=fileSession.countShelf(find.text,revision)
        if (!countRequest) unavailable()
    }
    readonly property string filterKey: JSON.stringify([find.text,trash,favorites,collection?.role,sortByName])
    property var scan:null
    property int requestedStart:0
    onFilterKeyChanged: {
        lastLayout=null
        countingFilter=""
        scan=null
        returning=null
        if (!host.navigator && !fixedClock && !draftToken) {
            refreshPage.restart()
            Qt.callLater(refreshPage.submitFilter)
        }
    }
    // A pending shelf refresh must not advance the revision of a reviewed
    // copy. Only a fresh access check may authorize a newer revision.
    property bool refreshAfterReview:false
    onRecoverySlotChanged: if (recoverySlot<0 && refreshAfterReview) {
        refreshAfterReview=false
        refreshPage.restart()
    }
    Timer {
        id:refreshPage; interval:filters.filtering?35:150
        // Coalesce filter changes on the next event turn, after navigation
        // has had a chance to cancel the timer. Preserve the text debounce
        // and the timed retry when another command owns the reply slot.
        function submitFilter() {
            if (refreshPage.running && filters.filtering && !ui.busy) refreshPage.refresh()
        }
        onTriggered: refresh()
        function refresh() {
            if ((!ui.page && !filters.filtering && !ui.scan) || ui.offline || (ui.job && !ui.importing) || !ui.visible || ui.draftToken) return
            if (ui.recoverySlot>=0) { ui.refreshAfterReview=true; return }
            if (ui.busy) {restart(); return}
            ui.loadPage(ui.scan ? ui.requestedId : host.currentId,ui.scan ? ui.requestedStart : 0)
        }
    }
    function scope(id,start) {
        return {id:id,start:start,query:find.text,trash:trash,favorites:favorites,
                collection:collection?.role || "",sort:sortByName}
    }
    function loadPage(id,start,locate=false) {
        if (busy || offline) return
        refreshPage.stop()
        command="read"
        requestedId=id
        requestedFilter=filterKey
        requestedStart=start
        busy=true
        const spec=scope(id,start)
        if (locate) spec.locate=true
        else if (returning?.id===id) {
            spec.anchors=returning.anchors
            if (returning.query!==undefined) {
                spec.query=returning.query
                spec.trash=returning.trash
                spec.favorites=returning.favorites
                spec.collection=returning.collection?.role || ""
                spec.sort=returning.sort
            }
        }
        if (!fileSession.send({op:"read",revision:revision,firstRows:!returning,shelf:spec})) unavailable()
    }
    // Shelf positions change on every fetch. Keep history by stable identity.
    property var visits:[]
    property int location:-1
    property var returning:null
    function shelfId(slot) { return rows[items[slot]]?.id }
    function captureShelf(entry,slot) {
        if (!entry || entry.id!==host.currentId || !shelfId(slot)) return
        const tile=slot===shelf.currentIndex ? shelf.currentItem : shelf.itemAtIndex(slot)
        entry.anchors=[shelfId(slot),shelfId(slot+1),shelfId(slot-1)].filter(Boolean)
        entry.offset=tile ? tile.y-shelf.contentY : 0
    }
    function saveShelf(slot=shelf.currentIndex) {
        if (page) captureShelf(visits[location],slot)
    }
    // Files stays mounted under Atlas. Retain identities rather than delegate
    // indices, since another client may change the shelf during the detour.
    property var atlasReturn:null
    readonly property bool canShowAtlas:!host.navigator && host.embedded && host.homeScene.linked &&
            !fixedClock && !trash && !selecting && !importing && !busy && !offline && !externalChange
    function shelfPosition(slot=shelf.currentIndex) {
        const entry={id:host.currentId,start:page?.start || 0,filter:filterKey}
        captureShelf(entry,slot)
        return entry
    }
    // Search and collection views keep their own address, but opening a
    // real item scopes a conversation to its current Library identity.
    readonly property var conversationItem: !offline && !externalChange && !trash && !selecting &&
        chosen>0 && rows[chosen] && !Lib.hidden(rows,chosen) && (!collection || host.expanded) ?
        rows[chosen] : null
    readonly property string locationAddress: {
        if (!host.embedded || host.navigator || !host.homeScene.linked || gardenNav.privateAtlas) return ""
        if (review.visible || (sheet.visible && dialog==="Migrate") || waitingForMigration)
            return host.homeScene.placeFor("migrate")?.address || ""
        if (collection && !host.expanded) return host.homeScene.placeFor(collection.role)?.address || ""
        const ids=gardenNav.destinations.ids
        if (!ids || !rows[chosen]) return ""
        // A filter or a multi-selection is a view, never a synthetic Crux.
        if (trash || favorites || searching) return host.homeScene.placeFor("library")?.address || ""
        const index=selecting ? folder : chosen
        const row=rows[index]
        if (!row || Lib.hidden(rows,index)) return ""
        if (index===0) return host.homeScene.placeFor("library")?.address || ""
        return host.homeScene.addressOf(row.id,row.parent===0 ? ids.library : rows[row.parent]?.id || "")
    }
    function showInAtlas(i) {
        if (!canShowAtlas || !rows[i] || Lib.hidden(rows,i)) return
        const entry=shelfPosition(items.indexOf(i))
        host.homeScene.openMap(false,i===0 ? gardenNav.destinations.ids.library : rows[i].id)
        if (host.homeScene.mapOpen) atlasReturn=entry
        else toast("Atlas is busy. Try again.")
    }
    readonly property bool resumeShelf:!!atlasReturn && !host.homeScene.mapOpen &&
            (!host.homeScene.filesOpen || (enabled && !busy && !externalChange && !dialogVisible && !shelf.reflow))
    onResumeShelfChanged: if (resumeShelf) Qt.callLater(function(){
        if (!ui.resumeShelf) return
        const entry=ui.atlasReturn
        ui.atlasReturn=null
        if (!host.homeScene.filesOpen || ui.offline || entry.id!==host.currentId || entry.filter!==ui.filterKey) return
        if (ui.page && entry.anchors) {
            ui.returning=entry
            ui.loadPage(entry.id,entry.start)
        } else ui.restoreShelf(entry)
    })
    function restoreShelf(entry) {
        if (!entry?.anchors || entry.id!==host.currentId || !paneShown) return
        if (!items.length) { find.forceActiveFocus(Qt.TabFocusReason); return }
        let slot=-1
        for (const id of entry.anchors) {
            slot=items.findIndex(i=>rows[i]?.id===id)
            if (slot>=0) break
        }
        shelf.cancelFlick()
        shelf.forceLayout()
        shelf.currentIndex=Math.max(0,slot)
        shelf.positionViewAtIndex(shelf.currentIndex,GridView.Contain)
        shelf.forceLayout()
        if (slot>=0 && shelf.currentItem) {
            // The cover may still be leaving as this page arrives. Clamp to
            // the final viewport, not a transient one-row opening.
            const height=shelf.height+(cover.height+12)*(coverMotion.progress-(showCover?1:0))
            const y=Math.max(0,Math.min(entry.offset,height-shelf.cellHeight))
            const bottom=shelf.originY+Math.max(0,shelf.contentHeight-height)
            shelf.contentY=Math.max(shelf.originY,Math.min(bottom,shelf.currentItem.y-y))
        }
        keys=true
        shelf.forceActiveFocus(Qt.TabFocusReason)
    }
    function rememberPage(id,start,replace=false) {
        const entry=scope(id,start)
        entry.collection=collection ? {role:collection.role,title:collection.title} : null
        if (location<0 || (!replace && visits[location]?.id!==id)) {
            visits=visits.slice(0,location+1).concat(entry).slice(-50)
            location=visits.length-1
        } else visits[location]=entry
    }
    function stepPage(direction) {
        const entry=visits[location+direction]
        if (!entry || busy || offline) return
        saveShelf()
        location+=direction
        selected()
        // Keep the visit private until the owner confirms its destination.
        returning=entry
        loadPage(entry.id,entry.start)
    }
    function goTo(id) {
        if (busy || offline) return
        const slot=page.ids.indexOf(id)
        saveShelf(slot<0 ? shelf.currentIndex : slot)
        selected()
        loadPage(id,0)
    }
    readonly property var items: {
        if (host.navigator || scan) return []
        if (page) {
            const positions=new Map(rows.map((r,i)=>[r.id,i]))
            return page.ids.map(id=>positions.get(id)).filter(i=>i!==undefined)
        }
        let ids=Lib.members(rows,folder,find.text,trash,collection?.role || "",favorites)
        if (sortByName) ids.sort((a,b)=>rows[a].title.localeCompare(rows[b].title))
        return ids
    }
    property bool sortByName:false
    property bool trash:false
    property bool favorites:false
    property bool canUndo:false
    property bool canRedo:false
    property bool selecting:false
    property var selection:[]
    property int anchorItem:-1
    property string batchOp:""
    property string pendingRequest:""
    readonly property bool canSelect:!fixedClock && paneShown && !importing && !busy && !offline && !searching && !favorites && !trash && items.length>0
    function finishSelection() {
        selecting=false
        selection=[]
        anchorItem=-1
        batchOp=""
    }
    function toggle(i,range=false) {
        if (!canSelect || !items.includes(i) || rows[i].modifiable===false) return
        selecting=true
        const first=items.indexOf(anchorItem), last=items.indexOf(i)
        if (range && first>=0) {
            selection=items.slice(Math.min(first,last),Math.max(first,last)+1).filter(i=>rows[i].modifiable!==false)
        } else {
            anchorItem=i
            selection=selection.includes(i)?selection.filter(x=>x!==i):selection.concat(i)
        }
    }
    function selectAll() {
        if (!canSelect) return
        selecting=true
        selection=items.filter(i=>rows[i].modifiable!==false)
        anchorItem=items[0]
    }
    function pick(op) {
        batchOp=op
        menu("Move",folder)
        picker=folder
    }
    function runBatch(op,to) {
        if (!canSelect || !selection.length) return
        const value={op:op,ids:selection.map(i=>rows[i].id),to:rows[to].id}
        apply("batch",folder,value,op==="trash"?folder:to)
    }
    function hasDraft(title) { return sheet.visible && titleInput.text===title }
    function closeDraft() { sheet.close() }
    property var collection:null
    // Only a native Apps visit opens this sheet. Text sent to Gyro is
    // never interpreted as a request to choose a source.
    property bool waitingForMigration:false
    property bool waitingForGog:false
    function openGogBackup() {
        if (offline || importing || sheet.visible) return
        if (busy) { waitingForGog=true; return }
        if (job) { review.open(); return }
        if (host.expanded) host.showCrux(false)
        selected()
        setMode(host.embedded || small ? 0 : 1)
        chooseExport("gog")
    }
    function openMigration() {
        if (offline || importing || sheet.visible) return
        if (busy) { waitingForMigration=true; return }
        if (job) { review.open(); return }
        if (host.expanded) host.showCrux(false)
        selected()
        setMode(host.embedded || small ? 0 : 1)
        menu("Migrate",0)
    }
    function openCollection(app) {
        if (offline || editing || (job && !importing)) return
        if (host.expanded) host.showCrux(false)
        setMode(host.embedded || small ? 0 : 1)
        visit(0)
        collection=app
    }
    function revealInGarden() {
        const row=rows[chosen]
        if (!row || busy || offline || (job && !importing) || !host.embedded || Lib.hidden(rows,chosen)) return
        host.revealRequested(row.id,!!row.garden)
    }
    // Borrow the single Files session for a reveal. Save only view state
    // and identities, never the rows or the preview from a prior revision.
    property var folderVisit:null
    property string pendingReveal:""
    function showInFolder(id,origin,libraryRoot=false) {
        if (!id || offline || importing || job || editing || selecting || dialogVisible ||
                folderVisit || (busy && revision) || externalChange || scan) return false
        const entry=atlasReturn || shelfPosition()
        const place=scope(entry.id,entry.start)
        place.collection=collection
        folderVisit={origin,entry,place,visits,location,columns,libraryRoot,wanted:host.wanted,mapOnly:host.mapOnly,
                     journal:host.journal.map(i=>rows[i]?.id),cursor:host.cursor}
        atlasReturn=null
        pendingReveal=id
        if (!busy) Qt.callLater(revealFile)
        return true
    }
    function revealFile() {
        if (!folderVisit || !pendingReveal || busy) return
        if (job || offline) { pendingReveal=""; toast("Item unavailable"); return }
        if (host.expanded) host.showCrux(false)
        selected()
        sortByName=false
        refreshPage.stop()
        if (!paneShown) setMode(host.embedded || small ? 0 : 1)
        visits=[]; location=-1
        if (folderVisit.libraryRoot) {
            const id=pendingReveal===gardenNav.destinations.ids.library ? rows[0].id : pendingReveal
            pendingReveal=""
            if (page) loadPage(id,0)
            else {
                const index=rows.findIndex(row=>row.id===id && row.garden)
                if (index<0) { toast("Folder unavailable"); return }
                host.journal=[index]; host.cursor=0
                host.choose(index,false)
            }
        } else if (page) loadPage(pendingReveal,0,true)
        else finishReveal()
    }
    function finishReveal() {
        const id=pendingReveal
        pendingReveal=""
        const index=rows.findIndex(row=>row.id===id)
        if (index<0 || rows[index].garden || Lib.hidden(rows,index) || (page && !page.ids.includes(id))) {
            toast("Item unavailable")
            return
        }
        // Focus the containing folder in the graph and its child on the
        // shelf. Selecting the file as the container would open a cover and
        // push the last row out of a compact viewport.
        const parent=rows[index].parent
        host.choose(parent,false)
        host.journal=[parent]; host.cursor=0
        if (page) rememberPage(host.currentId,page.start,true)
        const slot=items.indexOf(index)
        if (slot<0) { toast("Item unavailable"); return }
        shelf.forceLayout()
        shelf.currentIndex=slot
        shelf.positionViewAtIndex(slot,GridView.Center)
        keys=true
        shelf.forceActiveFocus(Qt.TabFocusReason)
    }
    function backToAtlas() {
        if (busy || importing || dialogVisible) return
        const state=folderVisit
        folderVisit=null
        pendingReveal=""
        selected()
        columns=state.columns
        host.wanted=state.wanted; host.mapOnly=state.mapOnly
        visits=state.visits; location=state.location
        const entry=state.entry
        const place=state.place
        if (page && !offline && entry.id) {
            returning=Object.assign({},place,entry)
            loadPage(entry.id,entry.start)
        } else if (!page && !offline) {
            const index=rows.findIndex(row=>row.id===entry.id)
            const valid=index>=0 && !Lib.hidden(rows,index)
            host.choose(valid ? index : 0,false)
            const indices=new Map(rows.map((row,i)=>[row.id,i]))
            const available=state.journal.map(id=>indices.get(id)).map(i=>i!==undefined && !Lib.hidden(rows,i) ? i : -1)
            host.journal=valid ? available.filter(i=>i>=0) : [0]
            host.cursor=Math.max(0,available.slice(0,state.cursor+1).filter(i=>i>=0).length-1)
            if (!valid || !host.journal.length) { host.journal=[host.current]; host.cursor=0 }
            if (valid) {
                find.text=place.query; trash=place.trash; favorites=place.favorites
                collection=place.collection; sortByName=place.sort
            }
        }
        host.homeScene.returnFromFolder(state.origin)
        if (state.origin.filesOpen && !offline) atlasReturn=entry
    }
    property string destination: ""
    function openDestination(id) {
        if (offline || editing || (job && !importing)) return
        if (busy || externalChange) { destination=id; return }
        const index=rows.findIndex(row=>row.id===id)
        if (page && index<0) {
            destination=id
            loadPage(id,0)
            return
        }
        if (index<0 || Lib.hidden(rows,index)) { toast("Item unavailable"); return }
        if (host.expanded) host.showCrux(false)
        setMode(host.embedded || small ? 0 : 1)
        visit(index)
        if (!rows[index].garden) host.showCrux(true)
    }
    // Wait for the real Library snapshot. No draft or example is created
    // by the tour. The ordinary New note sheet owns editing and saving.
    property bool guideRequested:false
    property bool guideWriting:false
    readonly property bool guideReady:guideRequested && visible && !!revision && !busy && !offline &&
        !externalChange && !job && !importing && !editing && !trash && !searching && !selecting &&
        !!rows[folder]?.garden && !host.expanded
    onGuideReadyChanged:if (guideReady) Qt.callLater(offerGuideNote)
    function offerGuideNote() {
        if (!guideReady || !host.homeScene?.filesOpen) return
        guideRequested=false
        guideWriting=true
        menu("New note",folder)
    }
    function openRequest(request) {
        if (!request && collection && !editing) selected()
        if (!request || offline) return
        if (busy) { pendingRequest=request; return }
        if (job || importing || editing || host.expanded) return
        apply("gyro",0,request)
    }
    property string gyroAccess:"off"
    property string gyroLimit:"off"
    property string draftToken:""
    function showShortcut(reply) {
        if (reply.error) { toast(reply.error); return }
        setMode(host.embedded || small ? 0 : 1)
        // A paged visit starts a new read. Keep a draft in the current
        // revision until the owner has consumed its confirmation token.
        if (!page) visit(0)
        else selected()
        if (reply.action==="find") {
            find.text=reply.title
            find.forceActiveFocus()
        } else if (reply.action==="draft") {
            menu(reply.garden?"New folder":"New note",0)
            draftToken=reply.token
            titleInput.text=reply.title
            if (!reply.garden && reply.description) {
                loadNote(reply.description)
                noteInput.cursorPosition=0
            }
        }
    }
    // The owner may return a new revision and different row slots on a
    // rejected write. A retry still belongs to the original field and parent.
    property var draftTarget:null
    property bool submittingNote:false
    property int recoverySlot:-1
    property bool confirmDiscard:false
    readonly property var recoveryActions: !host.embedded || fixedClock || !fileSession || offline || trash || !revision ? [] :
        Array.from({length:fileSession.draftCount},(_,i)=>fileSession.draftCount===1?"Recover note":"Recover note "+(i+1))
    function keepInterruptedNote() {
        if (!host.embedded || !draftTarget || (!submittingNote && (!sheet.visible || sheet.exit.running))) return false
        const edit=dialog==="Edit note"
        if (edit ? noteValue()===draftTarget.original :
            dialog!=="New note" || (!titleInput.text && !noteValue())) return false
        return fileSession.keepDraft(recoverySlot,draftTarget.id,edit,
                                     edit?draftTarget.title:titleInput.text,noteValue())
    }
    // A recovery preview borrows the editor until the library changes.
    // Preserve edits under the original identity and clear even hidden fields.
    function closeRecovery(keep) {
        if (recoverySlot<0) return
        if (keep) fileSession.keepDraft(recoverySlot,draftTarget.id,false,titleInput.text,noteValue())
        recoverySlot=-1
        draftTarget=null
        titleInput.text=""
        loadNote("")
        confirmDiscard=false
    }
    function sourceField(name,row) {
        if (name==="Edit note") return row.description
        if (name==="Tags") return JSON.stringify(row.tags || [])
        return row.title
    }
    // Import has its own reply. Browsing retains the single foreground slot.
    function spaceLabel(n) {
        return n>=1073741824 ? (n/1073741824).toFixed(1)+" GiB" : Math.ceil(n/1048576)+" MiB"
    }
    function requiredSpaceLabel(bytes) {
        if (bytes<1073741824) return spaceLabel(bytes)
        // Round up so the suggested cleanup can meet the estimate.
        return (Math.ceil(bytes*10/1073741824)/10).toFixed(1)+" GiB"
    }
    property string importOp:""
    // Remember the selected source only, never the rejected local path.
    property string inspectingDownload:""
    readonly property bool importing: importOp!==""
    property string importStatus:""
    property var deferredImport:null
    property bool busy:false
    // Files loses input before its exit animation finishes. A paused
    // review must not reopen over Home during that fade. Recheck on
    // re-entry even if the user returned before the pane disappeared.
    function reopenReview() {
        if (visible && enabled && !offline && job && !importing && !busy &&
            !sheet.visible && !review.visible) review.open()
    }
    onEnabledChanged:if (enabled && job) Qt.callLater(reopenReview)
    onVisibleChanged: {
        if (!visible) {
            waitingForMigration=false
            waitingForGog=false
            abandonDropbox()
            if (organizer.shown) organizer.reset()
        }
        else reopenReview()
    }
    onBusyChanged: if (!busy && (waitingForMigration || waitingForGog)) Qt.callLater(function() {
        if (ui.waitingForGog) {
            ui.waitingForGog=false
            if (ui.host.homeScene?.filesOpen) ui.openGogBackup()
            return
        }
        if (!ui.waitingForMigration) return
        ui.waitingForMigration=false
        if (ui.host.homeScene?.filesOpen) ui.openMigration()
    })
    property bool pausing:false
    function pauseMigration() {
        if (importOp!=="migrate" || pausing || offline) return
        pausing=fileSession.pauseMigration()
        if (!pausing) notice="Couldn’t request a pause. Try again."
    }
    property bool offline:false
    property string revision:""
    property int tagging:0
    function cancelTags() {
        if (tagging) fileSession.chat({id:0,op:"cancel",target:tagging})
        tagging=0
    }
    property var clipboard:null
    function copyItem(i,cut) {
        clipboard={id:rows[i].id,parent:rows[rows[i].parent]?.id}
        cutting=cut
    }
    property bool cutting:false
    property int dragId:-1
    property int dropId:-1
    property point dragPoint
    property string notice:""
    property var job:null
    property var cloudChecks:({})
    property var sourceReviews:[]
    readonly property bool sourceChecksVisible:sheet.visible && sheet.showingChecks
    readonly property bool reviewWarning:sourceReviews.some(item=>item.unsaved ||
        item.outcome==="failed" || item.outcome==="interrupted")
    function reviewTime(value){
        return value?Qt.formatDateTime(new Date(value),"MMM d, yyyy   h:mm:ss ap"):"None yet"
    }
    function checkLabel(provider){
        const name=provider==="drive"?"Drive":"Dropbox"
        return cloudChecks[provider]?.state==="off"?"Check "+name+" every 15 min":"Stop "+name+" checks"
    }
    function checkNote(provider){
        const check=cloudChecks[provider]
        if(!check || check.state==="off")return ""
        const name=provider==="drive"?"Drive":"Dropbox"
        if(check.state==="changed")return name+" has changes to review."
        if(check.state==="unavailable")return name+" check unavailable. Will retry."
        return name+" checked at "+Qt.formatTime(new Date(check.checked),"h:mm ap")+"."
    }
    readonly property string checksNote:[checkNote("drive"),checkNote("dropbox")].filter(Boolean).join(" ")
    property bool driveConnected:false
    property string driveState:""
    readonly property bool driveWaiting:driveState==="waiting"
    readonly property string driveLabel:driveWaiting?"Cancel Google sign-in":driveConnected?"Disconnect Google Drive":"Connect Google Drive"
    function toggleDrive(){
        apply(driveWaiting || driveConnected ? "disconnectDrive":"connectDrive",0,null)
    }
    readonly property bool reviewingDrive:job?.cloud?.provider==="Google Drive"
    property var oneDriveRule:null
    property string oneDriveState:""
    property bool oneDriveConnected:false
    property var oneDrivePrompt:null
    readonly property bool oneDriveWaiting:oneDriveState==="waiting"
    // Only a sign-in begun on the visible page belongs to it. Leaving the
    // page must not disconnect a session that was already established.
    property bool oneDriveRequested:false
    readonly property bool oneDrivePageActive:visible && !offline && !host.navigator &&
        (oneDrivePage.visible || reviewAccount.visible)
    onOneDrivePageActiveChanged:if (!oneDrivePageActive) abandonOneDrive()
    function toggleOneDrive() {
        if (!oneDrivePageActive || busy || importing || cancellingSignIn) return
        if (oneDriveWaiting) { abandonOneDrive(); return }
        if (oneDriveConnected || signingIn || driveWaiting) return
        oneDriveRequested=true
        apply("connectOneDrive",0,null)
    }
    function abandonOneDrive() {
        if (!oneDriveRequested) return
        oneDriveRequested=false
        oneDrivePrompt=null
        cancellingSignIn="disconnectOneDrive"
    }
    // A shelf read or the initial connect reply can own the command slot.
    // Disconnect even if the phone approved while that reply was in flight.
    // The owner allows just one pending sign-in across providers.
    property string cancellingSignIn:""
    readonly property bool cancelSignInReady:!!cancellingSignIn && !busy && !offline && !importing
    onCancelSignInReadyChanged:if (cancelSignInReady) Qt.callLater(function(){
        if (ui.cancelSignInReady) ui.apply(ui.cancellingSignIn,0,null)
    })
    readonly property bool reviewingOneDrive:job?.cloud?.provider==="OneDrive" || job?.cloud?.provider==="onedrive"
    // Sign-in alone cannot authorize a staged review or a paused copy.
    readonly property bool reviewSignedIn:reviewingOneDrive ? oneDriveConnected :
        reviewingDrive ? driveConnected : dropboxConnected
    readonly property bool reviewConnected:reviewSignedIn && !!job?.cloud?.review
    readonly property bool reviewLocked:!!job?.cloud && !reviewConnected
    readonly property bool storagePause:reviewConnected && !!job?.needsSpace
    readonly property string cloudName:reviewingOneDrive || exportReport?.oneDrive ? "OneDrive" :
        reviewingDrive || exportReport?.drive ? "Google Drive" : "Dropbox"
    property bool dropboxConnected:false
    property string dropboxState:""
    property bool dropboxDevice:false
    property var dropboxPrompt:null
    property bool dropboxRequested:false
    readonly property bool deviceWaiting:dropboxDevice && signingIn
    readonly property bool reviewingDropbox:!!job?.cloud && !reviewingDrive && !reviewingOneDrive
    readonly property bool dropboxPage:visible && !offline && !host.navigator &&
        ((sheet.visible && dialog==="Migrate" && !sheet.showingChecks && !sheet.showingOneDrive && !sheet.showingUsb) ||
         (review.visible && reviewingDropbox))
    onDropboxPageChanged:if (!dropboxPage) abandonDropbox()
    function abandonDropbox() {
        if (!dropboxRequested) return
        dropboxRequested=false
        dropboxPrompt=null
        cancellingSignIn="disconnectDropbox"
    }
    readonly property bool signingIn:dropboxState==="waiting"
    readonly property string signInLabel:signingIn?"Cancel sign-in":dropboxConnected?"Disconnect Dropbox":"Connect Dropbox"
    readonly property string connectionNote:dropboxDevice && !driveWaiting ?
        (dropboxConnected ? "Dropbox is connected for this session. Review before copying." :
        (dropboxState==="failed"?"Sign-in ended. Try again. ":"")+
        "Use your phone to allow read access to your personal Dropbox account and files for this session. Review here before copying.") :
        (signingIn || driveWaiting)?"Finish signing in through your browser. No files will download yet.":
        driveState==="failed"?"Google sign-in ended. Connect again to continue.":
        dropboxState==="failed"?"Dropbox sign-in ended. Connect again to continue.":
        (cloudChecks.drive || cloudChecks.dropbox)?"Checks look for changes this session only. You choose when to copy.":
        (driveConnected || dropboxConnected)?"Connected for this session. Local copies stay here.":
        "Allow read access in your browser. Review files here before downloading."
    function toggleDropbox(){
        if (busy || offline || importing || driveWaiting || oneDriveWaiting || cancellingSignIn) return
        if (deviceWaiting && dropboxRequested) { abandonDropbox(); return }
        if (dropboxDevice && !signingIn && !dropboxConnected) {
            if (!dropboxPage) return
            dropboxRequested=true
        } else {
            dropboxRequested=false
            dropboxPrompt=null
        }
        apply(signingIn || dropboxConnected ? "disconnectDropbox":"connectDropbox",0,null)
    }
    readonly property bool keepLocal:!!job?.cloud && (!!job.cloud.removed || !!job.incoming.held)
    property var activity:null
    property var copyCheck:null
    property string checkId:""
    property var copyDetail:null
    property string locatingCopy:""
    function showCheckedCopy(state,index,reveal=false){
        if (!copyCheck || busy || offline) return
        const value={checkId:checkId,state:state,index:index}
        if (reveal) value.expectedId=copyDetail.id
        receiptNotice=""
        locatingCopy=value.expectedId || ""
        apply("checkedCopy",0,value)
    }
    function selectCheckedCopy(id){
        const index=rows.findIndex(row=>row.id===id)
        if (index<0 || Lib.hidden(rows,index) || (page && !items.includes(index))) {
            toast("Copy unavailable. Check local copies again.")
            return
        }
        visit(index)
        const slot=items.indexOf(index)
        shelf.currentIndex=slot
        shelf.forceLayout()
        shelf.positionViewAtIndex(slot,GridView.Contain)
        shelf.forceActiveFocus()
    }
    readonly property bool checkingCopies:busy && command==="checkCopies"
    property string checkProgress:""
    function verifyLocalCopies(){
        if(!activity?.checkable || busy)return
        checkProgress="Checking local copies…"
        receiptNotice=""
        apply("checkCopies",0,{index:activity.index,stamp:activity.stamp})
    }
    property string receiptNotice:""
    function showTransfer(index) { apply("transferHistory",0,{index:index}) }
    property var exportReport:null
    function lockedReview(value) {
        return Object.assign({},value,{names:[],cloud:Object.assign({},value.cloud,{review:null,issue:null})})
    }
    function incomingReview(value) {
        // An earlier shelf or import reply may arrive before the fresh read.
        return (externalChange || cancellingSignIn) && value?.cloud ? lockedReview(value) : value || null
    }
    function clearCloudDetails() {
        // Session changes can arrive without a Files revision change. Clear
        // private paths before the exit animation or the next owner read.
        if (exportReport) {
            exportReport=null
            review.close()
        }
        if (job?.cloud) job=lockedReview(job)
    }
    readonly property var reviewIssue:exportReport?.issue ?? job?.cloud?.issue ?? job?.folderReview?.issue ?? null
    function showIssue(index) {
        if(!reviewIssue || index<0 || index>=reviewIssue.total) return
        if(exportReport) apply(exportReport.oneDrive?"oneDriveExports":exportReport.drive?"driveExports":"dropboxExports",0,{index:index})
        else if(job?.folderReview) apply("folderChange",0,{review:job.folderReview.review,index:index})
        else apply(reviewingOneDrive?"oneDriveIssue":reviewingDrive?"driveIssue":"dropboxIssue",0,{review:job.cloud.review,index:index})
    }
    readonly property int oversized:job?.cloud?.oversized ?? 0
    function confirmCopy() {
        if(exportReport || !job || (job.cloud && !reviewConnected)) return
        if(oversized && !reviewIssue)return
        const approval=job.gog && !job.started ? {approve:job.gog.review,files:job.count} :
            oversized ? {approve:job.cloud.review,deferExports:oversized} :
            job?.cloud && !job.started ?
            {approve:job.cloud.review,preserve:job.conflicts,downloadBytes:job.bytes,reviewNew:job.cloud.reviewNew,keepLocal:keepLocal,formats:job.cloud.formats ?? [],deferExports:job.cloud.blocked ?? 0} :
            job.conflicts && !job.started ? {approve:job.folderReview.review,preserve:job.conflicts} : null
        apply("migrate",folder,approval)
    }
    property var watchedFolder:null
    readonly property bool automaticCopies:watchedFolder?.automatic===true
    readonly property bool offersCopies:!automaticCopies && typeof watchedFolder?.offer==="string" && !!watchedFolder.offer
    property bool justWatched:false
    function copyAndWatch() { apply("migrate",0,{watch:true,approve:job.folderReview?.review,preserve:job.conflicts}) }
    function folderStatus() {
        const saved=watchedFolder
        if (!saved) return ""
        if (saved.state==="unavailable") return automaticCopies ?
            "Automatic copies paused. Reconnect the original folder to resume." :
            "Reconnect the original folder or stop watching it."
        if (saved.state==="checking") return "Checking folder…"
        if (saved.state==="changed") return automaticCopies ?
            "Waiting for a stable scan. Review changed, removed or held files manually." :
            "Changes detected. Review before copying."
        return "No changes detected. Checking every 15 minutes while Home runs."
    }
    property string command:""
    property int subject:0
    property int picker:0
    property var directory:null
    readonly property bool livePicker:host.embedded && !fixedClock
    function loadFolders(id,start=0) {
        if (busy || offline) return
        command="folders"
        busy=true
        const exclude=selecting?selection.map(i=>rows[i].id):[rows[subject].id]
        if (!fileSession.send({op:"folders",revision,id,start,exclude})) unavailable()
    }
    function placeHere() {
        if (busy || !directory) return
        const to=directory.id
        const op=selecting?"batch":"move"
        const value=selecting?{op:batchOp,ids:selection.map(i=>rows[i].id),to}:to
        const item=rows[selecting?folder:subject]
        sheet.close()
        busy=true
        command=op
        remembered=-1
        if (!fileSession.send({op,id:item.id,revision,value,expectedParent:rows[item.parent]?.id,
                              shelf:scope(to,0)})) unavailable()
    }
    property string dialog:""
    property int remembered:0
    property var previewText:null
    property var previewMedia:null
    function clearReader() {
        previewLinks=[]
        previewMedia=null
        previewText=null
        if (!fixedClock && fileMode) fileSession.releaseMedia()
    }
    function focusOriginal() {
        const at=items.indexOf(chosen)
        if (!paneShown || at<0) return
        keys=true
        shelf.currentIndex=at
        shelf.positionViewAtIndex(at,GridView.Contain)
        shelf.forceActiveFocus(Qt.TabFocusReason)
    }
    readonly property bool searching:!!collection || find.text.trim().length>0
    readonly property bool showCover:!selecting && !!rows[chosen].type && !trash && !favorites && !searching
    readonly property bool mapShown:host.layoutMode!==0
    readonly property bool paneShown:host.layoutMode!==2
    readonly property real stageWidth:mapShown && paneShown?width-pane.width-3*gap:width-2*gap

    function restore() {
        if (fixedClock) return
        busy=true
        command="read"
        if (!fileSession.start()) unavailable()
    }
    function unavailable() {
        if (offline) return
        clearCloudDetails()
        driveState=""; driveConnected=false
        pendingReveal=""
        const interrupted=(busy || importing) && revision!==""
        const retained=keepInterruptedNote()
        if (host.expanded) host.showCrux(false)
        oneDriveRequested=false; cancellingSignIn=""
        oneDrivePrompt=null; oneDriveRule=null; oneDriveState=""; oneDriveConnected=false
        dropboxPrompt=null; dropboxRequested=false
        dropboxState=""; dropboxConnected=false; dropboxDevice=false
        offline=true; busy=false; importOp=""; pausing=false
        // The service owns the checkpoint. Discard only this session's
        // review so Back can reach Retry even from the Stop confirmation.
        job=null
        deferredImport=null
        review.close()
        if (retained || dialog==="Migrate") sheet.close()
        canUndo=false; canRedo=false
        const retry=host.embedded ? "Go back and choose Retry." : "Quit and reopen Library."
        notice=retained ? "Draft kept until you quit. Go back, choose Retry, then open Library and choose Add → Recover note."
              : interrupted ? "Library stopped before confirming. "+retry+" Check what was saved in Library."
              : revision ? "Library disconnected. "+retry
              : "Couldn’t open Library. Close any other preview and check the local service."
    }
    function toast(text) { notice=text; dismiss.restart() }
    Timer { id:dismiss; interval:4500; onTriggered:if (!ui.offline) ui.notice="" }
    function preview(i) {
        clearReader()
        if (!busy && !fixedClock && rows[i].file) apply("preview",i,null,i)
    }
    function selected() {
        lastLayout=null
        finishSelection()
        keys=false; find.clear(); trash=false; favorites=false; collection=null
        shelfMotion.replay()
        shelf.positionViewAtBeginning()
        shelf.forceActiveFocus()
    }
    function visit(i) {
        if (i<0 || !rows[i] || Lib.hidden(rows,i)) return
        if (page && rows[i].garden) goTo(rows[i].id)
        else {
            if (page) saveShelf(items.indexOf(i))
            host.choose(i,!page)
            // A file already in memory is selected synchronously. Keep its
            // own visit before the unfiltered shelf replaces the results.
            if (page) rememberPage(host.currentId,page.start)
        }
    }
    function back() {
        if (offline && host.embedded) { host.dismissed(); return }
        if (folderVisit && !selecting && !searching && !favorites && !trash && paneShown) {
            if (busy || pendingReveal) return
            if (page ? location<=0 : host.cursor<=0) { backToAtlas(); return }
            if (!page) {
                host.cursor--
                host.choose(host.journal[host.cursor],false)
                return
            }
        }
        if (page && location>0 && !selecting && !searching && !favorites && !trash && paneShown)
            stepPage(-1)
        else up()
    }
    function up() {
        if (offline && host.embedded) { host.dismissed(); return }
        if (selecting) {finishSelection();return}
        if (collection && !find.text && host.embedded) {selected();host.dismissed();return}
        if (collection && find.text) {find.clear();return}
        if (searching || trash || favorites) {selected(); return}
        if (!paneShown) {setMode(host.embedded || small ? 0 : 1); return}
        if (chosen>0) visit(rows[chosen].parent)
        else if (host.embedded) host.dismissed()
    }
    function setMode(mode) {
        if (!small && (mode===0)!==(host.layoutMode===0)) shelf.saveAnchor()
        if (small) host.mapOnly=mode===2
        else host.wanted=mode
        host.hot=-1
    }
    property var changingLayout:null
    property var lastLayout:null
    function viewAnchor() {
        shelf.cancelFlick()
        shelf.forceLayout()
        let slot=shelf.currentIndex
        // A pointer scroll can leave the current keyboard item far off screen.
        // In that case keep the first fully visible row, not a stale selection.
        const y=shelf.currentItem ? shelf.currentItem.y-shelf.contentY : -shelf.cellHeight
        if (y<0 || y>=shelf.height) {
            const first=Math.max(0,Math.ceil((shelf.contentY-shelf.originY)/shelf.cellHeight))
            slot=Math.min(items.length-1,first*shelf.layoutGrid.columns)
        }
        const entry=shelfPosition(slot)
        // A tall Gallery tile may need the entire viewport. Carry the
        // preferred offset through clamping until the person moves the row.
        if (lastLayout && entry.id===lastLayout.id && entry.anchors?.[0]===lastLayout.anchor &&
            Math.abs(entry.offset-lastLayout.actual)<1) entry.offset=lastLayout.preferred
        return entry
    }
    function finishLayout(entry) {
        if (!entry || entry.filter!==filterKey || entry.id!==host.currentId) return
        shelfMotion.replay()
        restoreShelf(entry)
        lastLayout=shelf.currentItem && entry.anchors ? {id:entry.id,anchor:entry.anchors[0],
            preferred:entry.offset,actual:shelf.currentItem.y-shelf.contentY} : null
    }
    function layout(name) {
        if (busy || offline || trash || selecting || shelf.reflow || name===mode) return
        const entry=viewAnchor()
        if (name==="Columns" || name===(rows[folder].layout || "Grid")) {
            columns=name==="Columns"
            finishLayout(entry)
            return
        }
        if (importing) {toast("Finish importing before reorganizing files");return}
        if (!fixedClock) changingLayout=entry
        apply("layout",folder,name,chosen)
        if (fixedClock) { columns=false; finishLayout(entry) }
    }
    function undo() { if (canUndo) apply("undo",folder,null,-1) }
    function apply(op,i,value,focus) {
        if (busy || offline || !rows[i]) return
        if (importing && !["read","preview","edit"].includes(op)) { toast("Finish importing before reorganizing files"); return }
        // A background refresh can follow a rejected review immediately.
        // Leave the short explanation visible until its timer expires.
        if (op!=="read" && op!=="remainingFiles") {
            dismiss.stop()
            notice=""
        }
        if (fixedClock) {
            const next=Lib.change(rows,op,i,value)
            if (next) {
                host.rows=next
                if (op!=="layout") visit(focus>=0?focus:i)
            }
            return
        }
        const dest=op==="move" || op==="before" || op==="duplicate"
        if (dest && !rows[value]) return
        command=op; remembered=focus===undefined?-1:focus
        busy=true
        const msg={op:op,id:rows[i].id,revision:revision,value:dest?rows[value].id:value,
                   expectedParent:i?rows[rows[i].parent].id:""}
        if (op==="create" && recoverySlot>=0) msg.recoverySlot=recoverySlot
        if (page) msg.shelf=scope(remembered>=0 ? rows[remembered]?.id : "",page.start)
        if (op==="read") {
            requestedFilter=filterKey
            requestedStart=page?.start || 0
            requestedId=msg.shelf?.id || host.currentId
        }
        if (op==="preview") {
            msg.contentOnly=true
            msg.mediaSuffix=rows[i].title.split(".").pop()
        }
        if (op==="layout") msg.layoutOnly=true
        if (op==="inspect" || op==="migrate") {
            inspectingDownload=op==="inspect" && ["takeout","drive-export","icloud-photos",
                "icloud-drive","dropbox-export","onedrive-export","parts"].includes(value?.folder) ? value.folder : ""
            justWatched=!!value?.watch
            importOp=op
            importStatus=op==="inspect"?"Reviewing files…":
                job?.cloud && job.count && (!job.started || job.cloud.downloading)?"Downloading and verifying…":"Verifying files…"
            busy=false
            review.close()
        }
        if (!fileSession.send(msg)) unavailable()
    }
    // Never replace an open draft. The owner checks its original revision on save.
    property bool externalChange:false
    readonly property bool canRefresh:externalChange && !importing && !busy && !offline && !selecting &&
        (!sheet.visible || dialog==="Migrate") &&
        ((!job && (!review.visible || review.refreshReceipt)) ||
            !!job?.cloud)
    onCanRefreshChanged: if (canRefresh) Qt.callLater(function(){
        if (!ui.canRefresh) return
        ui.externalChange=false
        ui.apply("read",0,null,ui.chosen)
    })
    Connections {
        target:host.navigator?null:fileSession
        function onChanged(){
            if (host.expanded && (ui.previewText!==null || ui.previewMedia || ui.command==="preview")) host.showCrux(false)
            ui.externalChange=true
            ui.clearCloudDetails()
            if (ui.recoverySlot>=0 && !ui.submittingNote) {
                ui.closeRecovery(true)
                sheet.close()
                ui.toast("Files changed. Choose Recover note to check access again.")
            }
        }
        function onFailed(){
            ui.tagging=0
            if(fileMode && !fixedClock) ui.unavailable()
        }
        function onChatReply(packet) {
            if (organizer.pending && packet.id===organizer.pending) {
                if (packet.done) organizer.receive(packet)
                return
            }
            if (!ui.tagging || ui.tagging!==packet.id || !packet.done) return
            ui.tagging=0
            if (ui.dialog!=="Tags" || !sheet.visible || !ui.draftTarget) return
            if (packet.error) { ui.notice=packet.error; return }
            if (ui.revision!==packet.revision || ui.draftTarget.id!==packet.cruxId || ui.externalChange) {
                ui.notice="The file changed. Reopen Tags to try again."
                return
            }
            const entered=titleInput.text.split(",").map(x=>x.trim().toLowerCase().replace(/^#/,""))
            const extra=packet.labels.filter(x=>!entered.includes(x))
            if (!extra.length) { ui.notice="No new suggestions."; return }
            titleInput.text=[titleInput.text.trim(),...extra].filter(Boolean).join(", ")
            ui.notice="Review the suggested tags before saving."
        }
        function onRechecking(percent){
            if (ui.importOp==="migrate") ui.importStatus="Rechecking copies  "+percent+"%"
        }
        function onProgress(done,total){
            if(ui.checkingCopies){
                ui.checkProgress=total ? "Checking "+done+" of "+total : "Checking local copies…"
                return
            }
            ui.importStatus=total ? "Verifying  "+done+" of "+total : "Reviewing files  "+done}
        function onShelfCounted(reply) {
            if (reply.shelfCount!==ui.countRequest) return
            ui.countRequest=0
            if (!ui.canCount) return
            if (reply.revision!==ui.revision || (!reply.progress && !Number.isInteger(reply.total))) {
                ui.externalChange=true
                return
            }
            if (reply.progress) Qt.callLater(ui.continueCount)
            else ui.countedTotal=reply.total
        }
        function onResult(reply) {
            if (ui.offline) return
            if (ui.command==="checkDraft" && !reply.importResult) {
                ui.busy=false
                if (!sheet.opened || ui.dialog!=="New" || !ui.visible) return
                if (ui.externalChange || !reply.recovery || reply.revision!==ui.revision) {
                    sheet.close()
                    ui.toast("Draft unavailable. Check access to the original note or folder.")
                    return
                }
                ui.menu("New note",ui.folder)
                ui.recoverySlot=reply.recovery.slot
                titleInput.text=reply.recovery.title
                ui.loadNote(reply.recovery.text)
                ui.notice="Check for an earlier save first. A copy will go in “"+ui.rows[ui.folder].title+"”."
                return
            }
            if (reply.importResult) {
                if (ui.busy) { ui.deferredImport=reply; return }
                ui.importOp=""
                ui.command=reply.importResult
                ui.importStatus=""
            } else if (ui.deferredImport) {
                if (ui.command==="edit") {
                    // The import finished before the save reached the owner.
                    // Preserve the draft and apply the later revision.
                    const result=ui.deferredImport
                    ui.deferredImport=null
                    ui.importOp=""
                    ui.importStatus=""
                    ui.job=ui.incomingReview(result.migration)
                } else {
                // Completion wins over a last in-flight page or preview.
                reply=ui.deferredImport
                ui.deferredImport=null
                ui.importOp=""
                ui.command=reply.importResult
                ui.importStatus=""
                }
            }
            ui.busy=false
            if (!ui.importing) ui.pausing=false
            if (ui.command==="noteTargets" || ui.command==="loadLinks") {
                if (!sheet.visible || !noteArea.visible) return
                if (reply.revision!==ui.revision || reply.error || ui.externalChange) {
                    ui.notice="Library changed. Reopen the note to add links."
                    return
                }
                if (ui.command==="loadLinks") {
                    if (reply.attachments && noteInput.text===reply.original) {
                        ui.attachments=reply.attachments
                        noteInput.text=reply.body
                    }
                } else if (ui.linking) {
                    ui.targets=reply.targets?.items || []
                    ui.moreLinks=!!reply.targets?.more
                    if (!ui.targets.length) ui.notice=reply.targets?.indexing ? "Atlas is indexing. Try again shortly." : "No matching items."
                }
                return
            }
            if (ui.command==="mediaLibrary") { liveLibrary.received(reply); return }
            if (ui.command==="jellyfinExport") { mediaCopy.received(reply); return }
            if (ui.command==="layout") {
                const anchor=ui.changingLayout
                ui.changingLayout=null
                if (reply.layoutOnly) {
                    ui.revision=reply.revision
                    ui.canUndo=reply.canUndo
                    ui.canRedo=reply.canRedo
                    const i=ui.rows.findIndex(r=>r.id===reply.focus)
                    if (i<0) { ui.externalChange=true; return }
                    const updated=ui.rows.slice()
                    updated[i]=Object.assign({},updated[i],{layout:reply.layout})
                    host.rows=updated
                    ui.columns=false
                    ui.finishLayout(anchor)
                    return
                }
            }
            if (ui.command==="column") { places.received(reply); return }
            if (ui.command==="folders") {
                if (reply.error) { sheet.close(); ui.toast(reply.error); ui.externalChange=true }
                else { ui.directory=reply.directory; optionsView.contentY=0 }
                return
            }
            if (ui.command==="checkedCopy") {
                const target=ui.locatingCopy
                ui.locatingCopy=""
                if(!ui.activity || !review.visible)return
                if(reply.error || reply.revision!==ui.revision || !reply.copy || (target && target!==reply.copy.id)) {
                    ui.copyDetail=null
                    ui.copyCheck=null
                    ui.receiptNotice=reply.error || "Library changed. Reopen transfer history."
                } else if(target) {
                    review.close()
                    ui.selected()
                    if(ui.page){
                        ui.locatingCopy=target
                        ui.loadPage(target,0,true)
                    } else ui.selectCheckedCopy(target)
                } else ui.copyDetail=reply.copy
                review.contentItem.contentY=0
                return
            }
            if (ui.command==="checkCopies") {
                if(!ui.activity || !review.visible)return
                if(reply.error || reply.revision!==ui.revision)
                    ui.receiptNotice=reply.error || "Library changed. Reopen transfer history."
                else {ui.checkId=reply.checkId; ui.copyCheck=reply.copies}
                review.contentItem.contentY=0
                return
            }
            if (ui.command==="saveReceipt") {
                ui.receiptNotice=reply.saved?"Receipt saved":reply.error || "Couldn’t save the receipt."
                return
            }
            if (ui.command==="remainingFiles") {
                if (!review.opened || !ui.job?.remainingReview) return
                if (!reply.remaining || reply.review!==ui.job.remainingReview || reply.revision!==ui.revision) {
                    review.returnToReview()
                    ui.notice=reply.error || "File list unavailable. Check the import again."
                } else review.showRemaining(reply.remaining)
                return
            }
            if (ui.command==="transferHistory") {
                ui.receiptNotice=""
                if (reply.error || reply.revision!==ui.revision) {
                    if (review.visible) review.close()
                    ui.externalChange=true
                    ui.toast(reply.error || "Reopen transfer history to refresh.")
                } else if (ui.visible) {
                    ui.copyDetail=null
                    ui.copyCheck=null
                    ui.activity=reply
                    review.contentItem.contentY=0
                    if (review.opened) Qt.callLater(review.focusReceipt)
                    if (!review.visible) review.open()
                }
                return
            }
            if (["dropboxExports","driveExports","oneDriveExports"].includes(ui.command)) {
                if (ui.externalChange || reply.error || reply.revision!==ui.revision) {
                    ui.clearCloudDetails()
                    ui.toast(reply.error || "Reopen Pending exports to refresh the list.")
                } else if (ui.visible) {
                    ui.exportReport=Object.assign({},reply,{drive:ui.command==="driveExports",oneDrive:ui.command==="oneDriveExports"})
                    if (!review.visible) review.open()
                }
                return
            }
            if (["folderChange","dropboxIssue","driveIssue","oneDriveIssue"].includes(ui.command)) {
                if (ui.command!=="folderChange" && (ui.externalChange || reply.error || !reply.issue ||
                    reply.review!==ui.job?.cloud?.review || reply.revision!==ui.revision)) {
                    // Retire cached names immediately, including the last issue
                    // and its approval. A fresh owner reply can restore them.
                    ui.clearCloudDetails()
                    ui.externalChange=true
                } else if (reply.error) ui.notice=reply.error
                else if (ui.command==="folderChange" && reply.review===ui.job?.folderReview?.review && reply.revision===ui.revision)
                    ui.job=Object.assign({},ui.job,{folderReview:{review:reply.review,issue:reply.issue}})
                else if (reply.review===ui.job?.cloud?.review && reply.revision===ui.revision)
                    ui.job=Object.assign({},ui.job,{cloud:Object.assign({},ui.job.cloud,{issue:reply.issue})})
                return
            }
            if (ui.command==="gyro") { ui.showShortcut(reply); return }
            if (ui.command==="preview" && reply.contentOnly) {
                if (!host.expanded || ui.externalChange || reply.revision!==ui.revision) {
                    ui.clearReader()
                    return
                }
                if (reply.error) {
                    ui.previewText=reply.error
                    return
                }
                if (reply.focus===host.currentId) {
                    ui.previewText=reply.displayText ?? reply.text ?? null
                    ui.previewLinks=reply.links || []
                    ui.previewMedia=reply.media ?? null
                } else ui.clearReader()
                return
            }
            if (reply.progress && ui.command==="read") {
                if (!filters.filtering && !ui.returning?.query) {ui.scan=null;return}
                if (ui.requestedFilter!==ui.filterKey && !ui.returning) return
                ui.scan=reply.progress
                // Let the next event turn process edits before resuming.
                // A timer per batch adds up across a large empty interval.
                Qt.callLater(function(){if (ui.scan) refreshPage.refresh()})
                return
            }
            const returnVisit=ui.returning
            ui.returning=null
            ui.scan=null
            if (reply.resumeSearch) refreshPage.restart()
            ui.watchedFolder=reply.watch || null
            ui.driveConnected=!!reply.driveConnected
            ui.driveState=reply.driveState || ""
            // A concurrent edit can reject a disconnect with a new shelf
            // revision. Keep the pending cancellation through that refresh.
            if (ui.cancellingSignIn===ui.command && (!reply.error || reply.revision===ui.revision))
                ui.cancellingSignIn=""
            if (reply.oneDriveState!=="waiting") ui.oneDriveRequested=false
            ui.oneDriveRule=reply.oneDriveRule ?? null
            ui.oneDriveState=reply.oneDriveState || ""
            ui.oneDriveConnected=ui.cancellingSignIn!=="disconnectOneDrive" && !!reply.oneDriveConnected
            // Only the native read and connect replies carry the code. Other
            // replies can refresh the shelf without replacing a pending code.
            if (!ui.oneDriveWaiting || !ui.oneDriveRequested || !ui.oneDrivePageActive) ui.oneDrivePrompt=null
            else if (ui.command==="read" || ui.command==="connectOneDrive")
                ui.oneDrivePrompt=reply.oneDrivePrompt ?? null
            ui.cloudChecks=reply.cloudChecks || ({})
            ui.sourceReviews=reply.sourceReviews || []
            ui.dropboxConnected=ui.cancellingSignIn!=="disconnectDropbox" && !!reply.dropboxConnected
            ui.dropboxDevice=!!reply.dropboxDevice
            ui.dropboxState=reply.dropboxState || ""
            if (!ui.deviceWaiting || !ui.dropboxRequested || !ui.dropboxPage) {
                ui.dropboxPrompt=null
                ui.dropboxRequested=false
            } else if (["read","connectDropbox","submitDropbox"].includes(ui.command)) {
                ui.dropboxPrompt=reply.dropboxPrompt ?? null
            }
            ui.gyroAccess=reply.gyroAccess
            ui.gyroLimit=reply.gyroLimit
            const records=JSON.parse(JSON.stringify(reply.rows))
            if(!Lib.valid(records)) {ui.unavailable(); return}
            if (ui.guideWriting && ui.submittingNote && !reply.importResult && ui.command==="create" &&
                    !reply.error && reply.focus) {
                ui.guideWriting=false
                const id=reply.commandFocus || reply.focus
                Qt.callLater(()=>host.homeScene?.guideNoteSaved(id))
            }
            const savingCopy=ui.submittingNote && !reply.importResult && ui.recoverySlot>=0 && ui.command==="create"
            if (ui.submittingNote && !reply.importResult) {
                ui.submittingNote=false
                if (savingCopy) {
                    if (!reply.error) fileSession.forgetDraft(ui.recoverySlot)
                    // A stale copy must pass another access check before display.
                    ui.closeRecovery(!!reply.error)
                }
            }
            ui.revision=reply.revision
            ui.canUndo=reply.canUndo
            ui.canRedo=reply.canRedo
            const request=ui.pendingRequest
            ui.pendingRequest=""
            if(request && !reply.error && !reply.migration) Qt.callLater(()=>ui.openRequest(request))
            if (ui.command==="draft") {
                if (reply.error) ui.toast(reply.error)
                else if ((reply.commandFocus ?? reply.focus)===ui.rows[ui.subject].id) {
                    ui.menu("Edit note",ui.subject)
                    ui.loadNote(reply.text)
                    ui.notice="Review changes to “"+ui.rows[ui.subject].title+"” before saving."
                }
                return
            }
            if (ui.command==="preview") {
                if (reply.error) ui.toast(reply.error)
                else if (reply.focus===ui.rows[ui.chosen].id && host.expanded) {
                    ui.previewText=reply.displayText ?? reply.text ?? null
                    ui.previewLinks=reply.links || []
                }
                return
            }
            // A concurrent removal must not leave a hidden note in the reader.
            const previous=host.currentId
            const previousIndex=records.findIndex(row=>row.id===previous)
            const lost=previousIndex>=0 && Lib.hidden(records,previousIndex)
            if (lost && host.expanded) host.showCrux(false)
            if (reply.shelf) {
                // Slot indices are local to this reply. Resolve the selected
                // identity before replacing the graph and discarding old slots.
                host.releaseNode()
                host.hot=-1
                host.current=0
                host.screenPoints=[]
                host.rows=records
                ui.countRequest=0
                ui.countedTotal=-1
                ui.countingFilter=reply.shelf.counting ? ui.requestedFilter : ""
                ui.page=reply.shelf
                if (ui.canCount) firstCount.restart()
                host.branchPage=ui.page
                host.branchVisit=id=>ui.goTo(id)
                host.current=Math.max(0,records.findIndex(r=>r.id===reply.focus))
                if (reply.shelf.unavailable) {
                    ui.selected()
                    ui.sortByName=false
                    refreshPage.stop()
                } else if (!reply.error && returnVisit?.query!==undefined && returnVisit.id===host.currentId) {
                    find.text=returnVisit.query
                    ui.trash=returnVisit.trash
                    ui.favorites=returnVisit.favorites
                    ui.collection=returnVisit.collection
                    ui.sortByName=returnVisit.sort
                    refreshPage.stop()
                }
                ui.rememberPage(host.currentId,ui.page.start,!!reply.shelf.unavailable && !!returnVisit)
                host.journal=[host.current]; host.cursor=0
                if (find.text.trim()) host.fitAll()
                else host.resetCamera()
                ui.finishSelection()
                shelf.positionViewAtBeginning()
                if (ui.command==="read" && !reply.error) ui.restoreShelf(returnVisit)
                shelfMotion.replay()
                if (previous!==host.currentId && host.expanded) host.showCrux(false)
                if (ui.destination && ui.destination!==host.currentId) {
                    const wanted=ui.destination
                    ui.destination=""
                    if (ui.command==="read" && ui.requestedId===wanted) ui.toast("Item unavailable")
                    else Qt.callLater(()=>ui.openDestination(wanted))
                }
            } else if(ui.page) {
                ui.page=null
                ui.visits=[]; ui.location=-1
                host.branchPage=null
                host.current=0
                host.rows=records
                host.choose(Math.max(0,previousIndex),false)
            } else host.rows=records
            if (lost) {
                let at=previousIndex
                while (at>0 && Lib.hidden(records,at)) at=records[at].parent
                host.choose(at,false)
                ui.previewText=null
            }
            if (ui.pendingReveal && ui.command==="read") {
                if (reply.error || reply.shelf?.unavailable) {
                    ui.pendingReveal=""
                    ui.toast("Item unavailable")
                } else ui.finishReveal()
                return
            }
            if (ui.pendingReveal) Qt.callLater(ui.revealFile)
            if (ui.destination) {
                const target=ui.destination
                ui.destination=""
                Qt.callLater(()=>ui.openDestination(target))
            }
            if(ui.command==="read" && ui.locatingCopy) {
                const target=ui.locatingCopy
                ui.locatingCopy=""
                if (!reply.error) ui.selectCheckedCopy(target)
            }
            if (ui.command==="edit" && reply.error) {
                ui.notice=reply.error
                sheet.open()
                return
            }
            if (ui.importing) return
            const retrySource=ui.command==="inspect" ? ui.inspectingDownload : ""
            if (retrySource) ui.inspectingDownload=""
            const cloudReview=ui.job?.cloud
            ui.job=ui.incomingReview(reply.migration)
            if (ui.command!=="read" || !dismiss.running) ui.notice=""
            if (ui.job) {
                if (reply.error) {
                    ui.notice=reply.error
                    if (review.stopping) review.chooseStop(false)
                }
                ui.reopenReview()
                return
            }
            if (reply.error) {
                if (retrySource && ui.visible && ui.enabled && !ui.editing) {
                    exportLocations.recover(retrySource,reply.error)
                } else if (!savingCopy && ["create","edit","rename","syncTags"].includes(ui.command)) {
                    ui.notice=reply.error
                    sheet.open()
                } else ui.toast(reply.error)
                return
            }
            if (["cloudCheck","discardGyro","connectDropbox","submitDropbox","disconnectDropbox","connectDrive","disconnectDrive","connectOneDrive","disconnectOneDrive"].includes(ui.command)) return
            if (ui.command==="forgetOneDriveRule") {ui.toast("OneDrive tag suggestions stopped. Your tags stay in Atlas.");return}
            if (ui.command==="gyroAccess") {ui.toast("Gyro access saved");return}
            // Tag changes advance the shelf revision. Keep the receipt in
            // place while refreshing Files after returning from Organize.
            if (ui.command==="read" && review.refreshReceipt) {
                Qt.callLater(review.focusReceipt)
                return
            }
            review.close()
            if (ui.command==="restoreGog") {ui.toast("Saved verified GOG files in a new folder");return}
            if (ui.command==="export") {ui.toast("Saved a verified copy"); return}
            if (ui.command==="watchAuto") {
                ui.toast(ui.automaticCopies ? "Automatic copies on" : "Automatic copies off. Home still checks for changes.")
                return
            }
            if (ui.command==="unwatch") {ui.toast("Stopped watching. Your files stay in Library.");return}
            if (ui.command==="migrate") ui.toast(cloudReview?.blocked?"Saved to Pending exports":
                cloudReview?cloudReview.provider+" batch reviewed":reply.watch && ui.justWatched?"Watching folder":"Import verified")
            if (ui.command==="move" && ui.cutting) ui.clipboard=null
            if (["layout","before","star","cancel","syncTags"].includes(ui.command)) return
            if (ui.command==="read") {
                if(reply.shelf?.notice) ui.toast(reply.shelf.notice)
                if (host.expanded) ui.preview(ui.chosen)
                return
            }
            if (reply.shelf) return
            const at=ui.remembered>=0?ui.remembered:ui.rows.findIndex(x=>x.id===reply.focus)
            ui.visit(Math.max(0,at))
        }
    }
    // Link rows travel in the note bytes so ordinary save, version, recovery
    // and Undo preserve them. Keep their addresses out of the writing area.
    property var attachments:[]
    property var targets:[]
    property bool linking:false
    property int linkPage:0
    property bool moreLinks:false
    property var previewLinks:[]
    function noteValue() {
        return noteInput.text+attachments.map(link=>"\n"+link.raw).join("")
    }
    function loadNote(text) {
        linking=false
        targets=[]
        linkQuery.text=""
        attachments=[]
        noteInput.text=text
        if (!host.embedded || !text || !text.includes("[[/garden/") || importing || busy || offline) return
        command="loadLinks"
        busy=fileSession.send({op:"noteTargets",revision,body:text})
    }
    function findLinks(start) {
        if (!linking || busy || importing || offline || !linkQuery.text.trim()) return
        targets=[]
        linkPage=start
        moreLinks=false
        notice=""
        command="noteTargets"
        busy=fileSession.send({op:command,revision,query:linkQuery.text.trim(),start})
        if (!busy) notice="Atlas is busy. Try again."
    }
    function addLink(link) {
        const raw="[["+link.path+"]]"
        if (attachments.some(row=>row.id===link.id && row.raw===raw)) {
            notice="Already linked."
            return
        }
        if (noteValue().length+1+raw.length>12000 || attachments.length>=64) {
            notice="This note has no room for another link."
            return
        }
        attachments=attachments.concat([Object.assign({},link,{raw})])
        linking=false
        linkQuery.text=""
        targets=[]
        notice=""
        noteInput.forceActiveFocus()
    }
    function followNoteLink(link) {
        if (!host.embedded || !link?.id || !host.homeScene.linked || externalChange || busy || offline) return
        const entry=shelfPosition(items.indexOf(chosen))
        host.homeScene.revealPlace(link.id,()=>host.showCrux(false),GardenView.Meta,link.context || null)
        if (host.homeScene.mapOpen) atlasReturn=entry
    }
    function menu(name,i) {
        if (busy || offline) return
        if (importing) {
            if (!["Crux","Edit note"].includes(name) || trash || rows[i]?.file!=="note.txt" || rows[i].modifiable===false) return
            name="Edit note"
        }
        recoverySlot=-1; confirmDiscard=false
        draftTarget=null
        if (["Edit note","Tags","Rename","New note","New folder"].includes(name)) {
            const row=rows[name==="New note" || name==="New folder" ? folder : i]
            draftTarget={id:row.id,title:row.title,parent:rows[row.parent]?.id,original:sourceField(name,row)}
        }
        dismiss.stop()
        notice=""
        subject=i; dialog=name; picker=0
        directory=null
        if (name==="Move" && livePicker) loadFolders(rows[selecting?folder:0].id)
        titleInput.text=name==="Tags"?(rows[i].tags||[]).join(", "):name==="Rename"?rows[i].title:""
        loadNote(name==="Edit note"?rows[i].description:"")
        sheet.open()
        if (name==="Edit note") Qt.callLater(()=>noteInput.forceActiveFocus())
        else if(form.visible) Qt.callLater(()=>titleInput.forceActiveFocus())
    }
    function save() {
        if (offline || busy || !draftTarget) return
        const target=rows.findIndex(row=>row.id===draftTarget.id)
        const row=rows[target]
        if (!row || Lib.hidden(rows,target) || rows[row.parent]?.id!==draftTarget.parent ||
                sourceField(dialog,row)!==draftTarget.original) {
            notice="This item changed or moved. Copy your draft before reopening it."
            return
        }
        const title=titleInput.text.trim()
        if (dialog==="Tags") {
            sheet.close()
            const labels=title.split(",").map(t=>t.trim()).filter(t=>t.length>0)
            apply("syncTags",target,{labels},chosen)
            return
        }
        if (dialog==="Edit note" || dialog==="New note") {
            if (ui.noteValue().length>12000 || (dialog==="New note" && !title)) return
            submittingNote=!fixedClock
            if (dialog==="Edit note") {
                sheet.close()
                apply("edit",target,noteValue(),target)
                return
            }
        }
        if (!title.length) return
        const token=draftToken
        draftToken=""
        sheet.close()
        if (token) {
            apply("confirmGyro",0,{token:token,title:title,garden:dialog==="New folder",description:noteValue()},-1)
            return
        }
        if (dialog==="Rename") apply("rename",target,{title:title},chosen)
        else apply("create",target,{title:title,garden:dialog==="New folder",
                          type:dialog==="New folder"?"":"Note",description:noteValue(),art:12},-1)
    }
    function paste() {
        if (!clipboard || busy || offline || importing) return
        command=cutting?"move":"duplicate"
        busy=true
        remembered=cutting?folder:-1
        if (!fileSession.send({op:command,id:clipboard.id,value:rows[folder].id,
                   expectedParent:clipboard.parent,revision:revision,
                   shelf:scope(cutting?rows[folder].id:"",0)})) unavailable()
    }
    function action(label) {
        const i=subject
        if (dialog==="New" && recoveryActions.includes(label)) {
            if (!sheet.opened || busy || importing) return
            command="checkDraft"
            busy=true
            if (!fileSession.reviewDraft(recoveryActions.indexOf(label),revision)) unavailable()
            return
        }
        if(dialog==="Migrate"){
            for(const provider of ["drive","dropbox"]){
                if(provider==="dropbox" && dropboxDevice)continue
                const check=cloudChecks[provider]
                if(check && label===checkLabel(provider)){
                    apply("cloudCheck",0,{provider:provider,enabled:check.state==="off"})
                    return
                }
            }
        }
        if(dialog==="Migrate" && driveState && label===driveLabel) {toggleDrive();return}
        if(dialog==="Migrate" && dropboxState && label===signInLabel) {toggleDropbox();return}
        if(label==="Choose backup folder" || label==="Choose restore folder") {
            if (!fileSession.backupAvailable || busy || offline) return
            storageChoices=fileSession.backupVolumes()
            menu(label,0)
            optionsView.contentY=0
            Qt.callLater(()=>sheet.focusChoice(browseStorage))
            return
        }
        if(label==="Gyro in Library") {menu(label,0);return}
        if (["New note","New folder","Rename","Tags","Move","Edit note"].includes(label)) {menu(label,i);return}
        sheet.close()
        if(label==="Show in Home") revealInGarden()
        if(label==="Show in Atlas" || label==="Versions") showInAtlas(i)
        if(label==="Account and backups" && !fileSession.openAccount()) toast("Couldn’t open the browser.")
        if(label==="Manage devices" && !fileSession.openDevices()) toast("Couldn’t open the browser.")
        if(label==="Open in browser" && !fileSession.openBrowser()) toast("Couldn’t open the browser.")
        if(label==="Open") {visit(i); if(rows[i].type)host.showCrux(true)}
        if(label==="Allow contents") apply("grow",i,true,i)
        if(label==="Move to Trash" || label==="Restore") apply("trash",i,null,-1)
        if(label==="Duplicate") apply("duplicate",i,rows[i].parent,-1)
        if(label==="Favorite" || label==="Unfavorite") apply("star",i,null,chosen)
        if(label==="Undo") undo()
        if(label==="Redo") apply("redo",folder,null,-1)
        if(label==="Select") selecting=true
        if(label==="Move earlier") apply("before",i,items[items.indexOf(i)-1],chosen)
        if(label==="Move later") apply("before",items[items.indexOf(i)+1],i,chosen)
        if(label==="Copy" || label==="Cut") {copyItem(i,label==="Cut");toast("Choose a folder, then Paste")}
        if(label==="Paste") paste()
        if(label==="Favorites") {selected(); favorites=true}
        if(label==="Trash") {selected(); trash=true}
        if(label==="Sort by name" || label==="Manual order") sortByName=!sortByName
        if(label==="Review OneDrive") apply("inspect",0,{folder:"onedrive"})
        if(label==="Pending OneDrive exports") apply("oneDriveExports",0,{index:0})
        if(label==="Review Google Drive") apply("inspect",0,{folder:"drive"})
        if(label==="Pending Drive exports") apply("driveExports",0,{index:0})
        if(label==="Review Dropbox") apply("inspect",0,{folder:"dropbox"})
        if(label==="Pending exports") apply("dropboxExports",0,{index:0})
        if(label==="Review changes") apply("inspect",0,{folder:"watched"})
        if(label==="Stop watching") apply("unwatch",0,null)
        if(label==="Import files") importFiles.open()
        if(label==="Import folder") importFolder.open()
        if(label==="GOG installers") chooseExport("gog")
        if(label==="Restore GOG backup") {
            restoreGog.backupId=rows[i].id
            restoreGog.atRevision=revision
            if (television) chooseExport("restoreGog")
            else restoreGog.open()
        }
        if(label==="Google Photos Takeout") chooseExport("takeout")
        if(label==="Google Drive export") chooseExport("drive-export")
        if(label==="Dropbox folder") chooseExport("dropbox-export")
        if(label==="OneDrive folder") chooseExport("onedrive-export")
        if(label==="iCloud Photos") chooseExport("icloud-photos")
        if(label==="iCloud Drive") chooseExport("icloud-drive")
        if (["Choose export folder","Choose split export","Check for changes","Check another folder"].includes(label)) {
            chooseExport(label==="Choose split export"?"parts":label==="Choose export folder"?"export":"incoming")
        }
        if(label==="Export copy") exportFile.open()
        if(label==="Library access") liveLibrary.review(folder)
        if(label==="Copy for Jellyfin") mediaCopy.review([i])
        if(label==="Load edited copy") editedCopy.open()
        if(label==="Swap sides") host.reversed=!host.reversed
    }
    function cloudActions(){
        if(oneDriveWaiting)return []
        if(driveWaiting)return [{label:driveLabel, service:"google"}]
        if(signingIn)return [{label:signInLabel, service:"dropbox"}]
        const items=[]
        function account(provider,connected,state,label,review,exports){
            if(connected)items.push({label:review,service:provider},{label:exports})
            if(cloudChecks[provider] && !(provider==="dropbox" && dropboxDevice))
                items.push({label:checkLabel(provider),check:provider})
            if(state)items.push({label:label,service:connected?"":provider})
        }
        account("drive",driveConnected,driveState,driveLabel,"Review Google Drive","Pending Drive exports")
        account("dropbox",dropboxConnected,dropboxState,signInLabel,"Review Dropbox","Pending exports")
        return items
    }
    function actions(){
        if(choosingStorage) return []
        if(dialog==="Migrate") return (watchedFolder ?
            ["Review changes","Stop watching","Choose export folder","Choose split export","Check another folder"] :
            ["Choose export folder","Choose split export","Check for changes"])
        if(dialog==="New") return recoveryActions.concat(["New note","New folder","Import files","Import folder"])
        if(dialog==="Options") return ["Favorites","Trash",sortByName?"Manual order":"Sort by name"]
              .concat(canSelect?["Select"]:[]).concat(canUndo?["Undo"]:[]).concat(canRedo?["Redo"]:[]).concat(clipboard?["Paste"]:[])
              .concat(host.layoutMode===1?["Swap sides"]:[])
              .concat(mediaCopy.available && !trash && !favorites && !collection && !searching ? ["Library access"] : [])
              .concat(fixedClock?[]:["Gyro in Library"])
              .concat(host.embedded && host.homeScene.linked && !trash?["Show in Home"]:[])
              .concat(fileSession.browserAvailable?["Open in browser","Manage devices"]:[])
              .concat(fileSession.backupAvailable?["Account and backups","Choose backup folder","Choose restore folder"]:[])
        if(trash) return ["Restore"]
        const r=rows[subject], index=items.indexOf(subject)
        if(r.modifiable===false) return canShowAtlas ? ["Open","Show in Atlas"] : ["Open"]
        let choices=["Open","Rename","Move",r.star?"Unfavorite":"Favorite","Cut"]
        if(!fixedClock) choices.splice(1,0,"Tags")
        choices.splice(1,0,"Duplicate","Copy")
        if(!r.garden) choices.splice(1,0,"Allow contents")
        if(r.file==="note.txt") choices.splice(1,0,"Edit note","Load edited copy")
        if(r.file==="note.txt" && host.embedded && host.homeScene.linked) choices.splice(2,0,"Versions")
        if(canShowAtlas) choices.splice(1,0,"Show in Atlas")
        if(r.gogBackup) choices.splice(1,0,"Restore GOG backup")
        if(r.file) choices.push("Export copy")
        if(mediaCopy.available && mediaCopy.eligible([subject])) choices.push("Copy for Jellyfin")
        if(!sortByName && !searching && !favorites) {
            if(index>0) choices.push("Move earlier")
            if(index>=0 && index<items.length-1) choices.push("Move later")
        }
        return choices.concat("Move to Trash")
    }
    Native.FileDialog {
        id:importFiles; fileMode:Native.FileDialog.OpenFiles
        onAccepted:ui.apply("inspect",ui.folder,{urls:selectedFiles.map(u=>u.toString()),folder:false})
    }
    function reviewSource(folderUrl,kind) {
        apply("inspect",0,{urls:[folderUrl],folder:kind})
    }
    function chooseExport(kind) {
        exportSource.kind=kind
        if (!television) { exportSource.open(); return }
        exportLocations.refresh(true)
    }
    readonly property bool choosingRestore:dialog==="Choose restore folder"
    readonly property bool choosingStorage:choosingRestore || dialog==="Choose backup folder"
    property var storageChoices:[]
    Native.FolderDialog {
        id:backupFolder
        title:"Choose backup folder"
        onAccepted:if (!fileSession.chooseBackupFolder(selectedFolder))
            ui.toast("Choose a local backup folder outside Home.")
    }
    Native.FolderDialog {
        id:restoreFolder
        title:"Choose restore folder"
        onAccepted:if (!fileSession.chooseRestoreFolder(selectedFolder))
            ui.toast("Choose a local restore folder outside Home.")
    }
    Connections {
        target:fileSession
        function onBackupFolderReady(ok,restore) {
            if (!ok) ui.toast(restore ? "Check the restore folder and try again." :
                                        "Check the backup folder and try again.")
        }
    }
    Native.FolderDialog {
        id:restoreGog
        property string backupId:""
        property string atRevision:""
        title:"Choose where to save a new folder of GOG installers"
        onAccepted:saveTo(selectedFolder.toString())
        function saveTo(location) {
            const index=ui.rows.findIndex(row=>row.id===backupId)
            if (index<1 || ui.revision!==atRevision || ui.busy || ui.job) {
                ui.toast("Files changed. Choose the backup again.")
                return
            }
            ui.apply("restoreGog",index,location)
        }
    }
    Native.FolderDialog {
        id:exportSource
        property string kind:"export"
        readonly property bool restoring:kind==="restoreGog"
        title:restoring?restoreGog.title:
              kind==="gog"?"Choose a folder with one GOG installer and all its parts":
              kind==="takeout"?"Choose the extracted Google Photos folder from Takeout":
              kind==="drive-export"?"Choose the extracted Drive folder from Google Takeout":
              kind==="dropbox-export"?"Choose a fully downloaded Dropbox folder":
              kind==="onedrive-export"?"Choose a fully downloaded OneDrive folder":
              kind==="icloud-photos"?"Choose a folder of downloaded iCloud Photos originals":
              kind==="icloud-drive"?"Choose an iCloud Drive folder downloaded to this device":
              kind==="parts"?"Choose the folder containing all extracted parts":
              kind==="incoming"?"Choose a local folder to check":"Choose an extracted export"
        onAccepted:ui.reviewSource(selectedFolder.toString(),kind)
    }
    // Only the TV owner enumerates mounted locations. The UI retains a
    // short-lived selection key and never asks to mount or unlock a drive.
    C.Popup {
        id:exportLocations; objectName:"exportLocations"
        modal:true; focus:true; closePolicy:C.Popup.NoAutoClose
        width:Math.min(ui.width-30,460); height:Math.min(ui.height-40,locations.implicitHeight+42)
        anchors.centerIn:parent; padding:21
        enter:RouteTransition { entering:true; instant:host.immediate }
        exit:RouteTransition { entering:false; instant:host.immediate }
        background:Rectangle { radius:ui.theme.radius; color:ui.theme.panel; border.color:ui.theme.rule }
        property var volumes:[]
        property bool failed:false
        property string retryKind:""
        property string correction:""
        property bool retryAfterClose:false
        function recover(kind,message) {
            failed=false
            volumes=[]
            retryKind=kind
            correction=message
            open()
        }
        function focusLocation() {
            locationsView.contentY=0
            const target=retryKind ? chooseAgain : failed ? locationsBack : computer
            target.forceActiveFocus(Qt.TabFocusReason)
        }
        function refresh(initial) {
            retryKind=""
            failed=false
            volumes=fileSession.exportVolumes()
            if (initial && !volumes.length) { remotePicker.start(""); return }
            if (opened) focusLocation()
            else open()
        }
        function unavailable() {
            retryKind=""
            failed=true
            volumes=[]
            if (opened) focusLocation()
            else open()
        }
        function back() {
            close()
            if (retryKind || !exportSource.restoring) ui.openMigration()
        }
        onOpened:focusLocation()
        onClosed:{
            const kind=retryKind
            volumes=[]; retryKind=""; correction=""
            if (retryAfterClose) {
                retryAfterClose=false
                Qt.callLater(function(){
                    if (ui.visible && ui.enabled && !ui.offline && !ui.importing && !ui.busy) ui.chooseExport(kind)
                })
            }
        }
        contentItem:Flickable {
            id:locationsView
            clip:true; contentHeight:locations.implicitHeight; boundsBehavior:Flickable.StopAtBounds
            Keys.onPressed:event=>ui.migrationKey(event,locations,locationsView,()=>exportLocations.back())
            C.ScrollBar.vertical:C.ScrollBar {}
            Column {
                id:locations; width:parent.width; spacing:8
                Ink {
                    width:parent.width; font.pixelSize:ui.theme.type.topicTitle
                    text:exportLocations.retryKind ? "Check the folder" : exportLocations.failed ? "Folder unavailable" : exportSource.restoring ? "Save a GOG backup copy" : "Choose a location"
                }
                Ink {
                    objectName:"exportLocationError"; visible:exportLocations.failed
                    width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                    text:"The folder moved or can’t be read. Check the drive and folder access, then refresh the list."
                }
                Ink {
                    objectName:"downloadCorrection"
                    visible:!!exportLocations.retryKind
                    width:parent.width; wrapMode:Text.Wrap; elide:Text.ElideNone
                    text:exportLocations.correction
                }
                Btn {
                    id:chooseAgain; objectName:"retryDownloadedFolder"
                    visible:!!exportLocations.retryKind; width:parent.width
                    text:"Choose folder again"
                    onClicked:{
                        exportLocations.retryAfterClose=true
                        exportLocations.close()
                    }
                }
                Btn {
                    id:computer; objectName:"exportComputer"
                    visible:!exportLocations.failed && !exportLocations.retryKind; width:parent.width; text:"This computer"
                    onClicked:remotePicker.start("")
                }
                Repeater {
                    model:exportLocations.volumes
                    delegate:Btn {
                        id:volumeButton
                        required property int index
                        required property var modelData
                        objectName:"exportVolume"+index
                        text:modelData.name; width:parent.width
                        height:Math.max(44,contentItem.implicitHeight+16)
                        contentItem:Ink {
                            text:volumeButton.text; wrapMode:Text.WrapAnywhere; elide:Text.ElideNone
                            horizontalAlignment:Text.AlignHCenter
                        }
                        onClicked:remotePicker.start(modelData.key)
                    }
                }
                Btn {
                    objectName:"refreshExportLocations"; visible:exportLocations.failed
                    width:parent.width; text:"Refresh locations"
                    onClicked:exportLocations.refresh(false)
                }
                Btn {
                    id:locationsBack; objectName:"exportLocationsBack"
                    width:parent.width; text:exportSource.restoring?"Back to Library":"Back to Migrate"; quiet:true
                    onClicked:exportLocations.back()
                }
            }
        }
    }
    // The TV uses Qt's folder list, including its normal Up/Down selection.
    // Its popup can have a separate window, so scope shortcuts to the time
    // it is visible. Opening a child or its parent never submits a review.
    Loader {
        id:remotePicker
        active:false
        property string volumeKey:""
        property string rootUrl:""
        property string requested:""
        property bool switching:false
        readonly property bool picking:!switching && !!item?.visible
        // A separate folder window can leave focus on a closing popup.
        // Release the model and return keyboard input to Home.
        onPickingChanged:if (!picking) Qt.callLater(function(){
            if (picking) return
            active=false
            rootUrl=requested=volumeKey=""
            if (ui.Window.window) ui.Window.window.requestActivate()
        })
        function start(key) {
            volumeKey=key
            rootUrl=fileSession.exportRoot(key)
            browse(rootUrl)
        }
        function checked(dialog,selected) {
            if (!rootUrl || fileSession.exportRoot(volumeKey)!==rootUrl) return ""
            return fileSession.checkedExport(volumeKey,requested,dialog.currentFolder.toString(),selected)
        }
        function failed() {
            switching=true
            if (item?.visible) item.close()
            switching=false
            rootUrl=requested=volumeKey=""
            Qt.callLater(exportLocations.unavailable)
        }
        function browse(folder) {
            if (!folder || fileSession.checkedExport(volumeKey,folder,folder,folder)!==folder) {
                failed()
                return
            }
            exportLocations.close()
            // Qt's fallback applies currentFolder on the first show only.
            switching=true
            if (item) item.close()
            active=false
            requested=folder
            active=true
            item.currentFolder=folder
            item.open()
            switching=false
            // Qt can silently fall back to a different directory.
            if (!picking || !checked(item,requested)) failed()
        }
        function selectFolder(openChild) {
            const selection=item.selectedFolder.toString()
            const checkedUrl=checked(item,selection || requested)
            if (!checkedUrl) { failed(); return }
            if (!selection) return
            if (openChild) browse(checkedUrl)
            else item.accept()
        }
        function goUp() {
            const current=checked(item,requested)
            if (!current) { failed(); return }
            if ((volumeKey && current===rootUrl) || current==="file:///") return
            const parent=current.slice(0,current.lastIndexOf("/"))
            browse(checked(item,parent==="file://" ? "file:///" : parent))
        }
        sourceComponent:Native.FolderDialog {
            id:remoteFolder; objectName:"remoteExportFolder"
            options:Native.FolderDialog.DontUseNativeDialog | Native.FolderDialog.ReadOnly | Native.FolderDialog.DontResolveSymlinks
            title:exportSource.title
            acceptLabel:exportSource.restoring?"OK · Save copy":"OK · Review"
            rejectLabel:"Back · Cancel"
            onCurrentFolderChanged:if (remotePicker.picking && !remotePicker.checked(remoteFolder,remotePicker.requested))
                remotePicker.failed()
            onRejected:if (!remotePicker.switching && !exportSource.restoring) Qt.callLater(ui.openMigration)
            onAccepted:{
                const checkedUrl=remotePicker.checked(remoteFolder,selectedFolder.toString())
                if (!checkedUrl) remotePicker.failed()
                else if (exportSource.restoring) restoreGog.saveTo(checkedUrl)
                else ui.reviewSource(checkedUrl,exportSource.kind)
            }
        }
    }
    Shortcut {
        enabled:remotePicker.picking; context:Qt.ApplicationShortcut; autoRepeat:false
        sequence:"Right"
        onActivated:remotePicker.selectFolder(true)
    }
    Shortcut {
        enabled:remotePicker.picking; context:Qt.ApplicationShortcut; autoRepeat:false
        sequence:"Left"
        onActivated:remotePicker.goUp()
    }
    Shortcut {
        enabled:remotePicker.picking; context:Qt.ApplicationShortcut; autoRepeat:false
        sequences:["Return","Enter","Select"]
        onActivated:remotePicker.selectFolder(false)
    }
    Shortcut {
        enabled:remotePicker.picking; context:Qt.ApplicationShortcut; autoRepeat:false
        sequences:["Back","Escape","Backspace"]
        onActivated:remotePicker.item.reject()
    }
    Native.FolderDialog {
        id:importFolder
        onAccepted:ui.apply("inspect",ui.folder,{urls:[selectedFolder.toString()],folder:true})
    }
    Native.FileDialog {
        id:editedCopy; fileMode:Native.FileDialog.OpenFile
        title:"Load edited note for review"
        onAccepted:ui.apply("draft",ui.subject,selectedFile.toString(),ui.subject)
    }
    Native.FileDialog {
        id:receiptFile; title:"Save transfer receipt"
        fileMode:Native.FileDialog.SaveFile
        defaultSuffix:"json"; nameFilters:["JSON files (*.json)"]
        onAccepted:if(ui.activity?.receipt) ui.apply("saveReceipt",0,{
            index:ui.activity.index, stamp:ui.activity.stamp, url:selectedFile.toString()})
    }
    MediaLibrary {
        id:liveLibrary; owner:ui
        onImportHere:importFiles.open()
    }
    JellyfinExport {
        id:mediaCopy; owner:ui
        readonly property bool available:host.embedded && !television && !fixedClock && !ui.importing &&
            !ui.job && !ui.offline && !!host.homeScene.gardenNavPartners?.films?.includes("jellyfin")
    }
    Native.FileDialog {
        id:exportFile; fileMode:Native.FileDialog.SaveFile
        onAccepted:ui.apply("export",ui.subject,selectedFile.toString())
    }

    DropArea {
        id:dropTarget
        anchors.fill:parent
        enabled:fileMode && !fixedClock && !ui.job && !ui.busy && !ui.importing && !ui.offline && !ui.editing && !ui.selecting && !ui.trash && !ui.searching && !ui.favorites && !host.expanded
        onEntered:drag=>{
            drag.accepted=drag.hasUrls && (drag.supportedActions & Qt.CopyAction) !== 0 &&
                Array.from(drag.urls).every(url=>url.toString().startsWith("file:"))
        }
        onDropped:drop=>{
            if (!drop.hasUrls || !(drop.supportedActions & Qt.CopyAction)) return
            const urls=Array.from(drop.urls).map(url=>url.toString())
            if(!urls.every(url=>url.startsWith("file:")))return
            drop.accept(Qt.CopyAction)
            ui.apply("inspect",ui.folder,{urls:urls,folder:"drop"})
        }
    }
    Rectangle {
        visible:dropTarget.containsDrag
        z:100
        anchors.centerIn:parent
        color:ui.theme.panel
        radius:height/2
        width:Math.min(parent.width,dropLabel.implicitWidth+52)
        height:60
        Ink { id:dropLabel; anchors.centerIn:parent; width:parent.width-36; horizontalAlignment:Text.AlignHCenter; text:"Import into "+ui.rows[ui.folder].title }
    }
    component Ink: Text {
        color:ui.theme.ink; font.family:ui.theme.family; font.pixelSize:16
        verticalAlignment:Text.AlignVCenter; textFormat:Text.PlainText; elide:Text.ElideRight
    }
    component SourceLabel: ServiceLabel {
        color:ui.theme.ink; font.family:ui.theme.family; font.pixelSize:16
    }
    component Btn:C.Button {
        id:b
        property bool active:false
        property bool quiet:false
        property string hint:""
        property string vector:""
        property string service:""
        implicitWidth:Math.max(44,inner.implicitWidth+28); implicitHeight:44
        Accessible.name:hint||text
        C.ToolTip.text:hint; C.ToolTip.visible:hovered && !!hint; C.ToolTip.delay:620
        background:ControlFrost {
            bright:false; mood:host.finishColors; pressed:b.down; chosen:b.active; hovered:b.hovered
            keyboard:b.visualFocus; resting:!b.quiet
        }
        contentItem:SourceLabel {
            id:inner; text:b.text; service:b.service; color:b.background.ink; horizontalAlignment:Text.AlignHCenter
            Image {
                anchors.centerIn:parent; width:21; height:21; visible:!!b.vector
                source:!b.vector?"":"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(
                    '<svg xmlns="http://www.w3.org/2000/svg" width="84" height="84" viewBox="0 0 24 24"><path fill="none" stroke="'+ui.theme.ink+'" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round" d="'+b.vector+'"/></svg>')
                mipmap:true
            }
        }
    }
    // Only the initiating Migrate view can show a device authorization.
    // The owner encodes the URL. Never send it to a browser or image service.
    component DropboxPanel: Column {
        id:box
        required property var owner
        property bool reconnect:false
        readonly property string prefix:reconnect?"reviewDropbox":"dropbox"
        readonly property var prompt:visible && owner.dropboxPage && owner.dropboxRequested ?
            owner.dropboxPrompt : null
        readonly property string attempt:typeof prompt?.attempt==="string" ? prompt.attempt : ""
        readonly property var grid:Array.from(prompt?.qr || [])
        property double now:Date.now()
        readonly property bool expired:!!prompt && now>=prompt.expiresAt
        readonly property bool available:visible && !owner.busy
        readonly property bool ready:!!prompt && !expired && Number.isFinite(prompt.expiresAt) &&
            !!attempt && grid.length>=21 && grid.length<=177 &&
            grid.every(row=>typeof row==="string" && row.length===grid.length && /^[01]+$/.test(row))
        signal actionFocused()
        spacing:9
        function focusAction() {
            if (!available) return
            const first=ready ? codeInput : stop
            first.forceActiveFocus(Qt.TabFocusReason)
            actionFocused()
        }
        function submit() {
            if (!ready || owner.busy || owner.offline || Date.now()>=prompt.expiresAt || !codeInput.acceptableInput) return
            const code=codeInput.text.trim(), token=attempt
            codeInput.clear()
            owner.dropboxPrompt=null
            owner.apply("submitDropbox",0,{code:code,attempt:token})
        }
        onAttemptChanged:codeInput.clear()
        onPromptChanged:now=Date.now()
        onAvailableChanged:if (available && (!ready || (!codeInput.activeFocus && !enterCode.activeFocus && !stop.activeFocus)))
            Qt.callLater(focusAction)
        onReadyChanged:{
            if (!ready) codeInput.clear()
            if (visible) Qt.callLater(focusAction)
        }
        Timer {
            running:!!box.prompt && !box.expired
            repeat:true; interval:1000; triggeredOnStart:true
            onTriggered:box.now=Date.now()
        }
        Ink {
            width:parent.width; wrapMode:Text.Wrap
            text:box.expired ? "Code expired. Cancel and connect again." :
                box.ready ? "Scan with your phone and approve read access on www.dropbox.com. Enter the code here by "+
                    Qt.formatTime(new Date(box.prompt.expiresAt),"h:mm ap")+"." :
                box.prompt ? "Can’t display this code. Cancel and connect again." :
                "Waiting for Dropbox. Cancel to stop sign-in."
        }
        LocalCode {
            objectName:box.prefix+"Qr"
            visible:box.ready
            modules:box.ready ? box.grid : []
            maxSize:Math.min(300,box.width)
        }
        C.TextField {
            id:codeInput; objectName:box.prefix+"Code"
            visible:box.ready; readOnly:box.owner.busy
            width:parent.width; height:44; leftPadding:16; rightPadding:16
            Accessible.name:"Dropbox authorization code"
            placeholderText:"Enter or paste the Dropbox code"
            placeholderTextColor:box.owner.theme.secondary
            color:box.owner.theme.ink; font.family:box.owner.theme.family; font.pixelSize:16
            echoMode:TextInput.Password; passwordMaskDelay:0
            inputMethodHints:Qt.ImhSensitiveData | Qt.ImhNoPredictiveText | Qt.ImhHiddenText
            validator:RegularExpressionValidator { regularExpression:/^[A-Za-z0-9._~-]{1,512}$/ }
            background:Rectangle {
                color:box.owner.theme.panel; radius:box.owner.theme.radius
                border.color:codeInput.activeFocus ? box.owner.theme.focus : box.owner.theme.rule
            }
            onAccepted:box.submit()
        }
        Row {
            width:parent.width; spacing:8
            Btn {
                id:enterCode; objectName:box.prefix+"Submit"
                visible:box.ready; enabled:codeInput.acceptableInput && !box.owner.busy
                width:(parent.width-parent.spacing)/2
                text:"Submit code"; onClicked:box.submit()
            }
            Btn {
                id:stop; objectName:box.prefix+"Cancel"
                width:enterCode.visible ? enterCode.width : parent.width
                enabled:!box.owner.busy
                text:"Cancel sign-in"; onClicked:box.owner.toggleDropbox()
            }
        }
    }
    // Keep the code inside the active native Migrate popup, including when a
    // paused transfer needs the same account again after a restart.
    component OneDrivePanel: Column {
        id:account
        required property var owner
        property bool reconnect:false
        readonly property bool connected:owner.oneDriveConnected
        readonly property bool waiting:owner.oneDriveWaiting
        readonly property string stateName:owner.oneDriveState
        readonly property bool available:visible && !owner.busy
        signal actionFocused()
        readonly property string prefix:reconnect?"reviewOneDrive":"oneDrive"
        readonly property var prompt:visible && account.owner.visible && account.waiting ? account.owner.oneDrivePrompt : null
        property double now:Date.now()
        readonly property bool expired:!!prompt && now>=prompt.expiresAt
        readonly property bool ready:!!prompt && prompt.verificationUri==="https://microsoft.com/devicelogin" &&
            typeof prompt.userCode==="string" && /^[A-Z0-9-]{4,32}$/.test(prompt.userCode) &&
            Number.isFinite(prompt.expiresAt) && prompt.expiresAt>now
        spacing:10
        Timer {
            running:!!account.prompt && !account.expired
            repeat:true; interval:1000; triggeredOnStart:true
            onTriggered:account.now=Date.now()
        }
        function focusAction() {
            if (!available) return
            const first=signIn.visible ? signIn : reviewFiles.visible ? reviewFiles : disconnect
            if (first.visible && first.enabled) first.forceActiveFocus(Qt.TabFocusReason)
            actionFocused()
        }
        onAvailableChanged:if(available) Qt.callLater(focusAction)
        onImplicitHeightChanged:if(visible && reconnect) Qt.callLater(focusAction)
        Ink {
            width:parent.width; wrapMode:Text.Wrap
            visible:!!text
            text:account.waiting ? (account.expired?"Code expired. Cancel and connect again.":
                account.ready?"On your phone or computer, open":"Waiting for Microsoft. If no code appears, cancel and try again.") :
                !account.stateName?"OneDrive sign-in is unavailable on this device.":
                account.connected?(account.reconnect?
                    (account.owner.reviewConnected?"":"Reconnect the original OneDrive folder or cancel this review."):
                    "Connected for this session. Review files directly in the top-level Crux Garden folder.") :
                account.stateName==="failed"?"Sign-in ended or expired. Connect again.":
                account.reconnect?"Reconnect the same personal account to continue.":""
        }
        Ink {
            visible:account.ready
            width:parent.width; wrapMode:Text.WrapAnywhere
            text:account.ready ? account.prompt.verificationUri : ""
            font.pixelSize:account.owner.theme.type.topicTitle
        }
        Ink {
            objectName:account.prefix+"Code"
            width:parent.width; wrapMode:Text.WrapAnywhere
            visible:account.ready; text:account.ready ? account.prompt.userCode : ""
            font.pixelSize:account.owner.theme.type.titleSize
        }
        Ink {
            visible:account.ready; width:parent.width; wrapMode:Text.Wrap; color:account.owner.theme.secondary
            text:account.ready ? "Enter this code by "+Qt.formatTime(new Date(account.prompt.expiresAt),"h:mm:ss ap")+
                ". Keep it private." : ""
        }
        Ink {
            objectName:account.prefix+"Scope"
            visible:!!account.stateName && !account.waiting && !account.connected
            width:parent.width; wrapMode:Text.Wrap
            text:"Microsoft requests Files.Read for all files in your personal OneDrive. "+
                "Home looks only at files directly in the top-level “Crux Garden” folder. Subfolders are skipped."
        }
        Ink {
            visible:!!account.stateName && !account.waiting && !account.connected
            width:parent.width; wrapMode:Text.Wrap; color:account.owner.theme.secondary
            text:"Access lasts for this session. You review each batch before copying."
        }
        Ink {
            visible:!account.reconnect && !!account.owner.notice
            width:parent.width; wrapMode:Text.Wrap; text:account.owner.notice
        }
        Btn {
            id:signIn
            objectName:account.prefix+(account.waiting?"Cancel":"Connect")
            visible:!!account.stateName && !account.connected
            width:parent.width
            enabled:!account.owner.busy && !account.owner.offline && !account.owner.signingIn &&
                !account.owner.driveWaiting && !account.owner.cancellingSignIn
            service:account.waiting?"":"microsoft"
            text:account.waiting?"Cancel sign-in":"Connect OneDrive"
            onClicked:account.owner.toggleOneDrive()
        }
        Btn {
            id:reviewFiles; objectName:account.prefix+"Review"
            visible:account.connected && !account.reconnect
            width:parent.width; enabled:!account.owner.busy
            text:"Review OneDrive"; onClicked:account.owner.action(text)
        }
        Btn {
            objectName:account.prefix+"Exports"
            visible:reviewFiles.visible; width:parent.width; enabled:!account.owner.busy
            text:"Pending OneDrive exports"; onClicked:account.owner.action(text)
        }
        Btn {
            id:disconnect; objectName:account.prefix+"Disconnect"
            visible:account.connected
            width:parent.width; quiet:true; enabled:!account.owner.busy
            text:"Disconnect OneDrive"; onClicked:account.owner.apply("disconnectOneDrive",0,null)
        }
    }
    component UsbPicker: Column {
        id:picker
        property bool recovering:false
        signal focusRefresh(Item target)
        spacing:8
        readonly property bool available:visible && television && !!fileSession?.usbAvailable
        readonly property bool working:available && !!fileSession?.usbBusy
        // Keep focus on a stable control while the service replaces
        // the list. A new result must never inherit a drive action.
        function scan() {
            picker.focusRefresh(usbRefresh)
            if (available && !working) fileSession.scanUsb()
        }
        Ink {
            width:parent.width; wrapMode:Text.Wrap
            text:"Use a trusted FAT or exFAT drive dedicated to your exports. Home opens it read-only."
        }
        Ink {
            width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
            text:picker.recovering ? "Open the original drive, then go back and choose Resume. If the folder has changed, keep completed copies and start a new review." :
                "Return to Migrate to choose a source and folder. Nothing copies until you approve. Come back here to disconnect drives opened in Home."
        }
        Btn {
            id:usbRefresh; objectName:picker.recovering?"reconnectRefresh":"usbRefresh"
            width:parent.width; quiet:true
            text:picker.working?fileSession?.usbMessage:"Refresh drives"
            onClicked:picker.scan()
        }
        Ink {
            objectName:picker.recovering?"reconnectMessage":"usbMessage"
            width:parent.width; wrapMode:Text.Wrap; elide:Text.ElideNone
            visible:!!text
            text:!picker.available?"USB access is unavailable.":picker.working?"":
                fileSession?.usbMessage || (usbDrives.count?"":picker.recovering && fileSession?.usbList?.length ?
                    "A drive is already open. If it’s the original, go back to review." :
                    "No supported drive found. Connect a drive and refresh.")
        }
        Repeater {
            id:usbDrives
            model:picker.available && !picker.working ?
                (fileSession?.usbList || []).filter(d=>!picker.recovering || !d.opened) : []
            delegate:Btn {
                id:driveChoice
                required property int index
                required property var modelData
                objectName:(picker.recovering?"reconnectDrive":"usbDrive")+index
                width:parent.width; height:Math.max(44,contentItem.implicitHeight+16)
                text:modelData.name+"\n"+(modelData.opened?"Disconnect":"Open read-only")
                contentItem:Ink {
                    text:driveChoice.text; wrapMode:Text.Wrap; elide:Text.ElideNone
                    horizontalAlignment:Text.AlignHCenter
                }
                onClicked:{
                    if (!picker.available || picker.working || (picker.recovering && modelData.opened)) return
                    picker.focusRefresh(usbRefresh)
                    fileSession.changeUsb(modelData.key)
                }
            }
        }
    }
    // Migrate uses a scrollable list of controls. Include only the actions
    // currently offered, so the remote cannot move into a hidden page.
    function migrationKey(event,body,view,back,reader=null) {
        if (event.modifiers) return
        const key=event.key
        if (key===Qt.Key_Back || key===Qt.Key_Escape) {
            event.accepted=true
            if (!event.isAutoRepeat && !busy) back()
            return
        }
        const select=[Qt.Key_Return,Qt.Key_Enter,Qt.Key_Select].includes(key)
        const up=key===Qt.Key_Up || key===Qt.Key_Left
        if (!select && !up && key!==Qt.Key_Down && key!==Qt.Key_Right) return
        const actions=[]
        function collect(group) {
            for (const item of group.children) {
                if (!item.visible || !item.enabled) continue
                if (item instanceof C.Button || item instanceof C.TextField) actions.push(item)
                else collect(item)
            }
        }
        collect(body)
        event.accepted=true
        if (!actions.length || (busy && !checkingCopies)) return
        const index=actions.findIndex(item=>item.activeFocus)
        if (select && index>=0) {
            if (actions[index] instanceof C.TextField) Qt.inputMethod.show()
            else if (!event.isAutoRepeat) actions[index].click()
            return
        }
        // Let the remote read long warnings and receipts between controls.
        // Move focus off Copy while reading so OK cannot activate it unseen.
        let next=index<0?0:index+(up?-1:1)
        if (reader && reader.activeFocus) {
            if (select) return
            const after=actions.indexOf(reader.after)
            next=after<0?0:after-(up?1:0)
        }
        if (reader && (key===Qt.Key_Up || key===Qt.Key_Down) && (index>=0 || reader.activeFocus)) {
            const step=Math.max(1,view.height*0.75)
            const target=actions[next]
            const y=target?target.mapToItem(body,0,0).y:0
            const limit=up?y:target?y+target.height-view.height:view.contentY
            if ((up && view.contentY>limit && (!target || view.contentY-limit>step)) ||
                (!up && limit-view.contentY>step)) {
                reader.after=actions[next+(up?1:0)]
                reader.forceActiveFocus(Qt.TabFocusReason)
                view.contentY=up?Math.max(limit,view.contentY-step):view.contentY+step
                return
            }
            if (reader.activeFocus && next<0) return
        }
        const target=actions[(next+actions.length)%actions.length]
        target.forceActiveFocus(Qt.TabFocusReason)
        const y=target.mapToItem(body,0,0).y
        view.contentY=Math.min(y,Math.max(view.contentY,y+target.height-view.height))
    }
    component Art: ShaderEffect {
        property int which:0
        property real corner:13
        property real gauge:0
        property vector4d region:Qt.vector4d(0,0,width,height)
        property vector4d camera:Qt.vector4d(ui.width,ui.height,2,host.seconds)
        property variant panorama:ui.field
        property real edgeMix:0
        property real sheen:0
        property color pearl:ui.theme.focus
        property color dark:host.sw[1]
        property vector4d weatherLight:host.finishColors.light
        property real silver:host.finishColors.silver || 0
        property real artwork:ui.rows[which]?.art || 12
        fragmentShader:"qrc:/silver.frag.qsb"
    }
    component Pearl:ShaderEffect {
        property color tint:ui.theme.focus
        property real phase:host.seconds*.18
        property real emphasis:0
        width:42; height:42; fragmentShader:"qrc:/bloom.frag.qsb"
    }
    Rectangle {
        id:pane
        visible: opacity>0
        enabled: ui.paneShown
        opacity: host.paneReveal
        readonly property real fullWidth: ui.width-2*ui.gap
        readonly property real expansion: ui.small ? 1 : 1-host.graphReveal
        transform: Translate {
            x: ui.small ? 0 : (2*host.paneSide-1)*host.routeOffset
            y: ui.small ? host.routeOffset+(1-host.paneReveal)*height : 0
        }
        color:ui.theme.panel; radius:ui.theme.radius; border.color:ui.theme.rule
        y:ui.gap; height:parent.height-y*2
        // Animate mode changes only. The resize handle tracks the pointer exactly.
        width: host.paneWidth+(fullWidth-host.paneWidth)*expansion
        x: ui.gap+(fullWidth-width)*host.paneSide+
           (ui.small ? 0 : (2*host.paneSide-1)*(width+ui.gap)*(1-host.paneReveal))
        function inset(w) { return w<430 ? 14 : 23 }
        readonly property real margin: ui.small ? inset(width) :
            inset(host.paneWidth)+(inset(fullWidth)-inset(host.paneWidth))*expansion
        MouseArea { anchors.fill:parent; onWheel:e=>e.accepted=true }
        Row {
            id:bar
            x:pane.margin; y:16; spacing:5
            Btn {
                visible:!ui.selecting && (host.embedded || ui.chosen>0 || ui.trash || ui.favorites || ui.searching)
                objectName:"filesBack"
                vector:Palette.daylight.icons.controls.back; hint:"Back"; onClicked:ui.back()
            }
            Btn {
                id:more; visible:!ui.selecting && !ui.importing; vector:Palette.daylight.icons.compact.more; hint:"More actions"
                onClicked:ui.menu("Options",ui.folder)
            }
            Btn { visible:!ui.selecting && !ui.importing; vector:Palette.daylight.icons.controls.add; hint:"Add"; active:true; onClicked:ui.menu("New",ui.folder) }
        }
        Row {
            anchors.right:parent.right; anchors.rightMargin:pane.margin; y:bar.y; spacing:5
            visible:!ui.selecting
            Btn { visible:!ui.importing && ui.canUndo && pane.width>440; vector:Palette.daylight.icons.compact.undo; hint:"Undo"; onClicked:ui.undo() }
            Btn {
                objectName:"libraryAtlas"
                visible:host.embedded && !host.navigator
                enabled:ui.canShowAtlas
                text:pane.width<355?"":"Atlas"
                vector:pane.width<355?Palette.daylight.icons.compact.atlas:""
                hint:"Open in Atlas"; onClicked:ui.showInAtlas(ui.chosen)
            }
            Btn {
                objectName:"libraryLayout"; visible:!host.embedded
                text:ui.small?"Graph":ui.mapShown?"Expand":"Split"
                hint:ui.small?"Show folder graph":ui.mapShown?"Expand Library":"Show Library and graph"
                onClicked:ui.setMode(ui.small?2:ui.mapShown?0:1)
            }
        }
        LocationUrl {
            id:organizerAddress; objectName:"organizerUrl"
            visible:host.embedded && !!host.homeScene?.nerdMode && !ui.selecting && !ui.trash &&
                    !ui.favorites && !ui.searching && !!ui.locationAddress && !collectionRoute.visible
            finish:host.finishColors
            x:heading.x; y:heading.y+5; height:44; width:heading.width
            text:visible ? ui.locationAddress : ""
        }
        RouteBar {
            id:collectionRoute; host:ui.host.homeScene || ui.host; role:ui.collection?.role || ""
            visible:!!place && !ui.selecting && !ui.host.expanded && !ui.dialogVisible
            enabled:ui.canShowAtlas
            x:heading.x; y:heading.y+5; height:44; width:heading.width
            onNavigate:id=>host.revealPlace(id,()=>{})
        }
        Ink {
            visible:!organizerAddress.visible && !collectionRoute.visible
            id:heading; x:pane.margin+4; y:bar.y+51
            width:pane.width-x*2-(playerLink.visible ? playerLink.width+8 : 0); height:54
            readonly property real titleExpansion: ui.small ? (pane.width<400?0:1) : host.paneWidth<400 ? pane.expansion : 1
            font.pixelSize:ui.theme.type.eventSize + (ui.theme.type.featureSize-ui.theme.type.eventSize)*titleExpansion
            text:ui.selecting?ui.selection.length+" selected":ui.trash?"Trash":ui.favorites?"Favorites":ui.collection?ui.collection.title:ui.searching?"Search":host.embedded && ui.folder===0?"Library":ui.rows[ui.folder].title
        }
        Btn {
            id:playerLink; objectName:"collectionPlayer"
            function dismissShelf() { ui.selected(); host.dismissed() }
            readonly property string role:ui.collection?.role || ""
            readonly property string partner:!host.embedded ? "" : television && role==="books" && gardenNav?.destinations.offlineWikipedia ?
                "kiwix" : host.homeScene.gardenNavPartners?.[role]?.[0] || ""
            readonly property bool copying:ui.selecting && mediaCopy.available && mediaCopy.eligible(ui.selection)
            visible:copying || (!!partner && !ui.selecting && !ui.trash && !ui.favorites)
            enabled:!ui.offline && !ui.importing && !ui.busy && !host.homeScene?.inCompanions
            anchors.right:parent.right; anchors.rightMargin:pane.margin
            anchors.verticalCenter:heading.verticalCenter
            service:copying ? "jellyfin" : partner
            text:copying ? "Copy" : partner==="kiwix" ? "Kiwix" : "Jellyfin"
            hint:copying ? "Copy for Jellyfin" : ""
            onClicked:if (copying) mediaCopy.review(ui.selection); else host.homeScene.showCompanion(role,playerLink)
            Keys.onDownPressed:shelf.forceActiveFocus(Qt.TabFocusReason)
            Keys.onReturnPressed:event=>{ if (!event.isAutoRepeat) playerLink.click() }
            Keys.onEnterPressed:event=>{ if (!event.isAutoRepeat) playerLink.click() }
            Keys.onSelectPressed:event=>{ if (!event.isAutoRepeat) playerLink.click() }
            Keys.onBackPressed:event=>{ if (!event.isAutoRepeat) ui.back() }
            Keys.onEscapePressed:event=>{ if (!event.isAutoRepeat) ui.back() }
        }
        Rectangle {
            id:searchBar; visible:!ui.selecting
            x:pane.margin; y:heading.y+heading.height+10
            width:pane.width-2*x-(views.width+10)*viewMotion.progress; height:44; radius:22; color:ui.theme.well
            border.width:find.activeFocus?1:0; border.color:ui.theme.focus
            C.TextField {
                id:find; objectName:"filesSearch"; maximumLength:320; x:12; width:parent.width-(text?85:50); height:parent.height; background:null
                placeholderText:"Search or #tag"; color:ui.theme.ink; placeholderTextColor:ui.theme.secondary
                font.family:ui.theme.family; font.pixelSize:16
                onTextEdited:ui.trash=false
                onAccepted:if(ui.items.length)ui.visit(ui.items[0])
                Keys.onEscapePressed:ui.selected()
            }
            LibraryFilters {
                id:filters; objectName:"filesFilters"; host:ui.host; field:find; visible:host.embedded && !fixedClock && !ui.trash
                anchors.right:parent.right; anchors.rightMargin:3; anchors.verticalCenter:parent.verticalCenter
            }
            Btn { anchors.right:filters.left; quiet:true; visible:!!find.text; text:"×"; onClicked:ui.selected() }
        }
        RouteMotion {
            id:viewMotion; kind:RouteMotion.Page
            presented:!find.text.trim() || pane.width>=580
            instant:host.immediate
        }
        Row {
            id:views; visible:!ui.selecting && opacity>0; enabled:viewMotion.presented
            opacity:viewMotion.progress; y:searchBar.y; anchors.right:parent.right; anchors.rightMargin:pane.margin
            Repeater {
                model:["Grid","List","Gallery","Columns"]
                delegate:Btn {
                    required property int index
                    required property string modelData
                    objectName:"filesView"+modelData
                    hint:modelData; active:modelData===ui.mode; quiet:true
                    Accessible.checkable:true; Accessible.checked:active
                    vector:Palette.daylight.icons.compact.views[index]
                    enabled:!ui.trash && !ui.busy && !shelf.reflow; onClicked:ui.layout(modelData)
                }
            }
        }
        Row {
            visible:ui.selecting
            x:pane.margin; y:bar.y; spacing:5
            Btn { text:"Done"; onClicked:ui.finishSelection() }
            Btn { text:ui.page?"Select page":"Select all"; quiet:true; onClicked:ui.selectAll() }
        }
        Row {
            visible:ui.selecting
            x:pane.margin; y:searchBar.y; spacing:5
            enabled:ui.selection.length>0 && !ui.busy
            Btn { text:"Move"; onClicked:ui.pick("move") }
            Btn { text:"Copy"; onClicked:ui.pick("duplicate") }
            Btn { text:"Trash"; onClicked:ui.runBatch("trash",ui.folder) }
        }
        Rectangle {
            id:cover
            RouteMotion { id: coverMotion; presented: ui.showCover; instant: host.immediate }
            visible: opacity>0
            enabled: ui.showCover
            opacity: coverMotion.progress
            transform: Translate { y: -coverMotion.offset }
            x:pane.margin; width:parent.width-x*2; y:searchBar.y+searchBar.height+15
            height:Math.max(107,Math.min(154,pane.height*.24)); radius:18; color:ui.theme.well
            Art { anchors.fill:parent; corner:18; which:ui.chosen }
            Rectangle { anchors.fill:parent; radius:18; color:ui.theme.well; opacity:.4 }
            Ink {
                x:15; y:10; width:parent.width-72; font.pixelSize:ui.theme.type.topicTitle
                text:ui.rows[ui.chosen].garden?(ui.rows[ui.chosen].type || ""):ui.rows[ui.chosen].title
                style:Text.Outline;styleColor:host.sw[1]
            }
            Btn { anchors.right:parent.right; anchors.rightMargin:7; y:4; text:"•••"; hint:"Item actions"
                  onClicked:ui.menu("Crux",ui.chosen) }
            Row {
                x:12; y:parent.height-55; spacing:6
                Btn { text:"Open";active:true;onClicked:host.showCrux(true) }
                Btn { text:"Allow contents"; visible:!ui.rows[ui.chosen].garden; onClicked:ui.apply("grow",ui.chosen,true,ui.chosen) }
            }
        }
        Row {
            id:pager
            visible:!!ui.page && (ui.counting || ui.pageTotal>ui.page.limit) && !ui.selecting
            anchors.bottom:parent.bottom; anchors.bottomMargin:10
            anchors.horizontalCenter:parent.horizontalCenter
            spacing:8
            Btn { vector:Palette.daylight.icons.controls.back; hint:"Previous page"
                enabled:!ui.busy && !!ui.page && ui.page.start>0
                onClicked:ui.loadPage(host.currentId,ui.page.start-ui.page.limit) }
            Ink { anchors.verticalCenter:parent.verticalCenter
                text:!ui.page?"":(ui.page.start+1)+"–"+(ui.page.start+ui.page.ids.length)+(ui.counting?"  ·  Counting…":" of "+ui.pageTotal) }
            Btn { vector:Palette.daylight.icons.settings.next; hint:"Next page"
                enabled:!ui.busy && !!ui.page && (ui.counting || ui.page.start+ui.page.limit<ui.pageTotal)
                onClicked:ui.loadPage(host.currentId,ui.page.start+ui.page.limit) }
        }
        readonly property bool inColumns:ui.mode==="Columns" && !ui.selecting
        readonly property real sideWidth:inColumns && width>=540 ? Math.min(280,Math.floor(width*.28)) : 0
        readonly property real infoWidth:inColumns && width>=930 ? Math.min(360,Math.floor(width*.27)) : 0
        // Columns works from the same authorized rows as the shelf. In a
        // large library only the sibling folders need another bounded read.
        Item {
            id:places
            objectName:"filesPlaces"
            x:pane.margin; y:shelf.y; height:shelf.height; width:pane.sideWidth
            visible:width>0
            // A delegate can change effective visibility while ListView installs its model.
            readonly property bool populated:pane.sideWidth>0 && !ui.offline && !ui.externalChange
            enabled:visible && populated
            readonly property int parentIndex:ui.rows[ui.folder]?.parent ?? -1
            readonly property var chain:host.route.filter(i=>ui.rows[i]?.garden)
            readonly property string parentId:ui.rows[parentIndex]?.id || ""
            readonly property string requestKey:visible && ui.page && parentId &&
                !ui.importing && enabled ? JSON.stringify([ui.revision,parentId]) : ""
            property var page:null
            property string requested:""
            readonly property bool waiting:!!requestKey && requestKey!==requested && !ui.busy && !ui.dialogVisible
            onWaitingChanged:if (waiting) Qt.callLater(()=>fetch(0))
            onRequestKeyChanged:{ page=null; requested="" }
            function fetch(start) {
                if (!requestKey || ui.busy || ui.dialogVisible || (!waiting && !page)) return
                requested=requestKey
                ui.command="column"
                ui.busy=true
                if (!fileSession.send({op:"folders",revision:ui.revision,id:parentId,start,exclude:[]})) ui.unavailable()
            }
            function received(reply) {
                if (requested!==requestKey || reply.revision!==ui.revision || reply.directory?.id!==parentId) return
                page=reply.directory
                list.positionViewAtBeginning()
            }
            readonly property var peers: {
                if (!populated || parentIndex<0) return []
                if (ui.page) return (page?.items || []).filter(r=>r.id!==ui.rows[ui.folder]?.id)
                return Lib.members(ui.rows,parentIndex).filter(i=>i!==ui.folder && ui.rows[i].garden).map(i=>ui.rows[i])
            }
            function enter(id) {
                if (!enabled || ui.busy) return
                if (ui.page) ui.goTo(id)
                else {
                    const i=ui.rows.findIndex(r=>r.id===id)
                    if (i>=0) ui.visit(i)
                }
            }
            Rectangle { anchors.fill:parent; color:ui.theme.well; radius:ui.theme.radius }
            ListView {
                id:list; clip:true
                anchors.fill:parent; anchors.margins:10; anchors.bottomMargin:turn.visible?56:10
                model:places.populated ? places.chain.map(i=>ui.rows[i]).concat(places.peers) : []
                boundsBehavior:Flickable.StopAtBounds
                C.ScrollBar.vertical:C.ScrollBar {}
                PanelScroll { view:list }
                Keys.onRightPressed:shelf.forceActiveFocus(Qt.TabFocusReason)
                Keys.onReturnPressed:if(currentItem)currentItem.click()
                delegate:Btn {
                    required property int index
                    required property var modelData
                    readonly property bool ancestor:index<places.chain.length
                    objectName:"filesPlace"+index
                    width:list.width
                    hint:modelData.title
                    quiet:true
                    active:ancestor && index===places.chain.length-1
                    contentItem:Ink {
                        text:modelData.title
                        leftPadding:ancestor?Math.min(3,index)*9:0
                        color:ancestor ? ui.theme.ink : ui.theme.secondary
                    }
                    onClicked:places.enter(modelData.id)
                    Keys.onRightPressed:shelf.forceActiveFocus(Qt.TabFocusReason)
                }
            }
            Row {
                id:turn; anchors.bottom:parent.bottom; anchors.bottomMargin:6; anchors.horizontalCenter:parent.horizontalCenter
                visible:(places.page?.total || 0)>24
                Btn { text:"‹"; hint:"Previous folders"; enabled:!ui.busy && !!places.page?.start
                      onClicked:places.fetch(places.page.start-24) }
                Btn { text:"›"; hint:"Next folders"; enabled:!ui.busy && (places.page?.start||0)+24<(places.page?.total||0)
                      onClicked:places.fetch(places.page.start+24) }
            }
        }
        Rectangle {
            id:details
            objectName:"filesDetails"
            x:shelf.x+shelf.width+12; y:shelf.y; height:shelf.height
            width:pane.infoWidth; visible:width>0 && !!record && !ui.externalChange && !ui.offline
            color:ui.theme.well; radius:ui.theme.radius
            readonly property int slot:ui.items[shelf.currentIndex] ?? -1
            readonly property var record:ui.rows[slot] || null
            property int request:0
            property var preview:null
            readonly property string key:visible && ui.enabled && host.fileInspector &&
                record?.file && !ui.busy && !ui.selecting ? JSON.stringify([ui.revision,record.id]) : ""
            function discard() {
                inspect.stop()
                request=0
                preview=null
                inspectorBody.contentY=0
            }
            onKeyChanged:{ discard(); if (key) inspect.restart() }
            Timer {
                id:inspect; interval:host.immediate?0:85
                onTriggered:if (details.key)
                    details.request=host.fileInspector.inspectFile(details.record.id,ui.revision)
            }
            Connections {
                target:host.fileInspector
                function onAtlasInvalidated(){ details.discard() }
                function onPreviewResult(reply) {
                    if (!details.key || !details.request || details.request!==reply.requestId) return
                    details.request=0
                    if (reply.revision===ui.revision && reply.detail?.id===details.record.id)
                        details.preview=reply.detail
                }
            }
            readonly property string caption: {
                const r=record
                if (!r) return ""
                if (r.garden) {
                    const count=r.children ?? Lib.members(ui.rows,slot).length
                    return count===1?"1 item":count+" items"
                }
                const kind=r.type || "File"
                if (r.size===undefined) return kind
                return kind+"  ·  "+(r.size<1048576?r.size.toLocaleString(Qt.locale(),"f",0)+" bytes":ui.spaceLabel(r.size))
            }
            Flickable {
                id:inspectorBody
                anchors.fill:parent; anchors.margins:18; clip:true; contentHeight:info.height
                PanelScroll { view:inspectorBody }
                boundsBehavior:Flickable.StopAtBounds
                C.ScrollBar.vertical:C.ScrollBar {}
                Column {
                    id:info; width:inspectorBody.width; spacing:10
                    Image {
                        objectName:"filesImage"
                        width:parent.width; height:Math.min(215,inspectorBody.height*.42)
                        visible:status===Image.Ready
                        source:details.preview?.image || ""; asynchronous:true; cache:false
                        sourceSize:Qt.size(720,480); fillMode:Image.PreserveAspectFit; autoTransform:true
                    }
                    Ink { width:parent.width; text:details.record?.title || ""; font.pixelSize:ui.theme.type.topicTitle
                          wrapMode:Text.Wrap; maximumLineCount:3 }
                    Ink { width:parent.width; text:details.caption; color:ui.theme.secondary }
                    Ink { width:parent.width; text:ui.rows[details.record?.parent]?.title || ""; visible:!!text }
                    Ink { width:parent.width; text:(details.record?.tags||[]).map(t=>"#"+t).join("  ")
                          wrapMode:Text.Wrap; visible:!!text; color:ui.theme.secondary }
                    Ink { width:parent.width; text:details.preview?.text?.slice(0,480) || ""
                          wrapMode:Text.Wrap; maximumLineCount:6; visible:!!text }
                    Row {
                        spacing:8
                        Btn { text:"Open"; active:true; enabled:!ui.busy && !ui.selecting
                              onClicked:{ ui.visit(details.slot); if (ui.rows[ui.chosen]?.type) host.showCrux(true) } }
                        Btn { text:"Atlas"; visible:ui.canShowAtlas; onClicked:ui.showInAtlas(details.slot) }
                    }
                }
            }
        }
        GridView {
            id:shelf
            x:pane.margin-5+(pane.sideWidth?pane.sideWidth+12:0)
            width:parent.width-x-pane.margin+5-(pane.infoWidth?pane.infoWidth+12:0)
            y:cover.y+(cover.height+12)*coverMotion.progress; height:Math.max(1,parent.height-y-12-(pager.visible?pager.height+8:0))
            clip:true; boundsBehavior:Flickable.StopAtBounds; model:ui.items
            objectName: "filesShelf"
            PanelScroll { id: shelfScroll; view: shelf; enabled: !shelf.reflow }
            cacheBuffer: Math.ceil(height)
            // Resolve just the two endpoint grids. During a reveal keep the
            // wider grid's delegates alive and move them between their slots.
            // Recomputing columns from the animated width made folders jump
            // rows and repeatedly rebuilt their miniature covers.
            function grid(w) {
                const span=w-2*(pane.inset(w)-5)
                const columns=ui.linear ? 1 : Math.max(ui.mode==="Grid"?2:1,
                    Math.floor(span/(ui.mode==="Grid"?193:325)))
                const cell=ui.mode==="Columns" ? Math.floor(shelf.width) : Math.floor(span/columns)
                return {columns, cell, row:ui.linear?75:
                    Math.min(290,Math.round(cell*(ui.mode==="Grid"?.57:.51))+69)}
            }
            readonly property var splitGrid: grid(host.paneWidth)
            readonly property var fullGrid: grid(pane.fullWidth)
            readonly property bool reflow: pane.expansion>0 && pane.expansion<1
            readonly property var layoutGrid: pane.expansion>0 ? fullGrid : splitGrid
            function interpolate(a,b) { return a+(b-a)*pane.expansion }
            // Pin the first visible row through expansion, including reversal.
            property real splitScroll: 0
            property real fullScroll: 0
            function saveAnchor() {
                if (reflow) return
                cancelFlick()
                const row=Math.max(0,contentY-originY)/layoutGrid.row
                const first=Math.floor(row)*layoutGrid.columns
                function offset(grid) {
                    const top=(Math.floor(first/grid.columns)+row%1)*grid.row
                    return Math.min(top,Math.max(0,Math.ceil(count/grid.columns)*grid.row-height))
                }
                splitScroll=offset(splitGrid)
                fullScroll=offset(fullGrid)
            }
            onMovementStarted:ui.lastLayout=null
            onReflowChanged: {
                if (ui.small) return
                forceLayout()
                contentY=originY+(pane.expansion>0 ? fullScroll : splitScroll)
            }
            cellWidth: reflow ? Math.floor(width/layoutGrid.columns) : layoutGrid.cell
            cellHeight: layoutGrid.row
            keyNavigationEnabled:true; focus:true
            C.ScrollBar.vertical:C.ScrollBar {}
            Keys.onReturnPressed:if(currentIndex>=0) {
                const i=ui.items[currentIndex]
                if (ui.selecting) ui.toggle(i)
                else if (ui.trash) ui.menu("Crux",i)
                else if (i===ui.chosen && ui.rows[i].type) host.showCrux(true)
                else ui.visit(i)
            }
            Keys.onPressed:event=>{
                ui.keys=true
                if (camera.handleKey(event)) return
                // Let a remote reach the player even on an empty shelf.
                if (television && event.key===Qt.Key_Up && !event.modifiers &&
                        currentIndex<layoutGrid.columns && playerLink.visible && playerLink.enabled && !ui.selecting) {
                    playerLink.forceActiveFocus(Qt.TabFocusReason)
                    event.accepted=true
                    return
                }
                if (pane.inColumns && !event.modifiers && !ui.busy && currentIndex>=0) {
                    if (event.key===Qt.Key_Left && (ui.chosen>0 || ui.searching || ui.favorites)) {
                        ui.up()
                        event.accepted=true
                        return
                    }
                    if (event.key===Qt.Key_Right && ui.rows[ui.items[currentIndex]]?.garden) {
                        ui.visit(ui.items[currentIndex])
                        event.accepted=true
                        return
                    }
                }
                if(event.key===Qt.Key_B && !event.modifiers && currentIndex>=0 && ui.canShowAtlas) {
                    if (!event.isAutoRepeat) ui.showInAtlas(ui.items[currentIndex])
                    event.accepted=true
                }
                if(event.key===Qt.Key_Menu && currentIndex>=0){ui.menu("Crux",ui.items[currentIndex]);event.accepted=true}
            }
            RouteMotion { id: shelfMotion; kind: RouteMotion.Page; instant: host.immediate }
            transform: Translate { y: shelfMotion.offset }
            opacity: shelfMotion.progress
            delegate:Item {
                id:tile
                required property int modelData
                required property int index
                readonly property var item:ui.rows[modelData] || ({})
                readonly property bool line:ui.linear
                readonly property bool activeTile:GridView.isCurrentItem && shelf.activeFocus && ui.keys
                readonly property var childrenIds:item.garden?Lib.members(ui.rows,modelData):[]
                readonly property var startGrid:shelf.splitGrid
                readonly property var endGrid:shelf.fullGrid
                width:shelf.interpolate(startGrid.cell,endGrid.cell)
                height:shelf.interpolate(startGrid.row,endGrid.row)
                transform: Translate {
                    // Round the corner as a folder joins the preceding row.
                    // Moving diagonally cut straight through its neighbor's name.
                    readonly property real t: pane.expansion
                    readonly property real across: 1-Math.pow(1-t,3)
                    readonly property real up: t*t*t
                    x: !shelf.reflow ? 0 : tile.width*(
                        (tile.index%tile.startGrid.columns)*(1-across)+
                        (tile.index%tile.endGrid.columns)*across)-tile.x
                    y: !shelf.reflow ? 0 : tile.height*(
                        Math.floor(tile.index/tile.startGrid.columns)*(1-up)+
                        Math.floor(tile.index/tile.endGrid.columns)*up)-tile.y+
                        shelf.contentY-shelf.interpolate(shelf.splitScroll,shelf.fullScroll)
                }
                Rectangle {
                    anchors.fill:parent; anchors.margins:2; radius:17
                    color:tile.activeTile?host.finishColors.controlActive:
                          ui.dropId===tile.modelData || (ui.selecting?ui.selection.includes(tile.modelData):(pane.inColumns?tile.GridView.isCurrentItem:ui.chosen===tile.modelData))?ui.theme.selected:
                          hit.previewing || host.hot===tile.modelData?ui.theme.hover:"transparent"
                }
                Item {
                    id:thumb
                    x:10; y:10; width:tile.line?72:parent.width-20; height:tile.line?54:parent.height-71
                    readonly property color dye:host.tone(tile.modelData)
                    Rectangle {
                        visible:!!tile.item.garden; y:0; width:parent.width*.48; height:parent.height*.45
                        color:Qt.tint(ui.theme.well,Qt.rgba(thumb.dye.r,thumb.dye.g,thumb.dye.b,.58))
                        radius:tile.line?6:13
                    }
                    Rectangle {
                        visible:!!tile.item.garden; y:height*.12; width:parent.width; height:parent.height*.89
                        radius:tile.line?9:16
                        gradient: Gradient {
                            GradientStop {position:0;color:Qt.tint(ui.theme.panel,Qt.rgba(thumb.dye.r,thumb.dye.g,thumb.dye.b,.55))}
                            GradientStop {position:1;color:Qt.tint(ui.theme.well,Qt.rgba(thumb.dye.r,thumb.dye.g,thumb.dye.b,.20))}
                        }
                        Repeater {
                            model:tile.childrenIds.slice(0,3)
                            delegate:Art {
                                required property int index
                                required property int modelData
                                which:modelData; corner:tile.line?5:10
                                width:parent.width*.48; height:parent.height*.74
                                x:parent.width*(.1+index*.16); y:parent.height*(.13+.025*index)
                                rotation:(index-1)*7
                            }
                        }
                        Pearl { visible:tile.childrenIds.length===0; anchors.centerIn:parent; tint:thumb.dye; width:parent.height; height:width }
                    }
                    Art { anchors.fill:parent; which:tile.modelData; visible:!tile.item.garden }
                }
                Ink {
                    id:caption
                    color:tile.activeTile?host.finishColors.controlActiveInk:ui.theme.ink
                    x:tile.line?96:14; y:tile.line?12:thumb.y+thumb.height+7
                    width:tile.width-x-44; text:(tile.item.star?"★  ":"")+(tile.item.title||"")
                    font.pixelSize:tile.line?17:16
                }
                Ink {
                    x:caption.x; y:caption.y+23; width:caption.width; font.pixelSize:14
                    color:tile.activeTile?host.finishColors.controlActiveInk:ui.theme.secondary
                    text:ui.searching?ui.rows[tile.item.parent]?.title || "":
                         tile.item.garden?(tile.item.children ?? tile.childrenIds.length)+((tile.item.children ?? tile.childrenIds.length)===1?" item":" items"):tile.item.type||""
                }
                MouseArea {
                    id:hit
                    anchors.fill:parent; hoverEnabled:true; cursorShape:Qt.PointingHandCursor
                    acceptedButtons:Qt.LeftButton|Qt.RightButton
                    property point start
                    property bool dragged:false
                    readonly property bool previewing: containsMouse && !fixedClock &&
                        !shelfScroll.scrolling && !shelf.reflow
                    onPreviewingChanged: {
                        if (previewing) host.hot=tile.modelData
                        else if (host.hot===tile.modelData) host.hot=-1
                    }
                    onPressed:m=>{ui.keys=false;dragged=false;start=Qt.point(m.x,m.y)}
                    onPressAndHold:if(!ui.selecting)ui.menu("Crux",tile.modelData)
                    onClicked:m=>{
                        if(dragged)return
                        if (pane.inColumns && m.button===Qt.LeftButton && !m.modifiers && !ui.selecting && !tile.item.garden) {
                            shelf.currentIndex=tile.index
                            shelf.forceActiveFocus()
                            return
                        }
                        if(ui.canSelect && (ui.selecting || (m.modifiers & (Qt.ControlModifier|Qt.MetaModifier|Qt.ShiftModifier))))
                            ui.toggle(tile.modelData,!!(m.modifiers & Qt.ShiftModifier))
                        else if(ui.trash || m.button===Qt.RightButton)ui.menu("Crux",tile.modelData)
                        else ui.visit(tile.modelData)
                    }
                    onDoubleClicked:m=>{
                        if (pane.inColumns && !tile.item.garden && m.button===Qt.LeftButton && !m.modifiers && !ui.selecting) {
                            ui.visit(tile.modelData)
                            if (tile.item.type) host.showCrux(true)
                        } else m.accepted=false
                    }
                    onPositionChanged:m=>{
                        if(!pressed || ui.selecting || ui.trash || ui.searching || Math.hypot(m.x-start.x,m.y-start.y)<10)return
                        dragged=true
                        ui.dragId=tile.modelData
                        ui.dragPoint=mapToItem(ui,m.x,m.y)
                        const pos=mapToItem(shelf.contentItem,m.x,m.y)
                        ui.dropId=ui.items[shelf.indexAt(pos.x,pos.y)]??-1
                    }
                    onCanceled:ui.dragId=ui.dropId=-1
                    onReleased:m=>{
                        if(ui.dragId<0)return
                        const i=ui.dragId, d=ui.dropId
                        ui.dragId=ui.dropId=-1
                        if(d<0 || d===i)return
                        if(ui.rows[d].garden && Lib.canNest(ui.rows,i,d))ui.apply("move",i,d,ui.folder)
                        else if(!ui.sortByName && ui.rows[i].parent===ui.rows[d].parent)ui.apply("before",i,d,ui.chosen)
                    }
                    Accessible.role:Accessible.Button; Accessible.name:tile.item.title || ""
                    Accessible.checkable:ui.selecting
                    Accessible.checked:ui.selection.includes(tile.modelData)
                    Accessible.onPressAction:ui.selecting?ui.toggle(tile.modelData):ui.visit(tile.modelData)
                }
                Btn {
                    anchors.right:parent.right; anchors.rightMargin:2
                    visible:!ui.importing || (!ui.trash && tile.item.file==="note.txt" && tile.item.modifiable!==false)
                    y:tile.line?15:caption.y; quiet:!tile.activeTile; text:ui.selecting?(ui.selection.includes(tile.modelData)?"✓":"○"):"•••"
                    hint:(ui.selecting?"Select ":"Actions for ")+tile.item.title; onClicked:ui.selecting?ui.toggle(tile.modelData):ui.menu("Crux",tile.modelData)
                }
            }
        }
        Ink {
            anchors.centerIn:shelf; text:ui.scan?"Searching  "+ui.scan.done+" of "+ui.scan.total:ui.trash?"Trash is empty":ui.collection && !find.text?"Add files with + to see them here":ui.searching?"No results":ui.favorites?"No favorites":host.embedded && ui.folder===0?"Use + to create a note or import files":"This folder is empty"
            visible:!ui.items.length; color:ui.theme.secondary
        }
        MouseArea {
            visible:host.layoutMode===1
            x:host.reversed?-10:parent.width-5; width:15; height:parent.height
            cursorShape:Qt.SizeHorCursor
            onPositionChanged:m=>{
                if(!pressed)return
                const p=mapToItem(ui,m.x,m.y)
                host.fileWidth=Math.max(370,Math.min(ui.width*.55,(host.reversed?ui.width-p.x:p.x)-ui.gap))
            }
        }
    }
    property bool keys:false
    Row {
        z: -1
        visible: opacity>0
        enabled: ui.mapShown
        opacity: host.graphReveal
        x: ui.gap+(ui.width-width-2*ui.gap)*(1-host.paneSide)
        y: ui.gap-host.routeOffset
        spacing:6
        Btn { text:"Browse"; visible:!ui.paneShown; onClicked:ui.setMode(ui.small?0:1) }
        GraphMode { host:ui.host; anchors.verticalCenter:parent.verticalCenter }
        Btn { visible:ui.stageWidth>380; text:host.paused?"Play":"Pause"; onClicked:host.paused=!host.paused }
        GraphCamera { id:camera; objectName:"filesCamera"; host:ui.host; anchors.verticalCenter:parent.verticalCenter }
        Btn { text:"Fit"; hint:"Fit graph"; visible:ui.stageWidth>440; onClicked:host.fitAll() }
        Btn { text:"Orbit"; visible:!host.flat && ui.stageWidth>550;active:host.orbit;onClicked:{host.orbit=!host.orbit;host.paused=false} }
    }
    Rectangle {
        z: -1
        visible: opacity>0
        enabled: ui.mapShown
        opacity: host.graphReveal
        transform: Translate { y: host.routeOffset }
        color:ui.theme.panel; radius:26
        width:mapBar.width+12; height:56; x:host.centerX-width/2; y:parent.height-height-ui.gap
        Row {
            id:mapBar; x:6; y:6; spacing:2
            Btn { text:"−"; hint:"Zoom out";quiet:true;onClicked:host.zoomAt(1/1.2) }
            Btn { text:"+"; hint:"Zoom in";quiet:true;onClicked:host.zoomAt(1.2) }
            Btn { text:"Links"; active:host.links;quiet:true;onClicked:host.links=!host.links }
            Btn { text:ui.paneShown?"Graph only":"Split"; quiet:true;visible:!ui.small;onClicked:ui.setMode(ui.paneShown?2:1) }
        }
    }
    Rectangle {
        visible:ui.dragId>=0; x:ui.dragPoint.x+7; y:ui.dragPoint.y+7; width:180; height:42; radius:20
        color:ui.theme.selected
        Ink { anchors.centerIn:parent;width:150;text:ui.rows[ui.dragId]?.title||"" }
    }
    C.Popup {
        enter: RouteTransition { entering: true; instant: host.immediate }
        exit: RouteTransition { entering: false; instant: host.immediate }
        id:sheet; modal:true; focus:true
        objectName:ui.dialog==="Migrate"?"migrateSheet":""
        // The watch can refresh while this page is open. Consent belongs
        // only to the folder and Library revision that opened the page.
        property var copyOffer:null
        readonly property bool offerCurrent:!!copyOffer && ui.offersCopies &&
            copyOffer.offer===ui.watchedFolder.offer && copyOffer.name===ui.watchedFolder.name &&
            copyOffer.revision===ui.revision && !ui.externalChange && !ui.offline
        onCopyOfferChanged:{
            optionsView.contentY=0
            if (opened) checksMotion.replay()
        }
        property bool showingChecks:false
        property bool showingOneDrive:false
        property bool showingUsb:false
        readonly property bool showingDropbox:ui.dialog==="Migrate" && ui.deviceWaiting
        readonly property bool showingOptions:!copyOffer && !showingChecks && !showingOneDrive && !showingDropbox && !showingUsb
        function back() {
            if (copyOffer) {
                copyOffer=null
                Qt.callLater(()=>focusChoice(autoOffer.visible ? autoOffer : transferHistory))
            }
            else if (showingUsb) {
                showingUsb=false
                Qt.callLater(()=>focusChoice(findUsbDrive.visible ? findUsbDrive : transferHistory))
            }
            else if (showingDropbox) ui.toggleDropbox()
            else if (showingOneDrive && ui.oneDriveWaiting) ui.abandonOneDrive()
            else if (showingOneDrive) showingOneDrive=false
            else if (showingChecks) showingChecks=false
            else close()
        }
        closePolicy:copyOffer || showingOneDrive || showingDropbox || showingUsb ? C.Popup.NoAutoClose : C.Popup.CloseOnEscape | C.Popup.CloseOnPressOutside
        onAboutToShow:{
            showingChecks=false
            showingUsb=false
            showingOneDrive=ui.dialog==="Migrate" && ui.oneDriveWaiting
        }
        onOpened: {
            if (showingDropbox) dropboxAccount.focusAction()
            else if (showingOneDrive) oneDrivePage.focusAction()
            else if (ui.dialog==="Migrate") focusSource()
        }
        function focusSource() {
            focusChoice(oneDriveSource.visible ? oneDriveSource : transferHistory)
        }
        function focusChoice(target) {
            if (!opened || !target.visible) return
            target.forceActiveFocus(Qt.TabFocusReason)
            // Resolve both columns before positioning the initial focus.
            body.forceLayout()
            const y=target.mapToItem(body,0,target.height).y
            optionsView.contentY=Math.max(0,y-optionsView.height)
        }
        onShowingOneDriveChanged:{
            optionsView.contentY=0
            if (opened) checksMotion.replay()
            if (!showingOneDrive && opened) Qt.callLater(focusSource)
        }
        onShowingChecksChanged:{
            optionsView.contentY=0
            if(opened)checksMotion.replay()
        }
        onShowingUsbChanged:{
            optionsView.contentY=0
            if(opened)checksMotion.replay()
        }
        onShowingDropboxChanged:{
            optionsView.contentY=0
            if (!showingDropbox && opened) Qt.callLater(focusSource)
        }
        RouteMotion { id:checksMotion; kind:RouteMotion.Page; instant:host.immediate }
        onClosed:{
            copyOffer=null
            ui.storageChoices=[]
            ui.reopenReview()
        }
        onAboutToHide:{
            if(ui.dialog==="Migrate") {
                ui.abandonDropbox()
                ui.abandonOneDrive()
            }
            ui.cancelTags()
            if (!ui.submittingNote && ui.recoverySlot>=0) ui.closeRecovery(!ui.offline)
            if (ui.draftToken) {
                ui.draftToken=""
                ui.apply("discardGyro",0,null)
            }
        }
        readonly property bool cloudOptions:ui.dialog==="Migrate" && (!!ui.oneDriveState || !!ui.driveState || !!ui.dropboxState || ui.driveConnected || ui.dropboxConnected)
        readonly property bool split:ui.dialog==="Migrate" && !showingOneDrive && !showingDropbox && !showingUsb && ui.width>=640
        width:Math.min(split?680:ui.dialog==="Migrate" || ui.choosingStorage?460:370,ui.width-30); height:Math.min(ui.height-40,body.implicitHeight+42)
        anchors.centerIn:parent; padding:21
        background:Rectangle { radius:ui.theme.radius; color:ui.theme.panel; border.color:ui.theme.rule }
        contentItem:Flickable {
            id:optionsView
            Keys.onPressed:event=>{
                if (ui.dialog==="Migrate" || ui.choosingStorage)
                    ui.migrationKey(event,body,optionsView,()=>sheet.back())
            }
            clip:true; contentHeight:body.implicitHeight; boundsBehavior:Flickable.StopAtBounds
            C.ScrollBar.vertical:C.ScrollBar {}
            Column {
                id:body; width:parent.width; spacing:5
                opacity:checksMotion.progress
                transform:Translate { y:checksMotion.offset }
                RouteBar {
                    id:migrationRoute; host:ui.host.homeScene || ui.host; role:"migrate"; width:parent.width
                    visible:!!place && ui.dialog==="Migrate" && sheet.showingOptions
                    enabled:ui.canShowAtlas
                    onNavigate:id=>host.revealPlace(id,()=>sheet.back())
                }
                SourceLabel {
                    visible:!migrationRoute.visible
                    service:sheet.showingDropbox?"dropbox":sheet.showingOneDrive?"onedrive":""
                    width:parent.width; font.pixelSize:ui.theme.type.topicTitle; height:42
                    text:sheet.copyOffer?"Automatic copies":sheet.showingUsb?"USB drives":sheet.showingDropbox?"Connect Dropbox":sheet.showingOneDrive?"Personal OneDrive":sheet.showingChecks?"Source checks":ui.dialog==="Crux"?ui.rows[ui.subject].title:ui.dialog==="Move"?(ui.batchOp==="duplicate"?"Copy to ":"Move to ")+(ui.livePicker?(ui.directory?.title || "…"):ui.rows[ui.picker].title):ui.dialog
                }
                Column {
                    visible:!!sheet.copyOffer
                    width:parent.width; spacing:10
                    Btn {
                        id:autoBack; objectName:"watchAutoBack"
                        width:parent.width; quiet:true; text:"Back to Migrate"
                        onClicked:sheet.back()
                    }
                    Ink {
                        objectName:"watchAutoScope"
                        width:parent.width; wrapMode:Text.Wrap
                        text:"While Home is open, automatically copy new files from the downloaded folder “"+
                             (sheet.copyOffer?.name ?? "")+"” into Library?"
                    }
                    Ink {
                        width:parent.width; wrapMode:Text.Wrap
                        text:"Choose a trusted folder. Anyone who adds files there can put them in your Library. Home remembers this choice across restarts."
                    }
                    Ink {
                        width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                        text:"Home checks every 15 minutes and waits for two matching metadata checks. Each scan can copy up to 100 files and 1 GiB in total."
                    }
                    Ink {
                        width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                        text:"Review changed, removed or held originals manually. Home leaves the source untouched, never syncs deletions and adds no tags automatically. Starting a copy clears Library Undo and Redo."
                    }
                    Ink {
                        visible:!sheet.offerCurrent
                        width:parent.width; wrapMode:Text.Wrap
                        text:"This offer is out of date. Go back to Migrate to check the folder again."
                    }
                    Btn {
                        objectName:"watchAutoConfirm"
                        width:parent.width; text:"Turn on automatic copies"
                        enabled:sheet.offerCurrent && !ui.busy && !ui.importing
                        onClicked:{
                            if (!enabled || !visible || !sheet.opened || !sheet.offerCurrent) return
                            const offer=sheet.copyOffer.offer
                            sheet.close()
                            ui.apply("watchAuto",0,{enable:true,offer:offer})
                        }
                    }
                }
                UsbPicker {
                    id:usbPage
                    visible:sheet.visible && sheet.showingUsb
                    width:parent.width
                    onFocusRefresh:target=>sheet.focusChoice(target)
                }
                DropboxPanel {
                    id:dropboxAccount; owner:ui; width:parent.width
                    visible:sheet.visible && sheet.showingDropbox && ui.dropboxPage
                }
                OneDrivePanel {
                    id:oneDrivePage; owner:ui; width:parent.width
                    visible:sheet.visible && sheet.showingOneDrive && ui.dialog==="Migrate"
                }
                Column {
                    visible:sheet.showingChecks
                    width:parent.width; spacing:10
                    Ink {
                        width:parent.width; color:ui.theme.secondary; wrapMode:Text.Wrap
                        text:"Manual reviews only. Check Transfer history to see what was copied."
                    }
                    Repeater {
                        model:sheet.showingChecks?ui.sourceReviews:[]
                        delegate:Rectangle {
                            id:reviewCard
                            required property var modelData
                            readonly property bool folder:modelData.provider==="folder"
                            readonly property string label:folder?"Watched folder":
                                modelData.provider==="onedrive"?"OneDrive":modelData.provider==="drive"?"Google Drive":"Dropbox"
                            width:parent.width; height:reviewLabels.implicitHeight+28
                            color:ui.theme.well; radius:ui.theme.radius
                            Column {
                                id:reviewLabels
                                x:16; y:14; width:parent.width-32; spacing:6
                                SourceLabel { width:parent.width; service:reviewCard.folder?"":reviewCard.modelData.provider; text:reviewCard.label }
                                Ink {
                                    width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                                    text:"Last successful review   "+ui.reviewTime(reviewCard.modelData.success)
                                }
                                Ink {
                                    visible:reviewCard.modelData.outcome!=="complete"
                                    width:parent.width; wrapMode:Text.Wrap
                                    text:(reviewCard.modelData.outcome==="failed"?"Review failed":
                                        reviewCard.modelData.outcome==="checking"?"Checking":"Review interrupted")+
                                        "   "+ui.reviewTime(reviewCard.modelData.attempted)
                                }
                                Ink {
                                    width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                                    visible:["failed","interrupted"].includes(reviewCard.modelData.outcome)
                                    text:reviewCard.folder?
                                        "Check the original folder is available, then choose Review changes.":
                                        "Check your connection and free space, then choose Review "+reviewCard.label+"."
                                }
                                Ink {
                                    width:parent.width; wrapMode:Text.Wrap; visible:!!reviewCard.modelData.unsaved
                                    text:"Couldn’t save this status. Check free space before quitting."
                                }
                            }
                        }
                    }
                }
                Column {
                    visible:ui.dialog==="Migrate" && sheet.showingOptions
                    width:parent.width; spacing:5; bottomPadding:8
                    Ink {
                        visible:!!ui.watchedFolder
                        width:parent.width
                        text:ui.watchedFolder ? (ui.automaticCopies?"Automatic copies on · ":"Watching ")+
                            "“"+ui.watchedFolder.name+"”" : ""
                    }
                    Ink {
                        visible:!!ui.watchedFolder
                        width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                        text:ui.watchedFolder ? ui.folderStatus() : ""
                    }
                    Btn {
                        id:autoOffer; objectName:"watchAutoOffer"
                        visible:ui.offersCopies
                        width:parent.width; text:"Set up automatic copies"
                        enabled:!ui.busy && !ui.offline && !ui.externalChange && !ui.importing
                        onClicked:{
                            if (!enabled || !visible || !sheet.opened) return
                            sheet.copyOffer={offer:ui.watchedFolder.offer,name:ui.watchedFolder.name,revision:ui.revision}
                            sheet.focusChoice(autoBack)
                        }
                    }
                    Btn {
                        objectName:"watchAutoDisable"
                        visible:ui.automaticCopies
                        width:parent.width; text:"Turn off automatic copies"
                        enabled:!ui.busy && !ui.offline && !ui.importing
                        onClicked:{
                            if (!enabled || !visible || !sheet.opened) return
                            sheet.close()
                            ui.apply("watchAuto",0,{enable:false})
                        }
                    }
                }
                Column {
                    visible:ui.dialog==="Gyro in Library"
                    width:parent.width; spacing:8
                    Ink {
                        width:parent.width; wrapMode:Text.Wrap
                        text:ui.gyroLimit==="off"?"AI is off for this session. You can still use Library directly.":
                             "Local shortcuts only. Review each draft before creating it. Your files stay on this device."
                    }
                    Repeater {
                        model:["off","search","drafts"]
                        delegate:Btn {
                            required property string modelData
                            required property int index
                            text:["Off","Search only","Search and drafts"][index]
                            active:ui.gyroAccess===modelData
                            enabled:index<=["off","search","drafts"].indexOf(ui.gyroLimit)
                            width:parent.width
                            onClicked:{sheet.close();ui.apply("gyroAccess",ui.folder,modelData)}
                        }
                    }
                }
                Column {
                    id:form; visible:["New note","Rename","Tags","New folder","Edit note"].includes(ui.dialog)
                    width:parent.width;spacing:10
                    Ink { visible:!!ui.draftToken; text:"Gyro draft in "+ui.rows[0].title; width:parent.width }
                    C.TextField {
                        id:titleInput; objectName:"cruxTitle"; visible:ui.dialog!=="Edit note"; width:parent.width; height:48
                        font.family:ui.theme.family; font.pixelSize:17
                        placeholderText:ui.dialog==="Tags"?"ideas, reading-list":"Name"
                        maximumLength:ui.dialog==="Tags"?32767:120; color:ui.theme.ink; placeholderTextColor:ui.theme.secondary
                        leftPadding:14; background:Rectangle {radius:17;color:ui.theme.well}
                        onAccepted:ui.save()
                    }
                    C.ScrollView {
                        id:noteArea; visible:ui.dialog==="New note" || ui.dialog==="Edit note";width:parent.width;height:125
                        C.TextArea {
                            id:noteInput; objectName:"cruxNote"; textFormat:TextEdit.PlainText; wrapMode:TextEdit.Wrap; padding:12
                            font.family:ui.theme.family;font.pixelSize:16
                            placeholderText:"Write a note";color:ui.theme.ink;placeholderTextColor:ui.theme.secondary
                            background:Rectangle {radius:15;color:ui.theme.well}
                        }
                    }
                    NoteLinks {
                        width:parent.width
                        colors:ui.host.finishColors
                        family:ui.theme.family
                        removing:true
                        links:noteArea.visible ? ui.attachments : []
                        onChosen:(link,slot)=>ui.attachments=ui.attachments.filter((_,i)=>i!==slot)
                    }
                    Btn {
                        objectName:"addNoteLink"
                        visible:noteArea.visible && ui.host.embedded && !ui.importing
                        enabled:!ui.busy && !ui.offline
                        width:parent.width
                        text:ui.linking ? "Cancel link" : "Add link"
                        onClicked:{
                            ui.linking=!ui.linking
                            ui.notice=""
                            ui.targets=[]
                            ui.moreLinks=false
                            ui.linkPage=0
                            linkQuery.text=""
                            if (ui.linking) linkQuery.forceActiveFocus()
                            else noteInput.forceActiveFocus()
                        }
                    }
                    Row {
                        visible:noteArea.visible && ui.linking
                        width:parent.width; spacing:8
                        C.TextField {
                            id:linkQuery; objectName:"noteLinkSearch"
                            width:parent.width-findLink.width-parent.spacing; height:44
                            enabled:!ui.busy; maximumLength:320
                            placeholderText:"Find in Atlas or paste an address"
                            Accessible.name:placeholderText
                            color:ui.theme.ink; placeholderTextColor:ui.theme.secondary
                            font.family:ui.theme.family; font.pixelSize:16
                            leftPadding:14; background:Rectangle {radius:17;color:ui.theme.well}
                            onAccepted:ui.findLinks(0)
                            onTextChanged:{ui.targets=[];ui.linkPage=0;ui.moreLinks=false}
                        }
                        Btn {
                            id:findLink; text:"Find"; objectName:"findNoteLink"
                            enabled:!ui.busy && !!linkQuery.text.trim()
                            onClicked:ui.findLinks(0)
                        }
                    }
                    NoteLinks {
                        width:parent.width
                        colors:ui.host.finishColors
                        family:ui.theme.family
                        links:noteArea.visible && ui.linking ? ui.targets : []
                        locations:true
                        onChosen:(link,slot)=>ui.addLink(link)
                    }
                    Row {
                        visible:noteArea.visible && ui.linking && (ui.moreLinks || ui.linkPage>0)
                        spacing:8
                        Btn { text:"Previous"; enabled:!ui.busy && ui.linkPage>0; onClicked:ui.findLinks(ui.linkPage-6) }
                        Btn { text:"Next"; enabled:!ui.busy && ui.moreLinks; onClicked:ui.findLinks(ui.linkPage+6) }
                    }
                    Ink {
                        visible:ui.dialog==="Tags"; width:parent.width; wrapMode:Text.Wrap
                        text:"Separate tags with commas. Use #tag in Library or browse Tags in Atlas."
                    }
                    Btn {
                        visible:ui.dialog==="Tags" && ui.gyroAccess==="drafts" && !!fileSession?.localModel &&
                            ui.rows[ui.subject]?.file==="original"
                        width:parent.width
                        text:ui.tagging ? "Cancel suggestions" : "Suggest tags with Gyro"
                        enabled:!ui.offline && !ui.busy && !!ui.draftTarget
                        onClicked:{
                            if (ui.tagging) { ui.cancelTags(); return }
                            ui.notice="Using the filename and saved tags only."
                            ui.tagging=fileSession.suggestTags(ui.draftTarget.id,ui.revision)
                            if (!ui.tagging) ui.notice="Connect a local model in Gyro first."
                        }
                    }
                    Ink { visible:!!ui.notice; text:ui.notice; width:parent.width; wrapMode:Text.Wrap }
                    Ink { visible:ui.noteValue().length>12000; text:"Limit notes to 12,000 characters" }
                    Btn {
                        objectName:"saveFileForm"
                        text:ui.recoverySlot>=0?"Save a copy":["Rename","Tags","Edit note"].includes(ui.dialog)?"Save":"Create"
                        active:true; width:parent.width; enabled:!ui.offline && !ui.busy
                        onClicked:ui.save()
                    }
                    Btn {
                        visible:ui.recoverySlot>=0; quiet:true; width:parent.width
                        text:ui.confirmDiscard?"Confirm discard":"Discard draft"
                        onClicked:{
                            if (!ui.confirmDiscard) { ui.confirmDiscard=true; return }
                            fileSession.forgetDraft(ui.recoverySlot)
                            ui.closeRecovery(false)
                            sheet.close()
                        }
                    }
                }
                Column {
                    visible:ui.dialog==="Move" && ui.livePicker; width:parent.width
                    enabled:!ui.busy
                    Btn {
                        visible:!!ui.directory && (ui.batchOp==="duplicate" ||
                            ui.directory.id!==(ui.selecting?ui.rows[ui.folder]:ui.rows[ui.rows[ui.subject]?.parent])?.id)
                        width:parent.width; active:true
                        text:ui.batchOp==="duplicate"?"Copy here":"Move here"; onClicked:ui.placeHere()
                    }
                    Btn { visible:!!ui.directory?.parent; text:"‹  Up"; quiet:true; onClicked:ui.loadFolders(ui.directory.parent) }
                    Row {
                        visible:(ui.directory?.total ?? 0)>24
                        Btn { text:"Previous"; enabled:!!ui.directory?.start; onClicked:ui.loadFolders(ui.directory.id,ui.directory.start-24) }
                        Btn { text:"Next"; enabled:(ui.directory?.start ?? 0)+24<(ui.directory?.total ?? 0); onClicked:ui.loadFolders(ui.directory.id,ui.directory.start+24) }
                    }
                    Repeater {
                        model:ui.directory?.items || []
                        delegate:Btn {
                            required property var modelData
                            text:modelData.title+"   ›"; quiet:true; width:parent.width
                            onClicked:ui.loadFolders(modelData.id)
                        }
                    }
                }
                Column {
                    visible:ui.dialog==="Move" && !ui.livePicker; width:parent.width
                    Btn { visible:ui.picker!==0; text:"‹  Up";quiet:true;onClicked:ui.picker=ui.rows[ui.picker].parent }
                    Repeater {
                        model:ui.dialog==="Move" && !ui.livePicker?Lib.members(ui.rows,ui.picker).filter(i=>ui.rows[i].garden && (ui.selecting?!ui.selection.includes(i):i!==ui.subject)):[]
                        delegate:Btn {
                            required property int modelData
                            text:ui.rows[modelData].title+"   ›"; quiet:true; width:parent.width;onClicked:ui.picker=modelData
                        }
                    }
                    Btn {
                        width:parent.width; active:true; text:ui.batchOp==="duplicate"?"Copy here":"Move here"
                        visible:ui.selecting?(ui.batchOp==="duplicate" || ui.folder!==ui.picker):Lib.canNest(ui.rows,ui.subject,ui.picker)
                        onClicked:{
                            sheet.close()
                            if(ui.selecting)ui.runBatch(ui.batchOp,ui.picker)
                            else ui.apply("move",ui.subject,ui.picker,ui.picker)
                        }
                    }
                }
                Flow {
                    visible:sheet.showingOptions
                    width:parent.width; spacing:14
                    readonly property real groupWidth:sheet.split ? (width-spacing)/2 : width
                    Column {
                        width:parent.groupWidth; spacing:5
                        Column {
                            visible:ui.choosingStorage
                            width:parent.width; spacing:8
                            Ink {
                                width:parent.width; wrapMode:Text.Wrap
                                text:ui.choosingRestore ?
                                    "Home will create a new recovered library inside your chosen folder. Confirm the restore in Account and backups." :
                                    "Choose a drive or a folder for encrypted backups. Start a backup or review existing copies in Account and backups."
                            }
                            Btn {
                                id:browseStorage; objectName:"browseStorage"
                                width:parent.width; text:"Browse folders…"
                                enabled:!!fileSession && fileSession.backupAvailable && !ui.busy
                                onClicked:{
                                    sheet.close()
                                    if (ui.choosingRestore) restoreFolder.open()
                                    else backupFolder.open()
                                }
                            }
                            Ink {
                                width:parent.width; color:ui.theme.secondary; wrapMode:Text.Wrap
                                text:ui.storageChoices.length ? "Mounted drives" :
                                    "No drive shortcuts found. Browse folders to choose a location."
                            }
                            Repeater {
                                model:ui.storageChoices
                                delegate:Btn {
                                    required property var modelData
                                    required property int index
                                    objectName:"storageDrive"+index
                                    width:parent.width; text:modelData.name
                                    enabled:!!fileSession && fileSession.backupAvailable && !ui.busy
                                    onClicked:{
                                        const sent=fileSession.chooseBackupVolume(modelData.key,ui.choosingRestore)
                                        sheet.close()
                                        if (!sent) ui.toast("Reconnect the drive and choose it again.")
                                    }
                                }
                            }
                            Btn {
                                objectName:"refreshStorage"
                                width:parent.width; text:"Refresh drives"; quiet:true
                                enabled:!!fileSession && fileSession.backupAvailable && !ui.busy
                                onClicked:{
                                    ui.storageChoices=fileSession.backupVolumes()
                                    Qt.callLater(()=>sheet.focusChoice(browseStorage))
                                }
                            }
                        }
                        Repeater {
                            model:sheet.visible && !form.visible && ui.dialog!=="Move" && ui.dialog!=="Gyro in Library"?ui.actions():[]
                            delegate:Btn {
                                required property string modelData
                                text:modelData; width:parent.width
                                active:modelData==="Review changes"
                                quiet:modelData==="Stop watching"
                                enabled:!ui.busy
                                onClicked:ui.action(modelData)
                            }
                        }
                        Flow {
                            id:historyLinks
                            visible:ui.dialog==="Migrate" && !ui.fixedClock
                            width:parent.width; spacing:6
                            readonly property real slot:ui.sourceReviews.length && width>=316?(width-spacing)/2:width
                            Btn {
                                objectName:"sourceChecks"
                                visible:ui.sourceReviews.length>0
                                text:ui.reviewWarning?"Check status":"Source checks"
                                width:historyLinks.slot; quiet:!ui.reviewWarning
                                enabled:!ui.busy
                                onClicked:sheet.showingChecks=true
                            }
                            Btn {
                                id:transferHistory; objectName:"transferHistory"
                                text:"Transfer history"; width:historyLinks.slot; quiet:true
                                enabled:!ui.busy
                                onClicked:{sheet.close(); ui.showTransfer(0)}
                            }
                        }
                        Ink {
                            visible:!!ui.oneDriveRule && historyLinks.visible
                            width:parent.width; wrapMode:Text.Wrap
                            text:"OneDrive "+(ui.oneDriveRule?.account ?? "")+" · Crux Garden"
                            color:ui.theme.secondary
                        }
                        Btn {
                            objectName:"forgetOneDriveRule"
                            visible:!!ui.oneDriveRule && historyLinks.visible
                            enabled:!ui.busy && !ui.offline
                            text:"Stop tag suggestions"; width:parent.width
                            onClicked:ui.apply("forgetOneDriveRule",0,ui.oneDriveRule.revision)
                        }
                        // Keep status above the fold when both accounts have actions.
                        Ink {
                            visible:sheet.cloudOptions && (!!ui.dropboxState || !!ui.driveState)
                            width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                            text:ui.checksNote && !ui.driveWaiting && !ui.signingIn &&
                                ui.driveState!=="failed" && ui.dropboxState!=="failed" ?
                                ui.checksNote+" Checks run this session only. Review before downloading." : ui.connectionNote
                        }
                    }
                    Column {
                        visible:ui.dialog==="Migrate"
                        width:parent.groupWidth; spacing:5
                        Btn {
                            id:oneDriveSource; objectName:"oneDriveSource"; service:"onedrive"
                            visible:!!ui.oneDriveState && !ui.signingIn && !ui.driveWaiting
                            width:parent.width; enabled:!ui.busy && !ui.offline
                            text:ui.oneDriveConnected?"OneDrive connected":"Personal OneDrive"
                            onClicked:sheet.showingOneDrive=true
                        }
                        Repeater {
                            model:sheet.visible && sheet.cloudOptions?ui.cloudActions():[]
                            delegate:Btn {
                                required property var modelData
                                text:modelData.label; width:parent.width; service:modelData.service || ""
                                objectName:modelData.check ? modelData.check+"CheckButton" :
                                    text===ui.signInLabel ? (ui.dropboxConnected ? "dropboxDisconnect" : "dropboxConnect") : ""
                                quiet:text.startsWith("Disconnect ") || text.startsWith("Stop ")
                                enabled:!ui.busy
                                onClicked:ui.action(modelData.label)
                            }
                        }
                        Ink {
                            width:parent.width; topPadding:sheet.cloudOptions?9:0
                            text:"Downloaded folders"
                        }
                        Btn {
                            id:findUsbDrive; objectName:"findUsbDrive"
                            visible:ui.dialog==="Migrate" && television && !!fileSession?.usbAvailable
                            enabled:!ui.busy && !ui.offline
                            width:parent.width; text:"Find USB drive"
                            onClicked:{
                                sheet.showingUsb=true
                                usbPage.scan()
                            }
                        }
                        Ink {
                            width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                            text:"Extract ZIPs first. Choose only the service folder with downloaded files. No sign-in needed."+
                                (television ? "\n→ Open folder   ← Go up   OK Review   Back Cancel" : "")
                        }
                        Flow {
                            id:downloadedFolders
                            width:parent.width; spacing:6
                            enabled:!ui.busy
                            readonly property real slot:(width-spacing)/2
                            readonly property real googleSlot:width>=500 ? slot : width
                            Btn {
                                objectName:"takeoutFolder"; service:"photos"; text:"Google Photos Takeout"
                                width:downloadedFolders.googleSlot
                                onClicked:ui.action("Google Photos Takeout")
                            }
                            Btn {
                                objectName:"driveExportFolder"; service:"google"; text:"Google Drive export"
                                width:downloadedFolders.googleSlot
                                onClicked:ui.action("Google Drive export")
                            }
                            Btn {
                                objectName:"dropboxExportFolder"; service:"dropbox"; text:"Dropbox"
                                width:downloadedFolders.slot
                                onClicked:ui.action("Dropbox folder")
                            }
                            Btn {
                                objectName:"oneDriveExportFolder"; service:"onedrive"; text:"OneDrive"
                                width:downloadedFolders.slot
                                onClicked:ui.action("OneDrive folder")
                            }
                            Btn {
                                objectName:"iCloudPhotosFolder"; service:"apple"; text:"iCloud Photos"
                                width:downloadedFolders.slot
                                onClicked:ui.action("iCloud Photos")
                            }
                            Btn {
                                objectName:"iCloudDriveFolder"; service:"apple"; text:"iCloud Drive"
                                width:downloadedFolders.slot
                                onClicked:ui.action("iCloud Drive")
                            }
                            Btn {
                                objectName:"gogFolder"; service:"gog"; text:"GOG installers"
                                width:downloadedFolders.googleSlot
                                onClicked:ui.action("GOG installers")
                            }
                        }
                        Ink {
                            width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                            text:"For split exports, keep each part in its own folder under one parent."
                        }
                    }
                }
                Btn {
                    objectName:sheet.showingUsb?"usbBack":sheet.showingOneDrive?"oneDriveBack":"sourceChecksBack"
                    visible:!sheet.copyOffer && !sheet.showingDropbox && (!sheet.showingOneDrive || !ui.oneDriveWaiting)
                    enabled:!sheet.showingOneDrive || !ui.busy
                    text:sheet.showingChecks || sheet.showingOneDrive || sheet.showingUsb?"Back to Migrate":ui.dialog==="Migrate"?"Close":"Cancel"
                    width:parent.width; quiet:true
                    // A scan can finish while Back has focus, pushing it below the viewport.
                    onYChanged:if (sheet.showingUsb && activeFocus) Qt.callLater(function(){
                        if (sheet.showingUsb && activeFocus)
                            optionsView.contentY=Math.max(0,y+height-optionsView.height)
                    })
                    onClicked:sheet.back()
                }
            }
        }
    }
    C.Popup {
        enter: RouteTransition { entering: true; instant: host.immediate }
        exit: RouteTransition { entering: false; instant: host.immediate }
        id:review;objectName:"migrationReview";modal:true;focus:true;width:Math.min(440,ui.width-28)
        // A returning account can unlock an already approved transfer.
        // Wait for the refreshed shelf and buttons before moving focus.
        // New downloads and changed budgets still need a separate review.
        readonly property bool canResumeCloud:opened && !!ui.job?.started && ui.reviewConnected &&
            !ui.oversized && !ui.busy && !ui.importing && !stopping && !ui.notice
        onCanResumeCloudChanged:if (canResumeCloud) Qt.callLater(function() {
            if (review.canResumeCloud && confirmMigration.visible) review.focusReview()
        })
        readonly property bool refreshReceipt:opened && ui.activity?.organizable===true && !organizer.shown && !ui.copyCheck
        onAboutToHide:{
            if(ui.reviewingDropbox) ui.abandonDropbox()
            if(ui.reviewingOneDrive) ui.abandonOneDrive()
            organizer.reset()
        }
        function focusReceipt() {
            if (!opened || !ui.activity || organizer.shown || ui.busy) return
            const button=organizeImport.visible ? organizeImport : checkCopies.visible ? checkCopies : dismissMigration
            button.forceActiveFocus(Qt.TabFocusReason)
            const bottom=button.mapToItem(reviewBody,0,button.height).y
            contentItem.contentY=Math.max(0,bottom-contentItem.height)
        }
        onClosed:{
            remaining=null
            reconnecting=false
            ui.exportReport=null
            ui.copyDetail=null
            ui.checkId=""
            ui.copyCheck=null
            ui.activity=null
            // A fast transfer can return a second review while this one is
            // still fading out. Recheck when the popup has actually closed.
            Qt.callLater(ui.reopenReview)
        }
        property bool stopping:false
        property var remaining:null
        property bool reconnecting:false
        readonly property bool mounting:television && !!fileSession?.usbBusy
        readonly property Item currentBody:stopping?stopBody:remaining?remainingBody:reconnecting?reconnectBody:reviewBody
        function requestRemaining(start) {
            if (ui.job?.remainingReview) ui.apply("remainingFiles",0,{review:ui.job.remainingReview,start:start})
        }
        function showRemaining(page) {
            const backwards=remaining && page.start<remaining.start
            remaining=page
            contentItem.contentY=0
            Qt.callLater(function(){
                if (!remaining || !opened) return
                const target=backwards && earlierFiles.visible ? earlierFiles :
                    laterFiles.visible ? laterFiles : earlierFiles.visible ? earlierFiles : remainingBack
                target.forceActiveFocus(Qt.TabFocusReason)
            })
        }
        function returnToReview() {
            const target=reconnecting?confirmMigration:showRemainingFiles
            remaining=null
            reconnecting=false
            contentItem.contentY=0
            Qt.callLater(function(){
                if (!opened || !target.visible) return
                reviewBody.forceLayout()
                const button=target.enabled?target:findOriginal
                button.forceActiveFocus(Qt.TabFocusReason)
                contentItem.contentY=Math.max(0,button.y+button.height-contentItem.height)
            })
        }
        function focusReview() {
            if (!opened || !ui.job || ui.busy || ui.deviceWaiting || ui.oneDriveWaiting || remaining || reconnecting) return
            if (!stopping && ui.reviewLocked && reviewAccount.visible) {
                reviewAccount.focusAction()
                return
            }
            const button=stopping?returnToResume:confirmMigration.visible?confirmMigration:
                reviewConnection.visible?reviewConnection:dismissMigration
            currentBody.forceLayout()
            button.forceActiveFocus(Qt.TabFocusReason)
            const bottom=button.mapToItem(currentBody,0,button.height).y
            contentItem.contentY=Math.max(0,bottom-contentItem.height)
        }
        function chooseStop(ask) {
            if (ui.busy || !ui.job?.started) return
            stopping=ask
            contentItem.contentY=0
            Qt.callLater(focusReview)
        }
        function dismissJob() {
            if (ui.job?.started) chooseStop(true)
            else ui.apply("cancel",ui.folder,null)
        }
        onAboutToShow:{ stopping=false; remaining=null; reconnecting=false; contentItem.contentY=0 }
        function back() {
            if (remaining || reconnecting) returnToReview()
            else if (stopping) chooseStop(false)
            else if (organizer.confirmPage) organizer.showScope("")
            else if (organizer.shown) organizer.leave()
            else if (ui.activity) close()
            else if (ui.deviceWaiting) ui.toggleDropbox()
            else if (ui.oneDriveWaiting) ui.abandonOneDrive()
            else if (ui.exportReport) close()
            else dismissJob()
        }
        onOpened:{
            if (ui.activity) focusReceipt()
            else if (ui.storagePause && ui.job.started && !ui.oversized) focusReview()
            else if (reviewAccount.visible) reviewAccount.focusAction()
            else if (ui.reviewingOneDrive || ui.exportReport?.oneDrive) dismissMigration.forceActiveFocus(Qt.TabFocusReason)
            else if (ui.reviewLocked || ui.job?.started || (ui.job && !ui.job.cloud)) focusReview()
        }
        padding:22;anchors.centerIn:parent;closePolicy:C.Popup.NoAutoClose
        background:Rectangle {radius:ui.theme.radius; color:ui.theme.panel; border.color:ui.theme.rule}
        height:Math.min(ui.height-24,currentBody.implicitHeight+44)
        contentItem:Flickable {
          contentHeight:review.currentBody.implicitHeight;clip:true;boundsBehavior:Flickable.StopAtBounds
          Keys.onPressed:event=>{
              if (ui.job || ui.activity || ui.reviewingOneDrive || ui.exportReport?.oneDrive || (ui.dropboxDevice && ui.reviewingDropbox))
                  ui.migrationKey(event,review.currentBody,review.contentItem,()=>review.back(),reviewText)
          }
          Item { id:reviewText; property Item after:null }
          C.ScrollBar.vertical:C.ScrollBar {}
          Column {
            id:stopBody; visible:review.stopping; width:review.availableWidth; spacing:13
            Ink {
                width:parent.width; wrapMode:Text.Wrap; font.pixelSize:ui.theme.type.titleSize
                text:"Stop this import?"
            }
            Ink {
                width:parent.width; wrapMode:Text.Wrap
                text:(ui.job?.verified ?? 0)+" of "+(ui.job?.count ?? 0)+" files verified so far. "+
                     "Completed copies stay in Library. To copy the rest later, you’ll need to review the source again."
            }
            Btn {
                id:returnToResume; objectName:"returnToResume"
                width:parent.width; active:true; text:"Back to review"
                enabled:!ui.busy
                onClicked:review.chooseStop(false)
            }
            Btn {
                objectName:"stopMigration"; width:parent.width
                text:ui.busy?"Checking copies…":"Stop import"
                enabled:!ui.busy && !ui.offline && !!ui.job?.started
                onClicked:ui.apply("cancel",ui.folder,null)
            }
          }
          Column {
            id:remainingBody; visible:!!review.remaining; width:review.availableWidth; spacing:13
            readonly property var page:review.remaining
            readonly property int end:page ? page.start+page.items.length : 0
            Ink {
                width:parent.width; wrapMode:Text.Wrap; font.pixelSize:ui.theme.type.titleSize
                text:"Remaining files"
            }
            Ink {
                objectName:"remainingRange"
                width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                text:remainingBody.page ? (remainingBody.page.start+1)+"–"+remainingBody.end+" of "+remainingBody.page.total+" awaiting verification" : ""
            }
            Row {
                visible:(remainingBody.page?.start ?? 0)>0 || remainingBody.end<(remainingBody.page?.total ?? 0)
                width:parent.width; spacing:8
                readonly property real span:(width-spacing)/2
                Btn {
                    id:earlierFiles; objectName:"earlierFiles"; text:"Previous"
                    visible:!!remainingBody.page?.start; width:laterFiles.visible?parent.span:parent.width
                    onClicked:review.requestRemaining(Math.max(0,remainingBody.page.start-5))
                }
                Btn {
                    id:laterFiles; objectName:"laterFiles"; text:"Next"
                    visible:remainingBody.end<(remainingBody.page?.total ?? 0); width:earlierFiles.visible?parent.span:parent.width
                    onClicked:review.requestRemaining(remainingBody.end)
                }
            }
            Repeater {
                model:remainingBody.page?.items ?? []
                delegate:Row {
                    id:original
                    required property var modelData
                    width:remainingBody.width; spacing:10
                    Ink {
                        width:parent.width-originalSize.width-parent.spacing; wrapMode:Text.WrapAnywhere
                        elide:Text.ElideNone; text:original.modelData.path
                    }
                    Ink {
                        id:originalSize; color:ui.theme.secondary
                        readonly property real bytes:original.modelData.size
                        text:bytes<1048576?bytes.toLocaleString(Qt.locale(),"f",0)+(bytes===1?" byte":" bytes"):ui.spaceLabel(bytes)
                    }
                }
            }
            Btn {
                id:remainingBack; objectName:"remainingBack"; width:parent.width
                text:"Back to review"; onClicked:review.returnToReview()
            }
          }
          Column {
            id:reconnectBody; visible:review.reconnecting; width:review.availableWidth; spacing:13
            Ink {
                width:parent.width; wrapMode:Text.Wrap; font.pixelSize:ui.theme.type.titleSize
                text:"Reconnect USB drive"
            }
            UsbPicker {
                id:recoverUsb; width:parent.width; recovering:true
                onFocusRefresh:target=>{
                    target.forceActiveFocus(Qt.TabFocusReason)
                    review.contentItem.contentY=Math.max(0,target.mapToItem(reconnectBody,0,target.height).y-review.contentItem.height)
                }
            }
            Btn {
                objectName:"reconnectBack"; width:parent.width; text:"Back to review"
                onClicked:review.returnToReview()
            }
          }
          Column {
            id:reviewBody; visible:review.currentBody===reviewBody; width:review.availableWidth
            spacing:13
            readonly property bool done:!!ui.activity || !!ui.exportReport || !!ui.job?.previous || (!!ui.job?.incoming && !ui.job.cloud && !ui.job.count)
            SourceLabel {
                service:ui.job?.gog ? "gog" :
                    !organizer.shown && !ui.copyCheck && !ui.activity && (ui.job?.cloud || ui.exportReport) ?
                    (ui.reviewingOneDrive || ui.exportReport?.oneDrive ? "onedrive" : ui.reviewingDrive || ui.exportReport?.drive ? "drive" : "dropbox") : ""
                width:review.availableWidth; wrapMode:Text.Wrap; font.pixelSize:ui.theme.type.titleSize
                text:organizer.shown?"Organize with Gyro":ui.copyCheck?"Local copies":ui.activity?"Transfer history":ui.exportReport?"Pending exports":ui.job?.cloud?(ui.reviewingOneDrive?"OneDrive · Crux Garden":ui.reviewingDrive?"My Drive":"Personal Dropbox"):ui.job?.previous?"Already imported":reviewBody.done?"Nothing to copy":
                     ui.job?.started?"Import paused":ui.job?.gog?"GOG backup":ui.job?.incoming?(ui.job.incoming.initial?"First folder check":"Folder updates"):"Import"
            }
            Column {
                id:organizer
                property bool shown:false
                property int pending:0
                property string action:""
                property string feedback:""
                property var result:null
                property int currentPage:0
                property int pageCount:1
                property int requestedPage:0
                property string pageAction:""
                readonly property bool confirmPage:pageAction!==""
                readonly property bool removing:pageAction==="undoPage"
                readonly property bool savingRule:pageAction==="saveRule"
                readonly property bool paged:pageCount>1
                readonly property bool preview:!confirmPage && !!result?.token
                visible:shown && !!ui.activity
                width:review.availableWidth; spacing:12

                // A completed preview still owns one-use decisions in the service.
                property int lastReview:0
                function reset() {
                    const target=lastReview
                    lastReview=0
                    pending=0
                    shown=false
                    pageAction=""
                    result=null
                    currentPage=0
                    pageCount=1
                    requestedPage=0
                    action=""
                    feedback=""
                    if (target) fileSession.chat({id:0,op:"cancel",target:target})
                }
                function leave() {
                    reset()
                    Qt.callLater(review.focusReceipt)
                }
                function showScope(next) {
                    pageAction=next
                    feedback=""
                    Qt.callLater(focusAction)
                }
                function focusAction() {
                    if (!shown || !review.opened) return
                    const button=confirmPage ? singleReview : suggest.visible ? suggest : addLabels.visible ? addLabels :
                        skip.visible ? skip : organizeBack
                    // A long filename or tag list can move this action below
                    // the viewport while the new page is being positioned.
                    if (paged || confirmPage) {
                        suggestions.forceLayout()
                        forceLayout()
                        reviewBody.forceLayout()
                    }
                    button.forceActiveFocus(Qt.TabFocusReason)
                    const bottom=button.mapToItem(reviewBody,0,button.height).y
                    review.contentItem.contentY=Math.max(0,bottom-review.contentItem.height)
                }
                function openPage(index) {
                    request(ui.oneDriveRule && ui.activity?.receipt?.source==="OneDrive" ? "openPage" : "status",index)
                }
                function request(next,index=currentPage) {
                    if (pending || ui.busy || ui.offline || ui.activity?.organizable!==true) return
                    const opening=next==="status" || next==="openPage"
                    if (index<0 || index>=pageCount || (!opening && index!==currentPage)) return
                    const fields={index:ui.activity.index,stamp:ui.activity.stamp,action:next,page:index,confirm:true}
                    if (!opening) {
                        fields.token=next==="saveRule" ? result?.ruleToken :
                            next==="previewPage" ? result?.batchToken :
                            next==="undoPage" ? result?.undoPageToken :
                            next==="undo"?result?.undoToken:preview?result.token:result?.nextToken
                        if (!fields.token) return
                    }
                    shown=true
                    pageAction=""
                    requestedPage=index
                    action=next
                    result=null
                    feedback=""
                    pending=fileSession.organizeImport(fields)
                    if (pending) lastReview=pending
                    if (!pending) feedback="Choose a local model in Gyro, then reopen this transfer."
                    Qt.callLater(focusAction)
                }
                function reviewNotice(result) {
                    if (result.byRule) {
                        const count=result.manualCount
                        if (count) return count===1 ? "One file needs separate review." :
                            count+" files need separate review."
                        return "OneDrive suggestions · Review each file before adding tags."
                    }
                    switch (result.manualReason) {
                    case "source": return "The saved rule is for a different OneDrive folder."
                    case "reconnect": return "Reconnect OneDrive and verify the folder to resume suggestions."
                    case "model": return "The saved rule uses a different local model."
                    case "earlier": return "This import predates your OneDrive rule."
                    case "visited": return "This page was opened before. Choose which filenames to send."
                    case "conflict": return "This import has conflicting copies. Review files manually."
                    case "unavailable": return "Some originals could not be verified. Review available files manually."
                    case "edited": return "Updated files and manual tag edits need separate review."
                    default: return ""
                    }
                }
                function receive(packet) {
                    pending=0
                    if (!shown || !review.visible || !ui.activity) return
                    // Keep navigation on the last confirmed page on failure.
                    // A rejected request may have invalidated its action tokens.
                    if (packet.error || packet.organization?.page!==requestedPage ||
                        !Number.isInteger(packet.organization.pages) || packet.organization.pages<=requestedPage) {
                        feedback=packet.error || "Couldn’t check this batch. Reopen Transfer history."
                    } else {
                        result=packet.organization
                        currentPage=result.page
                        pageCount=result.pages
                        if (result.savedRule) {
                            ui.oneDriveRule=result.savedRule
                            feedback="Saved for new OneDrive imports. Review this file separately."
                        } else if (result.byRule) feedback=reviewNotice(result)
                        else if (action==="apply" || action==="skip") {
                            const outcome=action==="apply" ? "Tags added to this file." : "File skipped."
                            feedback=result.remaining ? (outcome+" "+reviewNotice(result)).trim() : outcome
                        } else if (result.manualReason && (result.remaining || result.manualReason==="unavailable"))
                            feedback=reviewNotice(result)
                        else if (action==="undoPage") feedback="Removed the listed tags. Your other tags are unchanged."
                        else if (action==="undo") feedback="Last tag addition undone."
                        else if (action==="preview" && !preview) feedback="No new tags suggested."
                    }
                    Qt.callLater(focusAction)
                }
                Row {
                    visible:organizer.paged && !organizer.confirmPage; width:parent.width
                    enabled:!organizer.pending && !ui.busy && !ui.offline
                    Btn {
                        id:previousImportPage; objectName:"previousImportPage"
                        text:parent.width<290?"Prev":"Previous"; hint:"Previous page"
                        enabled:organizer.currentPage>0; quiet:!enabled
                        onClicked:organizer.openPage(organizer.currentPage-1)
                    }
                    Ink {
                        objectName:"importPagePosition"
                        width:parent.width-previousImportPage.width-nextImportPage.width; height:previousImportPage.height
                        horizontalAlignment:Text.AlignHCenter
                        text:(organizer.currentPage+1)+" of "+organizer.pageCount
                        Accessible.name:"Page "+text
                    }
                    Btn {
                        id:nextImportPage; objectName:"nextImportPage"
                        text:"Next"; hint:"Next page"; width:previousImportPage.width
                        enabled:organizer.currentPage+1<organizer.pageCount; quiet:!enabled
                        onClicked:organizer.openPage(organizer.currentPage+1)
                    }
                }
                Ink {
                    width:parent.width; wrapMode:Text.Wrap
                    visible:!organizer.confirmPage && !organizer.preview && !organizer.pending && !!organizer.result?.remaining
                    text:"Choose Suggest tags to send only this filename to your local model. You approve each change."
                }
                Ink {
                    objectName:"nextImportTitle"; visible:!organizer.confirmPage && !!text; width:parent.width
                    wrapMode:Text.WrapAnywhere; text:organizer.result?.nextTitle ?? ""
                }
                Ink {
                    visible:!organizer.confirmPage && !!organizer.result; width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                    text:organizer.result ? (organizer.paged ? "This page    "+organizer.result.remaining+" left" :
                        organizer.result.remaining ? organizer.result.remaining+" left to review" :
                        "No files left to review") + " · "+organizer.result.applied+" tagged" : ""
                }
                Ink {
                    width:parent.width; wrapMode:Text.Wrap; visible:!!text
                    text:organizer.pending ? (organizer.action==="preview"?"Suggesting tags for one file…":
                        organizer.action==="previewPage"?"Suggesting tags for the selected filenames…":
                        organizer.action==="openPage"?"Checking for new OneDrive filenames…":
                        organizer.action==="status"?"Checking this batch…":"Updating this batch…") : organizer.feedback
                }
                Rectangle {
                    visible:organizer.preview; width:parent.width; height:suggestions.implicitHeight+28
                    radius:ui.theme.radius; color:ui.theme.well
                    Column {
                        id:suggestions; x:14; y:14; width:parent.width-28; spacing:8
                        Ink {
                            objectName:"importTagTitle"; width:parent.width; wrapMode:Text.WrapAnywhere
                            text:organizer.result?.title ?? ""
                        }
                        Ink {
                            objectName:"importTagLabels"; width:parent.width; wrapMode:Text.Wrap
                            text:organizer.result?.labels?.length ?
                                organizer.result.labels.map(tag=>"#"+tag).join("   ") : "No new tags suggested."
                        }
                    }
                }
                Btn {
                    id:singleReview; objectName:"singleImportReview"
                    visible:organizer.confirmPage; width:parent.width; quiet:true
                    text:organizer.savingRule?"Back to this file":organizer.removing?"Keep tags":"Back to individual review"
                    onClicked:organizer.showScope("")
                }
                Ink {
                    visible:organizer.confirmPage; width:parent.width; wrapMode:Text.Wrap
                    text:organizer.savingRule ?
                        "When you open Organize with Gyro on future imports, send up to eight new filenames per page to this local model. You approve every tag change. Stop suggestions in Migrate at any time." :
                        organizer.removing ?
                        "Remove only these tags added by Gyro? Files you retagged are left alone." :
                        "Send only these filenames to your local model. Review each suggestion before adding tags."
                }
                Rectangle {
                    visible:organizer.savingRule; width:parent.width; height:ruleDetails.implicitHeight+28
                    radius:ui.theme.radius; color:ui.theme.well
                    Ink {
                        id:ruleDetails; x:14; y:14; width:parent.width-28; wrapMode:Text.WrapAnywhere
                        text:"OneDrive account "+(organizer.result?.ruleAccount ?? "")+"\nCrux Garden · Direct files only\n"+
                            (organizer.result?.ruleProvider==="managed"?"On this device":organizer.result?.ruleProvider==="lmstudio"?"LM Studio":"Ollama")+" · "+(organizer.result?.ruleModel ?? "")
                    }
                }
                Btn {
                    objectName:"saveImportRule"
                    visible:organizer.savingRule; width:parent.width
                    text:"Suggest on future imports"
                    onClicked:organizer.request("saveRule")
                }
                Rectangle {
                    visible:organizer.confirmPage && !organizer.savingRule; width:parent.width; height:scopeNames.implicitHeight+28
                    radius:ui.theme.radius; color:ui.theme.well
                    Column {
                        id:scopeNames; x:14; y:14; width:parent.width-28; spacing:8
                        Repeater {
                            model:organizer.removing ? organizer.result?.undoItems ?? [] :
                                organizer.confirmPage ? organizer.result?.filenames ?? [] : []
                            Ink {
                                required property var modelData
                                width:scopeNames.width; wrapMode:Text.WrapAnywhere
                                text:typeof modelData==="string" ? modelData :
                                    modelData.title+"    "+modelData.labels.map(tag=>"#"+tag).join("   ")
                            }
                        }
                    }
                }
                Btn {
                    objectName:organizer.removing?"confirmUndoPage":"confirmImportPage"
                    visible:organizer.confirmPage && !organizer.savingRule; width:parent.width
                    text:organizer.removing ? "Undo on "+(organizer.result?.undoItems?.length ?? 0)+" files" :
                        "Suggest tags for "+(organizer.result?.remaining ?? 0)+" files"
                    onClicked:organizer.request(organizer.pageAction)
                }
                Btn {
                    id:suggest; objectName:"suggestImportTags"
                    visible:!organizer.confirmPage && !organizer.preview && !!organizer.result?.remaining
                    width:parent.width; text:"Suggest tags"
                    onClicked:organizer.request("preview")
                }
                Btn {
                    objectName:"reviewImportPage"
                    visible:!organizer.confirmPage && !!organizer.result?.batchToken
                    width:parent.width; quiet:true
                    text:"Review "+(organizer.result?.remaining ?? 0)+" filenames together"
                    onClicked:organizer.showScope("previewPage")
                }
                Btn {
                    id:addLabels; objectName:"applyImportTags"
                    visible:organizer.preview && !!organizer.result?.labels?.length
                    width:parent.width; text:"Add tags to this file"
                    onClicked:organizer.request("apply")
                }
                Btn {
                    id:skip; objectName:"skipImportTags"
                    visible:!organizer.confirmPage && (organizer.preview || !!organizer.result?.nextToken); width:parent.width; text:"Skip this file"
                    onClicked:organizer.request("skip")
                }
                Btn {
                    objectName:"reviewImportRule"; service:"onedrive"
                    visible:organizer.preview && !!organizer.result?.ruleToken
                    width:parent.width; quiet:true
                    text:"Future OneDrive imports"
                    onClicked:organizer.showScope("saveRule")
                }
                Btn {
                    objectName:"discardImportPreview"
                    visible:organizer.preview; width:parent.width; quiet:true
                    text:"Discard suggestions"
                    onClicked:organizer.request("status")
                }
                Ink {
                    visible:!organizer.confirmPage && !!organizer.result?.canUndo; width:parent.width
                    color:ui.theme.secondary; wrapMode:Text.WrapAnywhere
                    text:(organizer.paged?"Last tagged on this page    ":"Last tagged file    ")+(organizer.result?.undoTitle ?? "")
                }
                Btn {
                    objectName:"undoImportTags"
                    visible:!organizer.confirmPage && !organizer.preview && !!organizer.result?.canUndo
                    width:parent.width; text:"Undo last tag addition"
                    onClicked:organizer.request("undo")
                }
                Btn {
                    objectName:"reviewUndoPage"
                    visible:!organizer.confirmPage && !organizer.preview && !!organizer.result?.undoPageToken
                    width:parent.width; quiet:true
                    text:organizer.paged?"Review undo for this page":"Review undo for all files"
                    onClicked:organizer.showScope("undoPage")
                }
                Btn {
                    visible:!organizer.confirmPage
                    id:organizeBack; objectName:organizer.pending?"cancelOrganize":"organizeBack"
                    width:parent.width; quiet:true
                    text:organizer.pending?"Cancel":"Back to transfer"
                    onClicked:organizer.leave()
                }
            }
            Column {
                id:activityBody; visible:!!ui.activity && !organizer.shown
                width:review.availableWidth; spacing:12
                readonly property var entry:ui.activity?.receipt
                SourceLabel {
                    service:ui.checkingCopies ? "" : activityBody.entry?.source==="Google Drive" ? "drive" :
                        activityBody.entry?.source==="OneDrive" ? "onedrive" : activityBody.entry?.source==="Dropbox" ? "dropbox" :
                        activityBody.entry?.source==="GOG installers" ? "gog" :
                        activityBody.entry?.source==="Google Photos Takeout" ? "photos" :
                        activityBody.entry?.source==="Google Drive export" ? "google" :
                        activityBody.entry?.source?.startsWith("iCloud ") ? "apple" : ""
                    width:parent.width; wrapMode:Text.Wrap
                    text:ui.checkingCopies ? ui.checkProgress :
                         ui.copyCheck ? activityBody.entry.source+" · "+ui.copyCheck.objects+
                            (ui.copyCheck.objects===1?" source file":" source files") :
                         activityBody.entry ? activityBody.entry.source+"   ·   "+
                        Qt.formatDateTime(new Date(activityBody.entry.time), "MMM d, yyyy   h:mm ap") :
                        "No transfers yet. Your latest 100 batches will appear here."
                }
                Ink {
                    visible:organizeImport.visible && !!ui.oneDriveRule && activityBody.entry?.source==="OneDrive"
                    width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                    text:"Opening a new page can send up to eight filenames to your chosen local model for OneDrive "+(ui.oneDriveRule?.account ?? "")+"."
                }
                Btn {
                    id:organizeImport; objectName:"organizeImport"
                    visible:ui.activity?.organizable===true && !ui.copyCheck && !ui.checkingCopies
                    width:parent.width; enabled:!ui.busy && !ui.offline
                    text:activityBody.entry?.stopped?"Organize verified copies":"Organize with Gyro"
                    onClicked:organizer.openPage(0)
                }
                Btn {
                    id:checkCopies; objectName:"checkCopies"
                    visible:!!ui.activity?.checkable
                    enabled:!ui.offline && (!ui.busy || (ui.checkingCopies && !ui.pausing))
                    width:parent.width
                    text:ui.checkingCopies ? (ui.pausing?"Stopping…":"Stop check") :
                         ui.copyDetail?"Back to results":ui.copyCheck?"Back to receipt":"Check local copies"
                    onClicked:{
                        if(ui.checkingCopies)ui.pausing=fileSession.pauseMigration()
                        else if(ui.copyDetail){ui.copyDetail=null;review.contentItem.contentY=0}
                        else if(ui.copyCheck){ui.copyCheck=null;review.contentItem.contentY=0}
                        else ui.verifyLocalCopies()
                    }
                }
                Ink {
                    width:parent.width; wrapMode:Text.Wrap
                    visible:!!ui.receiptNotice; text:ui.receiptNotice
                }
                Column {
                    visible:!!ui.copyCheck && !ui.copyDetail
                    width:parent.width; spacing:8
                    Btn {
                        visible:(ui.copyCheck?.unreadable ?? 0)>0
                        width:parent.width; enabled:!ui.busy && !ui.offline
                        text:"Review unreadable copies"
                        onClicked:ui.showCheckedCopy("unreadable",0)
                    }
                    Btn {
                        visible:(ui.copyCheck?.edited ?? 0)>0
                        width:parent.width; enabled:!ui.busy && !ui.offline
                        text:"Review local edits"
                        onClicked:ui.showCheckedCopy("edited",0)
                    }
                    Btn {
                        objectName:"reviewCopies"; visible:(ui.copyCheck?.verified ?? 0)>0
                        width:parent.width; enabled:!ui.busy && !ui.offline
                        text:"View matching copies"
                        onClicked:ui.showCheckedCopy("verified",0)
                    }
                }
                Column {
                    id:detailBody
                    readonly property var item:ui.copyDetail
                    visible:!!item; width:parent.width; spacing:12
                    Rectangle {
                        width:parent.width; height:copyLabels.implicitHeight+28
                        color:ui.theme.well; radius:ui.theme.radius
                        Column {
                            id:copyLabels; x:16; y:14; width:parent.width-32; spacing:7
                            Ink {
                                width:parent.width; color:ui.theme.secondary
                                text:detailBody.item?.state==="unreadable"?"Unreadable":
                                    detailBody.item?.state==="edited"?"Edited locally":"Matches original"
                            }
                            Ink { width:parent.width; wrapMode:Text.WrapAnywhere; text:detailBody.item?.title ?? "" }
                            Ink { width:parent.width; wrapMode:Text.WrapAnywhere; color:ui.theme.secondary
                                text:"In "+(detailBody.item?.folder ?? "") }
                        }
                    }
                    Ink {
                        width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                        visible:detailBody.item?.state!=="verified"
                        text:detailBody.item?.state==="unreadable"?
                            "Keep your original. Check a separate backup before making changes.":
                            "This version differs from the imported file. Your changes are still here."
                    }
                    Row {
                        visible:(detailBody.item?.total ?? 0)>1; width:parent.width
                        Btn {
                            id:prevCopy; text:"Previous"
                            enabled:!ui.busy && (detailBody.item?.index ?? 0)>0; quiet:!enabled
                            onClicked:ui.showCheckedCopy(detailBody.item.state,detailBody.item.index-1)
                        }
                        Ink {
                            width:parent.width-prevCopy.width-nextCopy.width; height:44; horizontalAlignment:Text.AlignHCenter
                            text:detailBody.item?(detailBody.item.index+1)+" of "+detailBody.item.total:""
                        }
                        Btn {
                            id:nextCopy; text:"Next"; objectName:"nextCheckedCopy"
                            enabled:!ui.busy && !!detailBody.item && detailBody.item.index+1<detailBody.item.total; quiet:!enabled
                            onClicked:ui.showCheckedCopy(detailBody.item.state,detailBody.item.index+1)
                        }
                    }
                    Btn {
                        objectName:"showInLibrary"; text:"Show in Library"; width:parent.width
                        enabled:!ui.busy && !ui.offline
                        onClicked:ui.showCheckedCopy(detailBody.item.state,detailBody.item.index,true)
                    }
                }
                Rectangle {
                    visible:!!activityBody.entry && !ui.checkingCopies && !ui.copyDetail
                    width:parent.width; height:figures.implicitHeight+28
                    color:ui.theme.well; radius:ui.theme.radius
                    Column {
                        id:figures; x:16; y:14; width:parent.width-32; spacing:7
                        Repeater {
                            model:{
                                const c=ui.copyCheck
                                if(c)return [
                                    ["Versions found",c.linked],["Match original",c.verified],
                                    ["Edited locally",c.edited],["Outside Library or in Trash",c.held],
                                    ["Unreadable",c.unreadable],["Missing links",c.missing],
                                    ["Pending exports",c.pending],["Stopped batches",c.stopped],
                                    ["Skipped on last check",c.skipped],["Unavailable on last check",c.removed]
                                ].filter((item,i)=>i<2 || item[1]>0)
                                const r=activityBody.entry
                                if(!r) return []
                                const size=r.verifiedBytes
                                const issues=r.metadataIssues
                                return [["Verified files",r.verified],
                                        ["Verified size",size<1048576?size.toLocaleString(Qt.locale(),"f",0)+" bytes":ui.spaceLabel(size)],
                                        ["Dates without a matching original",issues?.missingPhotos],
                                        ["Dates with conflicting matches",issues?.ambiguousPhotos],
                                        ["Unmatched playlist entries",issues?.unmatchedTracks],
                                        ["Unreadable metadata files",issues?.unread],
                                        ["Local edits preserved",r.conflicts],["Converted",r.converted],["Already copied",r.unchanged],
                                        ["Skipped after local removal",r.held],["No longer available",r.removed],
                                        ["Hidden entries",r.excluded],["Empty folders",r.empty],
                                        ["Deferred exports",r.deferred],["Unresolved exports",r.unresolved],
                                        ["Unverified files",r.remaining]].filter((item,i)=>i<2 || item[1]>0)
                            }
                            delegate:Row {
                                required property var modelData
                                width:figures.width; spacing:8
                                Ink { width:parent.width-figure.width-8; wrapMode:Text.Wrap; color:ui.theme.secondary; text:modelData[0] }
                                Ink { id:figure; text:modelData[1] }
                            }
                        }
                    }
                }
                Ink {
                    objectName:"transferSummary"
                    width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                    visible:!!activityBody.entry && !ui.checkingCopies && !ui.copyDetail
                    text:{
                        const c=ui.copyCheck
                        if(c)return (c.missing || c.unreadable ? "Keep your originals. Check a separate backup. " : "")+
                            (c.more?"More pages were available at the last check. ":"")+
                            "Compared Library copies with "+c.batches+
                            (c.batches===1?" saved receipt.":" saved receipts.")+
                            " This checks local files only. Keep your originals until you’ve tested a backup."
                        const r=activityBody.entry
                        if(!r) return ""
                        if(r.unconfirmed) return "Stopped early. The last copy could not be confirmed. Keep the original and check Library before retrying."
                        if(r.stopped) return "Stopped early. Check the copies in Library before trying again."
                        if(r.more) return "More pages were available at the time of this transfer."
                        if(r.deferred) return "Review Pending exports for documents that still need attention."
                        if(r.metadataIssues) return "Home kept the files and skipped dates or links it couldn’t verify during this import."
                        return "These counts apply to this batch at the time of transfer."
                    }
                }
                Row {
                    width:parent.width; visible:!ui.copyCheck && !ui.checkingCopies && (ui.activity?.total ?? 0)>1
                    Btn {
                        id:newer; objectName:"newerTransfer"; text:"Newer"
                        enabled:!ui.busy && (ui.activity?.index ?? 0)>0; quiet:!enabled
                        onClicked:ui.showTransfer(ui.activity.index-1)
                    }
                    Ink {
                        width:parent.width-newer.width-older.width; height:44; horizontalAlignment:Text.AlignHCenter
                        text:ui.activity?.total ? (ui.activity.index+1)+" of "+ui.activity.total : ""
                    }
                    Btn {
                        id:older; objectName:"olderTransfer"; text:"Older"
                        enabled:!ui.busy && !!ui.activity && ui.activity.index+1<ui.activity.total; quiet:!enabled
                        onClicked:ui.showTransfer(ui.activity.index+1)
                    }
                }
                Btn {
                    objectName:"saveReceipt"
                    visible:!!activityBody.entry && !ui.copyCheck && !ui.checkingCopies; enabled:!ui.busy && !ui.offline
                    width:parent.width; text:"Save receipt"; onClicked:receiptFile.open()
                }
            }
            Ink {
                visible:!!ui.exportReport; width:review.availableWidth; wrapMode:Text.Wrap
                text:ui.exportReport?.total ?
                    "These "+ui.cloudName+" items need a separate export or review. Check each copy before leaving "+ui.cloudName+"." :
                    "No pending exports for this "+ui.cloudName+" account."
            }
            Ink {
                visible:!!ui.job?.incoming && !ui.reviewLocked && (!ui.job?.started || !!ui.job?.cloud); width:review.availableWidth; wrapMode:Text.Wrap
                text:{
                    const s=ui.job?.incoming
                    if(!s)return ""
                    if(ui.job.cloud) {
                        const c=ui.job.cloud
                        if(c.oversized){
                            if(!ui.reviewIssue)return "The export list is unavailable. Cancel and review Drive again."
                            const remaining=ui.job.count
                            return (c.oversized===1?"One document exceeds":"%1 documents exceed".arg(c.oversized))+
                                " the 10 MB export limit. Save "+(c.oversized===1?"its name":"their names")+" in Pending exports"+
                                (remaining?" and copy "+remaining+(remaining===1?" other file?":" other files?"):"?")
                        }
                        const pending=c.blocked ?
                            (c.blocked===1?"1 document needs":"%1 documents need".arg(c.blocked))+
                            (ui.reviewingDrive || ui.reviewingOneDrive?" a separate export or review. Home will save ":" a separate export. Home will save ")+(c.blocked===1?"its name":"their names")+" in Pending exports." :
                            c.outstanding?"See Pending exports for earlier documents.":""
                        return (c.restarted?"The previous check expired. We rescanned from the beginning.\n":"")+
                            (pending ? pending+"\n" : "")+
                            ((s.added+s.changed+s.unchanged || !c.blocked) ? s.added+" new, "+s.changed+" changed, "+s.unchanged+" already copied." : "")+
                            (c.removed?"\n"+c.removed+" removed in "+ui.cloudName+". Local copies stay.":"")+
                            (s.held?"\nSkipped after local removal · "+s.held+". Trash stays untouched.":"")+
                            (c.reviewNew?"\nLater pages may reveal moves of files you removed. Check the new names before copying.":"")+
                            (c.more?"\nReview "+ui.cloudName+" again for the next page.":"")
                    }
                    if(s.initial) return "No previous check found. This copies the whole folder, including any files imported another way."
                    return s.added+" new, "+s.changed+" changed, "+s.unchanged+" already copied."+
                        (s.held?"\n"+s.held+" skipped to respect local removals.":"")+
                        (s.missing?"\n"+s.missing+" no longer found. Local copies stay in Library.":"")+
                        (ui.job.count?"\nNew and changed files go in a separate folder. Nothing is overwritten.":"")
                }
            }
            Ink {
                visible:!!ui.job?.conflicts && !ui.job?.started && !ui.reviewLocked
                width:review.availableWidth; wrapMode:Text.Wrap
                text:(ui.job?.conflicts===1?"One file changed here too.":(ui.job?.conflicts ?? 0)+" files changed here too.")+
                     " Keep both versions in Library?"
            }
            Rectangle {
                visible:!!ui.reviewIssue; width:review.availableWidth
                radius:ui.theme.radius; color:ui.theme.well
                height:issueBody.implicitHeight+28
                Column {
                    id:issueBody; x:14; y:14; width:parent.width-28; spacing:6
                    Ink {
                        width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                        text:ui.reviewIssue ? ({
                            new:"New on this page · Check before copying",
                            oversized:"Export separately from Google Drive",
                            held:"Skipped after local removal",
                            changed:ui.reviewIssue.local?.edited?"Both versions changed":
                                ui.job?.cloud?"Changed in "+ui.cloudName+" · Copy separately":"Source changed · Copy separately",
                            moved:"Moved in "+ui.cloudName+" · Keep local name",
                            removed:"Removed in "+ui.cloudName+" · No local deletion",
                            export:"Separate export required",
                            shortcut:"Shortcut · Review separately",
                            restricted:"Download restricted · Review separately",
                            pending:"Awaiting export",
                            unavailable:"Removed from "+ui.cloudName+" · Still unresolved",
                            verify:"An earlier copy exists · Check its contents"
                        })[ui.reviewIssue.kind] : ""
                    }
                    Ink {
                        width:parent.width; wrapMode:Text.WrapAnywhere
                        text:ui.reviewIssue?.path ?? ""
                    }
                    Ink {
                        visible:!!ui.reviewIssue?.local
                        width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                        textFormat:Text.PlainText
                        text:{
                            const copy=ui.reviewIssue?.local
                            if(!copy)return ""
                            const details=[copy.bytes<1048576?copy.bytes+" bytes":ui.spaceLabel(copy.bytes)]
                            if(copy.edited)details.push("Edited")
                            if(copy.moved)details.push("Moved")
                            if(copy.renamed)details.push("Renamed")
                            if(copy.tagged)details.push("Tagged")
                            return "In Library · "+copy.folder+" › "+copy.title+"\n"+details.join(" · ")
                        }
                    }
                    Row {
                        visible:(ui.reviewIssue?.total ?? 0)>1 && !ui.oneDriveWaiting
                        width:parent.width
                        Btn {
                            objectName:"previousDropboxIssue"
                            id:earlierIssue; hint:"Previous change"; text:parent.width<290?"Prev":"Previous"
                            enabled:!ui.busy && (ui.reviewIssue?.index ?? 0)>0
                            quiet:!enabled
                            onClicked:ui.showIssue(ui.reviewIssue.index-1)
                        }
                        Ink {
                            width:parent.width-earlierIssue.width-laterIssue.width; height:44; horizontalAlignment:Text.AlignHCenter
                            text:ui.reviewIssue ? (ui.reviewIssue.index+1)+" of "+ui.reviewIssue.total : ""
                        }
                        Btn {
                            objectName:"nextDropboxIssue"
                            id:laterIssue; hint:"Next change"; text:"Next"; width:earlierIssue.width
                            enabled:!ui.busy && !!ui.reviewIssue && ui.reviewIssue.index+1<ui.reviewIssue.total
                            quiet:!enabled
                            onClicked:ui.showIssue(ui.reviewIssue.index+1)
                        }
                    }
                }
            }
            Ink {
                visible:!!ui.job?.cloud && ui.reviewConnected && !!ui.job?.count && !ui.oversized
                width:review.availableWidth; wrapMode:Text.Wrap
                text:ui.job?.cloud ? (ui.job.cloud.formats?.length ?
                    "Export as "+ui.job.cloud.formats.join(", ")+". Download up to " : "Download ")+(ui.job.bytes<1048576 ? ui.job.bytes.toLocaleString(Qt.locale(),"f",0)+" bytes" : ui.spaceLabel(ui.job.bytes))+
                    " to a new folder in Library. Data charges may apply." : ""
            }
            Ink {
                visible:!!ui.job?.previous; width:review.availableWidth; wrapMode:Text.Wrap
                text:"This export matches a previous import. We kept your local changes and left Trash untouched. To copy it again, use Import folder in Library."
            }
            Ink {
                width:review.availableWidth; wrapMode:Text.Wrap
                visible:!!ui.job && !ui.job.started && (!ui.job.incoming || (!ui.job.cloud && !!ui.job.count))
                text:(ui.job?.count||0)+(ui.job?.count===1?" file":" files")
                     +(ui.job?.previous?" in this export":" into "+(ui.job?.destination||""))
                     +(ui.job?.batches>1?" in "+ui.job.batches+" batches":"")
            }
            Ink {
                width:review.availableWidth; color:ui.theme.secondary
                wrapMode:Text.WrapAnywhere
                visible:!!text && !ui.reviewIssue && !ui.job?.started
                text:ui.job?.gog ? ui.job.gog.installer+(ui.job.count>1?"\n"+(ui.job.count-1)+(ui.job.count===2?" numbered part":" numbered parts"):"") :
                     ui.job?ui.job.names.join("   ·   "):""
            }
            Ink {
                visible:!!ui.job?.gog && !ui.job.started; width:review.availableWidth; wrapMode:Text.Wrap
                text:ui.job?.gog ? "Check the total against GOG’s "+ui.job.gog.platform+" download list. "+
                    (ui.job.gog.platform==="Windows"?"A missing final part can’t be detected here. ":"")+
                    "Home saves a copy without running the installer." : ""
            }
            Ink {
                objectName:"deliveryArchiveWarning"
                readonly property int archives:ui.job?.reconciliation?.archives || 0
                visible:archives>0 && !ui.job?.started && !ui.job?.previous
                width:review.availableWidth; wrapMode:Text.Wrap
                text:(archives===1 ? "One archive will be copied intact." : archives+" archives will be copied intact.")+
                    " To import the files inside, cancel and extract the download first."
            }
            Ink {
                visible:!!ui.job?.parts; width:review.availableWidth; wrapMode:Text.Wrap
                text:{
                    const set=ui.job?.parts
                    if(!set) return ""
                    let detail=set.count+" parts found. Check that all parts are present."
                    if(set.collisions) {
                        detail+="\n"+set.collisions+(set.collisions===1?" shared name":" shared names")+
                            " ("+set.examples.join(", ")+"). Part numbers keep every copy separate."
                        if(set.repeats) detail+="\n"+set.repeats+(set.repeats===1?" copy has":" copies have")+" identical contents."
                    }
                    return detail
                }
            }
            Ink {
                visible:!reviewBody.done && !!ui.job?.count && !ui.oversized && !ui.reviewLocked &&
                        (!ui.job?.started || ui.job?.space?.required>ui.job?.space?.available)
                width:review.availableWidth; wrapMode:Text.Wrap
                readonly property real shortage:(ui.job?.space?.required || 0)-(ui.job?.space?.available || 0)
                text:shortage>0 ? "Free at least "+ui.requiredSpaceLabel(shortage)+" more on this device to continue." :
                     ui.job?.cloud && ui.job.space ? ui.spaceLabel(ui.job.space.required)+" required, "+ui.spaceLabel(ui.job.space.available)+" free" :
                     ui.job?.space ? ui.spaceLabel(ui.job.space.required)+" estimated including reserve, "+ui.spaceLabel(ui.job.space.available)+" free. Originals stay in place." : "Originals stay in place."
            }
            Ink {
                visible:!!ui.job?.excluded; width:review.availableWidth; wrapMode:Text.Wrap
                text:"Hidden files and folders skipped: "+(ui.job?.excluded||0)
            }
            Ink {
                objectName:"importDetails"
                width:review.availableWidth; wrapMode:Text.Wrap; visible:!!text
                text:{
                    const info=ui.job?.reconciliation, parts=[]
                    if (ui.job?.empty) parts.push(ui.job.empty+(ui.job.empty===1?" empty folder skipped":" empty folders skipped"))
                    if (info?.photos) parts.push(info.photos+(info.photos===1?" capture date":" capture dates"))
                    if (info?.albums) parts.push(info.albums+(info.albums===1?" album":" albums"))
                    if (info?.playlists) parts.push(info.matched+(info.matched===1?" track in ":" tracks in ")+
                        info.playlists+(info.playlists===1?" playlist":" playlists"))
                    if (info?.unmatchedTracks) parts.push(info.unmatchedTracks+
                        (info.unmatchedTracks===1?" unmatched playlist entry":" unmatched playlist entries"))
                    if (info?.unmatched && info.unmatchedTracks===undefined) parts.push(info.unmatched+" unmatched links")
                    if (info?.unread) parts.push(info.unread+(info.unread===1?" unreadable metadata file kept":" unreadable metadata files kept"))
                    return parts.join("   ·   ")
                }
            }
            Ink {
                objectName:"photoMatchReview"
                width:review.availableWidth; wrapMode:Text.Wrap; elide:Text.ElideNone; visible:!!text
                text:{
                    const info=ui.job?.reconciliation
                    const missing=info?.missingPhotos, ambiguous=info?.ambiguousPhotos
                    if (!missing && !ambiguous) return ""
                    const lines=[]
                    if (missing) lines.push(missing+(missing===1?" metadata file has":" metadata files have")+" no matching photo or video.")
                    if (ambiguous) lines.push(ambiguous+(ambiguous===1?" metadata file has":" metadata files have")+" conflicting matches.")
                    lines.push("These files stay separate. Their dates won’t be applied.")
                    if (missing && !ui.job.started && !ui.job.incoming)
                        lines.push(ui.job.parts ? "If a part is missing, cancel, extract it beside the other parts and select the parent folder again." :
                            "If anything is missing, cancel and select the complete export.")
                    return lines.join("\n")
                }
            }
            Ink {
                visible:!!ui.job?.started && !ui.oversized; width:review.availableWidth; wrapMode:Text.Wrap
                text:(ui.job?.verified || 0)+" of "+(ui.job?.count || 0)+" files verified"+
                     (ui.job?.destination?" in "+ui.job.destination:"")
            }
            Ink {
                visible:!!ui.job?.sourceHint
                text:"Couldn’t read “"+(ui.job?.sourceHint ?? "")+"”"
                wrapMode:Text.WrapAnywhere; width:review.availableWidth
            }
            Ink {
                visible:!!ui.notice; text:ui.notice;wrapMode:Text.Wrap; width:review.availableWidth
            }
            Ink {
                visible:ui.reviewLocked && !ui.reviewingOneDrive && !ui.deviceWaiting && !ui.notice
                width:review.availableWidth; wrapMode:Text.Wrap; color:ui.theme.secondary
                text:ui.reviewSignedIn ? "Reconnect the original "+ui.cloudName+" account to continue." :
                    ui.connectionNote
            }
            Btn {
                id:reviewConnection
                visible:!!ui.job?.cloud && !ui.reviewingOneDrive && !ui.oneDriveWaiting && !ui.deviceWaiting &&
                    (ui.reviewingDrive ? !!ui.driveState : !!ui.dropboxState) && !ui.storagePause && (ui.reviewLocked || !!ui.notice)
                enabled:!ui.busy
                service:ui.reviewingDrive?"drive":"dropbox"
                width:review.availableWidth; text:ui.reviewingDrive?ui.driveLabel:ui.signInLabel
                onClicked:ui.reviewingDrive?ui.toggleDrive():ui.toggleDropbox()
            }
            DropboxPanel {
                owner:ui; reconnect:true
                visible:review.visible && ui.reviewingDropbox && ui.deviceWaiting && ui.dropboxPage
                width:review.availableWidth
                onActionFocused:review.contentItem.contentY=Math.max(0,reviewBody.implicitHeight-review.availableHeight)
                onVisibleChanged:if (!visible && review.opened && ui.reviewingDropbox && !ui.deviceWaiting) {
                    review.contentItem.contentY=0
                    dismissMigration.forceActiveFocus(Qt.TabFocusReason)
                }
            }
            OneDrivePanel {
                id:reviewAccount; owner:ui; reconnect:true
                onActionFocused:review.contentItem.contentY=Math.max(0,reviewBody.implicitHeight-review.availableHeight)
                onVisibleChanged:if (!visible && review.opened && ui.reviewingOneDrive && ui.oneDriveConnected) {
                    review.contentItem.contentY=0
                    dismissMigration.forceActiveFocus(Qt.TabFocusReason)
                }
                visible:review.visible && ui.reviewingOneDrive && !ui.storagePause && (!ui.reviewConnected || !!ui.notice)
                width:review.availableWidth
            }
            Btn {
                id:confirmMigration; objectName:"confirmMigration"
                visible:!!ui.job && !reviewBody.done && (!ui.oversized || !!ui.reviewIssue) && !ui.reviewLocked
                active:true; enabled:!ui.busy && !review.mounting; width:review.availableWidth
                text:review.mounting?"Checking drive…":ui.busy?"Verifying…":
                     ui.oversized ? (ui.job.count?"Defer and copy remaining files":"Save to Pending exports") :
                     ui.job?.cloud?.reviewNew ?
                        (ui.job.cloud.blocked?"Defer "+ui.job.cloud.blocked+" and copy the rest":
                         ui.job.cloud.reviewNew===1?"Copy including 1 new file":"Copy including "+ui.job.cloud.reviewNew+" new files") :
                     ui.job?.cloud?.blocked && !ui.job.started ?
                        "Defer "+ui.job.cloud.blocked+(ui.job.count?" and download":(ui.job.cloud.blocked===1?" document":" documents")) :
                     ui.job?.conflicts && !ui.job.started ? (ui.job.cloud?"Keep both and download":"Keep both versions") :
                     ui.job?.cloud && !ui.job.started ?
                        (ui.job.count ? (ui.keepLocal?"Keep local and download":"Download and copy") :
                                        (ui.keepLocal?"Keep local copies":"Finish review")) :
                     ui.job?.cloud && ui.job.started?"Resume":
                     ui.job?.space?.required>ui.job?.space?.available?"Recheck space":
                     ui.job?.gog && !ui.job.started ? "Confirm "+ui.job.count+(ui.job.count===1?" file":" files")+" and back up" :
                     ui.job?.started?(ui.job?.follow?"Resume and watch":"Resume"):"Copy and verify"
                onClicked:ui.confirmCopy()
            }
            Btn {
                id:showRemainingFiles; objectName:"showRemainingFiles"
                visible:!!ui.job?.remainingReview
                width:parent.width; enabled:!ui.busy
                text:"Remaining files"; onClicked:review.requestRemaining(0)
            }
            Btn {
                id:findOriginal; objectName:"findOriginal"
                visible:television && !!fileSession?.usbAvailable && !!ui.job?.removableSource
                width:parent.width; enabled:!ui.busy
                text:"Reconnect USB drive"
                onClicked:{
                    review.reconnecting=true
                    review.contentItem.contentY=0
                    recoverUsb.scan()
                }
            }
            Column {
                visible:!!ui.job?.incoming && !ui.job?.cloud && !ui.job?.started && !ui.watchedFolder
                width:review.availableWidth; spacing:7
                Btn {
                    width:parent.width; enabled:!ui.offline && !ui.busy
                    text:reviewBody.done?"Watch folder":"Copy and watch"
                    onClicked:ui.copyAndWatch()
                }
                Ink {
                    width:parent.width; wrapMode:Text.Wrap; color:ui.theme.secondary
                    text:"Home remembers this folder on this device and checks it every 15 minutes while running. Review before copying updates."
                }
            }
            Btn {
                objectName:"resumeLater"; text:"Resume later"; width:review.availableWidth
                visible:host.embedded && !!ui.job?.started && ui.reviewLocked &&
                    !ui.deviceWaiting && !ui.oneDriveWaiting
                enabled:!ui.offline && !ui.busy
                onClicked:{
                    ui.waitingForMigration=false
                    host.dismissed()
                    review.close()
                }
            }
            Btn {
                enabled:!ui.offline && !ui.busy
                width:review.availableWidth
                id:dismissMigration; objectName:"dismissMigration"
                visible:!organizer.shown && !ui.deviceWaiting && (!ui.reviewingOneDrive || !ui.oneDriveWaiting)
                text:reviewBody.done?"Done":ui.oversized?"Cancel batch":ui.job?.started?"Keep completed copies":"Cancel"
                onClicked:(ui.activity || ui.exportReport) ? review.close() : review.dismissJob()
            }
          }
        }
    }
    Rectangle {
        visible:ui.importing
        anchors.horizontalCenter:parent.horizontalCenter
        y:parent.height-height-ui.gap
        width:Math.min(parent.width-2*ui.gap,380);height:56;radius:height/2
        color:ui.theme.panel
        Ink {
            anchors.left:parent.left;anchors.leftMargin:18
            anchors.right:pauseButton.visible?pauseButton.left:parent.right;anchors.rightMargin:8
            anchors.verticalCenter:parent.verticalCenter
            text:ui.importStatus
        }
        Btn {
            id:pauseButton
            anchors.right:parent.right;anchors.rightMargin:6;anchors.verticalCenter:parent.verticalCenter
            visible:ui.importOp==="migrate"
            text:ui.pausing?"Pausing…":"Pause"
            hint:"Pause import"
            enabled:!ui.pausing
            onClicked:ui.pauseMigration()
        }
    }
    Rectangle {
        visible:(!(sheet.visible && form.visible) && !review.visible && (!!ui.notice || (ui.busy && !ui.importing)))
        x:(parent.width-width)/2; y:parent.height-height-84
        width:Math.min(parent.width-30,message.implicitWidth+42); height:message.implicitHeight+30
        color:ui.theme.selected;radius:20
        Ink { id:message;anchors.centerIn:parent; width:parent.width-36;text:ui.notice||(ui.command==="restoreGog"?"Copying and verifying GOG files…":"Opening Files…");wrapMode:Text.Wrap }
    }
    Shortcut { sequences:[StandardKey.SelectAll]; enabled:ui.visible && ui.enabled && ui.canSelect && !ui.editing && !host.expanded;onActivated:ui.selectAll() }
    Shortcut { sequences:[StandardKey.Redo]; enabled:ui.visible && ui.enabled && ui.canRedo && !ui.selecting && !ui.editing && !host.expanded;onActivated:ui.apply("redo",ui.folder,null,-1) }
    Shortcut { sequences:[StandardKey.Find]; enabled:ui.visible && ui.enabled && !ui.selecting && fileMode && !host.expanded && !ui.editing;onActivated:{if(!ui.paneShown)ui.setMode(ui.small?0:1);find.forceActiveFocus()} }
    Shortcut { sequences:[StandardKey.New]; enabled:ui.visible && ui.enabled && !ui.selecting && fileMode && !ui.editing && !host.expanded;onActivated:ui.menu("New note",ui.folder) }
    Shortcut { sequences:[StandardKey.Copy]; enabled:ui.visible && ui.enabled && !ui.selecting && ui.canAct;onActivated:{ui.copyItem(ui.actionItem,false)} }
    Shortcut { sequences:[StandardKey.Cut]; enabled:ui.visible && ui.enabled && !ui.selecting && ui.canAct;onActivated:{ui.copyItem(ui.actionItem,true)} }
    Shortcut { sequences:[StandardKey.Paste]; enabled:ui.visible && ui.enabled && !ui.selecting && fileMode && !ui.editing && !host.expanded && !!ui.clipboard;onActivated:ui.paste() }
    readonly property int actionItem:(keys || pane.inColumns) && shelf.activeFocus && shelf.currentIndex>=0?items[shelf.currentIndex]:chosen
    readonly property bool canAct:fileMode && !editing && !host.expanded && !trash && !favorites && !searching && actionItem>0
    Shortcut { sequence:"Space"; enabled:ui.visible && ui.enabled && !ui.selecting && ui.canAct && !!ui.rows[ui.actionItem].type;onActivated:{ui.visit(ui.actionItem);host.showCrux(true)} }
    Shortcut { sequence:"F2";enabled:ui.visible && ui.enabled && !ui.selecting && ui.canAct;onActivated:ui.menu("Rename",ui.actionItem) }
    Shortcut { sequence:"Ctrl+Backspace";enabled:ui.visible && ui.enabled && !ui.selecting && ui.canAct;onActivated:ui.apply("trash",ui.actionItem,null,-1) }
}
