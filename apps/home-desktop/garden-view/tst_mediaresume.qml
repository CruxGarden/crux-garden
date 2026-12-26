// Run ../tests/check-playback with a source kit to generate the synthetic media.
import QtQuick
import QtQuick.Controls as C
import QtTest
import QtMultimedia
import "Palettes.js" as Palette

Item {
    id: root
    width: 800
    height: 540
    property var finishColors: Palette.surfaces(Palette.solar(Palette.lightHours[4]), 0, 0, 0)
    property var mood: ({ ink: finishColors.nightSelectedInk, focus: finishColors.nightAccent,
                          rule: finishColors.nightAccent, type: Palette.daylight, family: "Helvetica" })
    property int current: 0
    property var rows: [{ title: "Fixture" }]
    property var original: null
    property bool browsingPrivately: false
    property int saved: -1
    property string savedToken
    property bool flushed: false
    function rememberPlayback(token, ms, immediate) {
        savedToken = token
        saved = ms
        flushed = immediate
    }
    Loader {
        id: loader
        anchors.fill: parent
        active: !!root.original
        sourceComponent: HomeMedia {
            host: root
            media: root.original
            session: root
            privateView: root.browsingPrivately
            onBackRequested: root.original = null
        }
    }
    C.Popup {
        id: notice
        parent: C.Overlay.overlay
        modal: true
        focus: true
        width: 200
        height: 90
        contentItem: Item {
            focus: true
            Keys.onSelectPressed: notice.close()
        }
    }
    TestCase {
        name: "MediaResume"
        when: windowShown
        function cleanup() {
            root.original = null
            root.browsingPrivately = false
            root.saved = -1
            root.savedToken = ""
            root.flushed = false
        }
        function open(file, ms) {
            root.original = { kind: file.endsWith(".wav") ? "audio" : "video",
                              source: Qt.resolvedUrl(file), playback: {token: "slot", ms} }
            const player = findChild(loader.item, "mediaPlayer")
            player.audioOutput.muted = true
            return player
        }
        function test_dialogDuringPlayback_data() {
            return [{ tag: "decoder failed", failure: true },
                    { tag: "decoder failed while seeking", failure: true, seek: true },
                    { tag: "Start over hidden", hide: true },
                    { tag: "Start over still available" }]
        }
        function test_dialogDuringPlayback(data) {
            const player = open("original.mp4", 5000)
            tryCompare(player, "position", 5000)
            if (data.seek) keyClick(Qt.Key_Down)
            else {
                keyClick(Qt.Key_Up)
                keyClick(Qt.Key_Right)
            }
            const prior = findChild(loader.item, data.seek ? "mediaSeek" : "mediaRestart")
            tryCompare(prior, "activeFocus", true)
            notice.open()
            try {
                tryCompare(notice, "activeFocus", true)
                if (data.failure) {
                    player.source = Qt.resolvedUrl("truncated.mp4")
                    tryCompare(loader.item, "failed", true)
                } else if (data.hide) {
                    root.browsingPrivately = true
                    tryCompare(prior, "visible", false)
                }
                // The next OK belongs to the dialog even after a decode error.
                verify(notice.activeFocus)
                keyClick(Qt.Key_Select)
                tryCompare(notice, "visible", false)
                verify(!!root.original)
            } finally { notice.close() }
            const target = data.failure ? "mediaBack" : data.hide ? "mediaPlay" : "mediaRestart"
            tryCompare(findChild(loader.item, target), "activeFocus", true)
            if (!data.failure) {
                compare(player.position, 5000)
                keyClick(data.hide ? Qt.Key_Up : Qt.Key_Left)
            }
            keyClick(Qt.Key_Select)
            compare(root.original, null)
            compare(root.saved, -1)
        }
        function test_resume_data() {
            return [{ tag: "original.wav" }, { tag: "original.mp4" }]
        }
        function test_resume(data) {
            const player = open(data.tag, 5000)
            tryCompare(player, "position", 5000)
            compare(player.playbackState, MediaPlayer.StoppedState)
            compare(root.saved, -1)
            const play = findChild(loader.item, "mediaPlay")
            tryCompare(play, "text", "Resume")
            keyClick(Qt.Key_Select)
            tryVerify(() => player.position > 5000)
            keyClick(Qt.Key_Return)
            tryCompare(player, "playbackState", MediaPlayer.PausedState)
            tryCompare(root, "flushed", true)
            compare(root.savedToken, "slot")
            verify(root.saved > 5000)
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Right)
            tryCompare(findChild(loader.item, "mediaRestart"), "activeFocus", true)
            keyClick(Qt.Key_Return)
            tryCompare(player, "position", 0)
            compare(root.saved, 0)
            compare(root.flushed, true)
            compare(play.activeFocus, true)
        }
        function test_subtitleRemotePause_data() {
            return [{ tag: "pause before enabling subtitles", before: true },
                    { tag: "pause while on subtitles", before: false }]
        }
        function test_subtitleRemotePause(data) {
            const player = open("captioned.mp4", 5000)
            tryCompare(player, "position", 5000)
            const captions = findChild(loader.item, "mediaSubtitles")
            tryCompare(captions, "visible", true)
            keyClick(Qt.Key_Select)
            tryVerify(() => player.position > 5000)
            if (data.before) {
                loader.item.handlePlaybackKey({ key: Qt.Key_MediaPause })
                tryCompare(player, "playbackState", MediaPlayer.PausedState)
            }
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Right)
            if (!data.before) {
                tryCompare(captions, "activeFocus", true)
                loader.item.handlePlaybackKey({ key: Qt.Key_MediaPause })
                tryCompare(player, "playbackState", MediaPlayer.PausedState)
            }
            const position = player.position
            tryCompare(findChild(loader.item, "mediaRestart"), "visible", true)
            // The same sequence must select captions and then Back whether
            // playback paused just before or after moving onto subtitles.
            keyClick(Qt.Key_Select)
            compare(player.position, position)
            compare(player.activeSubtitleTrack, 0)
            keyClick(Qt.Key_Left)
            keyClick(Qt.Key_Select)
            compare(root.saved, position)
            compare(root.original, null)
        }
        function test_subtitlesFromSavedPosition_data() {
            return [{ tag: "small", width: 320 }, { tag: "narrow", width: 202 }]
        }
        function test_subtitlesFromSavedPosition(data) {
            root.width = data.width
            try {
                const player = open("captioned.mp4", 5000)
                tryCompare(player, "position", 5000)
                const restart = findChild(loader.item, "mediaRestart")
                const captions = findChild(loader.item, "mediaSubtitles")
                const back = findChild(loader.item, "mediaBack")
                tryCompare(captions, "visible", true)
                verify(back.x + back.width < captions.x)
                verify(captions.x + captions.width < restart.x)
                verify(restart.x + restart.width <= root.width)
                for (const item of [back, captions, restart]) verify(!item.contentItem.truncated, item.text)
                compare(back.nextItemInFocusChain(true), captions)
                compare(captions.nextItemInFocusChain(true), restart)
                keyClick(Qt.Key_Up)
                keyClick(Qt.Key_Right)
                tryCompare(captions, "activeFocus", true)
                keyClick(Qt.Key_Right)
                tryCompare(restart, "activeFocus", true)
                // A repeated Right at the edge must not skip ten seconds.
                keyClick(Qt.Key_Right)
                compare(player.position, 5000)
                keyClick(Qt.Key_Left)
                tryCompare(captions, "activeFocus", true)
                keyClick(Qt.Key_Select)
                tryCompare(player, "activeSubtitleTrack", 0)
                verify(captions.text.includes(data.width === 320 ? "1/2" : "CC 1"))
                compare(player.playbackState, MediaPlayer.StoppedState)
                compare(player.position, 5000)
                compare(root.saved, -1)
                keyClick(Qt.Key_Left)
                tryCompare(back, "activeFocus", true)
                keyClick(Qt.Key_Right)
                keyClick(Qt.Key_Down)
                tryCompare(findChild(loader.item, "mediaPlay"), "activeFocus", true)
                keyClick(Qt.Key_Return)
                tryCompare(player.videoOutput.videoSink, "subtitleText", "First garden")
                tryVerify(() => player.position > 5000)
                keyClick(Qt.Key_Escape)
                compare(root.original, null)
                const next = open("captioned.mkv", 0)
                tryCompare(next, "hasVideo", true)
                compare(next.activeSubtitleTrack, -1)
            } finally {
                root.width = 800
            }
        }
        function test_remoteFromStartOver_data() {
            return [{ tag: "play", key: Qt.Key_MediaPlay },
                    { tag: "stop", key: Qt.Key_MediaStop },
                    { tag: "rewind", key: Qt.Key_AudioRewind },
                    { tag: "forward to end", key: Qt.Key_AudioForward }]
        }
        function test_remoteFromStartOver(data) {
            const player = open("original.mp4", 5000)
            tryCompare(player, "position", 5000)
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Right)
            const restart = findChild(loader.item, "mediaRestart")
            tryCompare(restart, "activeFocus", true)
            loader.item.handlePlaybackKey({ key: data.key })
            tryCompare(restart, "visible", false)
            compare(findChild(loader.item, "mediaPlay").activeFocus, true)
            keyClick(Qt.Key_Up)
            tryCompare(findChild(loader.item, "mediaBack"), "activeFocus", true)
            keyClick(Qt.Key_Select)
            compare(root.original, null)
        }
        function test_compactTimeline() {
            root.width = 202
            try {
                const player = open("original.mp4", 5000)
                tryCompare(player, "position", 5000)
                const play = findChild(loader.item, "mediaPlay")
                const seek = findChild(loader.item, "mediaSeek")
                keyClick(Qt.Key_Down)
                tryCompare(seek, "activeFocus", true)
                verify(!play.contentItem.truncated)
                verify(seek.availableWidth > seek.handle.width)
                const start = seek.handle.x
                keyClick(Qt.Key_Right)
                tryCompare(player, "position", player.duration)
                verify(seek.handle.x > start)
                verify(seek.handle.x + seek.handle.width <= seek.width)
                keyClick(Qt.Key_Left)
                tryCompare(player, "position", 5000)
                compare(player.playbackState, MediaPlayer.StoppedState)
                keyClick(Qt.Key_Up)
                verify(play.activeFocus)
                keyClick(Qt.Key_Up)
                verify(findChild(loader.item, "mediaBack").activeFocus)
                keyClick(Qt.Key_Select)
                compare(root.original, null)
            } finally { root.width = 800 }
        }
        function test_seekToEnd_data() {
            return [{ tag: "stopped movie", file: "original.mp4" },
                    { tag: "paused movie timeline", file: "original.mp4", paused: true },
                    { tag: "playing audio", file: "original.wav", playing: true },
                    { tag: "audio remote", file: "original.wav", remote: true }]
        }
        function test_seekToEnd(data) {
            const player = open(data.file, 5000)
            tryCompare(player, "position", 5000)
            const play = findChild(loader.item, "mediaPlay")
            if (data.playing || data.paused) {
                keyClick(Qt.Key_Select)
                tryVerify(() => player.position > 5000)
            }
            if (data.paused) {
                keyClick(Qt.Key_Select)
                tryCompare(player, "playbackState", MediaPlayer.PausedState)
                keyClick(Qt.Key_Down)
            }
            const control = data.paused ? findChild(loader.item, "mediaSeek") : play
            tryCompare(control, "activeFocus", true)
            keyClick(data.paused ? Qt.Key_Right : Qt.Key_PageDown)
            tryCompare(player, "position", player.duration)
            compare(play.text, "Replay")
            verify(!findChild(loader.item, "mediaRestart").visible)
            compare(root.saved, 0)
            verify(root.flushed)
            verify(control.activeFocus)
            keyClick(data.remote ? Qt.Key_MediaPlay : Qt.Key_Select)
            tryVerify(() => player.position > 0 && player.position < 5000)
            compare(player.playbackState, MediaPlayer.PlayingState)
            verify(control.activeFocus)
            keyClick(Qt.Key_Escape)
            compare(root.original, null)
        }
        function test_seekBackFromEnd() {
            const player = open("original.mp4", 5000)
            tryCompare(player, "position", 5000)
            keyClick(Qt.Key_PageDown)
            tryCompare(player, "position", player.duration)
            keyClick(Qt.Key_Left)
            tryCompare(player, "position", player.duration - 10000)
            compare(root.saved, player.position)
            compare(findChild(loader.item, "mediaPlay").text, "Resume")
            keyClick(Qt.Key_Select)
            tryVerify(() => player.position > player.duration - 10000)
        }
        function test_stopBeforePlay() {
            const player = open("original.wav", 5000)
            tryCompare(player, "position", 5000)
            loader.item.handlePlaybackKey({ key: Qt.Key_MediaStop })
            tryCompare(player, "position", 0)
            compare(root.saved, 0)
            compare(root.flushed, true)
            compare(player.playbackState, MediaPlayer.StoppedState)
        }
        function test_finished() {
            const player = open("original.wav", 15400)
            tryCompare(player, "position", 15400)
            keyClick(Qt.Key_Return)
            tryCompare(player, "mediaStatus", MediaPlayer.EndOfMedia)
            compare(root.saved, 0)
            compare(root.flushed, true)
            keyClick(Qt.Key_Return)
            tryVerify(() => player.position > 0 && player.position < 5000)
            keyClick(Qt.Key_Escape)
            verify(root.saved < 5000)
        }
        function test_private() {
            root.browsingPrivately = true
            const player = open("original.wav", 5000)
            tryCompare(loader.item, "ready", true)
            compare(player.position, 0)
            keyClick(Qt.Key_Right)
            tryCompare(player, "position", 10000)
            keyClick(Qt.Key_Escape)
            compare(root.saved, -1)
        }
        function test_badLoadAndBack() {
            open("truncated.mp4", 5000)
            tryCompare(loader.item, "failed", true)
            keyClick(Qt.Key_Escape)
            compare(root.saved, -1)
            const player = open("original.wav", 5000)
            tryCompare(player, "position", 5000)
            keyClick(Qt.Key_Escape)
            compare(root.saved, -1)
        }
    }
}
