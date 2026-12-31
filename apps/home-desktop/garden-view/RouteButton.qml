pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

// The action name stays available to assistive technology and remote users,
// including when there is room for only the symbol. No routing by label.
C.Button {
    id: control
    required property var host
    property string glyph:""
    property bool showLabel:!glyph
    property bool resting:true
    property bool chosen:false
    property bool instant:!!host.immediate
    property string hint:text
    Accessible.name:hint
    hoverEnabled:true
    C.ToolTip.text:hint
    C.ToolTip.visible:!!glyph && !showLabel && (hovered || visualFocus)
    C.ToolTip.delay:500
    implicitHeight:40
    implicitWidth:showLabel ? Math.max(58,metrics.advanceWidth+(glyph?44:30)) : 40
    TextMetrics { id:metrics; text:control.text; font:caption.font }
    padding:0
    Keys.onReturnPressed:event=>{ if (!event.isAutoRepeat) click() }
    Keys.onEnterPressed:event=>{ if (!event.isAutoRepeat) click() }
    Keys.onSelectPressed:event=>{ if (!event.isAutoRepeat) click() }
    background:ControlFrost {
        mood:control.host.finishColors; bright:false
        resting:control.resting; chosen:control.chosen
        keyboard:control.visualFocus; hovered:control.hovered; pressed:control.down
    }
    contentItem:Item {
        clip:true
        RouteGlyph {
            id:mark
            glyph:control.glyph; ink:control.background.ink
            visible:!!glyph
            width:Math.min(20,parent.width); height:width
            anchors.verticalCenter:parent.verticalCenter
            x:(parent.width-width-(caption.width+4)*labelMotion.progress)/2
        }
        RouteMotion {
            id:labelMotion; kind:RouteMotion.Page
            presented:control.showLabel; instant:control.instant
        }
        Text {
            id:caption
            x:mark.visible ? mark.x+mark.width+4 : 0
            width:mark.visible ? Math.max(0,Math.min(metrics.advanceWidth,parent.width-mark.width-14)) : parent.width
            height:parent.height
            opacity:labelMotion.progress; visible:opacity>0
            text:control.text; color:control.background.ink; textFormat:Text.PlainText
            horizontalAlignment:Text.AlignHCenter; verticalAlignment:Text.AlignVCenter
            fontSizeMode:Text.HorizontalFit; minimumPixelSize:12
            font.family:control.host.mood.family; font.pixelSize:16
            elide:Text.ElideRight
        }
    }
}
