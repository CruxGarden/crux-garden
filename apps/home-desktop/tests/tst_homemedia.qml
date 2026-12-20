// In a private temp directory beside HomeMedia.qml, ControlFrost.qml and
// the built scene's Palettes.js, generate synthetic originals with
// ffmpeg -f lavfi -i anullsrc=r=22050:cl=mono:d=16 -f wav original.wav -f adts original.aac -f mp3 original.mp3 -f flac original.flac -f opus original.opus -f ipod original.m4a
// ffmpeg -f lavfi -i color=s=128x64:rate=10:color=green:d=15 -c:v libx264 -pix_fmt yuv420p -f mp4 original.mp4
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
        function test_play_data() {
            const audio = ["wav", "aac", "mp3", "flac", "opus", "m4a"]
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
