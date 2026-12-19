import QtQuick
import QtQuick.Controls as C

// Labels and parent names exist only while this private, local sheet is open.
// The owner re-resolves the saved identities for every page.
C.Popup {
    id:sheet
    required property var host
    property var page:null
    property int requestId:0
    property string base:""
    property string target:""
    property string title:""
    readonly property bool pending:requestId!==0
    readonly property bool ready:!!page && !pending && base===host.revision
    readonly property bool small:height<320
    anchors.centerIn:parent
    modal:true; focus:true; padding:small ? 12 : 20
    width:Math.min(460,parent.width-28)
    height:Math.min(parent.height-28,Math.max(238,Math.min(480,170+56*(page?.items.length || 1))))
    Behavior on height {
        enabled:sheet.visible && !sheet.host.immediate
        NumberAnimation { duration:sheet.host.mood.graph.seconds*1000; easing.type:Easing.OutCubic }
    }
    enter:RouteTransition { entering:true; instant:sheet.host.immediate }
    exit:RouteTransition { entering:false; instant:sheet.host.immediate }
    background:Rectangle {
        color:sheet.host.mood.panel; radius:sheet.host.mood.radius; border.color:sheet.host.mood.rule
    }

    function present() {
        if (!host.available || host.awaitingRevision || visible) return
        const source=host.showPreview ? host.detail : host.inTopic ? null : host.selected
        base=host.revision
        target=source?.id || ""
        title=source?.title || ""
        open()
        load(0)
    }
    function load(offset,save) {
        if (pending || !visible || base!==host.revision) return
        const data={revision:base,offset}
        if (target) data.cruxId=target
        if (save!==undefined) data.saved=save
        requestId=host.navigation.savedPlaces(data,host.paneIndex)
        if (!requestId) page=null
    }
    function resetPage() {
        requestId=0; page=null; target=""; title=""; base=""
    }
    function discard() {
        resetPage()
        if (visible) close()
    }
    function visit(index) {
        if (!ready || !page.items[index] || !host.available || host.awaitingRevision) return
        const id=page.items[index].id
        close()
        host.jump(id)
    }
    onOpened:closeButton.forceActiveFocus(Qt.TabFocusReason)
    onAboutToHide:requestId=0
    onClosed:resetPage()
    Connections {
        target:sheet.host
        function onEnabledChanged() { if (!sheet.host.enabled) sheet.discard() }
    }
    Connections {
        target:sheet.host.navigation
        function onSavedResult(data) {
            if (!sheet.visible || !sheet.pending || data.requestId!==sheet.requestId) return
            sheet.requestId=0
            if (!data.items || data.revision!==sheet.base || sheet.base!==sheet.host.revision) {
                sheet.page=null
                return
            }
            sheet.page=data
            entries.currentIndex=data.items.length ? 0 : -1
            entries.positionViewAtBeginning()
        }
    }

    component Label:Text {
        font.family:sheet.host.mood.family; font.pixelSize:16
        color:sheet.host.mood.ink; elide:Text.ElideRight
        textFormat:Text.PlainText; verticalAlignment:Text.AlignVCenter
    }
    component Button:C.Button {
        id:control
        height:40; implicitWidth:Math.max(40,caption.implicitWidth+28)
        Keys.onReturnPressed:event=>{if (!event.isAutoRepeat) click()}
        Keys.onEnterPressed:event=>{if (!event.isAutoRepeat) click()}
        contentItem:Label { id:caption; text:control.text; horizontalAlignment:Text.AlignHCenter }
        background:ControlFrost {
            bright:false; mood:sheet.host.finishColors; resting:true; hovered:control.hovered
            keyboard:control.visualFocus; pressed:control.down
        }
    }

    contentItem:Item {
        Shortcut {
            sequences:sheet.host.navigation?.backKeys || []
            autoRepeat:false; enabled:sheet.visible
            onActivated:sheet.close()
        }
        Label {
            text:"Saved in Atlas"; width:closeButton.x-6; height:40
            font.pixelSize:sheet.host.mood.type.titleSize
        }
        Button {
            id:closeButton; objectName:"closeSaved"; anchors.right:parent.right
            text:"Close"; onClicked:sheet.close()
            KeyNavigation.down:toggle.visible && toggle.enabled ? toggle : entries
        }
        Rectangle {
            id:current
            y:sheet.small ? 44 : 56; width:parent.width; height:sheet.small ? 48 : 58
            visible:!!sheet.target; radius:height/2; color:sheet.host.mood.well
            Label {
                x:16; width:toggle.x-22; height:parent.height
                text:sheet.title
            }
            Button {
                id:toggle; objectName:"toggleSaved"; enabled:sheet.ready
                text:sheet.page?.current ? "Unsave" : "Save"
                Accessible.name:text+" "+sheet.title
                anchors.right:parent.right; anchors.rightMargin:(parent.height-height)/2
                anchors.verticalCenter:parent.verticalCenter
                onClicked:sheet.load(0,!sheet.page.current)
                KeyNavigation.down:entries; KeyNavigation.up:closeButton
            }
        }
        ListView {
            id:entries; objectName:"savedEntries"
            anchors.top:current.visible ? current.bottom : closeButton.bottom
            anchors.topMargin:sheet.small ? 4 : 12
            anchors.bottom:pager.visible ? pager.top : parent.bottom
            width:parent.width; clip:true; boundsBehavior:Flickable.StopAtBounds
            PanelScroll { view:entries }
            model:sheet.page?.items || []
            KeyNavigation.up:toggle.visible ? toggle : closeButton
            KeyNavigation.down:pager.visible ? (next.enabled ? next : previous) : closeButton
            Keys.onReturnPressed:event=>{if (!event.isAutoRepeat) sheet.visit(currentIndex)}
            Keys.onEnterPressed:event=>{if (!event.isAutoRepeat) sheet.visit(currentIndex)}
            C.ScrollBar.vertical:C.ScrollBar {}
            delegate:C.Button {
                id:entry
                required property var modelData
                required property int index
                width:entries.width; height:sheet.small ? 44 : 56
                text:modelData.title
                Accessible.name:modelData.location ? text+", "+modelData.location : text
                onClicked:sheet.visit(index)
                contentItem:Item {
                    Label {
                        x:10; width:parent.width-20
                        height:entry.modelData.location ? parent.height*.55 : parent.height
                        text:entry.text
                    }
                    Label {
                        x:10; width:parent.width-20; y:parent.height*.55; height:parent.height-y
                        font.pixelSize:14; color:sheet.host.mood.secondary
                        text:entry.modelData.location || ""
                    }
                }
                background:ControlFrost {
                    mood:sheet.host.finishColors; bright:false; hovered:entry.hovered; pressed:entry.down
                    keyboard:entry.visualFocus || (entries.activeFocus && entry.ListView.isCurrentItem)
                }
            }
        }
        Label {
            anchors.centerIn:entries; width:entries.width; horizontalAlignment:Text.AlignHCenter
            visible:!entries.count; color:sheet.host.mood.secondary
            text:sheet.pending ? "Loading…" : sheet.ready ? "No saved places yet" : "Saved places unavailable"
        }
        Row {
            id:pager; anchors.bottom:parent.bottom; width:parent.width
            visible:(sheet.page?.total || 0)>24
            Button {
                id:previous; text:"‹"; Accessible.name:"Previous page"
                enabled:sheet.ready && sheet.page.start>0
                onClicked:sheet.load(Math.max(0,sheet.page.start-24))
                KeyNavigation.up:entries; KeyNavigation.right:next
            }
            Label {
                width:pager.width-previous.width-next.width; height:40
                horizontalAlignment:Text.AlignHCenter
                text:pager.visible ? (sheet.page.start+1)+"–"+(sheet.page.start+entries.count)+" of "+sheet.page.total : ""
            }
            Button {
                id:next; text:"›"; Accessible.name:"Next page"
                enabled:sheet.ready && sheet.page.start+24<sheet.page.total
                onClicked:sheet.load(sheet.page.start+24)
                KeyNavigation.up:entries; KeyNavigation.left:previous
            }
        }
    }
}
