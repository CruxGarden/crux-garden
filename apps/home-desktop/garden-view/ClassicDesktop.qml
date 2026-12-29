pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C
import "Classic.js" as Style

// Only the shell changes. Commands resolve through the same local destinations
// as the Plasma shelf, including hidden/unavailable app filtering.
FocusScope {
    id: desk
    required property var host
    property bool welcome:true
    property bool minimized:false
    property bool menu:false
    readonly property bool apps:host.activeTab===2
    readonly property bool showing:(apps || welcome) && !minimized
    readonly property var shortcuts:["Home","Library","Apps","Gyro","Mood","Settings"]
    readonly property var programs:["Home","Builder","Atlas","Library","Apps","Mood","Settings"]
    readonly property real density:Screen.devicePixelRatio || 1
    readonly property real fit:Math.min(width/640,height/480)
    readonly property real factor:Math.max(.2,Math.floor(fit*density)/density || fit)
    function focusDefault() {
        if (!visible || !enabled) return
        const choice=menu ? entries.itemAt(0) : showing ?
            (apps ? applications.itemAt(0) : closeWelcome) : start
        if (choice) choice.forceActiveFocus(Qt.TabFocusReason)
    }
    function dismiss() {
        if (menu) menu=false
        else if (apps && !minimized) host.showSection(0)
        else if (showing) welcome=false
        else menu=true
        Qt.callLater(focusDefault)
    }
    function launch(role) {
        menu=false
        minimized=false
        if (role==="home") { welcome=true; if (apps) host.showSection(0) }
        else if (role==="apps") host.showSection(2)
        else if (role==="library") host.openLibrary()
        else if (role==="atlas") host.openMap()
        else if (role==="mood") host.openMood()
        else host.visitView(role)
        Qt.callLater(focusDefault)
    }
    onAppsChanged: { minimized=false; Qt.callLater(focusDefault) }
    onVisibleChanged: if (visible) Qt.callLater(focusDefault)
    onEnabledChanged: if (enabled) Qt.callLater(focusDefault)
    Component.onCompleted: Qt.callLater(focusDefault)
    Keys.onEscapePressed:dismiss()
    Keys.onBackPressed:dismiss()
    Keys.onPressed:event=>{
        const step=[Qt.Key_Left,Qt.Key_Up].includes(event.key) ? -1 :
            [Qt.Key_Right,Qt.Key_Down].includes(event.key) ? 1 : 0
        if (!step) return
        const choices=[]
        function append(items) {
            for(let i=0;i<items.count;++i) choices.push(items.itemAt(i))
        }
        if (menu) append(entries)
        else {
            append(icons)
            if(showing && apps) append(applications)
            else if(showing) choices.push(make,library,atlas,closeWelcome)
            choices.push(start)
            if (task.visible) choices.push(task)
        }
        const at=choices.findIndex(item=>item.activeFocus)
        const next=choices[(at+step+choices.length)%choices.length]
        if (next) next.forceActiveFocus(Qt.TabFocusReason)
        event.accepted=true
    }

    Rectangle { anchors.fill:parent; color:Style.desktop }
    MouseArea { anchors.fill:parent; onClicked:desk.menu=false }
    Item {
        id: desktop
        transformOrigin:Item.TopLeft; scale:desk.factor
        width:Math.ceil(desk.width/scale); height:Math.ceil(desk.height/scale)
        Repeater {
            id:icons; model:desk.shortcuts
            ClassicTile {
                required property string modelData
                required property int index
                objectName:"classic_"+role
                desktop:true; role:modelData.toLowerCase(); text:modelData
                x:1; y:2+75*index
                onClicked:desk.launch(role)
            }
        }
        ClassicWindow {
            objectName:"classicWelcome"
            visible:desk.showing && !desk.apps
            width:488; height:345
            x:Math.floor((desktop.width-width)/2)
            y:Math.floor((desktop.height-28-height)/2)
            title:"Welcome"
            onDismissed:desk.dismiss()
            Image {
                x:20; y:34; source:"qrc:/classic/wordmark.png"; smooth:false
                Accessible.role:Accessible.StaticText; Accessible.name:"Welcome to Crux Garden"
            }
            ClassicBevel {
                x:17; y:68; width:332; height:257; inset:true
                Image { x:2; y:2; width:328; height:253; fillMode:Image.Tile; source:"qrc:/classic/weave.png"; smooth:false }
                Image { x:15; y:9; source:Style.icon("home"); smooth:false }
                Image { x:88; y:95; source:"qrc:/classic/monitor.png"; smooth:false }
                Text {
                    x:61; y:19; text:"Did you know..."; color:Style.ink
                    font.family:outfitFamily; font.pixelSize:11; font.bold:true; renderType:Text.NativeRendering
                }
                Text {
                    x:61; y:49; width:263; wrapMode:Text.Wrap
                    text:"Every project has a place in your Library.\nOpen Builder to make something new."
                    color:Style.ink; font.family:outfitFamily; font.pixelSize:11; renderType:Text.NativeRendering
                }
            }
            ClassicButton { id:make; objectName:"classicBuilder"; x:360; y:69; text:"Builder..."; onClicked:desk.launch("builder") }
            ClassicButton { id:library; objectName:"classicLibrary"; x:360; y:98; text:"Library..."; onClicked:desk.launch("library") }
            ClassicButton { id:atlas; objectName:"classicAtlas"; x:360; y:127; text:"Atlas..."; onClicked:desk.launch("atlas") }
            Rectangle { x:362; y:165; width:109; height:1; color:Style.shadow }
            Rectangle { x:362; y:166; width:110; height:1; color:Style.paper }
            ClassicButton { id:closeWelcome; x:360; y:180; text:"Close"; onClicked:desk.dismiss() }
        }
        ClassicWindow {
            visible:desk.showing && desk.apps
            width:488; height:Math.min(desktop.height-44,86+Math.ceil(applications.count/5)*74)
            x:Math.floor((desktop.width-width)/2); y:Math.floor((desktop.height-height-28)/2)
            title:"Apps"; onDismissed:desk.dismiss()
            ClassicBevel {
                x:10; y:31; width:parent.width-20; height:parent.height-65; inset:true
                Flickable {
                    anchors.fill:parent; anchors.margins:5; clip:true
                    contentWidth:width; contentHeight:programs.height; boundsBehavior:Flickable.StopAtBounds
                    id:appList
                    Grid {
                        id:programs; columns:5
                        Repeater {
                            id:applications; model:desk.host.apps
                            ClassicTile {
                                required property var modelData
                                width:90; height:74
                                role:modelData.role; text:modelData.title
                                objectName:"classicApp_"+role
                                onActiveFocusChanged:if(activeFocus)
                                    appList.contentY=Math.max(0,Math.min(y,Math.max(appList.contentY,y+height-appList.height)))
                                onClicked:{
                                    if (role==="builderApp") desk.host.runBuilderApp(modelData.id,true)
                                    else if (role==="moreApps") desk.host.openMap(false,desk.host.places.apps.id)
                                    else desk.launch(role)
                                }
                            }
                        }
                    }
                    C.ScrollBar.vertical:C.ScrollBar {}
                }
            }
            ClassicButton { x:parent.width-86; y:parent.height-29; width:76; text:"Close"; onClicked:desk.dismiss() }
        }
        Rectangle {
            y:desktop.height-height; width:desktop.width; height:28; color:Style.face
            Rectangle { y:1; width:parent.width; height:1; color:Style.paper }
            ClassicButton {
                id:start; objectName:"classicStart"
                x:2; y:4; width:54; height:22; strong:true
                text:"Start"; glyph:"home"; selected:desk.menu
                onClicked:{ desk.menu=!desk.menu; if(desk.menu) desk.focusDefault() }
            }
            ClassicButton {
                id:task; x:60; y:4; width:160; height:22; alignLeft:true
                visible:desk.apps || desk.welcome
                selected:!desk.minimized; strong:selected; text:desk.apps?"Apps":"Welcome"
                onClicked:{ desk.menu=false; desk.minimized=!desk.minimized; desk.focusDefault() }
            }
            ClassicBevel {
                x:parent.width-width-2; y:4; width:62; height:22; inset:true; fill:Style.face
                Text {
                    id:time; anchors.centerIn:parent
                    font.family:outfitFamily; font.pixelSize:11; color:Style.ink
                    text:Qt.formatTime(new Date(),"h:mm AP")
                    Timer {
                        interval:10000; repeat:true; running:desk.visible
                        onTriggered:time.text=Qt.formatTime(new Date(),"h:mm AP")
                    }
                }
            }
        }
        MouseArea {
            visible:desk.menu; width:parent.width; height:parent.height-28
            onClicked:desk.menu=false
        }
        ClassicBevel {
            visible:desk.menu
            x:2; y:desktop.height-height-24
            width:158; height:entries.count*40+6
            Rectangle {
                x:3; y:3; width:22; height:parent.height-6; color:Style.shadow
                Text {
                    anchors.bottom:parent.bottom; x:2; text:"Crux Garden"; rotation:-90
                    transformOrigin:Item.TopLeft; font.family:outfitFamily; font.pixelSize:17
                    color:Style.paper; font.bold:true
                }
            }
            Repeater {
                id:entries; model:desk.programs
                C.Button {
                    id:entry
                    required property string modelData
                    required property int index
                    objectName:"classicStart_"+modelData
                    x:26; y:3+40*index; width:129; height:40
                    text:modelData; padding:0
                    readonly property bool lit:activeFocus || hovered
                    background:Rectangle { color:entry.lit ? Style.title : Style.face }
                    contentItem:Item {
                        Image { x:4; y:4; source:Style.icon(entry.modelData.toLowerCase()); smooth:false }
                        Text {
                            x:43; anchors.verticalCenter:parent.verticalCenter; text:entry.text
                            font.family:outfitFamily; font.pixelSize:11; color:entry.lit ? Style.paper : Style.ink
                        }
                    }
                    Keys.onReturnPressed:event=>{ if(!event.isAutoRepeat) click() }
                    Keys.onEnterPressed:event=>{ if(!event.isAutoRepeat) click() }
                    Keys.onSelectPressed:event=>{ if(!event.isAutoRepeat) click() }
                    onClicked:desk.launch(modelData.toLowerCase())
                }
            }
        }
    }
}
