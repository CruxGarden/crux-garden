import QtQuick
import QtQuick.Controls as C

// A long local link remains selectable on a narrow pane. Show its beginning
// on each visit and keep the full value available to assistive technology.
C.TextField {
    id: link
    required property var finish
    readOnly:true
    selectByMouse:true
    clip:true
    leftPadding:12; rightPadding:12
    font.family:outfitFamily; font.pixelSize:15
    color:finish.nightSelectedInk
    selectionColor:finish.nightSelection
    selectedTextColor:finish.nightSelectedInk
    Accessible.name:"Location"
    Accessible.description:text
    background:ControlFrost {
        mood:link.finish; bright:false; resting:true
        keyboard:link.activeFocus; hovered:!!link.hovered
    }
    onTextChanged:cursorPosition=0
    onActiveFocusChanged:if (!activeFocus) { deselect(); cursorPosition=0 }
    C.ToolTip.text:text
    C.ToolTip.visible:hovered && contentWidth>availableWidth
    C.ToolTip.delay:600
}
