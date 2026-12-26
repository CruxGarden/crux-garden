pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C
import QtMultimedia

// Loaded only while the Files reader owns the verified local copy.
FocusScope {
    id: viewer
    objectName:"homeMedia"
    required property var host
    required property var media
    signal backRequested()
    readonly property var mood:host.mood
    readonly property bool photo:media?.kind==="image"
    readonly property string title:host.rows[host.current]?.title || ""
    readonly property bool failed:photo ? still.status===Image.Error :
        player.error!==MediaPlayer.NoError || player.mediaStatus===MediaPlayer.InvalidMedia
    readonly property bool playing:player.playbackState===MediaPlayer.PlayingState
    readonly property bool atEnd:player.mediaStatus===MediaPlayer.EndOfMedia ||
        (player.seekable && player.duration>0 && player.position>=player.duration)
    property var session:typeof fileSession!=="undefined" ? fileSession : null
    property bool privateView:typeof gardenNav!=="undefined" && !!gardenNav?.privateAtlas
    readonly property var bookmark:!privateView && !photo && media?.playback
    property bool restored:false
    readonly property bool ready:player.seekable && player.duration>0 &&
        player.mediaStatus===MediaPlayer.LoadedMedia
    function restorePosition() {
        if (restored || !ready || failed || !bookmark) return
        restored=true
        // Seek once without playing. Stop, Replay and later status changes
        // must not apply the original position a second time.
        if (bookmark.ms>0 && bookmark.ms<player.duration && player.playbackState===MediaPlayer.StoppedState)
            player.setPosition(bookmark.ms)
    }
    onReadyChanged:restorePosition()
    function remember(ms,immediate=false) {
        if (bookmark && session && !failed && player.seekable && player.duration>0)
            session.rememberPlayback(bookmark.token,Math.round(ms),immediate)
    }
    readonly property int pad:width<600 ? 14 : 24
    function time(ms) {
        const seconds=Math.floor(ms/1000)
        const hours=Math.floor(seconds/3600)
        const minutes=Math.floor(seconds/60)%60
        return (hours ? hours+":"+(minutes<10?"0":"") : "")+minutes+":"+
            (seconds%60<10?"0":"")+seconds%60
    }
    function seekTo(ms) {
        if (!position.enabled) return
        restored=true
        const target=Math.max(0,Math.min(player.duration,ms))
        // Seeking to the exact duration can leave the backend playing
        // without another frame or an EndOfMedia notification.
        const end=target===player.duration
        if (end && atEnd && !playing) return
        if (end && playing) player.stop()
        player.setPosition(target)
        remember(end ? 0 : target,end)
    }
    function seek(delta) { seekTo(player.position+delta) }
    function toggle() {
        if (playing) player.pause()
        else {
            if (atEnd && player.seekable) player.setPosition(0)
            player.play()
        }
    }
    Component.onCompleted:{
        restorePosition()
        const initial=photo || failed ? back : play
        initial.forceActiveFocus(Qt.TabFocusReason)
    }
    // A dialog can cover the player while a decoder fails or a control
    // disappears. Qt may restore focus to that hidden control on return.
    function recoverControl() {
        if (!activeFocus || !visible) return
        if (failed || photo) back.forceActiveFocus(Qt.TabFocusReason)
        else if ((restart.activeFocus && !restart.visible) || (captions.activeFocus && !captions.visible))
            play.forceActiveFocus(Qt.TabFocusReason)
    }
    onFailedChanged:if (failed) recoverControl()
    onActiveFocusChanged:if (activeFocus) recoverControl()
    Keys.onPressed:event=>handlePlaybackKey(event)
    function handlePlaybackKey(event) {
        if (event.modifiers) return
        // The modal reader owns Back even before playback can start.
        if (event.key===Qt.Key_Back || event.key===Qt.Key_Escape) {
            event.accepted=true
            if (!event.isAutoRepeat) backRequested()
            return
        }
        if (photo || failed) return
        // On the header row, D-pad arrows only navigate. Consume overflow
        // at the edges so a held direction cannot seek or clear a bookmark.
        if ((event.key===Qt.Key_Left || event.key===Qt.Key_Right) &&
            (back.activeFocus || restart.activeFocus || captions.activeFocus)) {
            event.accepted=true
            return
        }
        if (event.key===Qt.Key_Left || event.key===Qt.Key_AudioRewind) seek(-10000)
        else if (event.key===Qt.Key_Right || event.key===Qt.Key_AudioForward) seek(10000)
        else if (event.key===Qt.Key_PageUp || event.key===Qt.Key_PageDown) {
            if (!event.isAutoRepeat) seek(event.key===Qt.Key_PageUp ? -60000 : 60000)
        } else if (event.key===Qt.Key_MediaTogglePlayPause || event.key===Qt.Key_Space) {
            if (!event.isAutoRepeat) toggle()
        } else if (event.key===Qt.Key_MediaPlay) {
            if (!event.isAutoRepeat && !playing) toggle()
        } else if (event.key===Qt.Key_MediaPause) {
            if (!event.isAutoRepeat && playing) player.pause()
        } else if (event.key===Qt.Key_MediaStop) {
            if (!event.isAutoRepeat) {
                restored=true
                player.stop()
                remember(0,true)
            }
        } else return
        event.accepted=true
    }
    component Ink: Text {
        font.family:viewer.mood.family; font.pixelSize:16
        color:viewer.mood.ink; textFormat:Text.PlainText; elide:Text.ElideRight
        verticalAlignment:Text.AlignVCenter
    }
    component Action: C.Button {
        id:button
        width:104; height:44
        Keys.onReturnPressed:event=>{ if (!event.isAutoRepeat) click() }
        Keys.onEnterPressed:event=>{ if (!event.isAutoRepeat) click() }
        Keys.onSelectPressed:event=>{ if (!event.isAutoRepeat) click() }
        contentItem:Ink { text:button.text; color:button.background.ink; horizontalAlignment:Text.AlignHCenter }
        background:ControlFrost {
            mood:viewer.host.finishColors; bright:false; resting:true
            hovered:button.hovered; pressed:button.down; keyboard:button.visualFocus
        }
    }
    // Pause can reveal Start over while the viewer navigates. Keep the
    // path from Back to subtitles stable, with Start over at the far edge.
    readonly property bool tightHeader:width<300
    readonly property int headerPad:tightHeader ? 6 : pad
    readonly property int headerGap:tightHeader ? 4 : 8
    component HeaderAction: Action {
        horizontalPadding:viewer.tightHeader ? 2 : 8
    }
    HeaderAction {
        id:back; objectName:"mediaBack"; text:viewer.tightHeader ? "Back" : "‹  Back"
        x:viewer.headerPad; y:viewer.pad
        width:viewer.tightHeader ? 46 : captions.compact ? 76 : 104
        onClicked:viewer.backRequested()
        KeyNavigation.down:play.visible ? play : null
        KeyNavigation.right:captions.visible ? captions : restart.visible ? restart : null
    }
    HeaderAction {
        id:captions; objectName:"mediaSubtitles"
        // Keep selection local to the open video. Qt decodes the tracks
        // already in the verified file and renders them on its VideoOutput.
        readonly property int count:player.subtitleTracks.length
        property int track:-1
        readonly property bool compact:visible && viewer.width<480
        readonly property string language:track>=0 && track<count ?
            player.subtitleTracks[track].stringValue(MediaMetaData.Language) : ""
        readonly property string selection:track<0 ? "Off" : (track+1)+"/"+count
        visible:controls.visible && player.hasVideo && count>0
        x:back.x+back.width+viewer.headerGap; y:viewer.pad
        width:compact ? Math.max(0,Math.min(132,restart.x-viewer.headerGap-x)) : 196
        text:viewer.tightHeader ? "CC "+(track<0 ? "Off" : track+1) :
            compact ? "CC  "+selection : track<0 ? "Subtitles  ·  Off" :
            "CC  "+selection+(language ? "  ·  "+language : "")
        Accessible.name:"Subtitles, "+selection+(language ? ", "+language : "")
        Accessible.description:"Select to cycle through embedded tracks and Off."
        KeyNavigation.left:back
        KeyNavigation.down:play
        Keys.onRightPressed:event=>event.accepted=event.isAutoRepeat
        KeyNavigation.right:restart.visible ? restart : null
        onClicked:if (visible) {
            player.activeSubtitleTrack=track+1<count ? track+1 : -1
            // Switching a buffered video before its first position tick can
            // send Qt FFmpeg straight to the end of the stream. Re-cue it.
            if (viewer.playing && player.position===0 && player.seekable) player.setPosition(0)
            // Qt FFmpeg can omit activeTracksChanged when changing subtitles.
            track=player.activeSubtitleTrack
        }
        onVisibleChanged:if (!visible && activeFocus) viewer.recoverControl()
    }
    HeaderAction {
        id:restart; objectName:"mediaRestart"; text:"Start over"
        x:viewer.width-viewer.headerPad-width; y:viewer.pad
        width:viewer.tightHeader ? 78 : captions.compact ? 100 : 120
        visible:!!viewer.bookmark && controls.visible && position.enabled && !viewer.playing &&
            player.position>0 && !viewer.atEnd
        // Remote transport keys can hide Start over while it still owns
        // focus. Keep Up available for Back through the playback button.
        onVisibleChanged:if (!visible && activeFocus) viewer.recoverControl()
        KeyNavigation.down:play
        KeyNavigation.left:captions.visible ? captions : back
        onClicked:{
            play.forceActiveFocus(Qt.TabFocusReason)
            viewer.seekTo(0)
            viewer.remember(0,true)
        }
    }
    Ink {
        x:(captions.visible ? captions.x+captions.width : back.x+back.width)+16; y:back.y
        readonly property real edge:restart.visible ? restart.x-12 : parent.width-viewer.pad
        height:back.height; width:Math.max(0,edge-x)
        text:viewer.media?.kind==="audio" && !viewer.failed ? "Audio" : viewer.title
        font.pixelSize:viewer.mood.type.topicTitle
    }
    Item {
        id:stage
        x:viewer.pad; y:back.y+back.height+12
        width:parent.width-2*x
        height:Math.max(0,(controls.visible ? controls.y-12 : parent.height-viewer.pad)-y)
        Image {
            id:still; objectName:"mediaPhoto"
            anchors.fill:parent
            asynchronous:true; autoTransform:true; cache:false
            source:viewer.photo ? viewer.media.source : ""
            sourceSize:Qt.size(3840,2160); fillMode:Image.PreserveAspectFit
        }
        VideoOutput {
            id:video
            anchors.fill:parent
            visible:player.hasVideo && !viewer.failed
        }
        Ink {
            objectName:"mediaStatus"
            anchors.centerIn:parent
            width:parent.width; horizontalAlignment:Text.AlignHCenter
            wrapMode:Text.Wrap
            text:viewer.failed ? "Can’t open this format on this device." :
                viewer.photo ? (still.status===Image.Loading ? "Opening photo…" : "") :
                player.mediaStatus===MediaPlayer.LoadingMedia ? "Opening…" :
                player.hasVideo || !player.hasAudio ? "" :
                viewer.media?.kind==="video" ? "Only audio is available for this video." : viewer.title
            maximumLineCount:3
            font.pixelSize:viewer.mood.type.titleSize
        }
    }
    MediaPlayer {
        id:player; objectName:"mediaPlayer"
        source:viewer.media && !viewer.photo ? viewer.media.source : ""
        videoOutput:video
        audioOutput:AudioOutput {}
        onTracksChanged:captions.track=activeSubtitleTrack
        onActiveTracksChanged:captions.track=activeSubtitleTrack
        onPositionChanged:if (playbackState===MediaPlayer.PlayingState && player.position>0 && player.position<duration)
            viewer.remember(player.position)
        onPlaybackStateChanged:if (playbackState===MediaPlayer.PausedState && player.position>0 && player.position<duration)
            viewer.remember(player.position,true)
        onMediaStatusChanged:if (mediaStatus===MediaPlayer.EndOfMedia) viewer.remember(0,true)
    }
    Item {
        id:controls
        visible:!viewer.photo && !viewer.failed
        // Reserve travel for the focused seek handle on a narrow viewer.
        readonly property int gap:viewer.tightHeader ? viewer.headerGap : 14
        x:viewer.headerPad; width:parent.width-2*x
        height:44; y:parent.height-height-viewer.pad
        Action {
            id:play; objectName:"mediaPlay"
            width:viewer.tightHeader ? 78 : 104
            text:viewer.playing ? "Pause" : viewer.atEnd ? "Replay" :
                player.position>0 ? "Resume" : "Play"
            onClicked:viewer.toggle()
            KeyNavigation.up:back
            KeyNavigation.down:position.enabled ? position : null
        }
        Ink {
            id:elapsed
            anchors.right:parent.right; height:parent.height
            text:viewer.time(player.position)+(controls.width<380 ? "" : "  |  "+viewer.time(player.duration))
        }
        C.Slider {
            id:position; objectName:"mediaSeek"
            Accessible.name:"Playback position"
            x:play.width+controls.gap; width:Math.max(0,elapsed.x-x-controls.gap); height:parent.height
            enabled:player.seekable && player.duration>0
            from:0; to:Math.max(1,player.duration); value:player.position
            Keys.onLeftPressed:viewer.seek(-10000)
            Keys.onRightPressed:viewer.seek(10000)
            Keys.onSelectPressed:event=>{ if (!event.isAutoRepeat) viewer.toggle() }
            Keys.onReturnPressed:event=>{ if (!event.isAutoRepeat) viewer.toggle() }
            Keys.onEnterPressed:event=>{ if (!event.isAutoRepeat) viewer.toggle() }
            onMoved:viewer.seekTo(value)
            KeyNavigation.up:play
            background:Rectangle {
                x:position.leftPadding; y:(position.height-height)/2
                width:position.availableWidth; height:6; radius:height/2
                color:viewer.mood.rule
                Rectangle { width:position.visualPosition*parent.width; height:parent.height; radius:parent.radius; color:viewer.mood.focus }
            }
            handle:Rectangle {
                x:position.leftPadding+position.visualPosition*(position.availableWidth-width)
                y:(position.height-height)/2
                width:position.visualFocus ? 24 : 16; height:width; radius:width/2
                color:viewer.mood.ink
                border.width:position.visualFocus ? viewer.mood.type.focusStroke : 0
                border.color:viewer.mood.focus
            }
        }
    }
}
