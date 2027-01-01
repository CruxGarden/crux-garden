pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

// The guide only dispatches normal Home routes. It cannot connect a provider,
// approve an import, or grant file access on behalf of the person using Home.
C.Popup {
    id: guide
    objectName: "quickStart"
    required property var host
    required property bool device
    required property bool aiEnabled
    signal chosen(string route)
    readonly property var lesson:lessons.item
    property Component walkthrough
    property bool walking:false
    function top() { view.contentY=0 }
    function reveal(control) {
        const y=control.mapToItem(body,0,0).y
        if (y<view.contentY) view.contentY=y
        else if (y+control.height>view.contentY+view.height) view.contentY=y+control.height-view.height
    }
    function shortcuts() {
        walking=false
        view.contentY=0
        Qt.callLater(()=>focusAt(0))
    }
    property string pending: ""
    readonly property var steps: [
        {route:"home",title:"Explore Home",detail:"The globe opens Atlas."},
        {route:"migrate",title:"Import files",detail:device ?
            "Review a USB drive or cloud export in Migrate." :
            "Review a folder or cloud export in Migrate."},
        {route:"files",title:"Open Library",detail:"Create a note or organize your files."}
    ].concat(device && host.visitOnTV ? [{route:"visit",title:"Visit family",
        detail:"Pair TVs or call someone on your network."}] : [])
    .concat(aiEnabled ? [{route:"gyro",title:"Meet Gyro",detail:device ?
        "Set up a local model or connect a provider." :
        "Connect a local or cloud model."}] : [])
    .concat(device && host.systemAccess!==false ? [{route:"wifi",title:"Wi-Fi",detail:"Connect for downloads and updates."}] : [])
    .concat(host.frozen || systemStill ? [] : [{route:"tour",title:"Play demo",detail:"Take a tour with sample content."}])
    function choose(route) {
        if (!opened || pending) return
        pending=route
        close()
    }
    function focusAt(index) {
        const item=choices.itemAt(Math.max(0,Math.min(choices.count-1,index)))
        if (item) item.forceActiveFocus(Qt.TabFocusReason)
    }
    parent:C.Overlay.overlay
    readonly property bool split: parent.width>=780 && parent.width>1.3*parent.height && host.activeTab===0
    readonly property real stageWidth: Math.min(parent.width,parent.height*16/9)
    readonly property real unit: device ? Math.max(1,stageWidth/960) : 1
    width:split ? Math.min(stageWidth*.445,512*unit) : Math.min(parent.width-24,440*unit)
    x:(parent.width-width)/2+(split ? stageWidth*.24*(host.arrangement===1 ? -1 : 1) : 0)
    y:Math.max(12,(parent.height-height)/2)
    C.Overlay.modal:Item {}
    height:Math.min(parent.height-24*unit,body.implicitHeight+padding*2)
    padding:(width/unit<410 || parent.height/unit<600 ? 16 : 24)*unit
    focus:true; modal:true; clip:true
    closePolicy:C.Popup.CloseOnEscape | C.Popup.CloseOnPressOutside
    onAboutToShow: walking=!!walkthrough
    onOpened: { view.contentY=0; if (walking) lessons.item.start(); else focusAt(0) }
    onClosed: {
        const route=pending
        pending=""
        walking=false
        if (route) chosen(route)
    }
    enter:RouteTransition { entering:true }
    exit:RouteTransition { entering:false }
    background:Rectangle { color:guide.host.finishColors.panel; radius:guide.host.sky.sheetRadius*guide.unit }
    component Line:Text {
        font.family:outfitFamily
        font.pixelSize:16*guide.unit
        color:guide.host.ink
        textFormat:Text.PlainText
        wrapMode:Text.Wrap
    }
    contentItem:Flickable {
        id:view
        clip:true
        contentWidth:width
        contentHeight:body.implicitHeight
        boundsBehavior:Flickable.StopAtBounds
        C.ScrollBar.vertical:C.ScrollBar {}
        Keys.onBackPressed:e=>{ if (!e.isAutoRepeat) guide.close() }
        Keys.onEscapePressed:e=>{ if (!e.isAutoRepeat) guide.close() }
        Column {
            id:body
            width:view.width
            spacing:6*guide.unit
            Loader {
                id:lessons
                width:parent.width
                active:guide.walking
                visible:active
                sourceComponent:guide.walkthrough
            }
            Line {
                visible:!guide.walking
                width:parent.width
                leftPadding:12*guide.unit; rightPadding:12*guide.unit
                font.pixelSize:guide.host.sky.topicTitle*guide.unit
                text:"Welcome"
            }
            Line {
                width:parent.width
                leftPadding:12*guide.unit; rightPadding:12*guide.unit; bottomPadding:8*guide.unit
                color:guide.host.quietInk
                visible:!guide.walking
                text:"Choose a shortcut."
            }
            Repeater {
                id:choices
                model:guide.walking ? [] : guide.steps
                delegate:C.Button {
                    id:button
                    required property int index
                    required property var modelData
                    objectName:"quickStart_"+modelData.route
                    width:body.width
                    text:modelData.title
                    Accessible.description:modelData.detail
                    horizontalPadding:14*guide.unit; verticalPadding:8*guide.unit
                    background:ControlFrost {
                        radius:guide.host.sky.chatRadius*guide.unit
                        mood:guide.host.finishColors
                        bright:false; pressed:button.down
                        keyboard:button.visualFocus; hovered:button.hovered
                    }
                    contentItem:Column {
                        spacing:2
                        Line { width:parent.width; text:button.text; color:button.background.ink }
                        Line { width:parent.width; text:button.modelData.detail; font.pixelSize:14*guide.unit; color:button.background.secondary }
                    }
                    onActiveFocusChanged:if (activeFocus) {
                        if (index===0) view.contentY=0
                        else if (y<view.contentY) view.contentY=y
                        else if (y+height>view.contentY+view.height) view.contentY=y+height-view.height
                    }
                    Keys.onDownPressed:e=>guide.focusAt(index+1)
                    Keys.onUpPressed:e=>guide.focusAt(index-1)
                    Keys.onReturnPressed:e=>{ if (!e.isAutoRepeat) click() }
                    Keys.onEnterPressed:e=>{ if (!e.isAutoRepeat) click() }
                    Keys.onSelectPressed:e=>{ if (!e.isAutoRepeat) click() }
                    onClicked:guide.choose(modelData.route)
                }
            }
        }
    }
}
