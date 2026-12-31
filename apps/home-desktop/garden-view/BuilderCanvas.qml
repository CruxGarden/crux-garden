pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C

Item {
    id: canvas
    objectName: "builderCanvas"
    required property var host
    required property var navigation
    required property string kind
    required property string body
    required property bool editing
    signal modified(string value)
    signal notice(string value)

    readonly property bool music: kind==="music"
    readonly property int rows: music ? 8 : 16
    readonly property var lines: body.split("\n")
    readonly property string problem: {
        if (kind!=="art" && !music) return ""
        const warning=music ? "Use eight rows of 16 steps, with at most one note per step." :
                              "Use 16 rows of 16 pixels, with colors from 0 to 7."
        const pattern=music ? /^[01]{16}$/ : /^[0-7]{16}$/
        if (lines.length!==rows || lines.some(line=>!pattern.test(line))) return warning
        if (music && !monophonic(lines)) return warning
        return ""
    }
    // These seven pigments are part of the saved artwork. Changing Mood
    // changes the empty canvas and controls while preserving the drawing.
    readonly property var colors: [host.finishColors.inset,"#f8f2de","#f5b451","#f37d91",
                                   "#ad8bf5","#6ab3fc","#55d5c1","#a6d974"]
    readonly property var names: ["Erase","Pearl","Gold","Rose","Iris","Sky","Sea","Lime"]
    property int swatch: 1
    property int row: 0
    property int column: 0
    property bool playing: false
    property int step: -1
    property bool muted: false
    property int voice: 0
    property string peerBody: ""
    property int peerVoice: 0
    property double beatEpoch: 0
    readonly property bool live: music && Number.isSafeInteger(beatEpoch) && beatEpoch>0
    readonly property int beatLength: 240
    property double lastBeat: -1
    // Keep the other player's notes separate. Only local edits reach modified().
    readonly property var peerLines: {
        if (!live || peerBody.length!==135 || peerVoice<0 || peerVoice>2) return []
        const notes=peerBody.split("\n")
        return notes.length===8 && notes.every(line=>/^[01]{16}$/.test(line)) &&
               monophonic(notes) ? notes : []
    }

    function monophonic(notes) {
        for (let x=0;x<16;x++)
            if (notes.filter(line=>line[x]==="1").length>1) return false
        return true
    }
    function tap(r,c,drag=false) {
        if (!editing || (!music && kind!=="art") || problem || !Number.isInteger(r) || r<0 || r>=rows ||
                !Number.isInteger(c) || c<0 || c>=16) return
        row=r
        column=c
        const ink=music ? (!drag && lines[r][c]==="1" ? "0" : "1") : String(swatch)
        if (!music && lines[r][c]===ink) return
        modified(lines.map((line,i)=>i!==r && !music ? line :
            line.slice(0,c)+(i===r ? ink : "0")+line.slice(c+1)).join("\n"))
    }
    function advance() {
        if (!playing) return
        if (live) {
            // Recompute from the shared start each beat. Skip missed beats
            // after a stalled frame and never replay an early timer callback.
            const elapsed=Date.now()-beatEpoch
            const tick=Math.floor(elapsed/beatLength)
            clock.interval=elapsed<0 ? Math.min(beatLength,-elapsed) : beatLength-elapsed%beatLength
            clock.restart()
            if (tick<0 || tick===lastBeat) return
            lastBeat=tick
            step=tick%16
        } else {
            step=(step+1)%16
            clock.interval=beatLength
            clock.restart()
        }
        const note=lines.findIndex(line=>line[step]==="1")
        const other=peerLines.findIndex(line=>line[step]==="1")
        if (note<0 && other<0) return
        const audible=live ? navigation.playDuet(note,voice,other,other<0 ? 0 : peerVoice) :
                             navigation.playStep(note,voice)
        muted=audible===false
    }
    Timer { id:clock; onTriggered:canvas.advance() }
    onPlayingChanged: {
        if (playing && music && visible && enabled && !problem) {
            muted=false
            advance()
        } else {
            clock.stop()
            if (step>=0 && navigation) navigation.stopSteps()
            step=-1
            lastBeat=-1
            playing=false
        }
    }
    function joinBeat() {
        if (live && visible && enabled && !problem) playing=true
    }
    onBeatEpochChanged: {
        playing=false
        if (beatEpoch>0) Qt.callLater(joinBeat)
    }
    function takeFocus() {
        if (editing) grid.forceActiveFocus(Qt.TabFocusReason)
        else if (music) play.forceActiveFocus(Qt.TabFocusReason)
    }
    onKindChanged: { playing=false; row=column=voice=0; if (music) Qt.callLater(joinBeat) }
    onProblemChanged: if (problem) playing=false
    onVisibleChanged: if (!visible) playing=false; else Qt.callLater(joinBeat)
    onEnabledChanged: if (!enabled && !live) playing=false
    onEditingChanged: if (!live) playing=false
    Connections {
        target: canvas.Window.window
        function onActiveChanged() { if (!canvas.live && !canvas.Window.window?.active) canvas.playing=false }
    }

    Item {
        id: grid
        objectName: "builderGrid"
        readonly property real cell: Math.max(0,Math.floor(Math.min(canvas.width/16,
             (canvas.height-(toolbar.visible ? toolbar.height+10 : 0))/canvas.rows)))
        width:cell*16; height:cell*canvas.rows
        anchors.centerIn:parent
        anchors.verticalCenterOffset:toolbar.visible ? -(toolbar.height+10)/2 : 0
        visible: !canvas.problem && (canvas.music || canvas.kind==="art")
        activeFocusOnTab:canvas.editing
        Accessible.role:Accessible.Pane
        Accessible.name:(canvas.music?"Note grid":"Drawing")+", row "+(canvas.row+1)+", column "+(canvas.column+1)
        Keys.onPressed:event=>{
            if (!canvas.editing) return
            const key=event.key
            if (key===Qt.Key_Up && canvas.row>0) canvas.row--
            else if (key===Qt.Key_Down && canvas.row<canvas.rows-1) canvas.row++
            else if (key===Qt.Key_Left && canvas.column>0) canvas.column--
            else if (key===Qt.Key_Right && canvas.column<15) canvas.column++
            else if (key===Qt.Key_Down) toolbar.button.forceActiveFocus(Qt.TabFocusReason)
            else if ([Qt.Key_Select,Qt.Key_Return,Qt.Key_Enter,Qt.Key_Space].includes(key)) {
                if (!event.isAutoRepeat) canvas.tap(canvas.row,canvas.column)
            } else return
            event.accepted=true
        }
        Repeater {
            model:grid.visible ? 16*canvas.rows : 0
            Rectangle {
                required property int index
                readonly property int xIndex:index%16
                readonly property int yIndex:Math.floor(index/16)
                readonly property int pixel:Number(canvas.lines[yIndex]?.[xIndex] || 0)
                x:xIndex*grid.cell; y:yIndex*grid.cell
                width:Math.max(0,grid.cell-(canvas.music || canvas.editing ? 1 : 0))
                height:width
                radius:canvas.music ? width/4 : 0
                color:!canvas.music ? canvas.colors[pixel] :
                      pixel ? canvas.host.ink : xIndex===canvas.step ? canvas.host.finishColors.controlActive :
                      xIndex%4===0 ? canvas.host.finishColors.nightSelection : canvas.host.finishColors.inset
                Rectangle {
                    visible:canvas.peerLines[parent.yIndex]?.[parent.xIndex]==="1"
                    anchors.centerIn:parent
                    width:parent.width*.58; height:width; radius:width/2
                    color:parent.pixel || parent.xIndex===canvas.step ?
                          canvas.host.finishColors.inset : canvas.host.ink
                }
            }
        }
        Rectangle {
            visible:grid.activeFocus && canvas.editing
            x:canvas.column*grid.cell; y:canvas.row*grid.cell
            width:grid.cell; height:width
            color:"transparent"; border.width:3; border.color:canvas.host.finishColors.inset
            Rectangle {
                anchors.fill:parent; anchors.margins:1
                color:"transparent"; border.width:1; border.color:canvas.host.ink
            }
        }
        MouseArea {
            anchors.fill:parent; enabled:canvas.editing; preventStealing:true
            function draw(pointer,drag) {
                if (!grid.cell) return
                const r=Math.floor(pointer.y/grid.cell), c=Math.floor(pointer.x/grid.cell)
                if (!drag) { canvas.tap(r,c); return }
                if (r<0 || r>=canvas.rows || c<0 || c>=16) return
                // Fill the gaps when the pointer crosses several pixels in one frame.
                const y=canvas.row, x=canvas.column
                const distance=Math.max(Math.abs(r-y),Math.abs(c-x))
                for (let i=1;i<=distance;i++)
                    canvas.tap(Math.round(y+(r-y)*i/distance),Math.round(x+(c-x)*i/distance),true)
            }
            onPressed:mouse=>draw(mouse,false)
            onPositionChanged:mouse=>{ if (pressed) draw(mouse,true) }
        }
    }

    Row {
        id: toolbar
        readonly property var button:canvas.music ? play : palette.itemAt(canvas.swatch)
        visible:grid.visible && (canvas.music || canvas.editing)
        height:40; spacing:4
        anchors.bottom:parent.bottom; anchors.horizontalCenter:parent.horizontalCenter
        Repeater {
            id: palette
            model: canvas.music ? 0 : 8
            C.Button {
                id: swatchButton
                required property int index
                objectName: "builderColor"+index
                width:Math.max(1,Math.min(40,(canvas.width-28)/8)); height:toolbar.height
                Accessible.name:canvas.names[index]
                Accessible.selected:canvas.swatch===index
                KeyNavigation.up:grid
                KeyNavigation.left:palette.itemAt(index-1)
                KeyNavigation.right:palette.itemAt(index+1)
                Keys.onReturnPressed:click()
                Keys.onEnterPressed:click()
                Keys.onSelectPressed:click()
                onClicked:canvas.swatch=index
                background:ControlFrost {
                    mood:canvas.host.finishColors; bright:false
                    chosen:canvas.swatch===swatchButton.index
                    keyboard:swatchButton.visualFocus; hovered:swatchButton.hovered
                }
                contentItem:Item {
                    Rectangle {
                        anchors.centerIn:parent
                        width:Math.min(swatchButton.width-2,canvas.swatch===swatchButton.index?28:20)
                        height:width; radius:width/2
                        color:canvas.colors[swatchButton.index]
                        Text {
                            anchors.centerIn:parent; text:"×"; color:canvas.host.ink
                            visible:swatchButton.index===0
                        }
                    }
                }
            }
        }
        readonly property bool compact:canvas.width<330
        readonly property real buttonWidth:Math.min(130, Math.max(1,(canvas.width+spacing)/
            (canvas.live ? 3 : 2)-spacing))
        component MusicButton:C.Button {
            id:control
            visible:canvas.music
            width:toolbar.buttonWidth; height:toolbar.height
            KeyNavigation.up:canvas.editing ? grid : null
            Keys.onReturnPressed:event=>{ if (!event.isAutoRepeat) click() }
            Keys.onEnterPressed:event=>{ if (!event.isAutoRepeat) click() }
            Keys.onSelectPressed:event=>{ if (!event.isAutoRepeat) click() }
            background:ControlFrost {
                mood:canvas.host.finishColors; bright:false; resting:true
                keyboard:control.visualFocus; hovered:control.hovered; chosen:control.checked
            }
            contentItem:Text {
                text:control.text; color:control.background.ink
                horizontalAlignment:Text.AlignHCenter; verticalAlignment:Text.AlignVCenter
                font.family:outfitFamily; font.pixelSize:canvas.host.sky.railLabelSize
                fontSizeMode:Text.HorizontalFit; minimumPixelSize:12; elide:Text.ElideRight
            }
        }
        MusicButton {
            id:play; objectName:"builderPlay"
            text:canvas.playing ? (canvas.muted && !toolbar.compact ? "Stop (silent)" : "Stop") :
                 toolbar.compact ? "Play" : "Play loop"
            checked:canvas.playing
            onClicked:canvas.playing=!canvas.playing
            KeyNavigation.right:instrument
        }
        MusicButton {
            id:instrument; objectName:"builderVoice"
            text:["Soft","Pluck","Bell"][canvas.voice]
            Accessible.name:"Instrument, "+text+". Change sound"
            C.ToolTip.text:"Change instrument"; C.ToolTip.visible:hovered; C.ToolTip.delay:450
            onClicked:{
                canvas.voice=(canvas.voice+1)%3
                canvas.notice("Instrument changed to "+text+".")
            }
        }
        Text {
            visible:canvas.live
            width:toolbar.buttonWidth; height:toolbar.height
            color:canvas.host.quietInk
            text:"●  Partner"
            Accessible.name:"Your partner’s notes are circles"
            horizontalAlignment:Text.AlignHCenter; verticalAlignment:Text.AlignVCenter
            font.family:outfitFamily; font.pixelSize:canvas.host.sky.railLabelSize
            fontSizeMode:Text.HorizontalFit; minimumPixelSize:12
        }
    }
}
