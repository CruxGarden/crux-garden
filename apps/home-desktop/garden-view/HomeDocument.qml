pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

// The native owner supplies an opaque, short-lived reader token. A rendered
// page is inert, never a live document, web view or user-controlled URL.
FocusScope {
    id:viewer
    objectName:"homeDocument"
    required property var session
    required property var media
    required property var mood
    required property var finishColors
    required property string title
    // Resolve against the final panel width, even during its entrance.
    property real targetWidth:width
    signal backRequested()
    readonly property int pad:width<600 ? 12 : 20
    readonly property string token:media?.document ?? ""
    readonly property bool pdf:media?.kind==="pdf"
    readonly property bool compact:width<520
    property int page:1
    property int pages:0
    property bool busy:false
    property bool failed:false
    property bool wide:false
    function go(n) {
        if (!token || busy || n<1 || n>Math.max(1,pages)) return
        page=n
        failed=false
        canvas.source=""
        scroll.contentY=0
        busy=session.documentPage(token,n,Math.min(2400,Math.max(1200,Math.round(targetWidth*Screen.devicePixelRatio))))
        failed=!busy
    }
    function reset() {
        scroll.cancelFlick()
        scroll.contentY=0
        busy=false
        failed=false
        wide=false
        page=1
        pages=0
        canvas.source=""
        go(1)
    }
    property bool ready:false
    onTokenChanged:if (ready) reset()
    Component.onCompleted: {
        ready=true
        back.forceActiveFocus(Qt.TabFocusReason)
        reset()
    }
    Connections {
        target:viewer.session
        function onDocumentReady(token,page,result) {
            if (!viewer.busy || token!==viewer.token || page!==viewer.page) return
            viewer.busy=false
            viewer.failed=!result?.image || !(result.pages>=page)
            if (!viewer.failed) {
                viewer.pages=result.pages
                canvas.source=result.image
            }
        }
    }
    function toggleFit() {
        wide=!wide
        scroll.contentY=0
    }
    Keys.onPressed:event=>{
        if (event.modifiers) return
        if (event.key===Qt.Key_Right || event.key===Qt.Key_PageDown) go(page+1)
        else if (event.key===Qt.Key_Left || event.key===Qt.Key_PageUp) go(page-1)
        else if (event.key===Qt.Key_Back || event.key===Qt.Key_Escape) {
            event.accepted=true
            if (!event.isAutoRepeat) backRequested()
            return
        }
        else if (event.key===Qt.Key_Down && !wide && canvas.status===Image.Ready) toggleFit()
        else if (event.key===Qt.Key_Up && wide && scroll.contentY<=0) toggleFit()
        else if (event.key===Qt.Key_Up || event.key===Qt.Key_Down) {
            const step=scroll.height*.6*(event.key===Qt.Key_Up?-1:1)
            scroll.contentY=Math.max(0,Math.min(scroll.contentY+step,scroll.contentHeight-scroll.height))
        } else if (event.key===Qt.Key_Space || event.key===Qt.Key_Plus || event.key===Qt.Key_Minus) toggleFit()
        else return
        event.accepted=true
    }
    component Ink:Text {
        color:viewer.mood.ink; font.family:viewer.mood.family; font.pixelSize:16
        elide:Text.ElideMiddle; verticalAlignment:Text.AlignVCenter
        textFormat:Text.PlainText
    }
    component Action:C.Button {
        id:button
        height:44
        width:viewer.compact?68:98
        Keys.onReturnPressed:event=>{if(!event.isAutoRepeat) click()}
        Keys.onEnterPressed:event=>{if(!event.isAutoRepeat) click()}
        Keys.onSelectPressed:event=>{if(!event.isAutoRepeat) click()}
        contentItem:Ink {
            text:button.text; horizontalAlignment:Text.AlignHCenter
            color:button.enabled?button.background.ink:viewer.mood.secondary
        }
        background:ControlFrost {
            mood:viewer.finishColors; bright:false; resting:true
            hovered:button.hovered; pressed:button.down; keyboard:button.visualFocus
        }
    }
    Action {
        id:back; objectName:"documentBack"; text:"‹  Back"
        x:viewer.pad; y:viewer.pad
        onClicked:viewer.backRequested()
    }
    Ink {
        x:back.x+back.width+12; y:back.y; height:back.height
        width:Math.max(0,fit.x-x-12)
        text:viewer.title
        font.pixelSize:viewer.mood.type.topicTitle
    }
    Action {
        id:fit; objectName:"documentFit"; text:viewer.wide?(viewer.compact?"Fit":"Fit page"):(viewer.compact?"Width":"Fit width")
        x:parent.width-width-viewer.pad; y:back.y
        enabled:canvas.status===Image.Ready
        onClicked:viewer.toggleFit()
    }
    Flickable {
        id:scroll; objectName:"documentScroll"
        x:viewer.pad; y:back.y+back.height+12
        width:parent.width-2*x
        height:Math.max(1,(pager.visible?pager.y-12:parent.height-viewer.pad)-y)
        clip:true; boundsBehavior:Flickable.StopAtBounds
        contentWidth:width; contentHeight:Math.max(height,canvas.height)
        C.ScrollBar.vertical:C.ScrollBar {}
        Image {
            id:canvas; objectName:"documentImage"
            asynchronous:true; cache:false; smooth:true
            readonly property real ratio:sourceSize.width>0?sourceSize.height/sourceSize.width:1
            width:viewer.wide?scroll.width:Math.min(scroll.width,scroll.height/ratio)
            height:width*ratio
            x:(scroll.width-width)/2; y:Math.max(0,(scroll.height-height)/2)
            TapHandler { enabled:canvas.status===Image.Ready; onDoubleTapped:viewer.toggleFit() }
        }
    }
    Ink {
        width:scroll.width; x:scroll.x; y:scroll.y; height:scroll.height
        horizontalAlignment:Text.AlignHCenter; wrapMode:Text.Wrap; maximumLineCount:3
        text:viewer.failed || canvas.status===Image.Error ?
            "Can’t display this file here. Use Export copy in Library to open the original elsewhere." :
            viewer.busy || canvas.status===Image.Loading ? "Opening…" : ""
    }
    Row {
        id:pager
        visible:viewer.pdf && viewer.pages>1
        anchors.horizontalCenter:parent.horizontalCenter
        y:parent.height-height-viewer.pad; spacing:8
        Action {
            objectName:"documentPrev"; text:viewer.compact?"‹":"Previous"
            Accessible.name:"Previous page"
            enabled:!viewer.busy && viewer.page>1
            onClicked:viewer.go(viewer.page-1)
        }
        Ink {
            width:viewer.compact?110:158; height:44
            horizontalAlignment:Text.AlignHCenter
            text:viewer.page+" of "+viewer.pages
        }
        Action {
            objectName:"documentNext"; text:viewer.compact?"›":"Next"
            Accessible.name:"Next page"
            enabled:!viewer.busy && viewer.page<viewer.pages
            onClicked:viewer.go(viewer.page+1)
        }
    }
}
