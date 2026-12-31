pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

// The scene never owns a route, an executable, or a private file.
FocusScope {
    id: shell
    required property var host
    readonly property var spec:host.art
    readonly property bool work:!!spec?.professional
    readonly property string style:spec?.layout || ""
    readonly property string number:spec?.number || ""
    readonly property string label:spec?.label || ""
    readonly property color ink:spec?.base || "black"
    readonly property color light:spec?.accent || "white"
    readonly property color paper:"#fffaf0"
    readonly property color stock:"#efe9d5"
    readonly property string mono:"Courier New"
    readonly property string book:"Georgia"
    readonly property string sans:"Arial"
    readonly property var commands:["Library","Apps","Builder","Atlas","Gyro","Settings","Mood"]
    readonly property var letters:["A","B","C","D","E","F","G"]
    readonly property bool chart:style==="chart"
    readonly property bool map:style==="map"
    readonly property bool radio:style==="radio"
    readonly property bool signalArt:style==="signal"
    readonly property bool journal:style==="journal"
    readonly property bool typeArt:style==="type"
    readonly property bool pop:style==="pop"
    readonly property bool pocket:style==="pocket"
    readonly property bool temple:style==="cathedral"
    readonly property var points:chart ?
        [[391,219],[545,105],[734,160],[658,274],[777,376],[548,400],[396,333]] :
        [[146,225],[293,129],[484,193],[655,122],[738,309],[447,364],[225,411]]
    property int cursor:0
    function pick(i) {
        cursor=(i+commands.length)%commands.length
        if (work) office.item?.focusKey(cursor)
        else keys.itemAt(cursor)?.forceActiveFocus(Qt.TabFocusReason)
    }
    function move(dx,dy) {
        if (work) { office.item?.move(dx,dy);return }
        if (pop) {
            const next=cursor+(dy ? 2*dy : dx)
            pick(next<0 ? commands.length-1 : next>=commands.length ? 0 : next)
            return
        }
        if (!chart && !map) { pick(cursor+dx+dy); return }
        const from=points[cursor]
        let best=-1,score=Infinity
        for (let i=0;i<points.length;++i) {
            const x=points[i][0]-from[0],y=points[i][1]-from[1]
            if (dx*x+dy*y<=0) continue
            const distance=Math.hypot(x,y)+Math.abs(x*dy-y*dx)*1.5
            if(distance<score) {score=distance; best=i}
        }
        if(best>=0) pick(best)
    }
    function launch(index) {
        switch(index) {
        case 0:host.openLibrary();break
        case 1:host.showSection(2);break
        case 2:host.visitView("builder");break
        case 3:host.openMap();break
        case 4:host.visitView("gyro");break
        case 5:host.visitView("settings");break
        case 6:host.openMood();break
        }
    }
    function focusEntry() { if (enabled && visible) pick(cursor) }
    Component.onCompleted:Qt.callLater(focusEntry)
    onSpecChanged:{ cursor=0; Qt.callLater(focusEntry) }
    onVisibleChanged:if(visible) Qt.callLater(focusEntry)
    onEnabledChanged:if(enabled) Qt.callLater(focusEntry)
    Keys.onPressed:event=>{
        if (style==="ledger" && event.key>=Qt.Key_1 && event.key<=Qt.Key_7) {
            launch(event.key-Qt.Key_1)
            event.accepted=true
        }
    }
    Keys.onUpPressed:move(0,-1)
    Keys.onDownPressed:move(0,1)
    Keys.onLeftPressed:move(-1,0)
    Keys.onRightPressed:move(1,0)
    Keys.onEscapePressed:host.openMood()
    Keys.onBackPressed:host.openMood()
    component Type: Text {
        font.family:shell.mono; font.pixelSize:13
        color:shell.paper; textFormat:Text.PlainText
        verticalAlignment:Text.AlignVCenter
    }
    component Rule: Rectangle { color:shell.light; height:1 }
    Loader {
        id:office
        active:shell.work
        anchors.fill:parent
        sourceComponent:WorkHome { desk:shell }
        onLoaded:Qt.callLater(shell.focusEntry)
    }
    Item {
        visible:!shell.work
        width:960; height:540; anchors.centerIn:parent
        scale:Math.min(shell.width/width,shell.height/height)
        Item {
            anchors.fill:parent; visible:shell.signalArt
            Repeater {
                model:shell.signalArt ? 135 : 0
                Rectangle { width:960; height:1; required property int index; y:index*4; color:Qt.alpha(shell.ink,.24) }
            }
            Type { x:54; y:45; text:shell.label.toUpperCase(); color:shell.light; font.bold:true; font.letterSpacing:3 }
            Repeater {
                model:3
                Type {
                    required property int index
                    x:47+(index===0 ? -4 : index===1 ? 5 : 0)
                    y:152+(index===0 ? 2 : 0)
                    width:490; fontSizeMode:Text.HorizontalFit; minimumPixelSize:44
                    text:shell.commands[shell.cursor].toUpperCase(); font.family:shell.sans; font.weight:Font.Black
                    font.pixelSize:98; font.letterSpacing:-5; lineHeight:.86
                    color:[shell.light,"#ff316a",shell.paper][index]
                    id:band
                    transform:Translate {
                        SequentialAnimation on x {
                            id:wobble; running:false
                            NumberAnimation { to:14*(band.index-1); duration:55 }
                            NumberAnimation { to:0; duration:190; easing.type:Easing.OutCubic }
                        }
                    }
                    Connections { target:shell; function onCursorChanged(){ if(shell.signalArt && !systemStill) wobble.restart() } }
                }
            }
            Repeater {
                model:[0,1,2]
                Rule { required property int index; x:48+index*47; y:202+index*3; width:[182,354,271][index]; height:3; color:index===0?shell.ink:shell.light }
            }
            Type { x:54; y:363; text:"CH  "+shell.number+"   /   0"+(shell.cursor+1); font.letterSpacing:2 }
            Repeater {
                model:7
                Rule { required property int index; x:55+index*40; y:395; width:36; height:index===shell.cursor?9:2 }
            }
        }
        Item {
            anchors.fill:parent; visible:shell.map || shell.chart
            Canvas {
                id:plot
                anchors.fill:parent
                onVisibleChanged:if(visible) requestPaint()
                Connections { target:shell; function onSpecChanged(){ if(shell.chart||shell.map) plot.requestPaint() } }
                onPaint:{
                    const ctx=getContext("2d")
                    ctx.clearRect(0,0,width,height)
                    ctx.strokeStyle=Qt.alpha(shell.paper,.54)
                    if (shell.chart) {
                        for(let r=60;r<288;r+=52){
                            ctx.beginPath(); ctx.arc(620,266,r,0,Math.PI*2);ctx.lineWidth=.5;ctx.stroke()
                        }
                        ctx.fillStyle=shell.paper
                        for(let i=1;i<=84;i++)ctx.fillRect(50+(i*79)%860,32+(i*i*31)%470,i%3?1:2,1)
                    } else {
                        ctx.lineWidth=.45
                        for(let i=0;i<32;i++) {ctx.beginPath();ctx.moveTo(i*32,0);ctx.lineTo(i*32,height);ctx.stroke()}
                        for(let i=0;i<17;i++) {ctx.beginPath();ctx.moveTo(0,i*32);ctx.lineTo(width,i*32);ctx.stroke()}
                    }
                    ctx.strokeStyle=shell.map?shell.light:shell.paper
                    ctx.lineWidth=shell.map?2:1
                    ctx.beginPath()
                    shell.points.forEach((pt,i)=>{
                        const x=pt[0]+10,y=pt[1]+20
                        if(!i)ctx.moveTo(x,y)
                        else{
                            if(shell.map)ctx.lineTo(x,shell.points[i-1][1]+20)
                            ctx.lineTo(x,y)
                        }
                    })
                    ctx.stroke()
                }
            }
            Rectangle {
                x:35; y:34; width:265; height:shell.chart?90:50
                color:Qt.alpha(shell.ink,.91)
                Type { x:17; y:16; text:shell.label.toUpperCase()+"  /  "+shell.number; color:shell.light; font.pixelSize:12; font.letterSpacing:1 }
                Type { x:17; y:41; visible:shell.chart; text:"✦   "+shell.commands[shell.cursor]; font.family:shell.book; font.italic:true; font.pixelSize:21 }
            }
            Type { x:806; y:468; text:shell.chart?"✦   N   ✦":"N ↑  /  1 km"; font.bold:true }
        }
        Item {
            anchors.fill:parent; visible:shell.radio
            Type { x:48; y:49; text:"STEREO    /    "+shell.label.toUpperCase(); color:shell.light; font.letterSpacing:3 }
            Rectangle {
                x:36; y:276; width:888; height:223; radius:12
                border.color:Qt.alpha(shell.light,.65)
                gradient:Gradient { GradientStop { position:0; color:Qt.lighter(shell.ink,2.3) } GradientStop { position:.2; color:shell.ink } GradientStop { position:1; color:Qt.darker(shell.ink,2) } }
                Rectangle { x:22;y:18; width:665; height:104; color:Qt.darker(shell.ink,2.8); radius:6 }
                Repeater {
                    model:shell.radio?61:0
                    Rule {
                        required property int index
                        x:47+index*10.25; y:89; width:1; height:index%5?8:18
                        Type { visible:index%10===0; y:-28; x:-15; text:Math.round(88+index/3); font.pixelSize:16; color:shell.light }
                    }
                }
                Type { x:44; y:30; text:"FM    "+(88+shell.cursor*20/6).toFixed(1)+"      /      "+shell.commands[shell.cursor].toUpperCase(); font.letterSpacing:2; color:shell.light }
                Rule { width:3; height:92; x:47+shell.cursor*102.5; y:24; color:"#ff7642"; Behavior on x { enabled:!systemStill; NumberAnimation {duration:180} } }
                Rectangle {
                    x:713; y:19; width:151; height:151; radius:76; color:shell.ink; border.width:3; border.color:shell.light
                    rotation:-126+shell.cursor*42
                    Behavior on rotation { enabled:!systemStill; NumberAnimation{duration:180} }
                    Repeater { model:40; Item { required property int index; anchors.fill:parent; rotation:index*9; Rule { x:74; y:8; height:6; width:1 } } }
                    Rectangle { x:19; y:19; width:113; height:113; radius:57; color:Qt.lighter(shell.ink,2); Rule { x:55; y:4; width:3; height:23 } }
                    MouseArea {
                        anchors.fill:parent
                        onClicked:event=>shell.pick(shell.cursor+(event.x>width/2?1:-1))
                        onWheel:event=>shell.pick(shell.cursor+(event.angleDelta.y<0?1:-1))
                    }
                }
                Type { x:748; y:185; text:"T U N I N G"; color:shell.light }
            }
        }
        Item {
            anchors.fill:parent; visible:shell.journal; rotation:-2
            Rectangle { x:54; y:38; width:380; height:482; color:Qt.alpha(shell.ink,.65) }
            Rectangle {
                x:48; y:30; width:380; height:482; color:shell.stock
                Rule { x:34; height:parent.height; width:1; color:"#b66d58" }
                Repeater { model:12; Rectangle { required property int index; x:8; y:15+40*index; width:12; height:12; radius:6; color:shell.ink } }
                Type { x:53; y:25; text:"FIG. "+shell.number+"   /   "+shell.label.toUpperCase(); color:shell.ink; font.pixelSize:12; font.letterSpacing:1 }
                Type { x:51; y:54; text:shell.commands[shell.cursor]; font.pixelSize:46; font.family:shell.book; font.italic:true; color:shell.ink }
                Rule { x:53; y:118; width:295; height:2; color:shell.ink }
            }
        }
        Item {
            visible:shell.pocket
            x:65; y:31
            Rectangle { x:6; y:8; width:352; height:468; radius:31; color:Qt.darker(shell.ink,2) }
            Rectangle {
                width:352; height:468; radius:31; color:Qt.lighter(shell.ink,1.8); border.width:3; border.color:shell.ink
                Rectangle {
                    x:20; y:21; width:312; height:342; radius:9; color:shell.light; border.width:11; border.color:shell.ink
                    Type { x:28;y:25;text:shell.commands[shell.cursor].toUpperCase(); font.pixelSize:27; font.bold:true; color:shell.ink; font.letterSpacing:2 }
                    Type { x:244;y:32;text:"▮▮▮"; color:shell.ink }
                    Rule { x:28;y:61; width:256; height:3; color:shell.ink }
                }
                Repeater { model:2; Rule { required property int index; x:57; y:404; height:20; width:68; rotation:index*90; color:shell.ink } }
                Repeater { model:2; Rectangle { required property int index; x:219+index*53; y:400-index*22; width:43; height:43; radius:22; color:shell.light
                    Type { anchors.centerIn:parent; text:parent.index?"A":"B"; font.bold:true; font.pixelSize:19; color:shell.ink }
                    MouseArea {anchors.fill:parent; onClicked:parent.index?shell.launch(shell.cursor):shell.host.openMood()}
                } }
            }
        }
        Item {
            visible:shell.temple; anchors.fill:parent
            Rectangle {
                anchors.horizontalCenter:parent.horizontalCenter; y:28; width:354; height:485
                radius:170; color:Qt.alpha(shell.ink,.82); border.color:shell.light
                Rectangle { anchors.fill:parent; anchors.margins:8; radius:168; color:"transparent"; border.color:Qt.alpha(shell.light,.52) }
                Type { y:30; anchors.horizontalCenter:parent.horizontalCenter; text:"✧"; font.pixelSize:42; color:shell.light }
                Type { y:82; anchors.horizontalCenter:parent.horizontalCenter; text:shell.commands[shell.cursor]; font.family:shell.book; font.pixelSize:40 }
                Type { y:137; anchors.horizontalCenter:parent.horizontalCenter; text:shell.label.toUpperCase(); font.letterSpacing:4; color:shell.light }
                Type { y:439; anchors.horizontalCenter:parent.horizontalCenter; text:shell.number; font.family:shell.book; color:shell.light }
            }
        }
        Item {
            visible:shell.pop; anchors.fill:parent
            Type { x:58; y:151; width:410; fontSizeMode:Text.HorizontalFit; minimumPixelSize:44; rotation:-7; text:shell.commands[shell.cursor]; font.family:shell.sans; font.weight:Font.Black; font.pixelSize:99; lineHeight:.90; font.letterSpacing:-6; style:Text.Outline; styleColor:shell.ink }
            Rectangle { x:78;y:358;width:223;height:49;radius:26;rotation:5;color:shell.light;border.width:2;border.color:shell.ink
                Type {anchors.centerIn:parent;text:"✿   "+shell.label.toUpperCase();font.pixelSize:17;font.bold:true;color:shell.ink}
            }
        }
        Item {
            visible:shell.typeArt; anchors.fill:parent
            Type { x:46; y:35; text:shell.label.toUpperCase()+"   /   "+shell.number; font.bold:true; font.letterSpacing:3 }
            Type { x:39; y:174; width:455; fontSizeMode:Text.HorizontalFit; minimumPixelSize:44; text:shell.commands[shell.cursor]; font.family:shell.sans; font.pixelSize:113; font.weight:Font.Black; font.letterSpacing:-7; lineHeight:.89 }
            Rule { x:47; y:425; height:6; width:443 }
            Type { x:48; y:453; text:"0"+(shell.cursor+1)+"   /   07"; font.bold:true; font.pixelSize:16 }
        }
        Item {
            anchors.fill:parent; rotation:shell.journal?-2:0
            Repeater {
                id:keys; model:shell.commands
                C.Button {
                    id:key
                    required property string modelData
                    required property int index
                    readonly property bool lit:shell.cursor===index
                    readonly property bool plotted:shell.map || shell.chart
                    readonly property bool cards:shell.journal || shell.pocket
                    readonly property color idle:cards ? (shell.pocket?shell.light:shell.stock) : shell.pop ? shell.paper :
                        shell.temple ? "transparent" : Qt.alpha(shell.ink,.90)
                    readonly property color selected:cards || shell.pop ? shell.ink : shell.light
                    objectName:"artHome_"+modelData
                    text:modelData
                    x:plotted?shell.points[index][0]:shell.radio?58+index*96:shell.journal?101:shell.pocket?114:
                        shell.pop?505+(index%2)*183:shell.temple?367:shell.typeArt?575:639
                    y:plotted?shell.points[index][1]:shell.radio?416:shell.journal?158+45*index:shell.pocket?123+36*index:
                        shell.pop?113+Math.floor(index/2)*89:shell.temple?202+33*index:58+61*index
                    width:plotted?142:shell.radio?90:shell.journal?295:shell.pocket?255:shell.pop?164:shell.temple?226:shell.typeArt?340:266
                    height:plotted?40:shell.radio?55:shell.journal?43:shell.pocket?34:shell.pop?72:shell.temple?32:shell.typeArt?60:47
                    rotation:shell.journal?0:shell.pop?[7,-6,-4,5,6,-3,-6][index]:0
                    scale:lit && (shell.chart || shell.pop) ? 1.055 : 1
                Behavior on scale { enabled:!systemStill; NumberAnimation { duration:145; easing.type:Easing.OutCubic } }
                padding:0
                    onClicked:shell.launch(index)
                    onActiveFocusChanged:if(activeFocus)shell.cursor=index
                    HoverHandler { onPointChanged:if(hovered && shell.visible && shell.enabled) key.forceActiveFocus(Qt.MouseFocusReason) }
                    Keys.onReturnPressed:event=>{if(!event.isAutoRepeat)click()}
                    Keys.onEnterPressed:event=>{if(!event.isAutoRepeat)click()}
                    Keys.onSelectPressed:event=>{if(!event.isAutoRepeat)click()}
                    background:Rectangle {
                        color:key.lit?key.selected:key.idle
                        radius:shell.chart?22:shell.pop?(key.index%3?36:10):shell.radio?5:0
                        border.color:shell.pop?shell.ink:shell.light
                        border.width:shell.pop?3:shell.signalArt && !key.lit?1:0
                        Rule {visible:shell.journal || shell.typeArt; width:parent.width; anchors.bottom:parent.bottom; color:shell.journal?shell.ink:shell.light}
                        Rule {visible:shell.radio; width:parent.width-12; x:6; y:6; height:4; color:key.lit?shell.ink:Qt.alpha(shell.light,.34)}
                    }
                    contentItem:Type {
                        text:(key.plotted?(shell.chart?"✦  ":shell.letters[key.index]+"  "):shell.journal?"0"+(key.index+1)+"    ":
                            shell.pocket?(key.lit?"▶  ":"   "):shell.signalArt?"0"+(key.index+1)+"    ":"")+
                            (shell.signalArt || shell.radio || shell.pocket ? key.text.toUpperCase() : key.text)
                        font.family:shell.temple||shell.journal?shell.book:shell.pop||shell.typeArt?shell.sans:shell.mono
                        font.bold:!shell.temple && !shell.journal
                        font.italic:shell.journal || (shell.temple && key.lit)
                        font.pixelSize:shell.typeArt?31:shell.journal||shell.pop?22:shell.radio?14:shell.temple?20:shell.pocket?19:16
                        color:key.lit?(key.cards||shell.pop?shell.paper:shell.ink):key.cards||shell.pop?shell.ink:shell.paper
                        horizontalAlignment:shell.temple||shell.radio||shell.pop?Text.AlignHCenter:Text.AlignLeft
                        leftPadding:shell.temple||shell.radio||shell.pop?0:14
                    }
                }
            }
        }
    }
}
