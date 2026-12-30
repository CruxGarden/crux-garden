pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C
import Crux.Map 1.0
import "Palettes.js" as Palette

// The parent supplies one bounded group of destinations. Turn changes
// keyboard focus only. Activation goes back through the caller's identity.
Item {
    id:start
    required property var choices
    required property var finish
    property string prefix:"atlasOrbit_"
    property string heading:""
    property bool compact:false
    property int initial:0
    signal opened(int index)
    signal up()
    signal down()
    RouteMotion { id:arrival; kind:RouteMotion.Page }
    readonly property int count:Math.max(1,choices?.length || 0)
    component Caption:Text {
        textFormat:Text.PlainText
        font.family:outfitFamily
        color:start.finish.nightSelectedInk
        elide:Text.ElideRight
    }
    Component.onCompleted:releaseAt=turn=Math.min(initial,Math.max(0,(choices?.length || 0)-1))
    onChoicesChanged:{
        glide.stop()
        releaseAt=turn=Math.min(initial,Math.max(0,(choices?.length || 0)-1))
    }
    // Keep the unwrapped turn during the gesture so crossing zero
    // never forces a trip back through the other four projects.
    property real turn:initial
    property real releaseAt:initial
    readonly property int current:((Math.round(releaseAt)%count)+count)%count
    // Read Home's animation clock so pause, reduced motion and captures
    // drive exactly the same pose. Never advance a hidden pane.
    required property real seconds
    readonly property real pulse:visible && !systemStill ? seconds*(2*Math.PI/18) : 0
    readonly property real frontY:.47+.136/(1-.36)
    readonly property real horizon:width<530 ? .345 : .37
    readonly property real diameter:Math.min(width*.29,height*.53,310)
    readonly property real stride:Math.max(85,width*.25)
    function focusTool() { tools.itemAt(current)?.forceActiveFocus(Qt.TabFocusReason) }
    function land(position) {
        glide.stop()
        releaseAt=Math.round(position)
        if (systemStill) turn=releaseAt
        else { glide.from=turn; glide.to=releaseAt; glide.start() }
        focusTool()
    }
    function step(by) { land(releaseAt+by) }
    function select(index) {
        const raw=(index-current+count)%count
        const by=raw>count/2 ? raw-count : raw
        if (by!==0) step(by)
        else if (index>=0 && index<choices.length) opened(index)
    }
    NumberAnimation { id:glide; target:start; property:"turn"; duration:arrival.enterSeconds*1000; easing.type:Easing.OutCubic }
    Caption {
        visible:!!start.heading
        anchors.horizontalCenter:parent.horizontalCenter
        y:start.compact ? 2 : start.height*.055
        font.pixelSize:Math.max(26,Math.min(52,start.height*.085))
        text:start.heading
    }
    DragHandler {
        enabled:start.count>1
        id:spin
        target:null
        property real origin:0
        yAxis.enabled:false
        onActiveChanged:{
            if (active) { glide.stop(); origin=start.turn }
            else start.land(start.turn-Math.max(-1,Math.min(1,centroid.velocity.x*.13/start.stride)))
        }
        onActiveTranslationChanged:if (active) start.turn=origin-activeTranslation.x/start.stride
    }
    WheelHandler {
        enabled:start.count>1
        id:wheel
        target:null
        property real delta:0
        onWheel:event=>{
            const d=event.pixelDelta.x || event.pixelDelta.y ? event.pixelDelta : event.angleDelta
            const amount=Math.abs(d.x)>Math.abs(d.y)?d.x:d.y
            delta+=amount
            if (Math.abs(delta)>=90) { start.step(delta>0?-1:1); delta=0 }
        }
    }
    // The projected footprint of the orbit falls just under each tool.
    Canvas {
        anchors.fill:parent; visible:start.count>1
        onWidthChanged:requestPaint()
        onHeightChanged:requestPaint()
        onVisibleChanged:if (visible) requestPaint()
        onPaint:{
            const ctx=getContext("2d")
            ctx.reset(); ctx.clearRect(0,0,width,height)
            const ink=Palette.swatches[1][5]
            const edge=Palette.swatches[1][9]
            for (let lane=0;lane<3;lane++) {
                ctx.beginPath()
                for (let i=0;i<=240;i++) {
                    const a=i*Math.PI/120, z=Math.cos(a), k=1/(1-.36*z)
                    const x=width*(.5+start.horizon*Math.sin(a)*k*(1-.023*lane))
                    const y=height*(.47+.136*z*k)+start.diameter*.64*k*(.43-.017*lane)
                    if (i===0) ctx.moveTo(x,y)
                    else ctx.lineTo(x,y)
                }
                ctx.strokeStyle=lane===1?edge:ink
                ctx.globalAlpha=lane===0?.36:.14
                ctx.lineWidth=lane===2?3:.85
                ctx.stroke()
            }
        }
    }
    Repeater {
        id:tools; model:start.choices
        C.Button {
            id:tool
            required property var modelData
            required property int index
            objectName:start.prefix+(modelData.key ?? modelData.kind)
            text:modelData.label; padding:0
            readonly property real angle:(index-start.turn)*Math.PI*2/start.count
            readonly property real depth:Math.cos(angle)
            readonly property real lens:1/(1-.36*depth)
            readonly property real size:start.diameter*.64*lens
            readonly property bool front:start.current===index
            readonly property real clock:start.pulse+index*1.72
            readonly property real cx:start.width*(.5+start.horizon*Math.sin(angle)*lens)
            readonly property real cy:start.height*(.47+.136*depth*lens)
            x:cx-width/2; y:cy-size/2
            width:Math.max(74,size); height:size+label.height-5
            z:depth+2

            focusPolicy:Qt.StrongFocus
            onClicked:if (!spin.active) start.select(index)
            Keys.onReturnPressed:event=>{ if (!event.isAutoRepeat) start.select(index) }
            Keys.onEnterPressed:event=>{ if (!event.isAutoRepeat) start.select(index) }
            Keys.onSelectPressed:event=>{ if (!event.isAutoRepeat) start.select(index) }
            Keys.onLeftPressed:start.step(-1)
            Keys.onRightPressed:start.step(1)
            Keys.onUpPressed:start.up()
            Keys.onDownPressed:start.down()
            background:Item {}
            contentItem:Item {
                AtlasSculpture {
                    contours: Palette.daylight.icons.figures[tool.modelData.kind] || Palette.daylight.icons.figures.generic
                    id:form
                    width:tool.size; height:width
                    anchors.horizontalCenter:parent.horizontalCenter
                    y:Math.sin(tool.clock*2)*height*.031
                    scale:tool.pressed?.95:tool.hovered?1.08:1
                    Behavior on scale { enabled:!systemStill; NumberAnimation { duration:arrival.enterSeconds*1000; easing.type:Easing.OutCubic } }
                    readonly property var hues:{
                        const a=Palette.swatches[0], b=Palette.swatches[1]
                        return [[a[9],a[5],b[9],a[7],b[6]], [a[8],a[5],b[8],a[9],b[9]],
                                [a[7],b[9],b[6],b[7],b[9]], [a[9],a[8],b[7],a[7],b[9]],
                                [b[7],a[8],a[5],a[9],b[6]]][tool.index%5]
                    }
                    readonly property real tilt:-30*Math.sin(tool.angle)+13*Math.sin(tool.clock)
                    function refresh() { pose(tool.modelData.kind,tilt,tool.clock,hues) }
                    onTiltChanged:refresh()
                    Component.onCompleted:refresh()
                }
                ControlFrost {
                    id:label
                    width:Math.min(Math.max(66,start.width*.21),toolName.implicitWidth+(tool.front?38:16))
                    height:Math.min(44,Math.max(30,start.height*.09))
                    anchors.bottom:parent.bottom; anchors.horizontalCenter:parent.horizontalCenter
                    bright:false; mood:start.finish
                    keyboard:tool.visualFocus; hovered:tool.hovered; pressed:tool.pressed
                    resting:true; chosen:tool.front
                    Caption {
                        id:toolName; anchors.centerIn:parent; width:Math.min(implicitWidth,label.width-14)
                        font.pixelSize:Math.max(13,Math.min(21,13+tool.lens*4))
                        text:tool.text; color:label.ink
                    }
                }
            }
        }
    }
}
