pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

// Only the local Home owner resolves devices, schedules and permissions.
// A Gyro command opens a review. Only the Set control can change a target.
C.Popup {
    id: panel
    objectName: "household"
    required property var host
    required property var session
    property bool calendar: true
    property bool history: false
    property bool adding: false
    property var agenda: ({})
    property var devices: ({})
    property var selected: []
    property var proposal: null
    property string notice: ""
    property string request: ""
    property string action: ""
    property int serial: 0
    property int dueCount: 0
    property string pollId: ""
    readonly property bool busy: request!==""
    readonly property real u: television ? Math.max(1,Math.min(parent.width/960,parent.height/540)) : 1
    readonly property var lamps: devices.lights || []
    readonly property var thermostats: devices.thermostats || []
    function present(role) {
        if (visible) return
        calendar=role==="calendar"
        history=false; adding=false; proposal=null
        selected=[]; notice=""; devices={}; agenda={}
        open()
        send({op:calendar?"list":"status"})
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
    function allowed(item,t) {
        return item.adjustable && Number.isFinite(t) && t>=item.min && t<=item.max &&
            Math.abs((t-item.min)/item.step-Math.round((t-item.min)/item.step))<.0001
    }
    function send(value) {
        if (busy) return
        notice=""; action=value.op
        request="household-"+(++serial)
        if (!session.household(request,calendar?"agenda":"lights",value)) {
            request=""; notice="Reconnect to Home and try again."
        } else deadline.restart()
    }
    function handle(item,op) {
        const command={op,id:item.id,occurrence:item.occurrence}
        if (op==="snooze") command.at=Date.now()+600000
        send(command)
    }
    function refreshDue() {
        if (!host.linked || !session || busy || !host.visible) return
        if (visible && calendar && !adding && !history) { send({op:"list"}); return }
        pollId="household-"+(++serial)
        session.household(pollId,"agenda",{op:"tick"})
    }
    Timer { interval:15000; repeat:true; running:panel.host.linked; onTriggered:panel.refreshDue() }
    Timer {
        id:deadline; interval:22000
        onTriggered:{ panel.request=""; panel.notice="No reply. Refresh before trying again." }
    }
    Connections {
        target:panel.session
        function onHouseholdReply(id,result) {
            if (id===panel.pollId) {
                if (result.count!==undefined) panel.dueCount=result.count
                return
            }
            if (id!==panel.request) return
            deadline.stop()
            const op=panel.action
            panel.request=""
            if (result.error || result.status==="error") {
                panel.notice=result.error || "Unable to update. Refresh and try again."
                return
            }
            if (panel.calendar) {
                panel.dueCount=result.due.length
                if (JSON.stringify(panel.agenda)!==JSON.stringify(result)) panel.agenda=result
                if (op==="add") { panel.adding=false; title.clear(); panel.notice="Saved to Calendar." }
            } else {
                panel.devices=result
                panel.selected=panel.selected.filter(id=>panel.lamps.some(l=>l.id===id))
                if (op==="temperature" || op==="setLight") {
                    panel.notice=result.applied===1?"Change verified.":"Change not verified. Check the device."
                    if (op==="temperature" && result.applied===1) panel.proposal=null
                }
                if (op==="evening" || op==="retry") panel.notice=result.applied+" verified · "+result.failedIds.length+" to check"
            }
        }
    }
    parent:C.Overlay.overlay
    anchors.centerIn:parent
    width:Math.min(parent.width-24,560*u)
    height:Math.min(parent.height-32*u,(calendar?480:454)*u)
    padding:20*u
    modal:true; focus:true
    onOpened:{ back.forceActiveFocus(Qt.TabFocusReason); scroll.contentY=0 }
    onClosed:{ secret.clear(); panel.request=""; deadline.stop(); proposal=null; notice=""; devices={}; title.clear() }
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
        horizontalPadding:14*panel.u; verticalPadding:8*panel.u
        background:ControlFrost {
            bright:false; resting:true; chosen:button.checked; mood:panel.host.finishColors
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
        color:panel.host.ink; placeholderTextColor:panel.host.quietInk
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
        const y=next.mapToItem(body,0,0).y
        if (next===back) scroll.contentY=0
        else if (y<scroll.contentY) scroll.contentY=Math.max(0,y)
        else if (y+next.height>scroll.contentY+scroll.height) scroll.contentY=y+next.height-scroll.height
    }
    contentItem:Column {
        id:layout; spacing:9*panel.u
        Keys.onDownPressed:panel.stepFocus(true)
        Keys.onUpPressed:panel.stepFocus(false)
        Keys.onBackPressed:panel.close()
        Keys.onEscapePressed:panel.close()
        Item {
            id:heading; width:parent.width; height:back.height
            Copy { text:panel.calendar?"Calendar":"Smart Home"; font.pixelSize:panel.host.sky.topicTitle*panel.u; anchors.verticalCenter:parent.verticalCenter }
            Action { id:back; anchors.right:parent.right; text:"Back"; onClicked:panel.close() }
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
                    width:parent.width; visible:panel.calendar
                    Action { text:"Agenda"; checked:!panel.history&&!panel.adding; onClicked:{panel.history=false; panel.adding=false; panel.send({op:"list"})} }
                    Action { text:"New"; objectName:"newSchedule"; checked:panel.adding; onClicked:{
                        panel.history=false; panel.adding=true
                        when.text=Qt.formatDateTime(new Date(Date.now()+3600000),"yyyy-MM-dd hh:mm")
                        title.forceActiveFocus()
                    } }
                    Action { text:"Activity"; checked:panel.history; onClicked:{panel.history=true; panel.adding=false; panel.send({op:"list"})} }
                }
                Column {
                    width:parent.width; spacing:8*panel.u; visible:panel.calendar && panel.adding
                    Field { id:title; objectName:"scheduleTitle"; width:parent.width; placeholderText:"Title"; maximumLength:160 }
                    Hint { text:"Local date and time · YYYY-MM-DD HH:MM" }
                    Field { id:when; width:parent.width; objectName:"scheduleTime"; placeholderText:"When" }
                    Strip {
                        width:parent.width
                        Choice { id:kind; label:"Type"; entries:["Reminder","Task","Event"] }
                        Choice { id:repeat; label:"Repeat"; entries:["Once","Daily","Weekly"] }
                        Choice { id:days; label:"Days"; entries:["All","Weekdays","Weekends"] }
                        Choice { id:miss; label:"If missed"; entries:["Show latest","Skip after 1 min"] }
                    }
                    Hint { width:parent.width; text:"Home shows a reminder in the app. Change a choice by selecting it." }
                    Action {
                        text:"Save"; objectName:"saveSchedule"; enabled:!panel.busy
                        onClicked:{
                            const stamp=new Date(when.text.replace(" ","T"))
                            if (!Number.isFinite(stamp.getTime()) || Qt.formatDateTime(stamp,"yyyy-MM-dd hh:mm")!==when.text) {
                                panel.notice="Enter a valid local date and time."; return
                            }
                            panel.send({op:"add",kind:kind.entries[kind.index].toLowerCase(),title:title.text,at:stamp.getTime(),
                                repeat:["none","daily","weekly"][repeat.index],condition:["always","weekdays","weekends"][days.index],
                                missed:miss.index?"skip":"latest"})
                        }
                    }
                }
                Hint { visible:panel.calendar && !panel.adding && !items.count; text:panel.history?"No activity yet.":"No upcoming items." }
                Repeater {
                    id:items
                    model:!panel.calendar || panel.adding ? [] : (panel.history?panel.agenda.history:panel.agenda.items)||[]
                    delegate: Column {
                        id:row
                        required property var modelData
                        width:body.width; spacing:5*panel.u
                        Copy { width:parent.width; text:row.modelData.title }
                        Hint { width:parent.width; text:row.modelData.kind+" · "+Qt.formatDateTime(new Date(row.modelData.at),"ddd d MMM yyyy, h:mm AP")+" · "+
                            (panel.history?row.modelData.state:row.modelData.due?"Due":row.modelData.repeat==="none"?"Once":row.modelData.repeat) }
                        Strip {
                            width:parent.width; visible:!panel.history
                            Action { text:row.modelData.kind==="task"?"Complete":"Dismiss"; visible:row.modelData.due || row.modelData.kind==="task"
                                onClicked:panel.handle(row.modelData,row.modelData.kind==="task"?"complete":"dismiss") }
                            Action { text:"Snooze 10 min"; visible:!!row.modelData.due; onClicked:panel.handle(row.modelData,"snooze") }
                            Action { text:row.modelData.repeat==="none"?"Cancel":"Cancel series"; onClicked:panel.handle(row.modelData,"cancel") }
                        }
                    }
                }
                Column {
                    visible:!panel.calendar && !panel.devices.connected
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
                Strip {
                    visible:!panel.calendar && !!panel.devices.connected; width:parent.width
                    Action { text:"Refresh"; onClicked:panel.send({op:"refresh"}) }
                    Action { text:"Disconnect"; onClicked:panel.send({op:"disconnect"}) }
                }
                Hint {
                    width:parent.width; visible:!panel.calendar && !!panel.proposal
                    text:panel.proposal ? "Gyro · "+(panel.proposal.name||"Choose a thermostat")+" · "+panel.proposal.target+
                        (panel.proposal.unit||" degrees")+" requested. Check the target and unit before selecting Set." : ""
                }
                Hint { visible:!panel.calendar && !!panel.devices.connected && !panel.thermostats.length; text:"No thermostats found." }
                Repeater {
                    model:panel.thermostats
                    delegate:Column {
                        id:zone
                        required property var modelData
                        property var target:panel.proposed(modelData)
                        readonly property string unit:modelData.unit
                        readonly property bool valid:panel.allowed(modelData,target)
                        width:body.width; spacing:6*panel.u
                        function adjust(step) {
                            const next=Number((target+step*modelData.step).toFixed(3))
                            if (panel.allowed(modelData,next)) target=next
                        }
                        Copy { text:zone.modelData.name; width:parent.width }
                        Hint { width:parent.width; text:zone.modelData.id+" · "+zone.modelData.state+(zone.modelData.failed?" · Check thermostat":"") }
                        Copy { width:parent.width; text:"Now "+(zone.modelData.current??"—")+zone.unit+"   ·   Target "+(zone.modelData.target??"—")+zone.unit }
                        Hint {
                            visible:!zone.valid; width:parent.width
                            text:!zone.modelData.adjustable?"Read only · requires a single heat or cool target.":"Check the thermostat name, range and unit."
                        }
                        Strip {
                            visible:zone.valid; width:parent.width
                            Action { text:"−"; Accessible.name:"Lower target"; onClicked:zone.adjust(-1) }
                            Action { text:"+"; Accessible.name:"Raise target"; onClicked:zone.adjust(1) }
                            Action {
                                objectName:"setTemperature_"+zone.modelData.id
                                text:"Set "+(zone.target??"—")+zone.unit; enabled:!panel.busy && zone.valid
                                onClicked:panel.send({op:"temperature",id:zone.modelData.id,target:zone.target})
                            }
                        }
                    }
                }
                Column {
                    visible:!panel.calendar && !!panel.devices.connected
                    width:parent.width; spacing:6*panel.u
                    Copy { text:"Lights" }
                    Hint { width:parent.width; text:panel.lamps.length?
                        "Turn a light on or off, or select up to 16 for Evening. Compatible lights use 35% brightness and warm white.":"No lights found." }
                    Strip {
                        width:parent.width; visible:!!panel.lamps.length
                        Action { text:"Run Evening ("+panel.selected.length+")"; enabled:panel.selected.length>0 && !panel.busy
                            onClicked:panel.send({op:"evening",ids:panel.selected}) }
                        Action { text:"Retry failed lights"; visible:!!panel.devices.failedIds?.length; onClicked:panel.send({op:"retry"}) }
                    }
                }
                Repeater {
                    model:panel.lamps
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
                                text:lamp.chosen?"Remove from Evening":"Add to Evening"; checked:lamp.chosen
                                enabled:lamp.chosen || panel.selected.length<16
                                onClicked:panel.selected=lamp.chosen ? panel.selected.filter(id=>id!==lamp.modelData.id):panel.selected.concat([lamp.modelData.id])
                            }
                        }
                    }
                }
            }
        }
    }
}
