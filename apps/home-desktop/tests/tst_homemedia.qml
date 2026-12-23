// In a private temp directory beside HomeMedia.qml, ControlFrost.qml and
// the built scene's Palettes.js, generate synthetic originals with
// ffmpeg -f lavfi -i anullsrc=r=22050:cl=mono:d=16 -f wav original.wav -f adts original.aac -f mp3 original.mp3 -f flac original.flac -f opus original.opus -f ipod original.m4a
// ffmpeg -f lavfi -i anullsrc=r=8000:cl=mono:d=135 -f wav long.wav
// ffmpeg -i original.wav -c:a libvorbis original.ogg -c:a libopus -f ogg original.oga
// ffmpeg -i original.wav -c:a aac -vn -f mp4 sound-only.mp4
// ffmpeg -f lavfi -i color=s=128x64:rate=10:color=green:d=15 -c:v libx264 -pix_fmt yuv420p -f mp4 original.mp4
// head -c 32 original.mp4 > truncated.mp4
// ffmpeg -i original.mp4 -c:v copy -f mov original.mov -c:v copy -f matroska original.mkv -c:v libvpx-vp9 -f webm original.webm -frames:v 1 -c:v png -f image2 original.png -frames:v 1 -c:v mjpeg -f image2 original.jpeg
// QT_QUICK_CONTROLS_STYLE=Basic QT_QPA_PLATFORM=offscreen QT_QUICK_BACKEND=software qmltestrunner -input .
import QtQuick
import QtTest
import QtMultimedia
import "Palettes.js" as Palette

Item {
    id: root
    width: 800
    height: 540
    property var finishColors: Palette.surfaces(Palette.solar(Palette.lightHours[4]), 0, 0, 0)
    property int current: 0
    property var rows: [
        {
            title: 'Test'
        }
    ]
    property var mood: ({
            ink: finishColors.nightSelectedInk,
            focus: finishColors.nightAccent,
            rule: finishColors.nightAccent,
            type: Palette.daylight,
            family: "Helvetica"
        })
    property string kind: ""
    property string file: ""
    Loader {
        id: loader
        anchors.fill: parent
        active: root.kind !== ""
        sourceComponent: HomeMedia {
            host: root
            media: ({
                    kind: root.kind,
                    source: Qt.resolvedUrl(root.file)
                })
            onBackRequested: root.kind = ""
        }
    }
    TestCase {
        name: "Media"
        when: windowShown
        function cleanup() {
            root.kind = "";
        }
        function test_photo_data() {
            return [{tag:"png"}, {tag:"jpeg"}]
        }
        function test_photo(data) {
            root.file = "original." + data.tag;
            root.kind = "image";
            const still = findChild(loader.item, "mediaPhoto");
            tryCompare(still, "status", Image.Ready);
            tryCompare(findChild(loader.item, "mediaBack"), "activeFocus", true);
            keyClick(Qt.Key_Return);
            compare(root.kind, "");
        }
        function test_decodeError() {
            root.file = "original.wav";
            root.kind = "image";
            tryCompare(loader.item, "failed", true);
            tryCompare(findChild(loader.item, "mediaBack"), "activeFocus", true);
            keyClick(Qt.Key_Return);
            compare(root.kind, "");
        }
        // Qt 6.9 QTest's ASCII conversion asserts on some media key codes.
        // Exercise those through the same handler as the focused player.
        function remoteKey(key, repeat = false, modifiers = Qt.NoModifier) {
            const event = { key, isAutoRepeat: repeat, modifiers, accepted: false };
            loader.item.handlePlaybackKey(event);
            return event.accepted;
        }
        function test_backFromPhotoAndError() {
            root.file = "original.png";
            root.kind = "image";
            tryCompare(findChild(loader.item, "mediaBack"), "activeFocus", true);
            verify(remoteKey(Qt.Key_Back, true));
            compare(root.kind, "image");
            verify(remoteKey(Qt.Key_Back));
            compare(root.kind, "");
            root.file = "truncated.mp4";
            root.kind = "video";
            tryCompare(loader.item, "failed", true);
            keyClick(Qt.Key_Escape);
            compare(root.kind, "");
        }
        function test_movieWithoutPicture() {
            root.file = "sound-only.mp4";
            root.kind = "video";
            const player = findChild(loader.item, "mediaPlayer");
            player.audioOutput.muted = true;
            tryCompare(player, "hasAudio", true);
            tryCompare(findChild(loader.item, "mediaStatus"), "text", "Only audio is available for this video.");
            keyClick(Qt.Key_Return);
            tryCompare(player, "playbackState", MediaPlayer.PlayingState);
            verify(remoteKey(Qt.Key_Back));
            tryCompare(root, "kind", "");
        }
        function test_remoteTransport() {
            root.file = "original.wav";
            root.kind = "audio";
            const player = findChild(loader.item, "mediaPlayer");
            player.audioOutput.muted = true;
            tryCompare(player, "hasAudio", true);
            keyClick(Qt.Key_MediaPlay);
            tryCompare(player, "playbackState", MediaPlayer.PlayingState);
            keyClick(Qt.Key_MediaPlay);
            verify(remoteKey(Qt.Key_MediaPause, true));
            verify(!remoteKey(Qt.Key_MediaStop, false, Qt.ControlModifier));
            compare(player.playbackState, MediaPlayer.PlayingState);
            verify(remoteKey(Qt.Key_MediaPause));
            tryCompare(player, "playbackState", MediaPlayer.PausedState);
            verify(remoteKey(Qt.Key_MediaPause));
            compare(player.playbackState, MediaPlayer.PausedState);
            verify(remoteKey(Qt.Key_MediaTogglePlayPause));
            tryCompare(player, "playbackState", MediaPlayer.PlayingState);
            verify(remoteKey(Qt.Key_MediaStop));
            tryCompare(player, "playbackState", MediaPlayer.StoppedState);
            compare(root.kind, "audio");
        }
        function test_remoteSeekAndResume() {
            root.file = "original.wav";
            root.kind = "audio";
            const player = findChild(loader.item, "mediaPlayer");
            player.audioOutput.muted = true;
            const seek = findChild(loader.item, "mediaSeek");
            tryCompare(seek, "enabled", true);
            keyClick(Qt.Key_Down);
            tryCompare(seek, "activeFocus", true);
            verify(remoteKey(Qt.Key_AudioForward));
            tryCompare(player, "position", 10000);
            verify(remoteKey(Qt.Key_AudioRewind));
            tryCompare(player, "position", 0);
            keyClick(Qt.Key_Right);
            tryCompare(player, "position", 10000);
            keyClick(Qt.Key_Select);
            tryCompare(player, "playbackState", MediaPlayer.PlayingState);
            tryVerify(() => player.position > 10000);
            keyClick(Qt.Key_Return);
            tryCompare(player, "playbackState", MediaPlayer.PausedState);
            verify(seek.activeFocus);
            keyClick(Qt.Key_Up);
            tryCompare(findChild(loader.item, "mediaPlay"), "activeFocus", true);
        }
        function test_shoulderSeek() {
            root.file = "long.wav";
            root.kind = "audio";
            const player = findChild(loader.item, "mediaPlayer");
            player.audioOutput.muted = true;
            const seek = findChild(loader.item, "mediaSeek");
            tryCompare(seek, "enabled", true);
            keyClick(Qt.Key_PageDown);
            tryCompare(player, "position", 60000);
            verify(remoteKey(Qt.Key_PageDown, true));
            verify(!remoteKey(Qt.Key_PageUp, false, Qt.ControlModifier));
            compare(player.position, 60000);
            keyClick(Qt.Key_Down);
            tryCompare(seek, "activeFocus", true);
            keyClick(Qt.Key_PageUp);
            tryCompare(player, "position", 0);
            keyClick(Qt.Key_PageUp);
            compare(player.position, 0);
            keyClick(Qt.Key_PageDown);
            tryCompare(player, "position", 60000);
            keyClick(Qt.Key_PageDown);
            tryCompare(player, "position", 120000);
            keyClick(Qt.Key_PageDown);
            tryCompare(player, "position", player.duration);
            verify(seek.activeFocus);
            compare(player.playbackState, MediaPlayer.StoppedState);
            keyClick(Qt.Key_Escape);
            compare(root.kind, "");
        }
        function test_badMovieThenReopen() {
            root.file = "truncated.mp4";
            root.kind = "video";
            tryCompare(loader.item, "failed", true);
            tryCompare(findChild(loader.item, "mediaBack"), "activeFocus", true);
            verify(!remoteKey(Qt.Key_MediaPlay));
            keyClick(Qt.Key_Return);
            compare(root.kind, "");
            root.file = "original.mp4";
            root.kind = "video";
            const player = findChild(loader.item, "mediaPlayer");
            tryCompare(player, "hasVideo", true);
            tryCompare(findChild(loader.item, "mediaPlay"), "activeFocus", true);
            compare(player.position, 0);
            compare(player.playbackState, MediaPlayer.StoppedState);
        }
        function test_play_data() {
            const audio = ["wav", "aac", "mp3", "flac", "opus", "m4a", "ogg", "oga"]
            const video = ["mp4", "mov", "mkv", "webm"]
            return audio.map(tag=>({tag,kind:"audio"})).concat(video.map(tag=>({tag,kind:"video"})))
        }
        function test_play(data) {
            root.file = "original." + data.tag;
            root.kind = data.kind;
            const player = findChild(loader.item, "mediaPlayer");
            player.audioOutput.muted = true;
            tryCompare(player, data.kind === "video" ? "hasVideo" : "hasAudio", true);
            const play = findChild(loader.item, "mediaPlay");
            tryCompare(play, "activeFocus", true);
            keyClick(Qt.Key_Return);
            tryCompare(player, "playbackState", MediaPlayer.PlayingState);
            tryVerify(() => player.position > 0);
            keyClick(Qt.Key_Select);
            tryCompare(player, "playbackState", MediaPlayer.PausedState);
            keyClick(Qt.Key_Right);
            tryVerify(() => player.position >= 10000);
            keyClick(Qt.Key_Left);
            tryVerify(() => player.position < 1000);
            keyClick(Qt.Key_Up);
            tryCompare(findChild(loader.item, "mediaBack"), "activeFocus", true);
            keyClick(Qt.Key_Return);
            compare(root.kind, "");
        }
    }
}
