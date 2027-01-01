pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

// Local, even with AI off. Only the step name is remembered. All actions
// return to the ordinary owner, editor, network and conversation controls.
Column {
    id: flow
    required property var guide
    required property var identity
    readonly property var home:guide.host
    readonly property real unit:guide.unit
    readonly property bool wireless:guide.device && home.systemAccess
    readonly property var pages:[
        {key:"welcome", title:qsTr("Welcome"), cue:qsTr("I’m Gyro. Let’s set up your Home."),
         help:qsTr("This guide works offline. Resume or replay it from Get started in Settings.")},
        {key:"personalize", title:qsTr("Home name"), cue:qsTr("What should we call your Home?"),
         help:qsTr("Only your profile uses this name. Change it later in Profile.")},
        {key:"mood", title:qsTr("Mood"), cue:qsTr("Try a different light."),
         help:qsTr("Lighting and weather belong to you. Local time follows the clock.")},
        {key:"network", title:qsTr("Wi-Fi"), cue:qsTr("You can keep going offline."),
         help:qsTr("Choose a network on this device. If it fails, retry or skip this step.")},
        {key:"note", title:qsTr("New note"), cue:qsTr("Your notes and files live in Library."),
         help:qsTr("Give your note a title and save it. Use folders to keep related things together.")},
        {key:"find", title:qsTr("Atlas"), cue:home.guideNote ? qsTr("Find your way back to your note.") : qsTr("Explore your Library."),
         help:qsTr("Atlas opens on the left. Select a note to open it. Back returns here.")},
        {key:"talk", title:qsTr("Conversations"), cue:qsTr("Open a chat beside your work."),
         help:identity.profile.shared ? qsTr("Check the audience before sending. Shared is for people here. Guests need an invitation.") :
             qsTr("Opening a chat keeps your note private. Check who’s in the conversation before sending.")},
        {key:"finish", title:qsTr("Ready"), cue:qsTr("Your Home is ready."),
         help:guide.aiEnabled ? qsTr("Open Conversations to ask Gyro. This guide never sends a message.") :
             qsTr("AI is off. You can still use this local guide.")}
    ].filter(page=>page.key!=="network" || (wireless && !connected))
    property bool connected:false
    property int index:0
    readonly property var page:pages[Math.min(index,pages.length-1)]
    property bool details:false
    property bool failed:false
    readonly property bool naming:page.key==="personalize"
    readonly property bool first:page.key==="welcome"
    readonly property bool last:page.key==="finish"
    readonly property bool lighting:page.key==="mood"
    readonly property bool network:page.key==="network"
    readonly property var theme:({mood:{family:outfitFamily},finishColors:home.finishColors,immediate:systemStill})
    spacing:10*unit
    function start() {
        connected=wireless && identity.connected()
        const saved=identity.profile.desktopGuide
        const wanted=saved==="network" && (!wireless || connected) ? "note" : saved
        index=Math.max(0,pages.findIndex(p=>p.key===wanted))
        name.text=identity.profile.homeName
        next.forceActiveFocus(Qt.TabFocusReason)
    }
    function save(key,applyName=false) {
        const packet={op:"preferences",desktopGuide:key}
        if (applyName) packet.homeName=name.text
        const result=identity.transact(packet)
        failed=result?.profile?.desktopGuide!==key
        return !failed
    }
    function advance(direction,skip=false) {
        if (!guide.opened || guide.pending) return
        const key=page.key
        const target=direction>0 && (last || (first && skip)) ? "done" : pages[index+direction]?.key
        if (!target || !save(target,direction>0 && !skip && naming)) return
        if (target==="done") { guide.close(); return }
        if (naming && skip) name.text=identity.profile.homeName
        details=false
        if (direction>0 && !skip && ["note","find","talk"].includes(key)) {
            guide.choose("guide-"+key)
            return
        }
        index+=direction
        motion.replay()
        next.forceActiveFocus(Qt.TabFocusReason)
        guide.top()
    }
    function move(from,delta) {
        const controls=[next,explore,name,light,join,retry,more,skip,back].filter(c=>c.visible && c.enabled)
        const i=controls.indexOf(from)
        controls[(i+delta+controls.length)%controls.length]?.forceActiveFocus(Qt.TabFocusReason)
    }
    component Action:RouteButton {
        id:control
        host:flow.theme
        height:42*flow.unit
        showLabel:true
        Keys.onDownPressed:event=>flow.move(control,1)
        Keys.onUpPressed:event=>flow.move(control,-1)
        Keys.onRightPressed:event=>flow.move(control,1)
        Keys.onLeftPressed:event=>flow.move(control,-1)
        onActiveFocusChanged:if (activeFocus) flow.guide.reveal(control)
    }
    component Copy:Text {
        width:parent.width
        font.family:outfitFamily; font.pixelSize:16*flow.unit
        color:flow.home.ink
        wrapMode:Text.Wrap
        textFormat:Text.PlainText
    }
    RouteMotion { id:motion; kind:RouteMotion.Page }
    Row {
        width:parent.width;spacing:10*unit
        RouteGlyph { width:24*unit;height:width;glyph:"orbit";ink:flow.home.mint }
        Copy { width:parent.width-34*flow.unit; color:flow.home.quietInk; text:"Gyro   ·   "+(flow.index+1)+" / "+flow.pages.length }
    }
    Column {
        width:parent.width; spacing:8*flow.unit
        // Reserve the two network actions so the controls below stay put.
        height:Math.max(implicitHeight,176*flow.unit)
        opacity:motion.progress
        Copy { objectName:"guideTitle";text:flow.page.title;font.pixelSize:flow.home.sky.topicTitle*flow.unit }
        Copy { text:flow.page.cue }
        C.TextField {
            id:name
            visible:flow.naming
            objectName:"guideName";width:parent.width;height:44*flow.unit
            font.family:outfitFamily;font.pixelSize:17*flow.unit
            maximumLength:40; Accessible.name:qsTr("Home name");placeholderText:qsTr("Home name")
            color:field.ink;placeholderTextColor:field.secondary
            background:ControlFrost {
                id:field;mood:flow.home.finishColors;bright:false;keyboard:name.activeFocus;resting:true
            }
            function edit(){ if (flow.guide.device) keyboard.open();else if (next.enabled) next.click() }
            Keys.onReturnPressed:event=>edit()
            Keys.onSelectPressed:event=>edit()
            Keys.onDownPressed:event=>flow.move(name,1)
            Keys.onUpPressed:event=>flow.move(name,-1)
            onActiveFocusChanged:if (activeFocus) flow.guide.reveal(name)
        }
        Action {
            id:light;objectName:"guideLight";visible:flow.lighting;width:parent.width
            text:flow.home.lighting[flow.home.lightChoice]
            onClicked:flow.home.choose(2,(flow.home.lightChoice+1)%flow.home.lighting.length)
        }
        Action {
            id:join;objectName:"guideWifi";visible:flow.network;width:parent.width
            text:qsTr("Choose network");onClicked:flow.guide.choose("guide-wifi")
        }
        Action {
            id:retry;visible:flow.network;width:parent.width
            text:qsTr("Retry");onClicked:if (flow.identity.connected()) flow.advance(1);else join.forceActiveFocus()
        }
        Action {
            id:explore;objectName:"guideExplore";visible:flow.first;width:parent.width
            text:qsTr("Explore Home")
            onClicked:if (flow.save("done")) flow.guide.shortcuts()
        }
        Copy { visible:flow.details;text:flow.page.help;color:flow.home.quietInk }
        Copy { visible:flow.failed;text:qsTr("Couldn’t save. Try again.") }
    }
    Row {
        width:parent.width;spacing:8*unit
        Action {
            id:back;objectName:"guideBack";width:(parent.width-parent.spacing)/2
            text:qsTr("Back");enabled:!flow.first
            onClicked:flow.advance(-1)
        }
        Action {
            id:next;objectName:"guideNext";width:back.width;chosen:true
            text:flow.last ? qsTr("Done") : flow.network ? qsTr("Later") : qsTr("Next")
            enabled:!flow.naming || !!name.text.trim()
            onClicked:flow.advance(1)
        }
    }
    Row {
        width:parent.width;spacing:8*unit
        Action {
            id:more;objectName:"guideMore";width:back.width;resting:false
            text:flow.details ? qsTr("Less") : qsTr("Learn more")
            onClicked:{flow.details=!flow.details;Qt.callLater(()=>flow.guide.reveal(more))}
        }
        Action {
            id:skip;objectName:"guideSkip";width:back.width;resting:false
            visible:!flow.last && !flow.network
            text:qsTr("Skip");onClicked:flow.advance(1,true)
        }
    }
    C.Popup {
        id:keyboard
        modal:true;focus:true;parent:C.Overlay.overlay;anchors.centerIn:parent
        onOpened:pad.focusAt(0)
        onClosed:name.forceActiveFocus(Qt.TabFocusReason)
        background:Rectangle {color:flow.home.finishColors.inset;radius:flow.home.sky.sheetRadius}
        contentItem:Column {
            spacing:8
            Copy {width:pad.width;text:name.text; horizontalAlignment:Text.AlignHCenter}
            ProfilePad {id:pad;host:flow.theme;letters:true;entry:name;onDone:accepted=>keyboard.close()}
        }
    }
}
