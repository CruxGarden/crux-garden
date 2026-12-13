import QtQuick
import QtQuick.Controls
import QtQuick.Dialogs
import "Palettes.js" as Palettes

Window {
    id: win
    title: "Crux Garden Installer"
    width: 1000
    height: 640
    minimumWidth: 850
    minimumHeight: 544
    color: theme[1]
    readonly property var theme: Palettes.swatches[1]
    readonly property color mint: theme[5]
    readonly property color ink: theme[10]
    readonly property color mist: "#b2ccc4"
    readonly property color line: "#43736a"
    readonly property color wash: "#aa0d2521"
    readonly property bool busy: ["download", "verify", "unpack"].includes(setup.phase)
    property bool disk: false
    property bool arm: false
    property bool motion: !still
    FolderDialog {
        id: destination
        title: "Save the image on this computer"
        currentFolder: setup.downloads
        onAccepted: setup.start(win.arm, win.disk, selectedFolder)
    }
    component LabelText: Text {
        color: win.ink
        font.family: uiFamily
        font.pixelSize: 17
        textFormat: Text.PlainText
        renderType: Text.CurveRendering
    }
    component Small: LabelText {
        font.pixelSize: 14
        color: win.mist
    }
    component ButtonText: Button {
        id: control
        property bool primary: false
        property bool pill: false
        height: pill ? 34 : 50
        implicitWidth: label.implicitWidth + (pill ? 28 : 38)
        hoverEnabled: true
        contentItem: LabelText {
            id: label
            text: control.text
            color: control.primary ? win.color : control.hovered ? win.ink : win.mint
            font.pixelSize: control.pill ? 14 : 17
            verticalAlignment: Text.AlignVCenter
            horizontalAlignment: Text.AlignHCenter
        }
        background: Rectangle {
            radius: height / 2
            color: control.primary ? (control.down ? win.mist : control.hovered ? win.ink : win.mint) : control.hovered ? win.wash : "transparent"
            border.width: control.visualFocus ? 3 : control.primary ? 0 : 1
            border.color: control.visualFocus ? win.ink : win.line
        }
    }
    component Choices: Row {
        id: row
        required property var options
        required property bool second
        signal choose(bool other)
        spacing: 10
        Repeater {
            model: row.options
            delegate: Button {
                id: choice
                required property int index
                required property string modelData
                readonly property bool picked: (index === 1) === row.second
                width: 191
                height: 52
                Accessible.role: Accessible.RadioButton
                Accessible.name: modelData
                Accessible.checked: picked
                onClicked: row.choose(index === 1)
                contentItem: Item {
                    Rectangle {
                        x: 12
                        anchors.verticalCenter: parent.verticalCenter
                        width: 16
                        height: 16
                        radius: 8
                        color: "transparent"
                        border.color: choice.picked ? win.mint : win.mist
                        Rectangle {
                            anchors.centerIn: parent
                            width: 8
                            height: 8
                            radius: 4
                            visible: choice.picked
                            color: win.mint
                        }
                    }
                    LabelText {
                        anchors.verticalCenter: parent.verticalCenter
                        x: 40
                        font.pixelSize: 16
                        text: choice.modelData
                        color: choice.picked ? win.ink : win.mist
                    }
                }
                background: Rectangle {
                    color: choice.picked ? "#3438ac90" : choice.hovered ? win.wash : "#33010609"
                    radius: 14
                    border.width: choice.visualFocus ? 3 : 1
                    border.color: choice.visualFocus ? win.ink : choice.picked ? win.mint : win.line
                }
            }
        }
    }
    Item {
        id: stage
        width: 1000
        height: 640
        anchors.centerIn: parent
        scale: Math.min(win.width / width, win.height / height)
        readonly property vector2d pearl: Qt.vector2d(.745, .43)
        Presence {
            id: soul
            mood: catalog.mood
            reduced: !win.motion
            paused: !win.visible || win.visibility === Window.Minimized || !win.motion
        }
        Connections {
            target: setup
            function onChanged() {
                if (setup.phase === "download")
                    soul.work(setup.progress * .98);
                else if (setup.phase === "ready")
                    soul.work(1);
                else if (!win.busy)
                    soul.work(null);
            }
        }
        Garden {
            id: forest
            anchors.fill: parent
            clockTime: soul.elapsed
            weather: Qt.vector4d(.11, 0, 0, 0)
            bloom: .14 * (1 - Math.cos(soul.elapsed * Math.PI / 6))
            travel: 0
            lamp: Qt.vector4d(stage.pearl.x, stage.pearl.y, .96 + .12 * Math.sin(soul.elapsed * .8), 1)
            resolution: Qt.vector2d(stage.width, stage.height)
        }
        ShaderEffectSource {
            id: forestBuffer
            anchors.fill: parent
            sourceItem: forest
            hideSource: true
            visible: false
            textureSize: Qt.size(stage.width, stage.height)
        }
        Orb {
            anchors.fill: parent
            driver: soul
            center: stage.pearl
            emblem: Qt.vector2d(1, 0)
            iconScale: .625
            ground: win.theme[1]
            canopy: win.theme[2]
            sprout: win.theme[3]
            glassTint: win.theme[4]
            tint: win.mint
            accent: win.mint
            highlight: win.theme[6]
            lowerLip: win.theme[7]
            middleLip: win.theme[8]
            upperLip: win.theme[9]
            paletteStyle: 1.25
            plasmaReturn: .21
            heart: Qt.vector4d(pulse, 0, Number(theme.filmGrain), m.split)
            property variant panorama: forestBuffer
            property real showUI: 1
            property real focusTravel: 0
            property real presenceMix: 1
        }
        LabelText {
            x: 500
            width: 490
            y: 447
            horizontalAlignment: Text.AlignHCenter
            font.family: wordmark
            font.pixelSize: 61
            text: "Crux Garden"
        }
        LabelText {
            x: 500
            width: 490
            y: 526
            horizontalAlignment: Text.AlignHCenter
            font.letterSpacing: 4
            font.pixelSize: 13
            color: win.mint
            text: "OS   /   PREVIEW"
        }
        ButtonText {
            anchors.right: parent.right
            anchors.rightMargin: 30
            y: 26
            pill: true
            text: win.motion ? "Pause motion" : "Resume motion"
            onClicked: win.motion = !win.motion
        }
        Rectangle {
            x: 36
            y: 33
            width: 464
            height: 574
            radius: 36
            gradient: Gradient {
                GradientStop {
                    position: 0
                    color: "#ca9ee0c1"
                }
                GradientStop {
                    position: .37
                    color: "#9054ada3"
                }
                GradientStop {
                    position: .7
                    color: "#557aa8b5"
                }
                GradientStop {
                    position: 1
                    color: "#a49e87aa"
                }
            }
            Rectangle {
                anchors.fill: parent
                anchors.margins: 1
                radius: parent.radius - 1
                gradient: Gradient {
                    GradientStop {
                        position: 0
                        color: "#102623"
                    }
                    GradientStop {
                        position: 1
                        color: "#071615"
                    }
                }
            }
            Item {
                x: 36
                y: 32
                width: 392
                height: 510
                Small {
                    text: setup.version ? "OS PREVIEW   /   " + setup.version : "CRUX GARDEN OS"
                    font.letterSpacing: 1.6
                    font.pixelSize: 13
                    color: win.mint
                }
                LabelText {
                    y: 35
                    font.family: wordmark
                    font.pixelSize: 44
                    text: ({
                            check: "Checking release",
                            choose: "Prepare your drive",
                            download: setup.paused ? "Download paused" : "Downloading",
                            verify: "Verifying image",
                            unpack: "Expanding image",
                            ready: "Ready to flash",
                            error: "Let’s try again"
                        })[setup.phase]
                }
                Item {
                    anchors.fill: parent
                    visible: setup.phase === "choose"
                    LabelText {
                        y: 111
                        text: "Which computer will run Crux Garden?"
                    }
                    Choices {
                        y: 145
                        options: ["Intel or AMD", "ARM64"]
                        second: win.arm
                        onChoose: other => win.arm = other
                    }
                    Small {
                        y: 207
                        text: win.arm ? "ARM UEFI computers and VMs. No direct Mac install." : "Most PCs and mini PCs with UEFI."
                    }
                    LabelText {
                        y: 258
                        text: "What would you like to make?"
                    }
                    Choices {
                        y: 292
                        options: ["USB installer", "External drive"]
                        second: win.disk
                        onChoose: other => win.disk = other
                    }
                    Small {
                        y: 357
                        width: parent.width
                        wrapMode: Text.WordWrap
                        lineHeight: 1.22
                        text: win.disk ? "Boot from a spare external SSD (32 GB or larger). Allow 24 GB here to expand the image." : "Boot from an 8 GB USB stick to install on a blank disk. You can also use the ISO in a virtual machine."
                    }
                    ButtonText {
                        y: 420
                        width: parent.width
                        primary: true
                        text: "Choose download folder"
                        onClicked: destination.open()
                    }
                    Small {
                        y: 490
                        anchors.horizontalCenter: parent.horizontalCenter
                        text: win.disk ? "Save to this computer, away from the target drive." : "Already have the ISO? Select its folder to verify it."
                    }
                }
                Item {
                    anchors.fill: parent
                    visible: win.busy || setup.phase === "check"
                    LabelText {
                        y: 125
                        width: parent.width
                        wrapMode: Text.WordWrap
                        text: setup.phase === "check" ? "Checking the release signature against the Crux Garden public key." : (win.arm ? "ARM64" : "Intel or AMD") + "   /   " + (win.disk ? "External drive" : "USB installer")
                    }
                    Rectangle {
                        y: 193
                        width: parent.width
                        height: 6
                        radius: 3
                        color: win.line
                        Rectangle {
                            width: parent.width * setup.progress
                            height: 6
                            radius: 3
                            color: win.mint
                        }
                    }
                    Small {
                        y: 218
                        text: setup.detail
                    }
                    LabelText {
                        y: 215
                        anchors.right: parent.right
                        text: Math.floor(setup.progress * 100) + "%"
                        visible: win.busy
                    }
                    Small {
                        y: 278
                        width: parent.width
                        wrapMode: Text.WordWrap
                        text: "The file stays private until its checksum matches the signed release. Keep this window open."
                    }
                    Row {
                        y: 420
                        spacing: 16
                        ButtonText {
                            visible: setup.phase === "download"
                            primary: true
                            text: setup.paused ? "Resume" : "Pause"
                            onClicked: setup.pause()
                        }
                        ButtonText {
                            visible: win.busy
                            text: "Cancel"
                            onClicked: setup.cancel()
                        }
                    }
                }
                Item {
                    anchors.fill: parent
                    visible: setup.phase === "ready"
                    LabelText {
                        y: 112
                        text: "Signature and checksum verified"
                        color: win.mint
                    }
                    Small {
                        y: 145
                        width: parent.width
                        elide: Text.ElideMiddle
                        text: setup.fileName
                    }
                    LabelText {
                        y: 207
                        width: parent.width
                        wrapMode: Text.WordWrap
                        lineHeight: 1.3
                        text: setup.detail || (win.disk ? "In Etcher, select a spare external SSD of at least 32 GB." : "In Etcher, select a blank USB stick of at least 8 GB. For a VM, attach the ISO as a DVD instead.")
                    }
                    LabelText {
                        y: 325
                        width: parent.width
                        wrapMode: Text.WordWrap
                        color: win.theme[9]
                        text: "Flashing erases the selected drive. Check its name and capacity first."
                    }
                    Row {
                        y: 406
                        spacing: 12
                        ButtonText {
                            text: setup.hasEtcher ? "Open in Etcher" : "Get Etcher"
                            primary: true
                            onClicked: setup.writer()
                        }
                        ButtonText {
                            text: "Show folder"
                            onClicked: setup.folder()
                        }
                    }
                    ButtonText {
                        y: 476
                        pill: true
                        text: "Start over"
                        onClicked: setup.refresh()
                    }
                }
                Item {
                    anchors.fill: parent
                    visible: setup.phase === "error"
                    LabelText {
                        y: 135
                        width: parent.width
                        wrapMode: Text.WordWrap
                        text: setup.detail
                    }
                    ButtonText {
                        y: 420
                        text: "Try again"
                        primary: true
                        onClicked: setup.refresh()
                    }
                }
            }
        }
        ButtonText {
            x: 663
            width: 164
            y: 573
            pill: true
            text: "Installation guide"
            onClicked: Qt.openUrlExternally("https://github.com/CruxGarden/crux-garden/blob/main/docs/projects/os/preview.md")
        }
    }
}
