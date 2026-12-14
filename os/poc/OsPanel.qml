import QtQuick
import QtQuick.Window

Item {
    id: panel
    objectName: "devicePanel"
    required property var home
    property bool opened: false
    property bool measuring: false
    property int choice: 0
    property int confirmation: 0
    readonly property var actions: ["Close", measuring ? "Hide stats" : "Show stats", "Restart", "Shut down"]
    readonly property bool software: /llvmpipe|softpipe|swiftshader/i.test(osControls.renderer)

    function openMenu() {
        home.customizing = false
        home.clearInput()
        confirmation = 0
        choice = 0
        opened = true
    }
    function cancel() {
        if (confirmation) {
            confirmation = 0
            choice = 0
        } else opened = false
    }
    function select(index) {
        if (confirmation) {
            if (index === 0) cancel()
            else osControls.requestPower(confirmation === 2)
        } else if (index < 2) {
            if (index === 1) measuring = !measuring
            opened = false
        } else {
            confirmation = index
            choice = 0
        }
    }
    onMeasuringChanged: osControls.measure(measuring)
    Shortcut { sequence: "F8"; autoRepeat: false; enabled: !panel.opened; onActivated: panel.measuring = !panel.measuring }
    Shortcut { sequence: "F12"; autoRepeat: false; onActivated: panel.opened ? panel.cancel() : panel.openMenu() }
    Shortcut { sequence: "Left"; enabled: panel.opened; onActivated: panel.choice = Math.max(0, panel.choice - 1) }
    Shortcut { sequence: "Right"; enabled: panel.opened; onActivated: panel.choice = Math.min(options.count - 1, panel.choice + 1) }

    component Caption: Text {
        color: panel.home.ink
        textFormat: Text.PlainText
        font.family: outfitFamily
        font.pixelSize: 15
    }

    Rectangle {
        visible: panel.measuring && !panel.opened
        x: 28; y: 75; width: 390; height: 66; radius: 16
        color: panel.home.fieldTint
        border.color: panel.home.rule
        Column {
            x: 16; y: 10; spacing: 3
            Caption {
                color: panel.home.mint
                text: osControls.timing + "    ·    " + Math.round(panel.home.width * Screen.devicePixelRatio)
                    + " × " + Math.round(panel.home.height * Screen.devicePixelRatio)
            }
            Caption {
                width: 356; elide: Text.ElideRight; font.pixelSize: 13
                text: (panel.software ? "CPU rendering  ·  " : "") + osControls.renderer
            }
        }
    }

    MouseArea {
        anchors.fill: parent; visible: panel.opened
        onClicked: panel.cancel()
    }
    Rectangle {
        visible: panel.opened
        anchors.centerIn: parent
        width: 508; height: 212; radius: 28
        color: panel.home.fieldTint; border.color: panel.home.rule
        MouseArea { anchors.fill: parent }
        Column {
            anchors.centerIn: parent; spacing: 13
            Caption {
                anchors.horizontalCenter: parent.horizontalCenter
                font.family: wordmarkFamily; font.pixelSize: 33
                text: panel.confirmation ? panel.actions[panel.confirmation] + "?" : "Crux Garden OS"
            }
            Caption {
                anchors.horizontalCenter: parent.horizontalCenter
                color: panel.home.mint
                text: osControls.powerError || (panel.confirmation ? "Save any open work first." : "F8   Performance     |     F12   System")
            }
            Row {
                anchors.horizontalCenter: parent.horizontalCenter
                spacing: 8
                Repeater {
                    id: options
                    model: panel.confirmation ? ["Cancel", panel.actions[panel.confirmation]] : panel.actions
                    delegate: ControlFrost {
                        id: option
                        required property int index
                        required property string modelData
                        width: 108; height: 44; radius: 22
                        bright: false
                        mood: panel.home.finishColors
                        chosen: panel.choice === index
                        keyboard: chosen
                        hovered: hit.containsMouse
                        pressed: hit.pressed
                        Caption { anchors.centerIn: parent; text: option.modelData; color: option.ink }
                        MouseArea {
                            id: hit
                            anchors.fill: parent; cursorShape: Qt.PointingHandCursor
                            hoverEnabled: true
                            Accessible.role: Accessible.Button
                            Accessible.name: option.modelData
                            Accessible.focused: option.chosen
                            Accessible.onPressAction: panel.select(option.index)
                            onClicked: panel.select(parent.index)
                        }
                    }
                }
            }
        }
    }
}
