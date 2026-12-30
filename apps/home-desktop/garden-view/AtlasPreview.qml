import QtQuick
import QtQuick.Controls as C
import "Palettes.js" as Palette

Rectangle {
    id: pane
    objectName:"atlasMetaPanel"
    required property var host
    readonly property alias folderButton:showFolder
    readonly property var item: host.detail || ({})
    readonly property bool small: width<450 || height<300
    readonly property int pad: small ? 16 : 26
    x: host.narrow ? 14 : host.gutter+8
    y: 66
    width: parent.width-x-14
    height: Math.max(0,(host.narrow ? host.sidePanel.y-10 : parent.height-14)-y)
    color: host.mood.panel; radius: host.mood.radius; border.color: host.mood.rule
    visible: opacity>0; enabled: host.showPreview
    opacity: motion.progress
    transform: [
        Scale {
            origin.x:pane.width*pane.host.entryPoint.x; origin.y:pane.height*pane.host.entryPoint.y
            xScale:1-(1-motion.progress)*(1-pane.host.mood.type.focusScale)
            yScale:xScale
        },
        Translate { y:pane.host.routeOffset }
    ]
    RouteMotion { id: motion; kind: RouteMotion.Pane; presented: pane.host.showPreview; instant: pane.host.immediate }
    RouteMotion { id: contentMotion; kind: RouteMotion.Page; instant: pane.host.immediate }
    onItemChanged: {
        copied.stop()
        if (item.id) {
            view.contentY=0
            // Only animate the content separately when already inspecting.
            if (motion.progress===1) contentMotion.replay()
        }
    }
    // Explicit disclosure only. No grant names in snapshots, the graph or a
    // normal Settings preview. Switching views requires another deliberate read.
    readonly property bool canInspectDevices: visible && enabled && host.available &&
        !!host.navigation && !host.navigation.error && item.role==="settings" && item.id===host.previewId
    property var devicePage:null
    property int deviceRequest:0
    function hideDevices() {
        deviceRequest=0
        devicePage=null
    }
    onCanInspectDevicesChanged:if (!canInspectDevices) hideDevices()
    Connections {
        target:pane.host.navigation
        function onDeviceAccessChanged() { pane.hideDevices() }
        function onDeviceResult(data) {
            if (!pane.canInspectDevices || !pane.deviceRequest || data.requestId!==pane.deviceRequest) return
            pane.deviceRequest=0
            if (data.revision===pane.host.revision && data.devices) pane.devicePage=data
            else pane.host.feedback="Device access unavailable"
        }
    }
    Timer { id:copied; interval:1600 }
    component PathButton: C.Button {
        id:part
        height:36; width:Math.min(label.implicitWidth+26,body.width)
        Keys.onSelectPressed:event=>{ if (!event.isAutoRepeat) click() }
        onActiveFocusChanged:if (activeFocus) {
            const y=mapToItem(body,0,0).y
            view.contentY=Math.max(0,Math.min(y,Math.max(view.contentY,y+height-view.height)))
        }
        Keys.onReturnPressed:event=>{ if (!event.isAutoRepeat) click() }
        Keys.onEnterPressed:event=>{ if (!event.isAutoRepeat) click() }
        contentItem:Ink {
            id:label; text:part.text; color:part.background.ink; font.pixelSize:14
            verticalAlignment:Text.AlignVCenter; horizontalAlignment:Text.AlignHCenter
            wrapMode:Text.NoWrap; elide:Text.ElideRight
        }
        background:ControlFrost {
            mood:pane.host.finishColors; bright:false; resting:true
            hovered:part.hovered; pressed:part.down; keyboard:part.visualFocus
        }
    }

    readonly property string category: item.version ? "Saved version" : item.note ? "Note" :
        item.garden ? (item.role ? "Collection" : "Folder") : item.role ? "App" : item.type || "Item"
    function dateText(value) {
        if (value == null || value === "") return ""
        const dt=new Date(value)
        return isNaN(dt.getTime()) ? "" : Qt.formatDateTime(dt,"MMM d, yyyy  ·  h:mm AP")
    }
    function sizeText(bytes) {
        if (typeof bytes!=="number") return ""
        if (bytes<1024) return bytes+(bytes===1?" byte":" bytes")
        return bytes<1048576 ? (bytes/1024).toFixed(1)+" KB" : (bytes/1048576).toFixed(1)+" MB"
    }
    readonly property var appSummary: ({
        files:"Browse files, organize folders and import from this computer.",
        photos:"Browse photos from your Library.",
        migrate:"Review and copy an extracted export into your Library.",
        films:"Browse videos from your Library.",
        music:"Browse audio from your Library.",
        books:"Browse books and PDFs from your Library.",
        calendar:"Browse calendar files from your Library.",
        settings:"Adjust lighting, weather, icons and the Home layout.",
        gyro:"Talk with Gyro or revisit a conversation.",
        games:"Find games on GOG or open an installed launcher.",
        smartHome:"This app is still in development."
    })
    // A preview can outlive a page turn or be selected on the graph.
    // Only describe a match when this exact item is on the current page.
    readonly property string matched: host.matchReason && item.id && item.id===host.previewId &&
        host.results.some(row=>host.rowId(row)===item.id) ? host.matchReason : ""
    readonly property var metadata: [
        ["Matched",matched],
        ["Size",sizeText(item.size)],
        ["Media type",item.mimeType],
        ["Pixels",item.pixelWidth && item.pixelHeight ? item.pixelWidth+" × "+item.pixelHeight : ""],
        ["Album",item.album],
        ["Export part",item.part?String(item.part):""],
        ["Captured",dateText(item.captured)],
        ["Matched tracks",typeof item.tracks==="number"?String(item.tracks):""],
        ["Modified",dateText(item.modified || (!item.role && !item.version ? item.updated : ""))],
        [item.version ? "Saved" : "Created", !item.role && !item.modified && (item.version || item.created!==item.updated) ? dateText(item.created) : ""],
        ["Tags",(item.tags||[]).map(tag=>"#"+tag).join("   ")]
    ].filter(entry=>!!entry[1])
    component Ink: Text {
        font.family:pane.host.mood.family; font.pixelSize:16
        color:pane.host.mood.ink; textFormat:Text.PlainText; wrapMode:Text.Wrap
    }
    Ink {
        visible: pane.host.showPreview && !pane.item.id
        anchors.centerIn:parent; width:parent.width-2*pane.pad; horizontalAlignment:Text.AlignHCenter
        text: pane.host.previewFailed ? "Details unavailable" : !pane.host.previewId ? "Select an item" : ""
        color:pane.host.mood.secondary
    }
    Flickable {
        id:view
        anchors.fill:parent; anchors.margins:pane.pad
        contentWidth:width; contentHeight:body.height
        visible:!!pane.item.id; clip:true
        boundsBehavior:Flickable.StopAtBounds
        flickableDirection:Flickable.VerticalFlick
        C.ScrollBar.vertical:C.ScrollBar {}
        PanelScroll { view:view }
        Column {
            id:body
            width:view.width; spacing:pane.small?12:20
            opacity:contentMotion.progress
            transform:Translate { y:contentMotion.offset }
            Row {
                width:parent.width; spacing:16
                Rectangle {
                    id:badge
                    width:pane.small?46:64; height:width; radius:host.mood.radius
                    color:appIcon.active ? "transparent" : host.mood.well
                    Loader {
                        id:appIcon
                        anchors.fill:parent
                        readonly property string symbol: pane.item.role || pane.item.builder || (pane.item.garden?"folder":"file")
                        active:!pane.item.version && !!host.homeScene?.atlasArtwork &&
                               !!Palette.daylight.icons.apps[symbol] && !host.finishColors.classic
                        sourceComponent:host.homeScene?.atlasArtwork ?? null
                        Binding {
                            target:appIcon.item; property:"role"; value:appIcon.symbol
                            when:!!appIcon.item
                        }
                    }
                    Image {
                        visible:!appIcon.active
                        anchors.centerIn:parent; width:parent.width*.56; height:width
                        sourceSize:Qt.size(128,128); mipmap:true
                        readonly property string glyph: pane.item.garden ?
                            "M3 7Q3 5 5 5H10L12 7H19Q21 7 21 9V17Q21 19 19 19H5Q3 19 3 17Z M3 10H21" :
                            pane.item.version ? Palette.daylight.icons.controls.history :
                            pane.item.role==="settings" ? Palette.daylight.icons.controls.settings :
                            pane.item.role==="gyro" ? Palette.daylight.icons.controls.chat :
                            pane.item.role ? "M4 4H10V10H4Z M14 4H20V10H14Z M4 14H10V20H4Z M14 14H20V20H14Z" :
                            "M5 3H14L19 8V21H5Z M14 3V8H19 M9 12H15 M9 16H14"
                        source:"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(
                            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="'+glyph+
                            '" fill="none" stroke="'+host.mood.secondary+'" stroke-width="1.45" stroke-linejoin="round" stroke-linecap="round"/></svg>')
                    }
                }
                Column {
                    width:parent.width-badge.width-parent.spacing
                    spacing:3
                    Ink { text:pane.category; color:host.mood.secondary; font.pixelSize:14 }
                    Ink {
                        objectName:"atlasPreviewTitle"
                        text:pane.item.title||""; width:parent.width
                        font.pixelSize:pane.small ? host.mood.type.topicTitle : host.mood.type.titleSize
                    }
                }
            }
            Flow {
                width:parent.width; spacing:8
                Flow {
                    id:crumbs
                    visible:!pane.host.urls
                    width:pane.small || !copyButton.visible || showFolder.visible ? parent.width : parent.width-copyButton.width-parent.spacing
                    spacing:6
                    Repeater {
                        model:pane.item.ancestors || []
                        PathButton {
                            required property var modelData
                            required property int index
                            objectName:"atlasAncestor"+index
                            width:Math.min(implicitWidth,crumbs.width)
                            implicitWidth:contentItem.implicitWidth+26
                            text:modelData.title+(index+1<pane.item.ancestors.length ? "  ›" : "")
                            Accessible.name:"Go to "+modelData.title
                            onClicked:pane.host.jump(modelData.id)
                        }
                    }
                }
                PathButton {
                    id:showFolder; objectName:"showInFolder"
                    Keys.onLeftPressed:pane.host.railFocus()
                    KeyNavigation.right:copyButton
                    text:"Show in folder"
                    visible:!host.privateView && !!pane.item.file && !pane.item.garden && !pane.item.version && !!pane.host.homeScene
                    enabled:pane.host.canStep && pane.item.id===pane.host.previewId
                    onClicked:pane.host.folderRequested(pane.item.id)
                }
                PathButton {
                    id:copyButton; objectName:"copyAtlasAddress"; visible:!host.privateView
                    text:copied.running ? "Copied" : "Copy link"
                    onClicked:if (pane.item.id && pane.host.copyLink(pane.item))
                        copied.restart()
                }
            }
            Column {
                width:parent.width; spacing:12
                visible:pane.canInspectDevices
                PathButton {
                    objectName:"atlasPairedDevices"
                    text:pane.devicePage ? "Hide devices" : pane.deviceRequest ? "Cancel" : "Paired devices"
                    onClicked:{
                        if (pane.devicePage || pane.deviceRequest) { pane.hideDevices(); return }
                        pane.deviceRequest=host.navigation.inspectDevices(pane.item.id,host.revision,host.paneIndex)
                    }
                }
                PathButton {
                    objectName:"atlasManageDevices"
                    visible:pane.canInspectDevices && !!pane.devicePage && !pane.host.privateView &&
                            typeof fileSession!=="undefined" && !!fileSession && fileSession.browserAvailable
                    text:"Manage in browser"
                    onClicked:{
                        if (!visible) return
                        if (fileSession.openDevices()) pane.hideDevices()
                        else pane.host.feedback="Couldn’t open the browser."
                    }
                }
                Ink {
                    width:parent.width
                    visible:!!pane.devicePage
                    text:!pane.devicePage ? "" : pane.devicePage.pairAgain ?
                        "Pair devices again from the local browser." :
                        !pane.devicePage.devices.length ? "No paired devices" :
                        pane.devicePage.sharing ? "Library access" : "Library sharing is paused"
                }
                Repeater {
                    model:pane.devicePage?.devices || []
                    delegate:Column {
                        required property var modelData
                        width:parent.width; spacing:3
                        Ink { width:parent.width; text:modelData.name }
                        Ink {
                            width:parent.width; color:host.mood.secondary
                            text:modelData.access==="organize" ? "Read, edit and organize" :
                                modelData.access==="edit" ? "Read and edit" : "Read only"
                        }
                    }
                }
            }
            Image {
                width:parent.width; height:Math.min(240,view.height*.53)
                objectName:"atlasThumbnail"
                visible:status===Image.Ready
                source:pane.item.image||""; asynchronous:true; cache:false
                sourceSize:Qt.size(960,540); fillMode:Image.PreserveAspectFit; autoTransform:true
            }
            Rectangle {
                width:parent.width; height:previewBody.height+32
                visible:!!excerpt.text || !!pane.item.links?.length
                radius:host.mood.radius; color:host.mood.well
                Column {
                    id:previewBody
                    x:18; y:16; width:parent.width-36; spacing:8
                    Ink {
                        objectName:"atlasExcerptLabel"
                        width:parent.width; visible:!!pane.item.truncated
                        text:"Excerpt"; color:host.mood.secondary
                    }
                    Ink {
                        id:excerpt; objectName:"atlasExcerpt"
                        width:parent.width; lineHeight:1.3
                        text:pane.item.unreadable ? "Content unavailable" :
                            pane.item.displayText!==undefined ? pane.item.displayText :
                            pane.item.text!==undefined ? (pane.item.text || "Empty") :
                            pane.appSummary[pane.item.role] || pane.item.description || ""
                    }
                    NoteLinks {
                        width:parent.width
                        colors:pane.host.finishColors
                        family:pane.host.mood.family
                        links:pane.item.links || []
                        onChosen:(link,slot)=>pane.host.jump(link.id,null,link.context || null,true)
                    }
                }
            }
            Column {
                visible:!!pane.item.garden || !!pane.item.note && !!pane.item.children
                width:parent.width; spacing:10
                Ink {
                    width:parent.width; color:host.mood.secondary
                    text:(pane.item.children>5 ? "Showing 5 of " : "")+(pane.item.children||0).toLocaleString(Qt.locale(),"f",0)+
                        (pane.item.note ? (pane.item.children===1?" version":" versions") :
                         (pane.item.children===1?" item":" items"))
                }
                Repeater {
                    model:pane.item.items || []
                    delegate:Row {
                        required property var modelData
                        width:parent.width
                        Ink {width:parent.width-94; text:modelData.title; maximumLineCount:1; elide:Text.ElideRight}
                        Ink {width:94; horizontalAlignment:Text.AlignRight; color:host.mood.secondary
                            text:modelData.garden ? (pane.item.role==="home"?"Collection":"Folder") :
                                modelData.note?"Note":modelData.version?"Version":pane.item.role==="apps"?"App":"Item" }
                    }
                }
            }
            Rectangle { width:parent.width; height:1; visible:pane.metadata.length>0; color:host.mood.rule }
            Column {
                width:parent.width; spacing:12
                Repeater {
                    model:pane.metadata
                    delegate:Row {
                        required property var modelData
                        width:parent.width; spacing:10
                        Ink { id:fieldName; width:Math.min(106,parent.width*.32); text:modelData[0]; color:host.mood.secondary }
                        Ink { width:parent.width-parent.spacing-fieldName.width; text:modelData[1] }
                    }
                }
            }
        }
    }
}
