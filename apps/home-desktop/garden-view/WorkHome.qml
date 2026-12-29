pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

// All six professional desks operate on the user's actual destinations.
// Keep the layout independent of content, identity, and network access.
Rectangle {
    id:work
    objectName:"workHome"
    required property var desk
    readonly property string design:desk.style
    readonly property bool office:design==="office"
    readonly property bool ledger:design==="ledger"
    readonly property bool edition:design==="edition"
    readonly property bool plans:design==="blueprint"
    readonly property bool research:design==="research"
    readonly property bool board:design==="boardroom"
    readonly property bool light:office || research || edition
    readonly property color ink:desk.ink
    readonly property color accent:desk.light
    readonly property color paper:office?"#f3f6fc":edition?"#f7f4eb":research?"#ecf2ee":"#fcfaf4"
    readonly property color textInk:light?ink:paper
    readonly property color line:Qt.alpha(textInk,.24)
    readonly property string face:ledger||plans ? desk.mono : edition||board ? desk.book : desk.sans
    readonly property var help:["Browse files and projects","Launch a tool","Create a project","Explore connections","Ask your assistant","Manage home preferences","Change the interface"]
    readonly property var shortLabel:["Browse","Launch","Create","Explore","Ask","Manage","Personalize"]
    readonly property var marks:["▤","⊞","✎","◎","◉","⚙","◐"]
    color:light ? paper : ink
    function focusKey(index) { choices.itemAt(index)?.forceActiveFocus(Qt.TabFocusReason) }
    function move(dx,dy) {
        const jump=research?4:plans?3:1
        let next=desk.cursor+dx+dy*jump
        if (jump>1 && dy && (next<0 || next>6)) next=dy>0?desk.cursor%jump:desk.cursor+jump*(Math.floor((6-desk.cursor)/jump))
        desk.pick(next)
    }
    component Copy:Text {
        color:work.textInk; font.family:work.face; font.pixelSize:16; textFormat:Text.PlainText
        verticalAlignment:Text.AlignVCenter
    }
    component Small:Copy { font.family:work.desk.mono; font.pixelSize:12; font.letterSpacing:1; font.bold:true }
    component Line:Rectangle { height:1;color:work.line }
    component Brand:Copy { text:"Crux Garden";font.pixelSize:28 }
    Item {
        width:960; height:540; anchors.centerIn:parent
        scale:Math.min(work.width/width,work.height/height)
        Item {
            anchors.fill:parent; visible:work.office
            Rectangle { width:265;height:540;color:work.ink }
            Brand {x:36;y:42;color:work.paper;font.bold:true;font.pixelSize:29}
            Rectangle {
                x:304;y:49;width:616;height:442;radius:20;color:"white"
                Small {x:34;y:32;text:"HOME   /   "+work.desk.commands[work.desk.cursor].toUpperCase(); color:work.ink}
                Rectangle {
                    x:34;y:103;width:548;height:158;radius:12;clip:true
                    gradient:Gradient {
                        orientation:Gradient.Horizontal
                        GradientStop { position:0;color:work.ink }
                        GradientStop { position:1;color:"#0069dc" }
                    }
                    Repeater {model:13
                        Rectangle {
                            required property int index
                            x:204+index*13;y:-44+index*4; width:285;height:270
                            radius:48;rotation:index*5+work.desk.cursor*8
                            color:"transparent"; border.color:work.accent; border.width:1
                        }
                    }
                    Copy {x:35;anchors.verticalCenter:parent.verticalCenter;font.pixelSize:75;text:work.marks[work.desk.cursor];color:work.paper}
                }
                Copy {x:34;y:295;text:work.desk.commands[work.desk.cursor];font.pixelSize:44;font.bold:true}
                Copy {x:34;y:359;text:work.help[work.desk.cursor];font.pixelSize:20}
            }
        }
        Item {
            visible:work.ledger; anchors.fill:parent
            Brand {x:36;y:35;font.bold:true}
            Small {x:675;y:45;text:"WORKSPACE    /    DIRECTORY";color:work.accent}
            Line {x:36;y:90;width:888;color:work.accent}
            Small {x:56;y:112;text:"ID      DESTINATION"}
            Small {x:370;y:112;text:"ACTION"}
            Small {x:818;y:112;text:"SHORTCUT"}
            Line {x:36;y:473;width:888}
            Small {x:52;y:492;text:"↑ ↓   SELECT          ↵   OPEN          1–7   GO TO";color:work.accent}
        }
        Item {
            anchors.fill:parent;visible:work.edition
            Small { x:45;y:35;text:"CONTENTS     /     HOME" }
            Small { x:783;y:35;text:"DIGITAL EDITION" }
            Line {x:45;y:63;width:870;color:work.ink;height:3}
            Brand {x:38;y:60;font.pixelSize:81;font.letterSpacing:-5}
            Line {x:45;y:162;width:870;color:work.ink}
            Rectangle {
                x:45;y:189;width:329;height:305;color:"#c84430"
                Small{x:19;y:20;text:"SECTION";color:work.paper}
                Copy {x:9;y:24;text:"0"+(work.desk.cursor+1);font.pixelSize:169;font.italic:true;color:work.paper}
                Copy {x:21;y:256;text:work.help[work.desk.cursor];font.pixelSize:18;color:work.paper}
            }
        }
        Item {
            anchors.fill:parent;visible:work.plans
            Canvas {
                anchors.fill:parent
                onPaint:{
                    const c=getContext("2d")
                    c.clearRect(0,0,width,height)
                    c.strokeStyle=Qt.alpha(work.accent,.20)
                    for(let x=0;x<960;x+=20) { c.beginPath();c.moveTo(x,0);c.lineTo(x,540);c.stroke() }
                    for(let y=0;y<540;y+=20) { c.beginPath();c.moveTo(0,y);c.lineTo(960,y);c.stroke() }
                    c.strokeStyle=work.accent
                    for(let x=0;x<3;x++){
                        c.beginPath();c.ellipse(635+x*34,287,121,121);c.stroke()
                    }
                }
            }
            Rectangle {x:20;y:20;width:920;height:500;color:"transparent";border.color:work.accent}
            Small {x:48;y:46;text:"HOME   /   PLAN VIEW";color:work.accent}
            Brand {x:46;y:69;font.pixelSize:36;font.bold:true}
            Small {x:660;y:82;text:"SECTION  0"+(work.desk.cursor+1)+"     /     07"}
            Line{x:20;y:442;width:920;color:work.accent}
            Copy{x:52;y:468;text:work.help[work.desk.cursor];font.pixelSize:19}
            Small{x:722;y:474;text:"CG   —   SHEET 01"}
        }
        Item {
            visible:work.research;anchors.fill:parent
            Small{x:52;y:43;text:"WORKSPACE     /     INDEX";color:work.ink}
            Brand{x:49;y:70;font.pixelSize:44;font.bold:true}
            Rectangle { x:700;y:52;width:202;height:52;radius:26;color:work.ink
                Copy {anchors.centerIn:parent;text:work.desk.commands[work.desk.cursor]+"   →";color:work.paper;font.bold:true}
            }
            Line {x:52;y:148;width:850}
            Small {x:729;y:345;text:"SELECTED"}
            Copy {x:729;y:379;width:161;wrapMode:Text.Wrap;text:work.help[work.desk.cursor];font.pixelSize:21}
        }
        Item {
            anchors.fill:parent;visible:work.board
            Rectangle {
                x:0;y:0;width:426;height:540;clip:true
                gradient:Gradient {
                    GradientStop {position:0;color:Qt.lighter(work.ink,2)}
                    GradientStop {position:1;color:Qt.darker(work.ink,1.6)}
                }
                Repeater {
                    model:22
                    Rectangle {
                        required property int index
                        width:360;height:580;radius:180;color:"transparent"; border.color:Qt.alpha(work.accent,.36)
                        x:50+index*9;y:269-index*4;rotation:22-index
                    }
                }
                Small { x:50;y:68;text:"PRIVATE OFFICE";color:work.accent }
                Brand { x:48;y:104;font.pixelSize:53 }
                Copy { x:52;y:192;font.italic:true;text:work.help[work.desk.cursor];font.pixelSize:18;color:work.accent }
            }
        }
        Repeater {
            id:choices
            model:work.desk.commands
            C.Button {
                id:action
                required property int index
                required property string modelData
                readonly property bool current:work.desk.cursor===index
                readonly property string ordinal:"0"+(index+1)
                readonly property color fg:work.office?work.paper:work.research&&current?work.paper:
                    (work.ledger||work.plans)&&current?work.ink:work.edition&&current?"#aa2b19":
                    work.board&&current?work.accent:work.textInk
                objectName:"artHome_"+modelData
                text:modelData
                padding:0
                x:work.office?20:work.ledger?36:work.edition?404:work.plans?50+(index%3)*181:work.research?52+(index%4)*217:482
                y:work.office?118+index*53:work.ledger?141+index*47:work.edition?186+index*44:work.plans?142+Math.floor(index/3)*93:work.research?182+Math.floor(index/4)*156:57+index*61
                width:work.office?225:work.ledger?888:work.edition?511:work.plans?163:work.research?199:419
                height:work.office?47:work.ledger?47:work.edition?44:work.plans?78:work.research?141:61
                onClicked:work.desk.launch(index)
                onActiveFocusChanged:if(activeFocus)work.desk.cursor=index
                HoverHandler { onPointChanged:if(hovered && work.visible && work.enabled) action.forceActiveFocus(Qt.MouseFocusReason) }
                Keys.onReturnPressed:event=>{ if(!event.isAutoRepeat)click() }
                Keys.onEnterPressed:event=>{ if(!event.isAutoRepeat)click() }
                Keys.onSelectPressed:event=>{ if(!event.isAutoRepeat)click() }
                background:Rectangle {
                    radius:work.office?10:work.research?16:0
                    color:work.office?(action.current?Qt.lighter(work.ink,1.8):"transparent"):
                        work.research?(action.current?work.ink:"white"):
                        work.plans||work.ledger?(action.current?work.accent:work.ink):"transparent"
                    border.width:work.plans?1:0;border.color:work.accent
                    Line {visible:work.edition||work.ledger||work.board; width:parent.width;anchors.bottom:parent.bottom}
                }
                contentItem:Item {
                    Copy {
                        x:work.office?16:work.ledger?20:work.plans||work.research?14:3
                        y:work.plans||work.research?12:0
                        height:work.plans||work.research?24:parent.height
                        font.family:work.office?work.desk.sans:work.desk.mono
                        font.pixelSize:work.office?21:14
                        text:work.office?work.marks[action.index]:action.ordinal
                        color:action.fg
                    }
                    Copy {
                        x:work.research||work.plans?14:work.ledger?90:work.office?54:51
                        height:work.research?45:work.plans?35:parent.height
                        anchors.bottom:parent.bottom; anchors.bottomMargin:work.research?12:work.plans?5:0
                        font.pixelSize:work.ledger?18:work.board?26:work.edition?23:work.research?24:18
                        font.bold:work.office||work.research||work.ledger
                        font.italic:work.edition&&action.current
                        text:work.ledger?action.text.toUpperCase():action.text
                        color:action.fg
                    }
                    Copy {
                        visible:work.ledger; x:334;height:parent.height
                        text:work.help[action.index];color:action.fg
                    }
                    Copy {
                        visible:work.ledger || action.current
                        x:parent.width-42; height:work.research||work.plans?46:parent.height
                        font.family:work.desk.sans;font.pixelSize:19
                        text:work.ledger?String(action.index+1):"→";color:action.fg
                    }
                }
            }
        }
    }
}
