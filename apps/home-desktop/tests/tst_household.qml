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
    property bool muted:false
    property bool silent:false
    property string outfitFamily:"Helvetica"
    property var finishColors:Palette.surfaces(Palette.solar(0),0,0,0)
    property var sky:Palette.daylight
    property color ink:finishColors.nightSelectedInk
    property color quietInk:finishColors.nightAccent
    property var changes:[]
    property var schedules:[]
    property string editError:""
    signal householdReply(string serial,var result)
    function household(serial,area,data) {
        if (!["tick","status","list"].includes(data.op)) changes.push(data)
        const due=schedules.filter(item=>item.due)
        if (data.op==="tick") {
            const timers=schedules.filter(item=>item.timerSeconds)
            Qt.callLater(()=>householdReply(serial,{count:due.length,timers,timerAt:timers[0]?.at}))
            return true
        }
        Qt.callLater(()=>householdReply(serial,area==="lights" ? {
            connected:true,applied:1,failedIds:[],lights:[{id:"light.a",name:"Lamp",state:"off"}],
            thermostats:["Den","Hall"].map(name=>({name,id:"climate."+name,state:"heat",current:65,
                target:68,min:55,max:85,unit:"°F",step:1,adjustable:true}))
        }:data.op==="edit" && editError ? {error:editError}:{items:schedules,due,history:[]}))
        return true
    }
    Household { id:panel; host:root; session:root; allowTimerSounds:!root.muted && !root.silent }
    SignalSpy { id:bell; target:panel; signalName:"timerCompleted" }
    TestCase {
        name:"Household";when:windowShown
        function ready(){ tryCompare(panel,"opened",true); tryCompare(panel,"busy",false) }
        function cleanup(){
            panel.close();tryCompare(panel,"visible",false)
            root.changes=[];root.schedules=[];root.editError="";root.television=false
            panel.updateTimers([],Date.now())
            root.muted=false;root.silent=false;bell.clear()
        }
        function timer(id,at,due=false) { return {id,at,due,timerSeconds:30,title:"Tea",kind:"reminder",repeat:"none"} }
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
            const at=Date.now()+60000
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
        function test_switch(){
            panel.present("smartHome")
            ready()
            findChild(panel.contentItem,"switch_light.a").click()
            compare(root.changes[0],{op:"setLight",id:"light.a",on:true})
            ready()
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
