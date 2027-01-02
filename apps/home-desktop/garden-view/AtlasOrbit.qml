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
    // Center the settled silhouette and caption bounds. The farthest card
    // depends on the page size, never on the turn or the breathing animation.
    readonly property real topInset:heading ? title.y+title.height : 0
    readonly property real room:Math.max(0,height-topInset)
    readonly property real captionHeight:Math.min(44,Math.max(30,height*.09))
    readonly property real captionDrop:captionHeight-5
    readonly property real rear:Math.cos(Math.floor(count/2)*2*Math.PI/count)
    function lensAt(z) { return 1/(1-.36*z) }
    function sizeAt(z) { return diameter*.64*lensAt(z) }
    // Keep both captions readable when the front and back line up. Leave
    // six percent above and below and a small gap between the two cards.
    readonly property real gap:room*.025
    readonly property real fit:Math.max(0,(room*.88-gap-2*captionDrop)/(1+.64*lensAt(rear)))
    readonly property real diameter:Math.min(width*.29,room*.53,310,count>1 ? fit : room)
    readonly property real range:lensAt(1)-rear*lensAt(rear)
    readonly property real separation:(diameter+sizeAt(rear))/2+captionDrop+gap
    readonly property real pitch:count>1 ? Math.max(room*.136,separation/range) : 0
    readonly property real upper:pitch*rear*lensAt(rear)-sizeAt(rear)/2
    readonly property real lower:pitch*lensAt(1)+diameter/2+captionDrop
    readonly property real centerY:topInset+(room-upper-lower)/2
    function projectedY(z) { return centerY+pitch*z*lensAt(z) }
    readonly property real frontY:height>0 ? projectedY(1)/height : .5
    readonly property real horizon:width<530 ? .345 : .37
    readonly property real stride:Math.max(85,width*.25)
    // Only reserve space for neighbours that cross this caption's row.
    // Split shared rows at the midpoint, giving unused space back to a long title.
    function captionSpace(card) {
        const bottom=card.y+card.height, top=bottom-captionHeight
        let left=4, right=width-4
        for (let i=0;i<tools.count;++i) {
            const other=tools.itemAt(i)
            if (!other || other===card) continue
            const before=other.cx<card.cx
            if (top<other.y+other.size+4 && bottom+4>other.y) {
                if (before) left=Math.max(left,other.cx+other.size/2+4)
                else right=Math.min(right,other.cx-other.size/2-4)
            }
            const end=other.y+other.height
            if (top<end+4 && bottom+4>end-captionHeight) {
                const half=Math.min(Math.abs(other.cx-card.cx),other.captionWidth)/2
                if (before) left=Math.max(left,other.cx+half+4)
                else right=Math.min(right,other.cx-half-4)
            }
        }
        return Qt.point(left,right)
    }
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
        id:title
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
        id:track
        anchors.fill:parent; visible:start.count>1
        Connections {
            target:start
            function onCenterYChanged() { track.requestPaint() }
        }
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
                    const a=i*Math.PI/120, z=Math.cos(a), k=start.lensAt(z)
                    const x=width*(.5+start.horizon*Math.sin(a)*k*(1-.023*lane))
                    const y=start.projectedY(z)+start.sizeAt(z)*(.43-.017*lane)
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
            readonly property real lens:start.lensAt(depth)
            readonly property real size:start.sizeAt(depth)
            readonly property bool front:start.current===index
            readonly property real captionWidth:Math.ceil(toolName.implicitWidth)+(front?38:16)
            readonly property real clock:start.pulse+index*1.72
            readonly property real cx:start.width*(.5+start.horizon*Math.sin(angle)*lens)
            readonly property real cy:start.projectedY(depth)
            x:cx-width/2; y:cy-size/2
            width:Math.max(74,size); height:size+start.captionDrop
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
                                [b[7],a[8],a[5],a[9],b[6]]][tool.index%5].map(value=>Palette.iconColor(value,start.finish.silver))
                    }
                    readonly property real tilt:-30*Math.sin(tool.angle)+13*Math.sin(tool.clock)
                    function refresh() { pose(tool.modelData.kind,tilt,tool.clock,hues) }
                    onTiltChanged:refresh()
                    onHuesChanged:refresh()
                    Component.onCompleted:refresh()
                }
                ControlFrost {
                    id:label
                    readonly property point space:start.captionSpace(tool)
                    width:Math.max(0,Math.min(tool.captionWidth,space.y-space.x))
                    x:Math.max(space.x,Math.min(tool.cx-width/2,space.y-width))-tool.x
                    height:start.captionHeight
                    anchors.bottom:parent.bottom
                    bright:false; mood:start.finish
                    keyboard:tool.visualFocus; hovered:tool.hovered; pressed:tool.pressed
                    resting:true; chosen:tool.front
                    Caption {
                        id:toolName; objectName:"orbitCaption"
                        anchors.centerIn:parent
                        width:Math.max(0,Math.min(implicitWidth,label.width-14))
                        font.pixelSize:Math.max(13,Math.min(21,13+tool.lens*4))
                        text:tool.text; color:label.ink
                    }
                }
            }
        }
    }
}
