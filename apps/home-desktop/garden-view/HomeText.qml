import QtQuick
import QtQuick.Controls as C

// Files and Gyro share one inert reader. Arrow keys move the viewport
// even after the user has selected text with the pointer.
C.ScrollView {
    id:viewer
    objectName:"fileReaderScroll"
    required property string text
    required property color ink
    required property string family
    required property int textSize
    property string title:""
    property int titleSize:textSize
    property Component footer
    signal backRequested()
    padding:22; clip:true; contentWidth:availableWidth
    focus:visible
    function reset() {
        contentItem.cancelFlick()
        body.deselect()
        body.cursorPosition=0
        contentItem.contentY=contentItem.originY
        if (visible) forceActiveFocus(Qt.TabFocusReason)
    }
    onVisibleChanged:reset()
    Component.onCompleted:reset()
    function navigate(event) {
        const view=contentItem
        const step=2*textSize, page=Math.max(step,availableHeight-step)
        const top=view.originY
        const bottom=top+Math.max(0,view.contentHeight-view.height)
        let y=view.contentY
        switch (event.key) {
        case Qt.Key_Up: y-=step; break
        case Qt.Key_Down: y+=step; break
        case Qt.Key_PageUp: y-=page; break
        case Qt.Key_PageDown: y+=page; break
        case Qt.Key_Home: y=top; break
        case Qt.Key_End: y=bottom; break
        case Qt.Key_Back:
        case Qt.Key_Escape:
            event.accepted=true
            if (!event.isAutoRepeat) backRequested()
            return
        default: return
        }
        event.accepted=true
        view.cancelFlick()
        view.contentY=Math.max(top,Math.min(bottom,y))
    }
    Keys.onPressed:event=>navigate(event)
    Column {
        width:viewer.availableWidth; spacing:16
        Text {
            width:parent.width; visible:!!text
            text:viewer.title; textFormat:Text.PlainText; wrapMode:Text.Wrap
            color:viewer.ink; font.family:viewer.family; font.pixelSize:viewer.titleSize
        }
        C.TextArea {
            id:body
            objectName:"fileReaderText"
            width:parent.width; readOnly:true; selectByMouse:true
            text:viewer.text; textFormat:TextEdit.PlainText; wrapMode:TextEdit.Wrap
            color:viewer.ink; font.family:viewer.family; font.pixelSize:viewer.textSize
            background:null; padding:0
            Keys.onPressed:event=>viewer.navigate(event)
        }
        Loader { width:parent.width; active:viewer.visible && !!viewer.footer; sourceComponent:viewer.footer }
    }
}
