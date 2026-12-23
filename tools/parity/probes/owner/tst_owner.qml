import QtQuick
import QtTest
import "Palettes.js" as Palette

Item {
    id:root
    width:960; height:540
    property bool systemStill:true
    property bool television:true
    readonly property var activeFocusItem:Window.window?.activeFocusItem
    readonly property bool linked:fixture.session?.browserAvailable ?? false
    property string outfitFamily:"Helvetica"
    property var finishColors:Palette.surfaces(Palette.solar(0),0,0,0)
    property var sky:Palette.daylight
    property color ink:finishColors.nightSelectedInk
    property color quietInk:finishColors.nightAccent

    // Drop just the first successful add acknowledgement, after Home
    // committed. Forward every other owner reply and change notification.
    property string lose:""
    property var receipts:[]
    property int edits:0
    signal householdReply(string id,var result)
    signal calendarChanged()
    function household(id,area,value) {
        if (area!=="agenda") return false
        if (value.op==="add") {
            if (!receipts.length) lose=id
            receipts.push(value.creationId)
        }
        if (value.op==="edit") ++edits
        return fixture.session.household(id,area,value)
    }
    Connections {
        target:fixture.session
        function onCalendarChanged() { root.calendarChanged() }
        function onHouseholdReply(id,result) {
            if (id===root.lose && result.due?.length===1) {
                root.lose=""
                root.householdReply(id,{error:"Lost reply"})
            } else root.householdReply(id,result)
        }
    }
    property var bells:[]
    Household {
        id:panel; host:root; session:root; allowTimerSounds:false
        onTimerCompleted:root.bells.push(fixture.measureBell())
    }
    Timer { interval:1000; repeat:true; running:root.linked; onTriggered:panel.calendarPulse() }
    TestCase {
        name:"OwnerCalendar"; when:windowShown
        function openHome() {
            verify(fixture.reopen())
            tryCompare(root,"linked",true,15000)
            verify(fixture.checkDevicesLink())
            panel.present("calendar")
            tryCompare(panel,"opened",true)
            ready()
        }
        function ready() {
            tryCompare(panel,"busy",false)
            verify(!panel.notice || panel.notice==="Saved to Calendar.",panel.notice)
        }
        function control(name) {
            const item=findChild(panel.contentItem,name)
            verify(!!item && item.visible && item.enabled,name)
            return item
        }
        function click(name) {
            const item=control(name)
            item.forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Select)
        }
        function fill(title,stamp) {
            click("newSchedule")
            control("scheduleTitle").text=title
            control("scheduleTime").text=panel.localTime(stamp)
        }
        function save() {
            click("saveSchedule")
            ready()
            verify(!panel.adding)
        }
        function timerOutsideCalendar(sound) {
            panel.allowTimerSounds=sound
            const before=panel.dueCount
            panel.startTimer(3)
            tryCompare(panel,"opened",true)
            tryCompare(panel,"busy",false)
            verify(panel.timerAt>Date.now())
            click("householdBack")
            tryCompare(panel,"visible",false)
            tryCompare(panel,"dueCount",before+1,10000)
            if (sound) tryVerify(()=>root.bells.length===1)
            panel.present("calendar")
            tryCompare(panel,"opened",true)
            ready()
            compare(panel.agenda.due.length,before+1)
            const timer=panel.agenda.due.find(item=>item.timerSeconds===3)
            verify(!!timer)
            click("finish_"+timer.id)
            ready()
            compare(panel.dueCount,before)
            panel.close()
            tryCompare(panel,"visible",false)
        }
        function test_schedule() {
            openHome()
            compare(panel.agenda.items.length,0)
            fill("Water the orchids",Date.now()-60000)
            click("saveSchedule")
            tryCompare(panel,"notice","Lost reply")
            verify(panel.adding)
            save()
            compare(root.receipts.length,2)
            verify(!!root.receipts[0])
            compare(root.receipts[1],root.receipts[0])
            const saved=panel.agenda
            const receipt=[saved.items.length,saved.due.length,saved.history.length]
            click("snooze_"+saved.due[0].id)
            ready()
            compare(panel.agenda.items[0].at-panel.agenda.history[0].at,600000)
            compare(panel.agenda.due.length,0)

            const next=new Date()
            next.setDate(next.getDate()+1)
            next.setHours(12,0,0,0)
            fill("Check seedlings",next.getTime())
            click("scheduleKind")
            click("scheduleRepeat")
            click("scheduleDays")
            save()
            fill("Garden club",next.getTime())
            click("scheduleKind")
            click("scheduleKind")
            click("scheduleRepeat")
            click("scheduleRepeat")
            save()
            const event=panel.agenda.items.find(item=>item.kind==="event")
            compare(event.at,next.getTime())
            click("editSchedule_"+event.id)
            control("scheduleTitle").text="Discard this"
            click("householdBack")
            ready()
            compare(root.edits,0)
            click("editSchedule_"+event.id)
            compare(control("scheduleTitle").text,"Garden club")
            control("scheduleTitle").text="Garden club meeting"
            click("scheduleRepeat")
            click("scheduleRepeat")
            save()
            compare(root.edits,1)
            fill("Old reminder",Date.now()-300000)
            click("scheduleMissed")
            save()

            panel.close()
            tryCompare(panel,"visible",false)
            openHome()
            const task=panel.agenda.items.find(item=>item.kind==="task")
            compare(task.repeat,"daily")
            const updated=panel.agenda.items.find(item=>item.id===event.id)
            click("editSchedule_"+event.id)
            const edited=[control("scheduleTitle").text,panel.repeats[control("scheduleRepeat").index],
                          updated.at===event.at && control("scheduleTime").text===panel.localTime(event.at)]
            click("householdBack")
            ready()
            click("activityView")
            const rows=control("agendaRows")
            const history=[]
            for (let i=0;i<rows.count;++i) history.push(rows.itemAt(i).modelData.state)
            panel.close()
            tryCompare(panel,"visible",false)
            timerOutsideCalendar(true)
            timerOutsideCalendar(false)
            panel.allowTimerSounds=true
            panel.present("calendar")
            ready()
            compare(root.bells.length,1)
            console.log("HOUSEHOLD_UI "+JSON.stringify({"retry-save":receipt,"timer-sound":root.bells[0],
                "calendar-edit":edited,schedule:[task.condition,event.repeat,history]}))
            panel.close()
        }
    }
}
