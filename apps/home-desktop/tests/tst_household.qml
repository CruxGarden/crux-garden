import QtQuick
import QtTest
import "Palettes.js" as Palette

Item {
    id:root
    width:960; height:540
    property bool systemStill:true
    property bool television:false
    readonly property var activeFocusItem:Window.window?.activeFocusItem
    property bool linked:true
    property bool active:true
    property bool muted:false
    property bool silent:false
    property bool holdLights:false
    property var devices:null
    property bool holdChime:false
    property string chimeRequest:""
    property int claims:0
    property var claimed:[]
    property bool holdList:false
    property bool holdTimer:false
    property bool holdCancel:false
    property bool holdPoll:false
    property bool refusePoll:false
    property int polls:0
    property string outfitFamily:"Helvetica"
    property var finishColors:Palette.surfaces(Palette.solar(0),0,0,0)
    property var sky:Palette.daylight
    property color ink:finishColors.nightSelectedInk
    property color quietInk:finishColors.nightAccent
    property var changes:[]
    property var schedules:[]
    property var activity:[]
    property string editError:""
    signal calendarChanged()
    signal householdReply(string serial,var result)
    function approveAll() {
        return claimed.length>1 ? {play:true,approvedAt:[...new Set(claimed.map(d=>d.at))]} : {play:true}
    }
    function household(serial,area,data) {
        if (area==="lights" && holdLights) return true
        if (data.op==="chime") {
            ++claims
            claimed=data.deadlines
            chimeRequest=serial
            if (!holdChime) householdReply(serial,approveAll())
            return true
        }
        if (!["tick","status","list"].includes(data.op)) changes.push(data)
        const due=schedules.filter(item=>item.due)
        if (area==="lights" && devices) {
            Qt.callLater(()=>householdReply(serial,devices))
            return true
        }
        if (data.op==="list" && holdList) return true
        if (data.op==="timer" && holdTimer) return true
        if (data.op==="cancel" && holdCancel) return true
        if (data.op==="tick") {
            ++polls
            if (refusePoll) return false
            if (holdPoll) return true
            const timers=schedules.filter(item=>item.timerSeconds)
            const reminders=schedules.filter(item=>item.kind==="reminder" && !item.timerSeconds)
            Qt.callLater(()=>householdReply(serial,{count:due.length,timers,reminders,timerAt:timers[0]?.at}))
            return true
        }
        Qt.callLater(()=>householdReply(serial,area==="lights" ? {
            connected:true,applied:1,failedIds:[],lights:[{id:"light.a",name:"Lamp",state:"off"}],
            thermostats:["Den","Hall"].map(name=>({name,id:"climate."+name,state:"heat",current:65,
                target:68,min:55,max:85,unit:"°F",step:1,adjustable:true}))
        }:["edit","add"].includes(data.op) && editError ? {error:editError}:{items:schedules,due,history:activity,
            savedId:data.op==="add" ? schedules[0]?.id : undefined}))
        return true
    }
    Household { id:panel; host:root; session:root; allowTimerSounds:!root.muted && !root.silent }
    QtObject {
        id:alerts
        property string state:"off"
        property double armedAt:0
        function calendarReady() { armedAt=panel.nextDeadline }
        function toggle() { state=state==="enabled"?"off":"enabled" }
    }
    SignalSpy { id:bell; target:panel; signalName:"timerCompleted" }
    TestCase {
        name:"Household";when:windowShown
        function ready(){ tryCompare(panel,"opened",true); tryCompare(panel,"busy",false) }
        function cleanup(){
            panel.close();tryCompare(panel,"visible",false)
            root.changes=[];root.schedules=[];root.activity=[];root.editError="";root.television=false
            panel.updateTimers([],Date.now())
            root.visible=true;root.linked=true;root.holdList=false;root.holdCancel=false;root.holdPoll=false;root.refusePoll=false;root.polls=0
            root.active=true;root.holdTimer=false
            root.devices=null;root.holdLights=false;root.holdChime=false;root.chimeRequest=""
            root.muted=false;root.silent=false;root.claims=0;root.claimed=[];bell.clear()
        }
        function timer(id,at,due=false) { return {id,at,due,timerSeconds:30,title:"Tea",kind:"reminder",repeat:"none"} }
        function test_firstCalendarReadAfterRetry() {
            const row=control("afterQuit")
            row.alerts=alerts
            alerts.armedAt=-1
            try {
                root.holdPoll=true
                panel.refreshDue()
                const stale=panel.pollId
                root.linked=false
                root.linked=true
                root.householdReply(stale,{count:0})
                compare(alerts.armedAt,-1)
                panel.send({op:"list"})
                const priorList=panel.request
                verify(priorList!=="")
                root.linked=false
                root.linked=true
                root.householdReply(priorList,{items:[],due:[]})
                compare(alerts.armedAt,-1)
                panel.calendarPulse()
                root.householdReply(panel.pollId,{error:"Unavailable"})
                compare(alerts.armedAt,-1)
                panel.calendarPulse()
                verify(panel.pollId!=="")
                const now=Date.now()
                const at=now+250
                // A reminder already due at the first read belongs to macOS.
                root.householdReply(panel.pollId,{count:1,timers:[timer("past",now-100,true),timer("future",at)]})
                compare(alerts.armedAt,at)
                compare(bell.count,0)
                // Approval checks wall time independently of the snapshot.
                tryVerify(()=>Date.now()>=at)
                panel.updateTimers([timer("future",at,true)],at)
                panel.updateTimers([timer("future",at,true)],at+1)
                compare(bell.count,1)
            } finally { row.alerts=null }
        }
        function test_optInAfterQuit() {
            root.muted=true
            panel.present("calendar")
            ready()
            const row=control("afterQuit")
            const button=control("afterQuitAlerts")
            verify(!row.visible)
            row.alerts=alerts
            try {
                verify(row.visible && button.enabled && !button.checked)
                button.click()
                verify(button.checked)
                panel.showCalendar("month")
                verify(!row.visible)
                panel.showCalendar("agenda")
                verify(button.checked)
                button.click()
                verify(!button.checked)
            } finally { row.alerts=null }
        }
        function test_repeatedMonthHour() {
            // Los Angeles has two 01:30s. Saving the suggested time must
            // keep each one, regardless of which offset Qt normally picks.
            if (new Date(Date.UTC(2024,10,3,8,30)).getTimezoneOffset()!==420 ||
                new Date(Date.UTC(2024,10,3,9,30)).getTimezoneOffset()!==480)
                skip("Run in America/Los_Angeles to exercise the repeated hour")
            panel.present("calendar")
            ready()
            control("monthView").click()
            ready()
            for (const hour of [7,8]) {
                const start=Date.UTC(2024,10,3,hour,30,45)
                panel.selectDate(new Date(start))
                panel.startSchedule(null,start)
                compare(control("scheduleTime").text,"2024-11-03 01:30")
                control("scheduleTitle").text="Hour "+hour
                panel.saveSchedule(start)
                ready()
            }
            const saved=root.changes.map(item=>new Date(item.at).toISOString())
            compare(saved,["2024-11-03T08:30:00.000Z","2024-11-03T09:30:00.000Z"])
            console.log("HOUSEHOLD_UI "+JSON.stringify({"repeated-hour":saved}))
        }
        function test_lateMonthDraft() {
            panel.present("calendar")
            ready()
            control("monthView").click()
            ready()
            const today=new Date(2024,2,10,23,55)
            panel.selectDate(today)
            panel.startSchedule(null,today.getTime())
            const when=control("scheduleTime")
            compare(when.text,"2024-03-10 23:59")
            control("scheduleTitle").text="Lantern"
            when.text="2020-01-01 09:00"
            control("saveSchedule").click()
            compare(panel.notice,"Choose a future time.")
            verify(panel.adding)
            compare(control("scheduleTitle").text,"Lantern")
            compare(root.changes.length,0)
            when.text="2024-03-10 23:59"
            root.editError="Lost save"
            panel.saveSchedule(today.getTime())
            ready()
            compare(root.changes.length,1)
            const after=today.getTime()+5*60000
            control("scheduleTitle").text="Another"
            panel.saveSchedule(after)
            compare(panel.notice,"Choose a future time.")
            compare(root.changes.length,1)
            control("scheduleTitle").text="Lantern"
            root.editError=""
            panel.saveSchedule(after)
            ready()
            compare(root.changes.length,2)
            compare(root.changes[1],root.changes[0])
        }
        function test_localDays() {
            // The Parity runner sets Pacific time. Local midnights are 23 hours apart.
            const start=new Date(2024,2,10).getTime()
            const end=new Date(2024,2,11).getTime()
            root.schedules=[start-1,start,end-1,end].map((at,i)=>timer("t"+i,at,true))
            panel.present("calendar")
            ready()
            control("monthView").click()
            ready()
            panel.selectDate(new Date(2024,2,10,12))
            const counts=[9,10,11].map(day=>control("calendarDay_"+day).count)
            compare(counts,[1,2,1])
            console.log("HOUSEHOLD_UI "+JSON.stringify({"local-days":counts,"day-hours":(end-start)/3600000}))
        }
        function test_agendaPalette_data() {
            return [{tag:"desktop",tv:false},{tag:"TV",tv:true}]
        }
        function test_agendaPalette(data) {
            root.television=data.tv
            root.schedules=[timer("tea",Date.now()-5000,true)]
            panel.present("calendar")
            ready()
            const tab=control("agendaView")
            const filter=control("dueFilter")
            filter.forceActiveFocus(Qt.TabFocusReason)
            verify(filter.visible && filter.visualFocus && tab.checked)
            const count=checkPalette((colors,checkColor)=>{
                checkColor(tab.background.color,colors.nightSelection)
                checkColor(tab.contentItem.color,colors.nightSelectedInk)
                checkColor(filter.background.color,colors.controlActive)
                checkColor(filter.contentItem.color,colors.controlActiveInk)
            })
            if (!data.tv) console.log("HOUSEHOLD_UI "+JSON.stringify({"agenda-colors":count}))
        }
        function test_smartHomePalette_data() { return test_agendaPalette_data() }
        function test_smartHomePalette(data) {
            root.television=data.tv
            root.devices={connected:false,lights:[],thermostats:[]}
            panel.present("smartHome")
            ready()
            const address=control("assistantAddress")
            const token=control("assistantToken")
            const inspect=control("inspectDevices")
            verify(address.visible && token.visible && inspect.visible)
            const count=checkPalette((colors,checkColor)=>{
                for (const field of [address,token]) {
                    field.forceActiveFocus(Qt.TabFocusReason)
                    verify(field.activeFocus)
                    checkColor(field.background.color,colors.controlActive)
                    checkColor(field.color,colors.controlActiveInk)
                    checkColor(field.placeholderTextColor,colors.controlActiveInk)
                }
                checkColor(inspect.background.color,colors.controlNightRest)
                inspect.forceActiveFocus(Qt.TabFocusReason)
                checkColor(inspect.background.color,colors.controlActive)
                checkColor(inspect.contentItem.color,colors.controlActiveInk)
                checkColor(address.color,colors.nightSelectedInk)
                checkColor(address.placeholderTextColor,colors.nightAccent)
            })
            compare(root.changes.length,0)
            if (!data.tv) console.log("HOUSEHOLD_UI "+JSON.stringify({"smart-home-colors":count}))
        }
        function checkPalette(checkControls) {
            const original=root.finishColors
            let checked=0
            // Compare the same eight-bit sRGB channels exported to the clients.
            const checkColor=(actual,expected)=>compare(String(actual),String(expected))
            try {
                for (const hour of Palette.lightHours.slice(1)) {
                    for (const sky of [[0,0,0],[1,0,0],[0,1,0],[0,0,1]]) {
                        const colors=Palette.surfaces(Palette.solar(hour),...sky)
                        root.finishColors=colors
                        checkColor(panel.background.color,colors.panel)
                        checkControls(colors,checkColor)
                        ++checked
                    }
                }
            } finally { root.finishColors=original }
            compare(checked,20)
            return checked
        }
        function test_dueFilter() {
            const now=Date.now()
            function entry(title,kind,minutes,due) {
                const at=now+minutes*60000
                return {title,id:title,kind,at,occurrence:at,revision:1,due,repeat:"none"}
            }
            const later=entry("Later seed","event",90,false)
            root.schedules=[entry("Due fern","reminder",-30,true),entry("Due moss","task",-10,true),later]
            root.television=true
            panel.present("calendar")
            ready()
            const rows=control("agendaRows")
            const filter=control("dueFilter")
            compare(filter.text,"Show due (2)")
            filter.forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Select)
            tryCompare(rows,"count",2)
            compare(filter.text,"Show all")
            const titles=()=>Array.from({length:rows.count},(_,i)=>rows.itemAt(i).modelData.title)
            const filtered=titles()
            keyClick(Qt.Key_Return)
            tryCompare(rows,"count",3)
            const result=[filtered.filter(t=>["Due fern","Due moss"].includes(t)).length,
                filtered.filter(t=>t===later.title).length,titles().filter(t=>t===later.title).length]
            compare(result,[2,0,1])
            console.log("HOUSEHOLD_UI "+JSON.stringify({"due-filter":result}))
            keyClick(Qt.Key_Return)
            keyClick(Qt.Key_Down)
            tryCompare(control("editSchedule_Due fern"),"activeFocus",true)
            root.schedules=[later]
            root.calendarChanged()
            tryCompare(rows,"count",0)
            tryCompare(filter,"activeFocus",true)
            compare(control("agendaEmpty").text,"Nothing due right now.")
            keyClick(Qt.Key_Return)
            tryCompare(rows,"count",1)
            verify(!filter.visible)
            tryCompare(control("agendaView"),"activeFocus",true)
            compare(root.changes,[])
            compare(bell.count,0)
        }
        function test_silentDateRefresh() {
            const event={title:"Walk",id:"walk",kind:"event",at:Date.now()-500,due:false,repeat:"none"}
            root.schedules=[event]
            panel.present("calendar")
            ready()
            panel.lastPollAt=event.at-1000
            compare(panel.nextDeadline,0)
            compare(panel.nextSilentAt,event.at)
            compare(control("dueFilter").visible,false)
            root.schedules=[Object.assign({},event,{due:true})]
            panel.calendarPulse()
            tryCompare(control("dueFilter"),"visible",true)
            compare(panel.nextSilentAt,0)
            compare(panel.nextDeadline,0)
            compare(root.changes,[])
            compare(bell.count,0)
        }
        function test_activityToMonth() {
            const stamp=(d)=>new Date(2032,2,d,21).getTime()
            const past=(id,state)=>({id,state,kind:"event",at:stamp(6),occurrence:stamp(5),title:"Weekend walk"})
            root.activity=[past("walk","skipped"),past("retired","skipped"),past("done","completed")]
            const event=(id,title,d)=>({id,title,kind:"event",occurrence:stamp(d),at:stamp(d+1),
                due:false,revision:1,repeat:"weekly",condition:"always",missed:"skip"})
            root.schedules=[event("walk","Forest walk",12),event("other","Weekend walk",8)]
            root.television=true
            panel.present("calendar")
            ready()
            panel.showCalendar("activity")
            ready()
            const rows=control("agendaRows")
            tryCompare(rows,"count",3)
            const filter=control("skippedFilter")
            verify(filter && filter.visible)
            filter.forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Return)
            tryCompare(rows,"count",2)
            const skipped=rows.count
            let links=0
            for (let i=0;i<rows.count;i++) if (rows.itemAt(i).delivery) ++links
            keyClick(Qt.Key_Down)
            tryCompare(control("viewNext_walk"),"activeFocus",true)
            keyClick(Qt.Key_Return)
            ready()
            tryCompare(rows,"count",1)
            compare(rows.itemAt(0).modelData.title,"Forest walk")
            tryCompare(control("calendarDay_13"),"activeFocus",true)
            compare(root.changes,[])
            const result=[skipped,links,rows.count]
            compare(result,[2,1,1])
            console.log("HOUSEHOLD_UI "+JSON.stringify({"skipped-month":result}))
        }
        function test_activityDelivery_data() {
            return [
                {tag:"snooze across midnight",state:"snoozed",offset:0},
                {tag:"due again after snooze",state:"due",offset:0},
                {tag:"rescheduled after snooze",state:"snoozed",offset:1},
                {tag:"rescheduled after due",state:"due",offset:1},
                {tag:"completed task",state:"completed",offset:1},
                {tag:"dismissed reminder",state:"dismissed",offset:7}
            ]
        }
        function test_activityDelivery(data) {
            const at=new Date(2032,2,1,0,6).getTime()
            const occurrence=at-600000
            const prior=new Date(2032,1,29-data.offset,23,56).getTime()
            const kind=data.state==="completed"?"task":"reminder"
            const event={id:"fern",kind,state:data.state,title:"Old title",at:prior,occurrence:prior}
            const active={id:"fern",kind,title:"New title",at,occurrence,revision:2,
                          due:data.state==="due",repeat:"daily",condition:"always",missed:"latest"}
            root.activity=[event,Object.assign({},event,{id:"gone"})]
            root.schedules=[active,Object.assign({},active,{id:"other",title:"Old title",at:prior})]
            root.television=true
            panel.present("calendar")
            ready()
            panel.showCalendar("activity")
            ready()
            const link=control("viewNext_fern")
            verify(link.visible)
            verify(link.Accessible.name.indexOf("New title")>=0)
            const caption=control("destination_fern")
            verify(caption.visible)
            const label=data.offset===0?"Delivery":["due","snoozed"].includes(data.state)?"Current schedule":"Next"
            verify(caption.text.startsWith(label+" · New title · "))
            verify(!control("viewNext_gone").visible)
            link.forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Return)
            ready()
            const rows=control("agendaRows")
            tryCompare(rows,"count",1)
            compare(rows.itemAt(0).modelData.id,"fern")
            tryCompare(control("calendarDay_1"),"activeFocus",true)
            panel.showCalendar("activity")
            ready()
            verify(control("viewNext_fern").visible)
            root.linked=false
            tryCompare(control("viewNext_fern"),"visible",false)
            compare(root.changes,[])
        }
        function test_activityIgnoresStaleDelivery() {
            const at=new Date(2032,2,1,9).getTime()
            const states=["cancelled","completed","dismissed","snoozed","due"]
            root.activity=states.map(state=>({id:state,state,kind:"task",title:"Fern",at,occurrence:at}))
            // Even a later snooze cannot turn an older occurrence into a match.
            root.schedules=states.map(id=>({id,kind:"task",title:"Fern",at:at+600000,
                occurrence:id==="cancelled"?at+600000:["due","snoozed"].includes(id)?at-600000:at,
                due:false,repeat:"daily"}))
            panel.present("calendar")
            ready()
            panel.showCalendar("activity")
            ready()
            for (const id of states) verify(!control("viewNext_"+id).visible)
            compare(root.changes,[])
        }
        function test_addFollowsHomeDate() {
            const sunday=new Date(2032,1,29,9)
            const monday=new Date(2032,2,1,9).getTime()
            root.television=true
            panel.present("calendar")
            ready()
            panel.showCalendar("month")
            ready()
            panel.selectDate(sunday)
            panel.startSchedule(null,sunday.getTime())
            control("scheduleTitle").text="Tea"
            control("scheduleTime").text="2032-02-29 09:00"
            control("scheduleRepeat").index=1
            control("scheduleDays").index=1
            root.schedules=[{id:"tea",title:"Tea",kind:"reminder",at:monday,occurrence:monday,
                             revision:0,due:false,repeat:"daily",condition:"weekdays",missed:"latest"}]
            control("saveSchedule").click()
            ready()
            compare(root.changes[0].op,"add")
            compare(panel.monthIndex,2)
            tryCompare(control("calendarDay_1"),"activeFocus",true)
            compare(control("agendaRows").itemAt(0).modelData.at,monday)
        }
        function test_editFollowsHomeDate() {
            const at=new Date(2032,1,29,9).getTime()
            const monday=new Date(2032,2,1,9).getTime()
            const item={id:"tea",title:"Tea",kind:"task",occurrence:at,revision:0,
                        at,due:false,repeat:"daily",condition:"always",missed:"latest"}
            root.schedules=[item]
            root.television=true
            panel.present("calendar")
            ready()
            panel.showCalendar("month")
            ready()
            panel.selectDate(new Date(at))
            control("editSchedule_tea").click()
            control("scheduleDays").index=1
            // Weekdays moves Sunday's task to Monday, in the next month.
            root.schedules=[Object.assign({},item,{at:monday,occurrence:monday,
                                                   revision:1,condition:"weekdays"})]
            control("saveSchedule").click()
            ready()
            compare(root.changes[0].condition,"weekdays")
            compare(panel.monthIndex,2)
            tryCompare(control("calendarDay_1"),"activeFocus",true)
            compare(control("agendaRows").itemAt(0).modelData.at,monday)
        }
        function test_snoozeFollowsHomeDate() {
            const occurrence=new Date(2032,1,29,23,56).getTime()
            const at=occurrence+600000
            const item={id:"tea",title:"Tea",kind:"reminder",occurrence,revision:2,
                        at:occurrence,due:true,repeat:"none",timerSeconds:60}
            root.schedules=[item]
            root.television=true
            panel.present("calendar")
            ready()
            panel.showCalendar("month")
            ready()
            panel.selectDate(new Date(occurrence))
            const rows=control("agendaRows")
            tryCompare(rows,"count",1)
            const snooze=control("snooze_tea")
            snooze.forceActiveFocus(Qt.TabFocusReason)
            // The owner returns its delivery time, including a month rollover.
            root.schedules=[Object.assign({},item,{at,revision:3,due:false})]
            keyClick(Qt.Key_Select)
            ready()
            compare(root.changes,[{op:"snooze",id:"tea",occurrence,revision:2,seconds:600}])
            compare(panel.monthIndex,2)
            tryCompare(control("calendarDay_1"),"activeFocus",true)
            tryCompare(rows,"count",1)
            compare(rows.itemAt(0).modelData.at,at)
            verify(control("original_tea").visible)
            compare(bell.count,0)
        }
        function test_month() {
            const at=(m,d,h)=>new Date(2032,m,d,h,0).getTime()
            const item=(id,stamp)=>({id,title:id,kind:"task",at:stamp,occurrence:stamp,due:false,
                                      repeat:"none",condition:"always",missed:"latest"})
            root.schedules=[item("late",at(1,29,23)),item("early",at(1,29,0)),item("next",at(2,1,0))]
            panel.present("calendar")
            ready()
            control("monthView").click()
            ready()
            panel.selectDate(new Date(2032,0,31,12))
            control("nextMonth").click()
            compare(panel.selectedDate.getDate(),29)
            const counts=[]
            const rows=control("agendaRows")
            tryCompare(rows,"count",2)
            counts.push(rows.count)
            compare(control("calendarDay_29").count,2)
            control("editSchedule_late").click()
            compare(control("scheduleTitle").text,"late")
            keyClick(Qt.Key_Escape)
            ready()
            verify(panel.month && !panel.adding)
            control("nextMonth").click()
            control("calendarDay_1").click()
            tryCompare(rows,"count",1)
            counts.push(rows.count)
            control("calendarDay_1").forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Right)
            tryCompare(control("calendarDay_2"),"activeFocus",true)
            tryCompare(rows,"count",0)
            counts.push(rows.count)
            keyClick(Qt.Key_Down)
            tryCompare(control("calendarDay_9"),"activeFocus",true)
            control("newSchedule").click()
            verify(control("scheduleTime").text.startsWith("2032-03-09 "))
            keyClick(Qt.Key_Escape)
            ready()
            control("calendarToday").click()
            counts.push(panel.selectedDate.toDateString()===new Date().toDateString())
            console.log("HOUSEHOLD_UI "+JSON.stringify({"calendar-month":counts}))
            compare(counts,[2,1,0,true])
            control("agendaView").click()
            ready()
            tryCompare(rows,"count",3)
            compare(root.changes.length,0)
        }
        function test_timerRetryRetired_data() {
            return ["denied","malformed","timeout","hidden","inactive","disconnected","closed",
                    "cleared","otherWrite","blurAfterRefresh","disconnectAfterRefresh"]
                .map(tag=>({tag}))
        }
        function test_timerRetryRetired(row) {
            root.holdTimer=true
            root.holdList=true
            panel.startTimer(90)
            tryCompare(panel,"opened",true)
            const original=panel.request
            const deadline=findChild(panel,"householdDeadline")
            deadline.triggered()
            const list=panel.request
            verify(list!==original && !!list)
            compare(panel.action,"list")
            const retry=control("retryTimer")
            verify(!retry.enabled)
            panel.retryTimer()
            compare(root.changes.length,1)
            const agenda={items:[],due:[],history:[]}
            if (row.tag==="denied") root.householdReply(list,{error:"Access ended"})
            else if (row.tag==="malformed") root.householdReply(list,{count:0})
            else if (row.tag==="timeout") deadline.triggered()
            else if (row.tag==="hidden") { root.visible=false;root.visible=true }
            else if (row.tag==="inactive") { root.active=false;root.active=true }
            else if (row.tag==="disconnected") { root.linked=false;root.linked=true }
            else if (row.tag==="closed") { panel.close();tryCompare(panel,"visible",false) }
            else {
                root.householdReply(list,agenda)
                verify(retry.visible && retry.enabled)
                if (row.tag==="cleared") control("clearTimerRetry").click()
                else if (row.tag==="blurAfterRefresh") { root.active=false;root.active=true }
                else if (row.tag==="disconnectAfterRefresh") { root.linked=false;root.linked=true }
                else panel.send({op:"cancel",id:"another"})
            }
            root.householdReply(list,agenda)
            root.householdReply(original,agenda)
            root.holdList=false
            if (!panel.visible) panel.present("calendar")
            ready()
            panel.showCalendar("agenda")
            ready()
            verify(!retry.visible && !retry.enabled)
            panel.retryTimer()
            compare(root.changes.filter(item=>item.op==="timer").length,1)
            compare(root.claims,0)
        }
        function test_timerVisibleAndReopened() {
            const at=Date.now()-1000
            panel.updateTimers([timer("tea",at)],at-1000)
            root.schedules=[timer("tea",at,true)]
            panel.present("calendar")
            ready()
            compare(bell.count,1)
            compare(panel.countdown(panel.timerAt),"Time’s up")
            panel.close();tryCompare(panel,"visible",false)
            panel.present("calendar")
            ready()
            compare(bell.count,1)
        }
        function test_timerOutsideCalendarAndCancelled() {
            const at=Date.now()-1000
            panel.updateTimers([timer("tea",at)],at-1000)
            root.schedules=[timer("tea",at,true)]
            panel.refreshDue()
            tryCompare(panel,"pollId","")
            compare(panel.dueCount,1)
            compare(bell.count,1)
            panel.updateTimers([timer("tea",at+600000)],at+1)
            root.schedules=[]
            panel.refreshDue()
            tryCompare(panel,"pollId","")
            compare(panel.timerAt,0)
            compare(panel.nextDeadline,0)
            compare(panel.dueCount,0)
            compare(bell.count,1)
        }
        function test_slowApplianceDoesNotBlockClock() {
            root.holdLights=true
            panel.present("smartHome")
            tryCompare(panel,"opened",true)
            verify(panel.busy)
            const request=panel.request
            const at=Date.now()-100
            panel.updateTimers([timer("tea",at)],at-1000)
            root.schedules=[timer("tea",at,true)]
            panel.calendarPulse()
            tryCompare(bell,"count",1,1500)
            compare(panel.request,request)
            root.householdReply(request,{connected:true,lights:[]})
            ready()
            verify(panel.devices.connected)
        }
        function test_chimeDeniedOrRetired() {
            root.holdChime=true
            for (const outcome of ["claimed","muted","disconnected","accepted"]) {
                const at=Date.now()-100
                panel.updateTimers([timer(outcome,at)],at-1000)
                panel.updateTimers([timer(outcome,at,true)],at)
                const id=root.chimeRequest
                verify(id!=="")
                compare(bell.count,0)
                if (outcome==="muted") { root.muted=true;root.muted=false }
                if (outcome==="disconnected") { root.linked=false;root.linked=true }
                root.householdReply(id,{play:outcome!=="claimed"})
                root.householdReply(id,{play:true})
                compare(bell.count,outcome==="accepted"?1:0)
                if (outcome==="claimed")
                    console.log("HOUSEHOLD_UI "+JSON.stringify({"claimed-elsewhere":[id!=="",bell.count]}))
                root.chimeRequest=""
            }
        }
        function test_chimeAfterClockCorrection_data() {
            return [{tag:"early"},{tag:"oneStillDue",play:true},{tag:"muted"},{tag:"reconnected"}]
        }
        function test_chimeAfterClockCorrection(row) {
            root.visible=false
            root.holdChime=true
            // The owner confirms delivery just before a backward clock
            // step. Its sound reply arrives at the corrected wall time.
            const now=Date.now()
            const later=now+10000
            const pending=[timer("tea",later)]
            if (row.tag!=="early") pending.push(timer("toast",now-1000))
            panel.updateTimers(pending,now-2000)
            const due=pending.map(item=>timer(item.id,item.at,true))
            panel.updateTimers(due,later)
            compare(root.claims,1)
            compare(root.claimed.length,pending.length)
            const id=root.chimeRequest
            if (row.tag==="muted") { root.muted=true; root.muted=false }
            if (row.tag==="reconnected") { root.linked=false; root.linked=true }
            root.householdReply(id,root.approveAll())
            root.householdReply(id,root.approveAll())
            panel.updateTimers(due,later+1)
            compare(root.claims,1)
            compare(bell.count,row.play?1:0)
        }
        function test_sleepDuringChimeApproval_data() {
            return [{tag:"expired"},{tag:"expiredInBatch",batch:true},
                    {tag:"freshInBatch",batch:true,play:true},{tag:"boundary",play:true}]
        }
        function test_sleepDuringChimeApproval(row) {
            root.visible=false
            root.holdChime=true
            root.holdPoll=true
            const at=Date.now()-1000
            const pending=[timer("tea",at)]
            if (row.batch) pending.push(timer("toast",at+1))
            panel.updateTimers(pending,at-1000)
            panel.updateTimers(pending.map(item=>timer(item.id,item.at,true)),at+2)
            compare(root.claims,1)
            const id=root.chimeRequest
            // Home wakes while approval is in flight. The poll stalls and
            // the clock corrects before the owner's delayed reply arrives.
            panel.calendarPulse(at+(row.tag==="boundary" ? 15000 : 15001))
            const reply=row.batch ? {play:true,approvedAt:[row.play ? at+1 : at]} : {play:true}
            root.householdReply(id,reply)
            root.householdReply(id,reply)
            compare(bell.count,row.play ? 1 : 0)
            compare(root.claims,1)
        }
        function test_chimeAfterCalendarChange_data() {
            return [{tag:"cancelled"},{tag:"snoozed"},{tag:"moved"},
                    {tag:"unchanged",play:true},{tag:"otherStillDue",play:true}]
        }
        function test_chimeAfterCalendarChange(row) {
            root.visible=false
            root.holdChime=true
            const at=Date.now()-100
            const pair=row.tag==="otherStillDue"
            const pending=[timer("tea",at)]
            if (pair) pending.push(timer("toast",at))
            panel.updateTimers(pending,at-1000)
            root.schedules=pending.map(item=>timer(item.id,at,true))
            panel.refreshDue()
            tryCompare(root,"claims",1)
            const claim=root.chimeRequest
            // A newer snapshot arrives while the sound approval is delayed.
            if (pair) root.schedules=[timer("toast",at,true)]
            if (row.tag==="cancelled") root.schedules=[]
            if (row.tag==="snoozed") root.schedules=[timer("tea",at+600000)]
            if (row.tag==="moved") root.schedules=[timer("tea",at+1,true)]
            root.calendarChanged()
            tryCompare(root,"polls",2)
            tryCompare(panel,"pollId","")
            root.householdReply(claim,root.approveAll())
            root.householdReply(claim,root.approveAll())
            compare(bell.count,row.play?1:0)
            compare(root.claims,1)
        }
        function test_partialChimeAfterWake_data() {
            return [{tag:"approvedCancelled"}, {tag:"approvedStillDue",play:true}, {tag:"missingTimes"}]
        }
        function test_partialChimeAfterWake(row) {
            root.visible=false
            root.holdChime=true
            const at=Date.now()-500
            const pending=[timer("browser",at),timer("desktop",at+1)]
            panel.updateTimers(pending,at-1000)
            const due=pending.map(item=>timer(item.id,item.at,true))
            panel.updateTimers(due,Date.now())
            compare(root.claims,1)
            compare(root.claimed.length,2)
            const request=root.chimeRequest
            // The browser claimed the first deadline. One delivery disappears
            // before the owner's approval for the second reaches this window.
            panel.updateTimers([due[row.play ? 1 : 0]],Date.now())
            const reply=row.tag==="missingTimes" ? {play:true} : {play:true,approvedAt:[at+1]}
            root.householdReply(request,reply)
            root.householdReply(request,reply)
            compare(bell.count,row.play ? 1 : 0)
            compare(root.claims,1)
        }
        function test_chimeDuringCancellation() {
            const at=Date.now()-100
            root.holdChime=true
            root.holdCancel=true
            panel.updateTimers([timer("tea",at)],at-1000)
            root.schedules=[timer("tea",at,true)]
            panel.present("calendar")
            ready()
            compare(root.claims,1)
            panel.send({op:"cancel",id:"tea",occurrence:at})
            root.householdReply(root.chimeRequest,{play:true})
            compare(bell.count,0)
            verify(panel.busy)
            compare(root.changes.length,1)
        }
        function test_delayedNewTimerInBackground_data() {
            return [{tag:"listening",play:true},{tag:"reopened"},{tag:"muted"},{tag:"cancelled"}]
        }
        function test_delayedNewTimerInBackground(row) {
            root.visible=false
            root.linked=false
            root.linked=true
            const at=Date.now()-1000
            // A first pending snapshot arrives after a short timer expires.
            // Only a client already listening at the deadline may claim it.
            if (row.tag!=="reopened") panel.updateTimers([],at-2000)
            if (row.tag==="muted") { root.muted=true; root.muted=false }
            panel.updateTimers([timer("late",at)],at+500)
            const earlyClaims=root.claims
            compare(earlyClaims,0)
            root.schedules=row.tag==="cancelled" ? [] : [timer("late",at,true)]
            panel.calendarPulse()
            tryCompare(panel,"pollId","")
            compare(root.claimed,row.play?[{id:"late",at}]:[])
            compare(bell.count,row.play?1:0)
            panel.refreshDue()
            tryCompare(panel,"pollId","")
            compare(bell.count,row.play?1:0)
            if (row.play) console.log("HOUSEHOLD_UI "+JSON.stringify({
                "late-pending-timer":[earlyClaims,root.claims,bell.count]
            }))
        }
        function test_backgroundOwnerAlertOnce() {
            const at=Date.now()-100
            root.visible=false
            panel.updateTimers([timer("tea",at)],at-1000)
            root.schedules=[timer("tea",at,true)]
            panel.refreshDue()
            tryCompare(bell,"count",1)
            compare(panel.dueCount,1)
            root.visible=true
            panel.refreshDue()
            tryCompare(panel,"pollId","")
            compare(bell.count,1)
        }
        function test_backgroundReminderAndTimerCoalesce() {
            const at=Date.now()-100
            const reminder={id:"flowers",at,kind:"reminder",title:"Flowers",repeat:"none",due:false}
            root.visible=false
            panel.updateTimers([],at-1000,0,[reminder])
            compare(panel.timerAt,0)
            compare(panel.nextDeadline,at)
            root.schedules=[Object.assign({},reminder,{due:true})]
            panel.calendarPulse()
            tryCompare(bell,"count",1)
            compare(panel.timerAt,0)
            compare(panel.nextDeadline,0)
            panel.updateTimers([timer("tea",at)],at-1000,0,[reminder])
            root.schedules.push(timer("tea",at,true))
            panel.calendarPulse()
            tryCompare(bell,"count",2)
            compare(panel.dueCount,2)
            root.visible=true
            panel.present("calendar")
            ready()
            compare(bell.count,2)
        }
        function test_backgroundNoEarlyRetryOutsideChimeWindow() {
            root.visible=false
            root.holdPoll=true
            for (const at of [Date.now()+60000,Date.now()-20000]) {
                panel.updateTimers([timer("tea",at)],at-1000)
                panel.refreshDue()
                const pending=panel.pollId
                panel.lastPollAt=Date.now()-10000
                panel.calendarPulse()
                compare(panel.pollId,pending)
                root.householdReply(pending,{count:0})
            }
            compare(root.polls,2)
            compare(bell.count,0)
        }
        function test_minimizeDuringCalendarRead() {
            const at=Date.now()-7000
            const due=timer("change-focus",at,true)
            root.holdList=true
            root.holdPoll=true
            panel.updateTimers([timer(due.id,at,false)],at-1000)
            panel.present("calendar")
            tryCompare(panel,"opened",true)
            const old=panel.request
            verify(old!=="")
            root.visible=false
            panel.lastPollAt=Date.now()-100
            panel.calendarPulse()
            compare(panel.request,old)
            panel.lastPollAt=at
            panel.calendarPulse()
            compare(root.polls,1)
            const retry=panel.pollId
            verify(retry!=="" && retry!==old)
            root.householdReply(old,{items:[],history:[],due:[]})
            compare(panel.armedTimers[due.id],at)
            root.householdReply(retry,{timers:[due],count:1})
            compare(bell.count,1)
            root.householdReply(old,{items:[due],history:[],due:[due]})
            compare(bell.count,1)
            compare(root.changes,[])
            console.log("HOUSEHOLD_UI "+JSON.stringify({"minimize-read":[root.polls,bell.count,root.changes.length]}))
        }
        function test_minimizeKeepsPendingWrite() {
            const at=Date.now()-7000
            panel.present("calendar")
            ready()
            const pendingTimer=timer("other",at,false)
            const due=timer("other",at,true)
            panel.updateTimers([pendingTimer],at-1000)
            root.holdPoll=true
            // The save reply was prepared before the other deadline.
            root.schedules=[pendingTimer]
            panel.send({op:"cancel",id:"ack",occurrence:at})
            const pending=panel.request
            verify(pending!=="")
            root.visible=false
            panel.lastPollAt=at
            panel.calendarPulse()
            panel.calendarPulse()
            compare(root.polls,1)
            root.householdReply(panel.pollId,{timers:[due],count:1})
            compare(panel.request,pending)
            compare(root.changes.length,1)
            compare(bell.count,1)
            ready()
            root.holdPoll=false
            root.schedules=[due]
            panel.refreshDue()
            tryCompare(panel,"dueCount",1)
            compare(root.claims,1)
            compare(bell.count,1)
            console.log("HOUSEHOLD_UI "+JSON.stringify({"pending-save":[root.changes.length,root.claims,bell.count]}))
        }
        function test_writeDeadlineRetryIsReadOnly() {
            const at=Date.now()-7000
            panel.present("calendar")
            ready()
            panel.updateTimers([timer("cancelled",at,false)],at-1000)
            root.holdPoll=true
            panel.send({op:"cancel",id:"cancelled",occurrence:at})
            const pending=panel.request
            root.visible=false
            panel.calendarPulse()
            const lost=panel.pollId
            verify(lost!=="")
            panel.writePollAt=at
            panel.calendarPulse()
            const retry=panel.pollId
            verify(retry!=="" && retry!==lost)
            panel.writePollAt=at
            panel.calendarPulse()
            compare(root.polls,2)
            const due={timers:[timer("cancelled",at,true)],count:1}
            root.householdReply(retry,due)
            root.householdReply(lost,due)
            compare(panel.request,pending)
            compare(root.changes.length,1)
            compare(root.claims,0)
            compare(bell.count,0)
            root.holdPoll=false
            ready()
        }
        function test_writeAllowsLaterReminder_data() {
            return [{tag:"wake",lost:false},{tag:"lost-retry",lost:true}]
        }
        function test_writeAllowsLaterReminder(row) {
            panel.present("calendar")
            ready()
            const now=Date.now()
            const first=now-(row.lost?12000:17000)
            const later=first+6000
            const reminder={id:"later",at:later,due:false}
            panel.updateTimers([timer("first",first)],first-1000,0,[reminder])
            root.holdPoll=true
            panel.send({op:"cancel",id:"other",occurrence:first})
            const save=panel.request
            root.visible=false
            let lost=""
            if (row.lost) {
                panel.calendarPulse(first)
                panel.calendarPulse(first+5000)
                compare(root.polls,2)
                lost=panel.pollId
            }
            // A stale first timer or its lost retry must not suppress a
            // second reminder while the original write is still pending.
            panel.calendarPulse(now)
            panel.calendarPulse(now)
            compare(root.polls,row.lost?3:1)
            const latest=panel.pollId
            verify(latest!=="" && latest!==lost)
            const due={count:2,timers:[timer("first",first,true)],
                reminders:[{id:"later",at:later,due:true}]}
            if (lost) root.householdReply(lost,due)
            compare(root.claims,0)
            root.householdReply(latest,due)
            compare(panel.request,save)
            compare(root.changes.length,1)
            compare(root.claimed.map(d=>d.id),row.lost?["first","later"]:["later"])
            compare(bell.count,1)
            root.holdPoll=false
            root.schedules=due.timers.concat([{id:"later",at:later,due:true,kind:"reminder",title:"Later",repeat:"none"}])
            ready()
            tryCompare(panel,"calendarDirty",false)
            tryCompare(panel,"pollId","")
            compare(root.claims,1)
            compare(bell.count,1)
        }
        function test_slowReadAllowsLaterReminder_data() {
            return [{tag:"list",list:true},{tag:"tick",list:false}]
        }
        function test_slowReadAllowsLaterReminder(row) {
            const now=Date.now()
            const later=now-10000
            const first=later-17000
            panel.updateTimers([timer("first",first),timer("later",later)],first-1000)
            root.holdList=true
            root.holdPoll=true
            if (row.list) panel.present("calendar")
            else panel.refreshDue()
            const old=row.list?panel.request:panel.pollId
            verify(old!=="")
            root.visible=false
            // The pending read began before the later timer was due.
            // Losing its replacement still leaves one deadline retry.
            panel.lastPollAt=later-6000
            panel.calendarPulse(later)
            const lost=panel.pollId
            verify(lost!=="" && lost!==old)
            panel.lastPollAt=later
            panel.calendarPulse(later+4999)
            compare(panel.pollId,lost)
            panel.calendarPulse(later+5000)
            const retry=panel.pollId
            verify(retry!=="" && retry!==lost)
            panel.lastPollAt=later+5000
            panel.calendarPulse(now)
            compare(panel.pollId,retry)
            const due=[timer("first",first,true),timer("later",later,true)]
            root.householdReply(old,{count:2,timers:due,items:due,due})
            root.householdReply(lost,{count:0})
            compare(root.claims,0)
            root.householdReply(retry,{count:2,timers:due})
            compare(root.claimed,[{id:"later",at:later}])
            compare(bell.count,1)
            compare(root.changes,[])
        }
        function test_backgroundLostDeadlineReply() {
            const at=Date.now()-11000
            const due={count:1,reminders:[{id:"flowers",at,due:true}]}
            root.visible=false
            root.holdPoll=true
            panel.updateTimers([],at-1000,0,[{id:"flowers",at,due:false}])
            panel.calendarPulse()
            const lost=panel.pollId
            verify(lost!=="")
            panel.calendarPulse()
            compare(root.polls,1)
            // The window wakes before the chime cutoff without a reply
            // to the read sent at the deadline.
            panel.lastPollAt=at
            panel.calendarPulse()
            const retry=panel.pollId
            verify(retry!=="" && retry!==lost)
            compare(bell.count,0)
            panel.lastPollAt=at+5000
            panel.calendarPulse()
            compare(root.polls,2)
            root.householdReply(lost,{count:0,reminders:[]})
            compare(panel.pollId,retry)
            root.householdReply(retry,due)
            compare(bell.count,1)
            root.householdReply(lost,due)
            compare(bell.count,1)
            console.log("HOUSEHOLD_UI "+JSON.stringify({"deadline-retry":[root.polls,bell.count]}))
        }
        function test_externalTimerDuringForegroundRequest_data() {
            return [{tag:"list",list:true},{tag:"cancel",list:false}]
        }
        function test_externalTimerDuringForegroundRequest(row) {
            panel.present("calendar")
            ready()
            root.holdList=true
            root.holdCancel=true
            panel.send(row.list ? {op:"list"} : {op:"cancel",id:"other",occurrence:Date.now()})
            const original=panel.request
            verify(original!=="")
            root.visible=false
            // Another device starts a short timer while the foreground
            // request is still pending and Home is behind another app.
            const at=Date.now()+1000
            root.schedules=[timer("phone",at)]
            root.calendarChanged()
            root.calendarChanged()
            tryCompare(panel,"nextDeadline",at,750)
            compare(root.polls,1)
            compare(panel.request,original)
            compare(bell.count,0)
            // The older snapshot cannot disarm the new timer. Exercise
            // both possible orderings of its reply and the deadline.
            const stale={items:[],due:[],history:[]}
            if (row.list) {
                root.householdReply(original,stale)
                compare(panel.armedTimers.phone,at)
                tryCompare(panel,"pollId","")
            }
            tryVerify(()=>Date.now()>=at,2000)
            root.schedules=[timer("phone",at,true)]
            panel.calendarPulse()
            tryCompare(bell,"count",1)
            const pendingAtChime=panel.request===original
            if (!row.list) {
                verify(pendingAtChime)
                root.householdReply(original,stale)
            }
            tryCompare(panel,"calendarDirty",false)
            tryCompare(panel,"pollId","")
            compare(root.claimed,[{id:"phone",at}])
            compare(root.claims,1)
            compare(root.changes.length,row.list?0:1)
            compare(bell.count,1)
            if (!row.list) console.log("HOUSEHOLD_UI "+JSON.stringify({
                "remote-timer-during-cancel":[pendingAtChime,root.changes.length,root.claims,bell.count]
            }))
        }
        function test_phoneTimerBehindEarlierReply_data() {
            return [{tag:"list"},{tag:"cancel",write:true},{tag:"cancel failed",write:true,error:true},
                    {tag:"late retry",write:true,retry:true},
                    {tag:"removed",removed:true},{tag:"lost access",disconnect:true}]
        }
        function test_phoneTimerBehindEarlierReply(row) {
            panel.present("calendar")
            ready()
            root.holdList=true
            root.holdCancel=true
            root.holdPoll=true
            const at=Date.now()-500
            panel.alertCutoff=at-10000
            panel.send(row.write ? {op:"cancel",id:"other",occurrence:at} : {op:"list"})
            const original=panel.request
            root.active=false
            root.calendarChanged()
            tryCompare(root,"polls",1)
            if (row.retry) {
                const first=panel.pollId
                panel.lastPollAt=at-6000
                panel.calendarPulse(at-1000)
                compare(root.polls,2)
                root.householdReply(first,{count:0})
            }
            const pending=panel.pollId
            // The owner saw a pending timer, then its deadline crossed in
            // transit. The older foreground request finishes first.
            root.holdPoll=false
            if (!row.removed && !row.disconnect) root.schedules=[timer("phone",at,true)]
            root.householdReply(original,row.error ? {error:"Unavailable"} : {items:[],due:[],history:[]})
            tryCompare(panel,"calendarDirty",false)
            if (row.disconnect) root.linked=false
            if (row.removed) root.calendarChanged()
            root.householdReply(pending,{count:0,timers:[timer("phone",at)]})
            compare(root.claims,0)
            panel.calendarPulse()
            tryCompare(panel,"pollId","")
            tryCompare(panel,"calendarDirty",false)
            const expected=row.removed || row.disconnect ? 0 : 1
            compare(root.claims,expected)
            compare(bell.count,expected)
            compare(panel.dueCount,expected)
            compare(root.changes.length,row.write?1:0)
            root.householdReply(pending,{count:0,timers:[timer("phone",at)]})
            compare(panel.armedTimers.phone,undefined)
            compare(bell.count,expected)
        }
        function test_minimizeDuringExternalTimerDiscovery_data() {
            return [{tag:"stalled"},{tag:"closed",close:true},{tag:"error",error:true},
                {tag:"answered",answered:true},{tag:"muted",muted:true},
                {tag:"ordinary",ordinary:true},{tag:"disconnected",disconnected:true}]
        }
        function test_minimizeDuringExternalTimerDiscovery(row) {
            panel.present("calendar")
            ready()
            root.holdList=true
            root.holdPoll=true
            // A phone save starts a full list while Calendar has focus.
            // No prior deadline can wake Home if this reply is lost.
            if (row.ordinary) panel.send({op:"list"})
            else root.calendarChanged()
            tryVerify(()=>panel.request!=="")
            const list=panel.request
            const sent=Date.now()-11000
            const at=sent+10000
            panel.alertCutoff=sent-1000
            panel.lastPollAt=sent
            root.visible=false
            if (row.close) { panel.close(); tryCompare(panel,"visible",false) }
            if (row.muted) root.muted=true
            if (row.disconnected) root.linked=false
            const stale={items:[],due:[],history:[]}
            if (row.answered) root.householdReply(list,stale)
            if (row.error) root.householdReply(list,{error:"Unavailable"})
            panel.calendarPulse(sent+4999)
            compare(root.polls,0)
            panel.calendarPulse(sent+5000)
            if (row.muted || row.answered || row.ordinary || row.disconnected) {
                root.householdReply(list,stale)
                compare(root.polls,0)
                compare(root.claims,0)
                return
            }
            compare(root.polls,1)
            const retry=panel.pollId
            verify(retry!=="" && retry!==list)
            panel.lastPollAt=sent+5000
            panel.calendarPulse(sent+9999)
            compare(root.polls,1)
            // The pending tick can arrive late. The stale list cannot
            // disarm it, authorize a chime or replay a change.
            root.householdReply(retry,{count:0,timers:[timer("phone",at)]})
            root.householdReply(list,stale)
            compare(panel.armedTimers.phone,at)
            compare(root.claims,0)
            panel.calendarPulse(at)
            compare(root.polls,2)
            root.householdReply(panel.pollId,{count:1,timers:[timer("phone",at,true)]})
            root.householdReply(list,stale)
            compare(panel.dueCount,1)
            compare(root.claimed,[{id:"phone",at}])
            compare(root.claims,1)
            compare(bell.count,1)
            compare(root.changes,[])
        }
        function test_externalTimerReadLost_data() {
            return [{tag:"minimized"},{tag:"saving",save:true},{tag:"error",save:true,error:true}]
        }
        function test_externalTimerReadLost(row) {
            panel.present("calendar")
            ready()
            root.visible=false
            root.holdPoll=true
            if (row.save) {
                root.holdCancel=true
                panel.send({op:"cancel",id:"other",occurrence:Date.now()})
            }
            const request=panel.request
            // A phone starts a short timer. Its first notification carries
            // no deadline, so the normal armed-timer retry cannot find it.
            root.calendarChanged()
            tryVerify(()=>panel.pollId!=="")
            const first=panel.pollId
            compare(root.polls,1)
            const at=Date.now()-100
            const sent=at-12000
            panel.alertCutoff=sent-1000
            panel.lastPollAt=sent
            if (row.error) root.householdReply(first,{error:"Unavailable"})
            else {
                panel.calendarPulse(sent+4999)
                compare(root.polls,1)
            }
            const retried=sent+(row.error ? 1000 : 5000)
            panel.calendarPulse(retried)
            compare(root.polls,2)
            const retry=panel.pollId
            verify(retry!=="" && retry!==first)
            panel.lastPollAt=retried
            panel.calendarPulse(sent+11000)
            compare(root.polls,2)
            root.householdReply(retry,{count:0,timers:[timer("phone",at)]})
            root.householdReply(first,{count:0})
            compare(panel.armedTimers.phone,at)
            compare(root.claims,0)
            panel.calendarPulse()
            compare(root.polls,3)
            root.householdReply(panel.pollId,{count:1,timers:[timer("phone",at,true)]})
            compare(root.claimed,[{id:"phone",at}])
            compare(bell.count,1)
            compare(panel.request,request)
            compare(root.changes.length,row.save?1:0)
            root.holdPoll=false
            if (row.save) root.householdReply(request,{items:[],due:[],history:[]})
            tryCompare(panel,"calendarDirty",false)
            tryCompare(panel,"pollId","")
            compare(root.claims,1)
        }
        function test_externalSaveWhilePolling() {
            root.visible=false
            root.holdPoll=true
            panel.refreshDue()
            const old=panel.pollId
            verify(old!=="")
            const at=Date.now()+6000
            root.schedules=[timer("phone",at)]
            root.calendarChanged()
            root.calendarChanged()
            compare(root.polls,1)
            root.holdPoll=false
            root.householdReply(old,{count:0})
            tryCompare(panel,"nextDeadline",at,1000)
            const armed=panel.armedTimers.phone===at
            compare(root.polls,2)
            root.schedules=[]
            root.calendarChanged()
            tryCompare(panel,"nextDeadline",0,1000)
            compare(root.polls,3)
            compare(bell.count,0)
            console.log("HOUSEHOLD_UI "+JSON.stringify({"external-save":[armed,root.polls,panel.nextDeadline,bell.count]}))
        }
        function test_backgroundPollFailures_data() {
            return [{tag:"send",refuse:true},{tag:"owner"},{tag:"timeout",timeout:true}]
        }
        function test_backgroundPollFailures(row) {
            const now=Date.now()
            const first=now-9000
            const later=now-100
            root.visible=false
            root.refusePoll=!!row.refuse
            root.holdPoll=true
            panel.updateTimers([timer("first",first),timer("later",later)],first-100)
            panel.calendarPulse(first)
            const lost=panel.pollId
            if (!row.refuse) {
                panel.lastPollAt=first
                if (!row.timeout) root.householdReply(lost,{error:"Unavailable"})
            }
            panel.calendarPulse(first+5000)
            compare(root.polls,2)
            panel.lastPollAt=first+5000
            if (!row.refuse) root.householdReply(panel.pollId,{error:"Unavailable"})
            // A fast error must not retry at every pulse. A later timer
            // still needs an independent check before the next normal poll.
            for (let time=first+5500;time<later;time+=500) panel.calendarPulse(time)
            compare(root.polls,2)
            compare(root.claims,0)
            root.refusePoll=false
            panel.calendarPulse(later)
            compare(root.polls,3)
            const latest=panel.pollId
            verify(latest!=="" && latest!==lost)
            if (lost) root.householdReply(lost,{count:0})
            root.householdReply(latest,{count:1,timers:[timer("later",later,true)]})
            compare(root.claimed,[{id:"later",at:later}])
            compare(bell.count,1)
        }
        function test_lostTimerChangeThenError() {
            root.visible=false
            root.holdPoll=true
            root.calendarChanged()
            tryCompare(root,"polls",1)
            panel.calendarPulse(panel.lastPollAt+5000)
            compare(root.polls,2)
            root.householdReply(panel.pollId,{error:"Unavailable"})
            panel.calendarPulse()
            compare(root.polls,2)
            // A fresh signal still wakes Calendar immediately.
            root.calendarChanged()
            tryCompare(root,"polls",3)
            const at=Date.now()+3000
            root.householdReply(panel.pollId,{count:0,timers:[timer("phone",at)]})
            compare(panel.armedTimers.phone,at)
            compare(root.claims,0)
        }
        function test_backgroundPollLossAndDisconnection() {
            const at=Date.now()-100
            root.visible=false
            root.refusePoll=true
            panel.updateTimers([timer("tea",at)],at-1000)
            panel.calendarPulse()
            compare(panel.pollId,"")
            root.refusePoll=false
            root.holdPoll=true
            panel.calendarPulse()
            const old=panel.pollId
            verify(old!=="")
            panel.calendarPulse()
            compare(panel.pollId,old)
            compare(root.polls,2)
            root.linked=false
            compare(panel.pollId,"")
            compare(panel.timerAt,0)
            root.linked=true
            root.householdReply(old,{count:1,timers:[timer("tea",at,true)]})
            compare(panel.timerAt,0)
            compare(bell.count,0)
        }
        function test_backgroundReminderMutedRescheduledAndSnoozed() {
            root.visible=false
            const at=Date.now()-100
            function reminder(deadline,due) {
                return {id:"same",at:deadline,due:due,kind:"reminder",title:"Flowers",repeat:"none"}
            }
            root.muted=true
            panel.updateTimers([],at-1000,0,[reminder(at,false)])
            root.schedules=[reminder(at,true)]
            root.muted=false
            panel.refreshDue()
            tryCompare(panel,"pollId","")
            compare(bell.count,0)
            panel.updateTimers([],at-1000,0,[reminder(at-100,false)])
            panel.refreshDue()
            tryCompare(panel,"pollId","")
            compare(bell.count,0)
            const snooze=Date.now()
            panel.updateTimers([],snooze-600000,0,[reminder(snooze,false)])
            panel.updateTimers([],snooze,0,[reminder(snooze,true)])
            panel.updateTimers([],snooze+100,0,[reminder(snooze,true)])
            compare(bell.count,1)
            root.silent=true
            panel.updateTimers([],snooze,0,[reminder(snooze+5000,false)])
            panel.updateTimers([],snooze+5000,0,[reminder(snooze+5000,true)])
            compare(bell.count,1)
        }
        function test_timerMutedAndSilent() {
            const at=Date.now()+60000
            root.muted=true
            panel.updateTimers([timer("a",at)],at-1)
            panel.updateTimers([timer("a",at,true)],at)
            root.muted=false
            panel.updateTimers([timer("a",at,true)],at+1)
            root.silent=true
            panel.updateTimers([timer("b",at+20)],at+2)
            panel.updateTimers([timer("b",at+20,true)],at+20)
            compare(panel.countdown(panel.timerAt),"Time’s up")
            compare(bell.count,0)
        }
        function test_timerStartupOverlapAndResume() {
            const at=Date.now()-5000
            const earlier=timer("old",at-1,true)
            panel.updateTimers([earlier,timer("a",at),timer("b",at),timer("c",at+5000)],at-1)
            compare(bell.count,0)
            panel.updateTimers([earlier,timer("a",at,true),timer("b",at,true),timer("c",at+5000)],at)
            compare(bell.count,1)
            compare(panel.nextDeadline,at+5000)
            panel.updateTimers([earlier,timer("c",at+5000,true)],at+5000)
            compare(bell.count,2)
            panel.updateTimers([timer("c",at+10000)],at+5001)
            panel.updateTimers([timer("c",at+10000,true)],at+90000)
            compare(bell.count,2)
        }
        function control(name) { return findChild(panel.contentItem,name) }
        function openEdit() {
            const at=new Date(2030,1,28,15,10,34,123).getTime()
            root.schedules=[{id:"plant",kind:"task",title:"Thyme",due:false,at,occurrence:at-600000,
                repeat:"daily",condition:"weekdays",missed:"skip",revision:3}]
            panel.present("calendar")
            ready()
            control("editSchedule_plant").forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Select)
            tryCompare(panel,"adding",true)
            return root.schedules[0]
        }
        function test_externalSavePreservesEditor() {
            const item=openEdit()
            const field=control("scheduleTitle")
            field.text="Basil"
            const at=Date.now()+30000
            root.schedules=[Object.assign({},item,{title:"Rosemary",revision:4}),timer("phone",at)]
            root.calendarChanged()
            tryCompare(panel,"nextDeadline",at)
            compare(panel.editing.revision,3)
            compare(field.text,"Basil")
            compare(root.activeFocusItem,field)
            compare(root.changes.length,0)
            compare(bell.count,0)
        }
        function test_renameSnoozeWithRemote() {
            root.television=true
            const item=openEdit()
            compare(root.changes.length,0)
            compare(control("scheduleTime").text,"2030-02-28 15:10")
            compare(control("scheduleKind").visible,false)
            compare(control("scheduleRepeat").index,1)
            compare(control("scheduleDays").index,1)
            compare(control("scheduleMissed").index,1)
            control("scheduleTitle").text="Basil"
            compare(root.activeFocusItem,control("scheduleTitle"))
            for (let i=0;i<5;++i) keyClick(Qt.Key_Down)
            compare(root.activeFocusItem,control("saveSchedule"))
            compare(root.changes.length,0)
            keyClick(Qt.Key_Select)
            ready()
            compare(root.changes,[{op:"edit",id:item.id,occurrence:item.occurrence,revision:3,title:"Basil",
                repeat:"daily",condition:"weekdays",missed:"skip"}])
            compare(panel.adding,false)
            compare(panel.editing,null)
            compare(root.activeFocusItem,control("householdBack"))
        }
        function test_editTimeAndOptions() {
            const item=openEdit()
            control("scheduleTime").text="2030-02-30 10:45"
            control("saveSchedule").click()
            compare(root.changes.length,0)
            const next=new Date(new Date().getFullYear()+1,2,1,10,45)
            control("scheduleTime").text=Qt.formatDateTime(next,"yyyy-MM-dd hh:mm")
            control("scheduleRepeat").click()
            control("scheduleDays").click()
            control("scheduleDays").click()
            control("scheduleMissed").click()
            control("saveSchedule").click()
            ready()
            compare(root.changes,[{op:"edit",id:item.id,occurrence:item.occurrence,revision:3,title:"Thyme",
                at:next.getTime(),repeat:"weekly",condition:"always",missed:"latest"}])
        }
        function test_staleEditRequiresRefresh() {
            const item=openEdit()
            control("scheduleTitle").text="Draft"
            root.schedules=[Object.assign({},item,{revision:4,title:"Saved elsewhere"})]
            root.editError="The schedule changed. Refresh and try again."
            panel.refreshDue()
            control("saveSchedule").click()
            ready()
            compare(root.changes[0].revision,3)
            compare(panel.notice,root.editError)
            verify(!control("saveSchedule").enabled)
            compare(control("householdBack").text,"Refresh")
            compare(root.activeFocusItem,control("householdBack"))
            control("householdBack").click()
            ready()
            control("editSchedule_plant").click()
            compare(control("scheduleTitle").text,"Saved elsewhere")
            control("householdBack").click()
            ready()
            compare(root.changes.length,1)
            control("newSchedule").click()
            compare(control("scheduleTitle").text,"")
            verify(control("scheduleKind").visible)
            compare(control("scheduleRepeat").index,0)
        }
        function inventory(room){
            return {connected:true,lights:[{id:"light.a",name:room,state:"off"}],failedIds:[],
                thermostats:[{id:"climate.a",name:room,state:"heat",current:19,target:20,
                    min:15,max:28,step:0.5,unit:"°C",adjustable:true}]}
        }
        function test_reviewEndsWithInventory(){
            root.devices=inventory("Hall")
            panel.review(21,"°C","")
            ready()
            compare(control("setTemperature_climate.a").text,"Set 21°C")
            control("evening_light.a").click()
            compare(panel.selected,["light.a"])
            root.devices=inventory("Study")
            control("refreshDevices").click()
            ready()
            compare(panel.selected,[])
            verify(!control("runEvening").enabled)
            compare(panel.proposal,null)
            compare(control("setTemperature_climate.a").text,"Set 20°C")
            compare(root.changes,[{op:"refresh"}])
        }
        function test_replacedLampLosesSelection(){
            root.devices=inventory("Hall")
            panel.present("smartHome")
            ready()
            control("evening_light.a").click()
            compare(panel.selected,["light.a"])
            root.devices=inventory("Study")
            panel.send({op:"status"})
            ready()
            compare(panel.selected,[])
            compare(root.changes,[])
        }
        function test_named(){
            panel.review(70,"","Hall")
            ready()
            compare(root.changes.length,0)
            verify(!findChild(panel.contentItem,"setTemperature_climate.Den").enabled)
            const control=findChild(panel.contentItem,"setTemperature_climate.Hall")
            compare(control.text,"Set 70°F")
            control.click()
            compare(root.changes[0],{op:"temperature",id:"climate.Hall",target:70})
            ready()
        }
        function test_unitsAndLimits(){
            panel.review(70,"°C","")
            ready()
            verify(!findChild(panel.contentItem,"setTemperature_climate.Den").enabled)
            panel.proposal={target:99,unit:"",name:""}
            verify(!findChild(panel.contentItem,"setTemperature_climate.Den").enabled)
            compare(root.changes.length,0)
        }
        function test_manualTargetBetweenSteps(){
            root.devices={connected:true,lights:[],failedIds:[],thermostats:[
                {id:"climate.hall",name:"Hall",state:"heat",current:19,target:20.3,
                    min:15,max:28,step:0.5,unit:"°C",adjustable:true}]}
            panel.present("smartHome")
            ready()
            const lower=control("lower_climate.hall")
            const raise=control("raise_climate.hall")
            const set=control("setTemperature_climate.hall")
            verify(lower.visible && lower.enabled && raise.visible && raise.enabled)
            verify(!set.enabled)
            lower.click()
            compare(set.text,"Set 20°C")
            raise.click()
            compare(set.text,"Set 20.5°C")
            compare(panel.thermostats[0].target,20.3)
            compare(root.changes.length,0)
            set.click()
            ready()
            compare(root.changes,[{op:"temperature",id:"climate.hall",target:20.5}])
        }
        function test_eveningAndManualControls(){
            const snapshot=(study,den,failed=[],applied=1)=>({
                connected:true,applied,failedIds:failed,
                lights:[{id:"light.study",name:"Lamp",state:study},
                    {id:"light.den",name:"Lamp",state:den},
                    {id:"light.porch",name:"Porch",state:"unavailable"}],
                thermostats:["hall","shed"].map(id=>({id:"climate."+id,name:id,state:"heat",
                    current:19,target:20,min:15,max:28,step:0.5,unit:"°C",adjustable:id==="hall"}))
            })
            root.devices=snapshot("off","off")
            panel.present("smartHome")
            ready()
            const adjustable=panel.thermostats.filter(zone=>control("setTemperature_"+zone.id).enabled).length
            compare(adjustable,1)
            verify(!control("switch_light.porch").enabled)
            verify(!control("evening_light.porch").enabled)
            for (let step=0;step<5;step++) control("raise_climate.hall").click()
            compare(root.changes.length,0)
            control("setTemperature_climate.hall").click()
            ready()
            compare(root.changes[0],{op:"temperature",id:"climate.hall",target:22.5})
            root.devices=snapshot("off","off",[],0)
            control("switch_light.study").click()
            ready()
            compare(panel.notice,"Change not verified. Check the device.")
            for (const name of ["study","den"]) control("evening_light."+name).click()
            root.devices=snapshot("on","off",["light.den"])
            control("runEvening").click()
            ready()
            compare(root.changes[2],{op:"evening",ids:["light.study","light.den"]})
            const failures=panel.devices.failedIds
            verify(control("retryLights").visible)
            root.devices=snapshot("on","on")
            control("retryLights").click()
            ready()
            // The owner, never the UI, resolves the failure list.
            compare(root.changes[3],{op:"retry"})
            verify(!control("retryLights").visible)
            root.devices=snapshot("off","on")
            control("switch_light.study").click()
            ready()
            compare(root.changes[4],{op:"setLight",id:"light.study",on:false})
            console.log("HOUSEHOLD_UI "+JSON.stringify({controls:[
                root.changes[0].target,failures,panel.lamps[0].state,panel.lamps[1].state,adjustable]}))
            root.devices=snapshot("unavailable","on")
            panel.send({op:"status"})
            ready()
            compare(panel.selected,["light.den"])
        }
        function test_switch(){
            panel.present("smartHome")
            ready()
            findChild(panel.contentItem,"switch_light.a").click()
            compare(root.changes[0],{op:"setLight",id:"light.a",on:true})
            ready()
        }
        function test_lostSaveUsesSameReceipt(){
            panel.present("calendar")
            ready()
            control("newSchedule").click()
            control("scheduleTitle").text="Fern"
            root.editError="No reply"
            control("saveSchedule").click()
            ready()
            verify(panel.adding)
            const receipt=root.changes[0].creationId
            verify(/^\d+-\d+$/.test(receipt))
            root.editError=""
            control("saveSchedule").click()
            ready()
            compare(root.changes[1].creationId,receipt)
            control("newSchedule").click()
            control("scheduleTitle").text="Fern"
            control("saveSchedule").click()
            ready()
            verify(root.changes[2].creationId!==receipt)
        }
        function test_agenda(){
            panel.present("calendar")
            ready()
            findChild(panel.contentItem,"newSchedule").click()
            findChild(panel.contentItem,"scheduleTitle").text="Garden"
            findChild(panel.contentItem,"scheduleTime").text="2030-02-30 15:10"
            findChild(panel.contentItem,"saveSchedule").click()
            compare(root.changes.length,0)
            findChild(panel.contentItem,"scheduleTime").text="2030-02-28 15:10"
            findChild(panel.contentItem,"saveSchedule").click()
            compare(root.changes.length,1)
            compare(root.changes[0].title,"Garden")
            compare(root.changes[0].at,new Date(2030,1,28,15,10).getTime())
            ready()
        }
    }
}
