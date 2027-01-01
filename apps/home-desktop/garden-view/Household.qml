pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C
import "GyroRequests.js" as GyroRequests

// Only the local Home owner resolves devices, schedules and permissions.
// A Gyro command opens a review. Only the Set control can change a target.
C.Popup {
    id: panel
    objectName: "household"
    required property var host
    required property var session
    property string ownerLocation: ""
    property bool calendar: true
    property bool history: false
    property bool month: false
    property bool dueOnly: false
    readonly property var dueItems: (agenda.items || []).filter(item=>item.due)
    // While reading Calendar, refresh tasks and events at their delivery time
    // too. Only Home decides what is due. These reads never arm a new sound.
    readonly property double nextSilentAt: {
        if (!visible || !calendar || adding || !host.visible || host.active===false) return 0
        let next=0
        for (const item of agenda.items || []) {
            if (item.due || item.timerSeconds || item.kind==="reminder" || item.at<=lastPollAt) continue
            if (!next || item.at<next) next=item.at
        }
        return next
    }
    property bool skippedOnly: false
    onHistoryChanged: skippedOnly=false
    readonly property var skipped: history ? (agenda.history || []).filter(event=>event.state==="skipped") : []
    readonly property var deliveryById: {
        const upcoming={}
        if (history && linked) for (const item of agenda.items || []) upcoming[item.id]=item
        return upcoming
    }
    function openOccurrence(stamp) {
        showCalendar("month")
        focusDate(stamp)
    }
    function focusDate(stamp) {
        selectDate(new Date(stamp))
        Qt.callLater(()=>{
            if (!panel.opened || !panel.month || panel.adding) return
            const cell=cells.itemAt(panel.offset+panel.selectedDate.getDate()-1)
            if (cell) {
                cell.forceActiveFocus(Qt.TabFocusReason)
                panel.reveal(cell)
            }
        })
    }
    property date selectedDate: new Date()
    readonly property int year: selectedDate.getFullYear()
    readonly property int monthIndex: selectedDate.getMonth()
    readonly property int firstWeekday: Qt.locale().firstDayOfWeek % 7
    readonly property int offset: (new Date(year,monthIndex,1).getDay()+7-firstWeekday)%7
    readonly property int daysInMonth: new Date(year,monthIndex+1,0).getDate()
    // Use the owner's actual next timestamp, including a snooze. Never infer
    // occurrences from the recurrence label or a fixed 24-hour interval.
    readonly property var byDay: {
        const groups={}
        if (month && calendar && linked) for (const item of agenda.items || []) {
            const date=new Date(item.at)
            if (date.getFullYear()!==year || date.getMonth()!==monthIndex) continue
            const day=date.getDate()
            if (!groups[day]) groups[day]=[]
            groups[day].push(item)
        }
        return groups
    }
    function selectDate(date) {
        selectedDate=new Date(date.getFullYear(),date.getMonth(),date.getDate(),12)
    }
    function moveMonth(step) {
        const last=new Date(year,monthIndex+step+1,0).getDate()
        selectDate(new Date(year,monthIndex+step,Math.min(last,selectedDate.getDate()),12))
    }
    function showCalendar(view) {
        dueOnly=false
        month=view==="month"
        history=view==="activity"
        adding=false
        scroll.contentY=0
        if (month) selectDate(new Date())
        send({op:"list"})
    }
    property bool adding: false
    property string creationId: ""
    property string lastAdd: ""
    property double suggestedAt: 0
    onAddingChanged:if (!adding) lastAdd=""
    property var editing: null
    property bool needsRefresh: false
    readonly property var repeats: ["none","daily","weekly"]
    readonly property var conditions: ["always","weekdays","weekends"]
    property var agenda: ({})
    property var devices: ({})
    property var selected: []
    property var proposal: null
    property var lightReview: null
    readonly property var reviewedLamp: lightReview && devices.connected ?
        GyroRequests.resolveLight(lightReview,lamps) : null
    readonly property bool linked:host.linked
    onLinkedChanged: if (!linked) {
        ownerLocation=""
        calendarDirty=false
        retryChangeRead=false
        failedRead=false
        pollId=""
        // A foreground list can arm Calendar too. Retire its request ID
        // along with a background poll before accepting replies on Retry.
        if (request) {
            deadline.stop()
            request=""
            refreshBeforeRetry()
            notice="Reconnect to Home and check before trying again."
        }
        lastPollAt=0
        alertCutoff=0
        armedTimers={}
        chimeRequests={}
        nextDeadline=0
        timerAt=0
        dueCount=0
        if (lightReview) close()
    } else if (typeof homeQuitAlerts!=="undefined") Qt.callLater(calendarPulse)
    property string notice: ""
    property string request: ""
    property string action: ""
    property string writeItem: ""
    property var snoozing: null
    property int serial: 0
    property int dueCount: 0
    property string pollId: ""
    property bool retryChangeRead:false
    property bool failedRead:false
    property double lastPollAt:0
    readonly property bool busy: request!==""
    readonly property real u: television ? Math.max(1,Math.min(parent.width/960,parent.height/540)) : 1
    readonly property var lamps: devices.lights || []
    readonly property var thermostats: devices.thermostats || []
    property double timerAt:0
    property double nextDeadline:0
    property double retriedDeadline:0
    property double writePollAt:0
    onNextDeadlineChanged:{ retriedDeadline=0; writePollAt=0 }
    property double alertCutoff:0
    property var armedTimers:({})
    property var chimeRequests:({})
    property bool allowTimerSounds:false
    signal timerCompleted()
    function inAlertWindow(now,at) { return now>=at && now-at<=15000 }
    // A single approval may cover several deliveries. Retire only the
    // ones superseded while waiting for the owner to reply.
    function retainChimes(matches) {
        for (const id in chimeRequests) {
            const claim=chimeRequests[id]
            const active=claim.deadlines.filter(matches)
            if (active.length) claim.deadlines=active
            else delete chimeRequests[id]
        }
    }
    property double clockNow:Date.now()
    function countdown(at) {
        const seconds=Math.max(0,Math.ceil((at-clockNow)/1000))
        if (!seconds) return "Time’s up"
        const pair=n=>String(n).padStart(2,"0")
        return "Timer · "+(seconds>=3600 ? Math.floor(seconds/3600)+":" : "")+pair(Math.floor(seconds/60)%60)+":"+pair(seconds%60)
    }
    // A clock crossing only prompts a read. Sound requires the same ID
    // and delivery time to change from pending to due in Home's reply.
    function updateTimers(timers,now,firstAt,reminders=[]) {
        if (!linked) return
        failedRead=false
        // The first accepted snapshot takes over from the prior OS plan.
        // Never recover an elapsed deadline from before this handoff.
        if (!alertCutoff) alertCutoff=now
        const armed={}
        const due={}
        const deadlines=[]
        let next=0
        for (const timer of timers.concat(reminders)) {
            // Don't chime for the item currently being cancelled or edited.
            if (busy && calendar && timer.id===writeItem) continue
            const at=timer.at
            if (!timer.due) {
                // A short remote timer can expire in transit. A late pending
                // snapshot arms a fresh check, never a chime by itself.
                const late=allowTimerSounds && at>alertCutoff && now-at<=15000
                if (at>now || armedTimers[timer.id]===at || late) armed[timer.id]=at
                if (!next || at<next) next=at
            } else if (inAlertWindow(now,at)) {
                due[timer.id]=at
                if (armedTimers[timer.id]===at) deadlines.push({id:timer.id,at})
            }
        }
        retainChimes(d=>due[d.id]===d.at)
        // Drop cancellations, past deliveries and silenced alerts. Keep a
        // second pending timer armed even while an earlier alert stays visible.
        armedTimers=armed
        clockNow=now
        nextDeadline=next
        timerAt=firstAt || timers[0]?.at || 0
        // The profile handshake precedes this first usable snapshot. Keep
        // the system’s anonymous slots pending until Calendar owns the deadlines.
        afterQuit.alerts?.calendarReady()
        if (deadlines.length && allowTimerSounds && linked) {
            // The browser can observe the same delivery. Only play if the
            // owner grants this request, even when Calendar isn't visible.
            const id="household-"+(++serial)
            // Remember the original size even if later reads retire all
            // but one item before the owner replies.
            chimeRequests[id]={deadlines,batch:deadlines.length>1}
            if (!session.household(id,"agenda",{op:"chime",deadlines})) delete chimeRequests[id]
        }
    }
    onAllowTimerSoundsChanged: {
        // Turning sound on cannot revive a deadline passed while muted.
        if (!allowTimerSounds) chimeRequests={}
        else {
            const now=Date.now()
            if (alertCutoff) alertCutoff=now
            for (const id in armedTimers) if (armedTimers[id]<=now) delete armedTimers[id]
        }
    }
    // One read covers every armed deadline. After sleep or a lost reply,
    // an older deadline must not consume a later reminder's retry window.
    function latestAlert(now) {
        if (!nextDeadline || now<nextDeadline) return 0
        let latest=0
        for (const id in armedTimers) {
            const at=armedTimers[id]
            if (at<=now && at>latest) latest=at
        }
        return now-latest<=15000 ? latest : 0
    }
    // A native event-loop clock keeps ticking without rendered frames.
    // Poll the owner at a deadline or every 15 seconds to discover changes.
    function calendarPulse(now=Date.now()) {
        if (!linked) return
        // A pulse after sleep can see an expired approval before a poll
        // returns. Don't let a later clock correction revive that chime.
        retainChimes(d=>now-d.at<=15000)
        if (timerAt && (nextDeadline || (visible && calendar))) clockNow=now
        const age=now-lastPollAt
        // A refused tick can fail faster than the native pulse. After
        // one retry, wait for a new deadline, change or ordinary poll.
        if (failedRead && lastPollAt) {
            if (age>=0 && age<15000 && latestAlert(now)<=lastPollAt &&
                (!nextSilentAt || now<nextSilentAt)) return
            failedRead=false
        }
        // A change signal carries no deadline. Retry its read once while
        // there is no known due time to trigger the usual deadline check.
        if (retryChangeRead && allowTimerSounds && !latestAlert(now) &&
            (!lastPollAt || age>=5000)) {
            failedRead=true
            // The change may have started a visible list just before Home
            // lost focus. Retire only that stalled list. A tick running
            // alongside an unrelated request must leave the request intact.
            if (calendar && busy && action==="list" && !calendarDirty && !pollId) {
                deadline.stop()
                request=""
                refreshDue()
            } else readDeadlines()
            return
        }
        if (calendar && busy) {
            // A foreground list can still be in flight when a game takes
            // focus. Its 22s UI timeout exceeds the 15s alert window. Retire
            // only a read, never the user's save, dismissal or cancellation.
            const at=latestAlert(now)
            if (!at || retriedDeadline===at) return
            if (action!=="list") {
                // A save can outlive the sound window. Leave it pending and
                // check unrelated deadlines without requesting any titles.
                if (!allowTimerSounds) return
                if (writePollAt && now-writePollAt<5000) return
                if (writePollAt>=at) retriedDeadline=at
                writePollAt=now
                calendarDirty=true
                readDeadlines()
                return
            }
            if (age<5000) return
            // Replacing a read started before this deadline is the first
            // check for that delivery. Keep its retry available.
            if (lastPollAt>=at) retriedDeadline=at
            deadline.stop()
            calendarDirty=false
            request=""
        } else if (age>=0 && age<15000) {
            if ((!nextDeadline || now<nextDeadline) && (!nextSilentAt || now<nextSilentAt)) return
            if (pollId) {
                // A lost tick would otherwise consume the whole chime window.
                // Retry once, giving the replacement read its own reply ID.
                const at=latestAlert(now)
                if (age<5000 || !at || retriedDeadline===at) return
                if (lastPollAt>=at) retriedDeadline=at
            }
        }
        refreshDue()
    }
    // Keep one confirmed Gyro packet across a missed reply. A fresh list
    // can reveal a saved timer, but only Home can match its private nonce.
    property var timerRequest:null
    property bool timerChecked:false
    property bool timerReplay:false
    readonly property bool timerVisit:visible && calendar && linked && host.visible && host.active!==false
    onTimerVisitChanged:if (!timerVisit) forgetTimer()
    onSessionChanged:forgetTimer()
    function forgetTimer() {
        timerRequest=null
        timerChecked=false
    }
    function startTimer(seconds) {
        if (busy || visible || !linked || !host.visible || host.active===false ||
            !Number.isInteger(seconds) || seconds<1 || seconds>86400) return
        present("calendar",{op:"timer",seconds,nonce:Date.now()+"-"+(serial+1)})
    }
    function retryTimer() {
        if (!opened || !timerVisit || busy || !timerChecked || !timerRequest || adding) return
        back.forceActiveFocus(Qt.TabFocusReason)
        send(timerRequest)
    }
    function present(role,initial,light) {
        if (visible) return
        ownerLocation=""
        calendar=role==="calendar"
        history=false; month=false; adding=false; proposal=null
        lightReview=light || null
        selected=[]; notice=""; devices={}; agenda={}
        open()
        send(initial || {op:calendar?"list":"status"})
    }
    function reviewLight(request) {
        if (!linked || busy || visible) return
        present("smartHome",null,request)
    }
    function confirmLight() {
        if (!opened || !linked || busy || !reviewedLamp) return
        send({op:"setLight",id:reviewedLamp.id,on:lightReview.on})
    }
    function review(target,unit,name) {
        present("smartHome")
        proposal={target,unit,name}
    }
    function proposed(item) {
        if (!proposal) return item.target
        if (proposal.name && ![item.id,item.name].some(n=>n.toLowerCase()===proposal.name.toLowerCase())) return null
        if (proposal.unit && proposal.unit!==item.unit) return null
        return proposal.target
    }
    function send(value,changed=false) {
        if (busy) return
        if (calendar && value.op==="timer") {
            timerReplay=timerRequest===value
            timerRequest=value
            timerChecked=false
        } else if (value.op!=="list") forgetTimer()
        // A review belongs to one owner inventory. Discard it before a
        // change or refresh, including a failed or interrupted operation.
        if (!calendar && (value.op!=="status" || devices.connected)) {
            lightReview=null
            proposal=null
        }
        if (!calendar && ["refresh","inspect","disconnect"].includes(value.op)) selected=[]
        if (calendar) {
            pollId=""
            retryChangeRead=changed
            newerDeadlines=false
            writeItem=value.id || ""
            writePollAt=0
        }
        if (calendar && value.op==="list") lastPollAt=Date.now()
        notice=""; action=value.op
        snoozing=month && action==="snooze" ? value : null
        request="household-"+(++serial)
        if (!calendar && value.id && devices.locations)
            value.address=devices.locations[value.id]
        if (!session.household(request,calendar?"agenda":"lights",value)) {
            ownerLocation=""
            forgetTimer()
            request=""; lightReview=null; notice="Reconnect to Home and try again."
        } else {
            if (calendar && writeItem) retainChimes(d=>d.id!==writeItem)
            deadline.restart()
        }
    }
    function handle(item,op) {
        const command={op,id:item.id,occurrence:item.occurrence}
        if (item.revision!==undefined) command.revision=item.revision
        if (op==="snooze") command.seconds=600
        send(command)
    }
    function localTime(stamp) {
        return Qt.formatDateTime(new Date(stamp),"yyyy-MM-dd hh:mm")
    }
    function startSchedule(item,now=Date.now()) {
        if (busy) return
        notice=""; needsRefresh=false; history=false; dueOnly=false
        // Retain the reviewed version even if a poll or another client
        // changes the schedule before the owner presses Save.
        editing=item ? Object.assign({},item,{displayTime:localTime(item.at)}) : null
        creationId=item ? "" : Date.now()+"-"+Math.floor(Math.random()*1000000000)
        title.text=item ? item.title : ""
        const nextHour=new Date(now+3600000)
        if (month && !item) {
            // A late draft for Today must stay on the chosen calendar day.
            const today=selectedDate.toDateString()===new Date(now).toDateString()
            if (today && selectedDate.toDateString()!==nextHour.toDateString())
                nextHour.setTime(new Date(year,monthIndex,selectedDate.getDate()+1).getTime()-60000)
            else if (!today) nextHour.setFullYear(year,monthIndex,selectedDate.getDate())
        }
        // A repeated wall-clock minute can represent two different instants.
        // Keep the actual suggestion instead of asking Qt to pick one on save.
        suggestedAt=Math.floor(nextHour.getTime()/60000)*60000
        when.text=item ? editing.displayTime : localTime(suggestedAt)
        kind.index=0
        repeat.index=item ? repeats.indexOf(item.repeat) : 0
        days.index=item ? conditions.indexOf(item.condition) : 0
        miss.index=item && item.missed==="skip" ? 1 : 0
        adding=true
        scroll.contentY=0
        title.forceActiveFocus(Qt.TabFocusReason)
    }
    function endSchedule() {
        adding=false; editing=null; needsRefresh=false
        title.clear(); when.clear()
        scroll.contentY=0
        back.forceActiveFocus(Qt.TabFocusReason)
    }
    function leave() {
        if (!editing && !(month && adding)) { close(); return }
        if (!busy) { endSchedule(); send({op:"list"}) }
    }
    function refreshBeforeRetry() {
        if (!editing) return
        needsRefresh=true
        back.forceActiveFocus(Qt.TabFocusReason)
    }
    function saveSchedule(now=Date.now()) {
        if (!adding || busy || needsRefresh) return
        const draft={title:title.text.trim(),repeat:repeats[repeat.index],
            condition:conditions[days.index],missed:miss.index?"skip":"latest"}
        if (!draft.title) { notice="Enter a title."; return }
        if (editing) {
            draft.op="edit"; draft.id=editing.id
            draft.occurrence=editing.occurrence; draft.revision=editing.revision
        } else {
            draft.op="add"; draft.creationId=creationId; draft.kind=kind.entries[kind.index].toLowerCase()
        }
        // Never round away seconds, reinterpret a DST fold or re-anchor a
        // snooze when the displayed minute hasn't actually changed.
        if (!editing || when.text!==editing.displayTime) {
            const stamp=!editing && localTime(suggestedAt)===when.text
                ? new Date(suggestedAt) : new Date(when.text.replace(" ","T"))
            if (!Number.isFinite(stamp.getTime()) || localTime(stamp.getTime())!==when.text) {
                notice="Enter a valid local date and time."; return
            }
            draft.at=stamp.getTime()
            // A lost save response may cross the scheduled minute. Home
            // can still reconcile the exact creation receipt without a second add.
            const add=editing ? "" : JSON.stringify(draft)
            if ((month || editing) && draft.at<=now && (!add || add!==lastAdd)) {
                notice="Choose a future time."; return
            }
            lastAdd=add
        }
        send(draft)
    }
    // A remote timer may expire before our next periodic poll. Coalesce
    // writes and preserve foreground requests, including unsaved edits.
    property bool calendarDirty:false
    property bool newerDeadlines:false
    onBusyChanged: if (!busy && calendarDirty) Qt.callLater(refreshCalendar)
    function refreshCalendar() {
        if (!calendarDirty || !linked) return
        if (calendar && busy) {
            // A remote timer can start and expire before this request
            // returns. Arm it privately and keep the full refresh queued.
            if (allowTimerSounds && !pollId) readDeadlines(true)
            return
        }
        calendarDirty=false
        refreshDue(true)
    }
    function refreshDue(changed=false) {
        // A slow device request must not consume a reminder’s chime window.
        if (!linked || !session || (calendar && busy)) return
        if (visible && calendar && !adding && host.visible && host.active!==false) {
            send({op:"list"},changed)
            return
        }
        // A phone save may already have started this background read
        // alongside an older list or write. Replacing it can lose the
        // only snapshot that saw a short timer before its deadline.
        if (changed && pollId) return
        readDeadlines(changed)
    }
    function readDeadlines(changed=false) {
        retryChangeRead=changed
        lastPollAt=Date.now()
        pollId="household-"+(++serial)
        if (!session.household(pollId,"agenda",{op:"tick"})) failRead()
    }
    function failRead() {
        pollId=""
        const at=latestAlert(lastPollAt)
        if (!failedRead && !(at && retriedDeadline===at)) lastPollAt=0
        failedRead=true
    }
    Timer {
        id:deadline; objectName:"householdDeadline"; interval:22000
        onTriggered:{
            panel.ownerLocation=""
            panel.request=""
            panel.lightReview=null
            if (panel.timerVisit && panel.action==="timer" && panel.timerRequest) {
                // A timeout cannot tell us whether Home started the timer.
                // Refresh the list once. Never repeat the write here.
                panel.send({op:"list"})
                return
            }
            panel.forgetTimer()
            panel.refreshBeforeRetry()
            panel.notice="No reply. Refresh before trying again."
        }
    }
    Connections {
        target:panel.session
        function onCalendarChanged() {
            if (!panel.linked) return
            // A pending background reply predates the save or cancellation.
            panel.pollId=""
            panel.retryChangeRead=false
            panel.failedRead=false
            panel.calendarDirty=true
            Qt.callLater(panel.refreshCalendar)
        }
        function onHouseholdReply(id,result) {
            if (id && panel.chimeRequests[id]!==undefined) {
                const claim=panel.chimeRequests[id]
                delete panel.chimeRequests[id]
                // A clock correction can move a claimed deadline back into
                // the future before the owner's approval arrives.
                const now=Date.now()
                const approved=claim.batch ? result.approvedAt : [claim.deadlines[0].at]
                // The native reply exposes a QVariantList sequence. Check
                // its numeric entries against the surviving deliveries.
                if (result.play===true && panel.linked && panel.allowTimerSounds &&
                    typeof approved?.some==="function" &&
                    claim.deadlines.some(d=>panel.inAlertWindow(now,d.at) &&
                        approved.some(at=>at===d.at)))
                    panel.timerCompleted()
                return
            }
            if (id && id===panel.pollId) {
                panel.pollId=""
                if (!result.error && Number.isInteger(result.count) && result.count>=0) {
                    panel.retryChangeRead=false
                    if (panel.calendar && panel.busy) panel.newerDeadlines=true
                    panel.dueCount=result.count
                    panel.updateTimers(result.timers || [],Date.now(),result.timerAt,result.reminders || [])
                } else panel.failRead()
                return
            }
            if (!id || id!==panel.request) return
            deadline.stop()
            // A later change signal owns its pending read and retry,
            // regardless of whether this earlier command succeeded.
            const changedPoll=panel.calendarDirty && panel.pollId!==""
            if (panel.calendar && !changedPoll) panel.pollId=""
            const op=panel.action
            const snoozed=panel.snoozing
            panel.snoozing=null
            panel.request=""
            panel.ownerLocation=result.error || result.status==="error" ? "" : result.ownerLocation || ""
            if (result.error || result.status==="error") {
                panel.forgetTimer()
                panel.lightReview=null
                panel.notice=result.error || "Unable to update. Refresh and try again."
                if (op==="edit") panel.refreshBeforeRetry()
                return
            }
            if (panel.calendar) {
                // A tick, empty packet or malformed list cannot establish
                // access to Calendar or confirm a timer start.
                if (panel.timerRequest && (!result.items?.filter || !result.due?.filter)) {
                    panel.forgetTimer()
                    panel.notice="Timer unconfirmed. Check Calendar."
                    return
                }
                if (!changedPoll) panel.retryChangeRead=false
                // A tick sent after this request may have armed another
                // device's timer. Keep it through the queued refresh.
                if (!panel.newerDeadlines) {
                    panel.dueCount=result.due.length
                    panel.updateTimers(result.items.filter(i=>i.timerSeconds),Date.now(),0,
                        result.items.filter(i=>i.kind==="reminder" && !i.timerSeconds))
                }
                if (op==="list" && panel.timerRequest && panel.timerVisit)
                    panel.timerChecked=true
                if (op==="timer") {
                    // A replay may match a timer that already finished.
                    panel.notice=panel.timerReplay ? "Timer request confirmed. Check Calendar or Activity."
                        : afterQuit.alerts?.state==="enabled"
                            ? "Timer started. Notifications are on for this quit."
                            : "Timer started. Keep Home open for the alert."
                    panel.forgetTimer()
                }
                // A save receipt belongs only to this request. Storing it in
                // the list would replace identical rows on the next refresh.
                const snapshot={items:result.items,due:result.due,history:result.history}
                if (JSON.stringify(panel.agenda)!==JSON.stringify(snapshot)) {
                    // Replacing the rows destroys their focus item. Keep the TV
                    // remote on a safe control after completing the last task.
                    if (panel.dueOnly && panel.dueItems.length && !result.due.length) {
                        dueFilter.forceActiveFocus(Qt.TabFocusReason)
                        panel.reveal(dueFilter)
                    }
                    panel.agenda=snapshot
                }
                // Follow Home's saved date. Only snoozes keep the old occurrence.
                const movedId=snoozed?.id || (op==="add" ? result.savedId : op==="edit" && panel.editing?.id)
                if (movedId && panel.month) {
                    const saved=result.items.find(i=>i.id===movedId &&
                        (!snoozed || i.occurrence===snoozed.occurrence))
                    if (saved) panel.focusDate(saved.at)
                }
                if (op==="add" || op==="edit") { panel.endSchedule(); panel.notice="Saved to Calendar." }
            } else {
                const priorLamps=panel.lamps
                panel.devices=result
                if (panel.lightReview && !result.connected) {
                    panel.lightReview=null
                    panel.notice="Connect Home Assistant, then ask Gyro again."
                }
                // A normal switch or retry can also reveal a reassigned entity ID.
                panel.selected=panel.selected.filter(id=>panel.lamps.some(l=>l.id===id &&
                    ["on","off"].includes(l.state) && priorLamps.some(old=>old.id===id && old.name===l.name)))
                if (op==="temperature" || op==="setLight") {
                    panel.notice=result.applied===1?"Change verified.":"Change not verified. Check the device."
                }
                if (op==="evening" || op==="retry") panel.notice=result.applied+" verified · "+result.failedIds.length+" to check"
            }
        }
    }
    parent:C.Overlay.overlay
    readonly property real stageWidth:host.workspace?.width ?? parent.width
    x:(stageWidth-width)/2
    y:(parent.height-height)/2
    width:Math.min(stageWidth-24,560*u)
    height:Math.min(parent.height-32*u,(calendar?480:454)*u)
    padding:20*u
    modal:true; focus:true
    onOpened:{ back.forceActiveFocus(Qt.TabFocusReason); scroll.contentY=0 }
    onAboutToHide:{ lightReview=null; forgetTimer() }
    onClosed:{ ownerLocation=""; secret.clear(); panel.snoozing=null; panel.request=""; deadline.stop(); proposal=null; notice=""; devices={}; agenda={}; month=false; dueOnly=false; title.clear(); editing=null; needsRefresh=false; adding=false }
    enter:RouteTransition { entering:true }
    exit:RouteTransition { entering:false }
    background: Rectangle { radius:panel.host.sky.sheetRadius*panel.u; color:panel.host.finishColors.panel }
    component Copy:Text {
        font.family:outfitFamily; font.pixelSize:16*panel.u
        color:panel.host.ink; textFormat:Text.PlainText; wrapMode:Text.Wrap
    }
    component Hint:Copy { color:panel.host.quietInk; font.pixelSize:14*panel.u }
    component Action:C.Button {
        id:button
        property bool resting:true
        horizontalPadding:14*panel.u; verticalPadding:8*panel.u
        background:ControlFrost {
            bright:false; resting:button.resting; chosen:button.checked; mood:panel.host.finishColors
            pressed:button.down; hovered:button.hovered; keyboard:button.visualFocus
        }
        contentItem:Copy { text:button.text; color:button.enabled?button.background.ink:panel.host.quietInk
            horizontalAlignment:Text.AlignHCenter; verticalAlignment:Text.AlignVCenter }
        Keys.onReturnPressed:e=>{ if (!e.isAutoRepeat) click() }
        Keys.onEnterPressed:e=>{ if (!e.isAutoRepeat) click() }
        Keys.onSelectPressed:e=>{ if (!e.isAutoRepeat) click() }
    }
    component Field:C.TextField {
        id:field
        padding:10*panel.u
        font.family:outfitFamily; font.pixelSize:16*panel.u
        color:background.ink; placeholderTextColor:background.secondary
        Accessible.name:placeholderText
        background:ControlFrost { bright:false; resting:true; mood:panel.host.finishColors; keyboard:field.activeFocus }
    }
    component Choice:Action {
        required property var entries
        required property string label
        property int index:0
        text:label+" · "+entries[index]
        onClicked:index=(index+1)%entries.length
    }
    component Strip:Flow { spacing:6*panel.u }
    function stepFocus(down) {
        const focus=host.activeFocusItem
        if (!focus) return
        const next=focus.nextItemInFocusChain(down)
        if (!next) return
        next.forceActiveFocus(Qt.TabFocusReason)
        reveal(next)
    }
    function reveal(next) {
        const y=next.mapToItem(body,0,0).y
        if (next===back) scroll.contentY=0
        else if (y<scroll.contentY) scroll.contentY=Math.max(0,y)
        else if (y+next.height>scroll.contentY+scroll.height) scroll.contentY=y+next.height-scroll.height
    }
    contentItem:Column {
        id:layout; spacing:9*panel.u
        Keys.onDownPressed:panel.stepFocus(true)
        Keys.onUpPressed:panel.stepFocus(false)
        Keys.onBackPressed:panel.leave()
        Keys.onEscapePressed:panel.leave()
        Item {
            id:heading; width:parent.width; height:back.height
            RouteBar {
                id:route; host:panel.host; role:panel.calendar ? "calendar" : "smartHome"
                width:Math.max(0,parent.width-back.width-10); height:parent.height
                visible:!!place && !panel.editing && !panel.lightReview && !panel.adding
                enabled:!panel.busy
                onNavigate:id=>host.revealPlace(id,()=>panel.leave())
            }
            Copy { visible:!route.visible; text:panel.editing?"Edit "+panel.editing.kind:panel.calendar?"Calendar":"Smart Home"; font.pixelSize:panel.host.sky.topicTitle*panel.u; anchors.verticalCenter:parent.verticalCenter }
            Action { id:back; objectName:"householdBack"; anchors.right:parent.right; text:panel.lightReview?"Cancel":panel.editing?(panel.needsRefresh?"Refresh":"Cancel edits"):"Back"; enabled:!panel.editing||!panel.busy; onClicked:panel.leave() }
        }
        Hint { id:message; width:parent.width; visible:!!text; text:panel.busy && panel.action!=="list"?"Checking…":panel.notice }
        Flickable {
            id:scroll; clip:true; width:parent.width
            height:Math.max(1,layout.height-heading.height-layout.spacing-(message.visible?message.height+layout.spacing:0))
            contentWidth:width; contentHeight:body.implicitHeight
            boundsBehavior:Flickable.StopAtBounds
            C.ScrollBar.vertical:C.ScrollBar {}
            Column {
                id:body; width:scroll.width-8*panel.u; spacing:10*panel.u
                Strip {
                    width:parent.width; visible:panel.calendar && !panel.editing
                    Action { id:agendaTab; text:"Agenda"; objectName:"agendaView"; checked:!panel.history&&!panel.month&&!panel.adding; onClicked:panel.showCalendar("agenda") }
                    Action { text:"Month"; objectName:"monthView"; checked:panel.month&&!panel.adding; onClicked:panel.showCalendar("month") }
                    Action { text:"New"; objectName:"newSchedule"; checked:panel.adding; enabled:!panel.busy; onClicked:panel.startSchedule(null) }
                    Action { text:"Activity"; objectName:"activityView"; checked:panel.history; onClicked:panel.showCalendar("activity") }
                }
                Column {
                    width:parent.width; spacing:6*panel.u
                    visible:panel.timerVisit && panel.timerChecked && !!panel.timerRequest && !panel.adding
                    Hint {
                        width:parent.width
                        readonly property int seconds:panel.timerRequest?.seconds || 0
                        readonly property int scale:seconds%3600===0 ? 3600 : seconds%60===0 ? 60 : 1
                        text:"No reply. Check Calendar for the "+(seconds/scale)+"-"+
                            (scale===3600?"hour":scale===60?"minute":"second")+
                            " timer. If it wasn’t saved, retrying starts it now."
                    }
                    Strip {
                        width:parent.width
                        Action { objectName:"retryTimer"; text:"Retry timer"; enabled:visible && !panel.busy; onClicked:panel.retryTimer() }
                        Action {
                            objectName:"clearTimerRetry"; text:"Clear retry"; enabled:visible && !panel.busy
                            onClicked:{ back.forceActiveFocus(Qt.TabFocusReason); panel.forgetTimer() }
                        }
                    }
                }
                Column {
                    property var alerts:typeof homeQuitAlerts!=="undefined" ? homeQuitAlerts : null
                    id:afterQuit
                    objectName:"afterQuit"
                    visible:!!alerts && panel.calendar && !panel.adding && !panel.month && !panel.history
                    width:parent.width
                    spacing:4
                    Action {
                        objectName:"afterQuitAlerts"
                        checked:afterQuit.alerts?.state==="enabled"
                        text:checked?"Notify after quit · On":"Notify after quit"
                        enabled:afterQuit.alerts?.state!=="requesting"
                        onClicked:afterQuit.alerts.toggle()
                    }
                    Hint {
                        width:parent.width
                        wrapMode:Text.WordWrap
                        readonly property bool fedora:Qt.platform.os==="linux"
                        readonly property bool windows:Qt.platform.os==="windows"
                        text:afterQuit.alerts?.state==="denied"
                            ? (fedora ? "Desktop notifications or the session timer service are unavailable. Keep Home open."
                                : windows ? "The Windows notification area is unavailable. Keep Home open."
                                : "Allow notifications for Home in macOS System Settings, then try again.")
                            : "For this quit only, show the next 32 alerts, including repeats. Titles stay private. "+
                                (windows ? "A tray icon stays open until you return. Click it to stop reminders. "
                                    : fedora ? "Stay signed in to your desktop. " : "")+
                                (panel.allowTimerSounds?"Sound is on.":"Alerts will be silent.")
                    }
                }
                Column {
                    id:monthView
                    visible:panel.month && panel.calendar && !panel.adding
                    width:parent.width; spacing:5*panel.u
                    Row {
                        width:parent.width; spacing:4*panel.u
                        Action {
                            id:previous; text:"‹"; objectName:"previousMonth"
                            Accessible.name:"Previous month"; onClicked:panel.moveMonth(-1)
                            KeyNavigation.right:today
                        }
                        Copy {
                            text:panel.selectedDate.toLocaleDateString(Qt.locale(),"MMMM yyyy")
                            width:parent.width-previous.width-today.width-following.width-3*parent.spacing
                            anchors.verticalCenter:parent.verticalCenter
                            horizontalAlignment:Text.AlignHCenter
                        }
                        Action {
                            id:today; text:"Today"; objectName:"calendarToday"
                            onClicked:panel.selectDate(new Date())
                            KeyNavigation.right:following
                            KeyNavigation.down:cells.itemAt(panel.selectedDate.getDate()-1+panel.offset)
                        }
                        Action {
                            id:following; text:"›"; objectName:"nextMonth"
                            Accessible.name:"Next month"; onClicked:panel.moveMonth(1)
                            KeyNavigation.down:cells.itemAt(panel.selectedDate.getDate()-1+panel.offset)
                        }
                    }
                    Grid {
                        id:dates; width:parent.width; columns:7; spacing:2*panel.u
                        readonly property real cellWidth:Math.floor((width-6*spacing)/7)
                        Repeater {
                            model:monthView.visible ? 7 : 0
                            Hint {
                                required property int index
                                width:dates.cellWidth; horizontalAlignment:Text.AlignHCenter
                                text:Qt.locale().standaloneDayName((panel.firstWeekday+index)%7,Locale.ShortFormat)
                            }
                        }
                        Repeater {
                            id:cells
                            model:monthView.visible ? panel.offset+panel.daysInMonth : 0
                            Action {
                                id:cell
                                required property int index
                                readonly property int day:index-panel.offset+1
                                readonly property int count:panel.byDay[day]?.length || 0
                                objectName:"calendarDay_"+day
                                resting:false
                                width:dates.cellWidth; height:32*panel.u
                                horizontalPadding:0; verticalPadding:2*panel.u
                                enabled:day>0
                                opacity:enabled ? 1 : 0
                                checked:day===panel.selectedDate.getDate()
                                focusPolicy:checked || activeFocus ? Qt.StrongFocus : Qt.ClickFocus
                                text:enabled ? day+(count?" •":"") : ""
                                Accessible.name:enabled ? new Date(panel.year,panel.monthIndex,day).toLocaleDateString(Qt.locale(),Locale.LongFormat)+", "+count+" scheduled" : ""
                                onClicked:panel.selectDate(new Date(panel.year,panel.monthIndex,day,12))
                                onActiveFocusChanged:if (activeFocus) panel.reveal(cell)
                                Keys.onPressed:event=>{
                                    const step=event.key===Qt.Key_Right ? 1 : event.key===Qt.Key_Left ? -1 :
                                        event.key===Qt.Key_Down ? 7 : event.key===Qt.Key_Up ? -7 : 0
                                    if (!step) return
                                    event.accepted=true
                                    if (day+step<1) today.forceActiveFocus(Qt.TabFocusReason)
                                    else if (day+step>panel.daysInMonth) panel.stepFocus(true)
                                    else {
                                        panel.selectDate(new Date(panel.year,panel.monthIndex,day+step,12))
                                        cells.itemAt(index+step).forceActiveFocus(Qt.TabFocusReason)
                                    }
                                }
                            }
                        }
                    }
                    Hint {
                        width:parent.width
                        text:panel.selectedDate.toLocaleDateString(Qt.locale(),"dddd, MMMM d")+" · Next occurrences only"
                    }
                }
                Column {
                    width:parent.width; spacing:8*panel.u; visible:panel.calendar && panel.adding
                    enabled:!panel.busy && !panel.needsRefresh
                    Field { id:title; objectName:"scheduleTitle"; width:parent.width; placeholderText:"Title"; maximumLength:160 }
                    Hint { text:"Local date and time · YYYY-MM-DD HH:MM" }
                    Field { id:when; width:parent.width; objectName:"scheduleTime"; placeholderText:"When" }
                    Strip {
                        width:parent.width
                        Choice { id:kind; objectName:"scheduleKind"; visible:!panel.editing; label:"Type"; entries:["Reminder","Task","Event"] }
                        Choice { id:repeat; objectName:"scheduleRepeat"; label:"Repeat"; entries:["Once","Daily","Weekly"] }
                        Choice { id:days; objectName:"scheduleDays"; label:"Days"; entries:["All","Weekdays","Weekends"] }
                        Choice { id:miss; objectName:"scheduleMissed"; label:"If missed"; entries:["Show latest","Skip after 1 min"] }
                    }
                    Hint {
                        width:parent.width
                        text:!panel.editing?"Home shows a reminder in the app. Change a choice by selecting it.":
                            "Changes apply to this and future occurrences."+
                            (panel.editing.at!==panel.editing.occurrence && !panel.editing.due?" Changing the time replaces this snooze.":"")
                    }
                    Action {
                        text:panel.editing?"Save changes":"Save"; objectName:"saveSchedule"
                        onClicked:panel.saveSchedule()
                    }
                }
                Action {
                    id:dueFilter
                    objectName:"dueFilter"
                    visible:panel.calendar && !panel.history && !panel.month && !panel.adding &&
                        (panel.dueOnly || panel.dueItems.length>0)
                    text:panel.dueOnly ? "Show all" : "Show due ("+panel.dueItems.length+")"
                    onClicked:{
                        panel.dueOnly=!panel.dueOnly
                        if (!visible) {
                            agendaTab.forceActiveFocus(Qt.TabFocusReason)
                            panel.reveal(agendaTab)
                        }
                    }
                }
                Action {
                    objectName:"skippedFilter"
                    visible:panel.calendar && panel.history && (panel.skippedOnly || panel.skipped.length>0)
                    text:panel.skippedOnly ? "Show all activity" : "Show skipped ("+panel.skipped.length+")"
                    onClicked:panel.skippedOnly=!panel.skippedOnly
                }
                Hint {
                    width:parent.width; visible:panel.calendar && panel.history && panel.skippedOnly
                    text:"Home skipped these occurrences because they were more than a minute late. Only recent activity is kept."
                }
                Hint {
                    objectName:"agendaEmpty"
                    visible:panel.calendar && !panel.adding && !items.count
                    text:panel.history ? (panel.skippedOnly?"No recent skipped items.":"No activity yet.") :
                        panel.month ? "Nothing scheduled for this day." :
                        panel.dueOnly ? "Nothing due right now." : "No upcoming items."
                }
                Repeater {
                    id:items
                    objectName:"agendaRows"
                    model:!panel.calendar || panel.adding ? [] : (panel.history?(panel.skippedOnly?panel.skipped:panel.agenda.history):panel.month?panel.byDay[panel.selectedDate.getDate()]:panel.dueOnly?panel.dueItems:panel.agenda.items)||[]
                    delegate: Column {
                        id:row
                        required property var modelData
                        width:body.width; spacing:5*panel.u
                        // A reschedule leaves the old due or snoozed row in Activity.
                        // Link the current schedule without calling it that delivery.
                        readonly property var historyLink: {
                            const item=panel.deliveryById[modelData.id]
                            if (!item || !Number.isFinite(item.occurrence) || !Number.isFinite(modelData.occurrence)) return null
                            switch (modelData.state) {
                            case "completed": case "dismissed": case "skipped":
                                return item.occurrence>modelData.occurrence ? {item,label:"Next"} : null
                            case "due": case "snoozed":
                                if (item.occurrence===modelData.occurrence) return {item,label:"Delivery"}
                                return item.occurrence>modelData.occurrence ? {item,label:"Current schedule"} : null
                            default: return null
                            }
                        }
                        readonly property var delivery: historyLink?.item
                        readonly property string destination: delivery ?
                            delivery.title+" · "+Qt.formatDateTime(new Date(delivery.at),"ddd d MMM yyyy, h:mm AP") : ""
                        Copy { width:parent.width; text:row.modelData.title }
                        Hint { width:parent.width; text:row.modelData.timerSeconds ?
                            panel.countdown(row.modelData.at)+" · "+Qt.formatDateTime(new Date(row.modelData.at),"ddd d MMM yyyy, h:mm AP") :
                            row.modelData.kind+" · "+Qt.formatDateTime(new Date(row.modelData.at),"ddd d MMM yyyy, h:mm AP")+" · "+
                            (panel.history?row.modelData.state:row.modelData.due?"Due":row.modelData.repeat==="none"?"Once":row.modelData.repeat) }
                        Hint {
                            objectName:"original_"+row.modelData.id
                            width:parent.width
                            visible:!panel.history && Number.isFinite(row.modelData.occurrence) && row.modelData.at!==row.modelData.occurrence
                            text:visible ? "Originally scheduled for "+Qt.formatDateTime(new Date(row.modelData.occurrence),"ddd d MMM yyyy, h:mm AP") : ""
                        }
                        Hint {
                            width:parent.width; visible:panel.history && Number.isFinite(row.modelData.occurrence)
                            text:visible ? "Scheduled for "+Qt.formatDateTime(new Date(row.modelData.occurrence),"ddd d MMM yyyy, h:mm AP") : ""
                        }
                        Hint {
                            width:parent.width
                            objectName:"destination_"+row.modelData.id
                            visible:!!row.delivery && (row.delivery.occurrence!==row.modelData.occurrence ||
                                row.delivery.at!==row.modelData.occurrence ||
                                row.delivery.title!==row.modelData.title)
                            text:row.historyLink ? row.historyLink.label+" · "+row.destination : ""
                        }
                        Action {
                            objectName:"viewNext_"+row.modelData.id
                            text:"View in Month"; visible:!!row.delivery
                            Accessible.name:text+" "+row.destination
                            onClicked:if (row.delivery) panel.openOccurrence(row.delivery.at)
                        }
                        Strip {
                            width:parent.width; visible:!panel.history
                            Action { text:"Edit"; objectName:"editSchedule_"+row.modelData.id
                                visible:row.modelData.revision!==undefined && !row.modelData.timerSeconds
                                enabled:!panel.busy
                                onClicked:panel.startSchedule(row.modelData) }
                            Action { objectName:"finish_"+row.modelData.id; text:row.modelData.kind==="task"?"Complete":"Dismiss"
                                visible:row.modelData.due || row.modelData.kind==="task"
                                onClicked:panel.handle(row.modelData,row.modelData.kind==="task"?"complete":"dismiss") }
                            Action { objectName:"snooze_"+row.modelData.id; text:"Snooze 10 min"; visible:!!row.modelData.due; onClicked:panel.handle(row.modelData,"snooze") }
                            Action { text:row.modelData.repeat==="none"?"Cancel":"Cancel series"; onClicked:panel.handle(row.modelData,"cancel") }
                        }
                    }
                }
                Column {
                    visible:!panel.calendar && !panel.devices.connected && !panel.busy
                    width:parent.width; spacing:10*panel.u
                    Copy { text:"Connect Home Assistant" }
                    Hint { width:parent.width; text:"Use a trusted local network. HTTP sends the token unencrypted. Home keeps it in memory until you disconnect or quit." }
                    Field { id:endpoint; objectName:"assistantAddress"; width:parent.width; placeholderText:"Local address including https://"; maximumLength:128 }
                    Field { id:secret; objectName:"assistantToken"; width:parent.width; placeholderText:"Home Assistant access token"
                        echoMode:TextInput.Password; maximumLength:4096; inputMethodHints:Qt.ImhSensitiveData|Qt.ImhNoPredictiveText }
                    Action { text:"Check lights and thermostats"; objectName:"inspectDevices"; enabled:!panel.busy; onClicked:{
                        panel.send({op:"inspect",endpoint:endpoint.text.trim(),token:secret.text.trim()})
                        secret.clear()
                    } }
                }
                Column {
                    width:parent.width; spacing:8*panel.u
                    visible:!!panel.lightReview && !!panel.devices.connected
                    Copy {
                        width:parent.width
                        text:panel.reviewedLamp ? "Gyro · "+panel.reviewedLamp.name :
                            "I couldn’t identify one available light. Check the name in Smart Home."
                    }
                    Hint {
                        width:parent.width; visible:!!panel.reviewedLamp
                        text:panel.reviewedLamp ? panel.reviewedLamp.id+" · Last seen "+panel.reviewedLamp.state : ""
                    }
                    Action {
                        objectName:"confirmLight"
                        width:parent.width
                        visible:!!panel.reviewedLamp
                        enabled:visible && panel.opened && panel.linked && !panel.busy
                        text:panel.reviewedLamp ? (panel.lightReview.on?"Turn on ":"Turn off ")+panel.reviewedLamp.name : ""
                        onClicked:panel.confirmLight()
                    }
                }
                Strip {
                    visible:!panel.calendar && !!panel.devices.connected; width:parent.width
                    Action { text:"Refresh"; objectName:"refreshDevices"; onClicked:panel.send({op:"refresh"}) }
                    Action { text:"Disconnect"; objectName:"disconnectDevices"; onClicked:panel.send({op:"disconnect"}) }
                }
                Hint {
                    width:parent.width; visible:!panel.calendar && !!panel.proposal
                    text:panel.proposal ? "Gyro · "+(panel.proposal.name||"Choose a thermostat")+" · "+panel.proposal.target+
                        (panel.proposal.unit||" degrees")+" requested. Check the target and unit before selecting Set." : ""
                }
                Hint { visible:!panel.calendar && !panel.lightReview && !!panel.devices.connected && !panel.thermostats.length; text:"No thermostats found." }
                Repeater {
                    model:panel.lightReview ? [] : panel.thermostats
                    delegate:Column {
                        id:zone
                        required property var modelData
                        property var target:panel.proposed(modelData)
                        readonly property string unit:modelData.unit
                        readonly property var choices:GyroRequests.thermostatTargets(modelData,target,!!panel.proposal)
                        readonly property bool editable:choices.valid || choices.lower!==null || choices.higher!==null
                        width:body.width; spacing:6*panel.u
                        Copy { text:zone.modelData.name; width:parent.width }
                        Hint { width:parent.width; text:zone.modelData.id+" · "+zone.modelData.state+(zone.modelData.failed?" · Check thermostat":"") }
                        Copy { width:parent.width; text:"Now "+(zone.modelData.current??"—")+zone.unit+"   ·   Target "+(zone.modelData.target??"—")+zone.unit }
                        Hint {
                            visible:!zone.choices.valid; width:parent.width
                            text:!zone.modelData.adjustable?"Read only · requires a single heat or cool target.":
                                zone.editable?"The reported target is between steps. Adjust it before selecting Set.":
                                "Check the thermostat name, range and unit."
                        }
                        Strip {
                            visible:zone.editable; width:parent.width
                            Action {
                                objectName:"lower_"+zone.modelData.id; text:"−"; Accessible.name:"Lower target"
                                enabled:panel.linked && !panel.busy && zone.choices.lower!==null
                                onClicked:zone.target=zone.choices.lower
                            }
                            Action {
                                objectName:"raise_"+zone.modelData.id; text:"+"; Accessible.name:"Raise target"
                                enabled:panel.linked && !panel.busy && zone.choices.higher!==null
                                onClicked:zone.target=zone.choices.higher
                            }
                            Action {
                                objectName:"setTemperature_"+zone.modelData.id
                                text:zone.choices.valid?"Set "+zone.target+zone.unit:"Set"
                                enabled:panel.linked && !panel.busy && zone.choices.valid
                                onClicked:panel.send({op:"temperature",id:zone.modelData.id,target:zone.target})
                            }
                        }
                    }
                }
                Column {
                    visible:!panel.calendar && !panel.lightReview && !!panel.devices.connected
                    width:parent.width; spacing:6*panel.u
                    Copy { text:"Lights" }
                    Hint { width:parent.width; text:panel.lamps.length?
                        "Turn a light on or off, or select up to 16 for Evening. Compatible lights use 35% brightness and warm white.":"No lights found." }
                    Strip {
                        width:parent.width; visible:!!panel.lamps.length
                        Action { objectName:"runEvening"; text:"Run Evening ("+panel.selected.length+")"; enabled:panel.selected.length>0 && !panel.busy
                            onClicked:panel.send({op:"evening",ids:panel.selected}) }
                        Action { objectName:"retryLights"; text:"Retry failed lights"; visible:!!panel.devices.failedIds?.length; enabled:!panel.busy; onClicked:panel.send({op:"retry"}) }
                    }
                }
                Repeater {
                    model:panel.lightReview ? [] : panel.lamps
                    delegate:Column {
                        id:lamp
                        required property var modelData
                        width:body.width; spacing:6*panel.u
                        readonly property bool chosen:panel.selected.includes(modelData.id)
                        Copy { width:parent.width; text:lamp.modelData.name+" · "+lamp.modelData.state+(lamp.modelData.failed?" · Check light":"") }
                        Hint { width:parent.width; text:lamp.modelData.id }
                        Strip {
                            width:parent.width
                            Action {
                                objectName:"switch_"+lamp.modelData.id
                                text:lamp.modelData.state==="on"?"Turn off":"Turn on"
                                enabled:!panel.busy && ["on","off"].includes(lamp.modelData.state)
                                onClicked:panel.send({op:"setLight",id:lamp.modelData.id,on:lamp.modelData.state!=="on"})
                            }
                            Action {
                                objectName:"evening_"+lamp.modelData.id
                                text:lamp.chosen?"Remove from Evening":"Add to Evening"; checked:lamp.chosen
                                enabled:!panel.busy && ["on","off"].includes(lamp.modelData.state) && (lamp.chosen || panel.selected.length<16)
                                onClicked:panel.selected=lamp.chosen ? panel.selected.filter(id=>id!==lamp.modelData.id):panel.selected.concat([lamp.modelData.id])
                            }
                        }
                    }
                }
            }
        }
    }
}
