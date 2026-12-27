import QtQuick
import QtQuick.Controls as C

Rectangle {
    id: bluetooth
    objectName: "bluetoothPanel"
    required property var home
    signal closeRequested()
    width: Math.min(600, parent.width - 32)
    height: Math.min(parent.height - 28, Math.max(224, Math.min(parent.height - 128, body.implicitHeight + 96)))
    radius: home.sky.sheetRadius
    color: home.fieldTint
    border.color: home.rule

    readonly property var result: visible ? osControls.bluetoothResult : null
    readonly property bool busy: visible && osControls.bluetoothBusy
    readonly property bool ready: result?.state === "ready"
    readonly property var devices: ready ? result.devices || [] : []
    property var selected: null
    property string reviewing: ""
    property string operation: ""
    readonly property bool browsing: !busy && !selected && !testing
    readonly property bool inspecting: !busy && !!selected && !reviewing

    // The input reader's transient identifier is unrelated to a BlueZ address.
    // Combine observations only for the most recently used controller.
    property bool testing: false
    property string testDevice: ""
    property string lastInput: ""
    property var detected: []
    readonly property var essentials: ["up", "down", "left", "right", "ok", "back"]
    readonly property var inputNames: ({
        up: "D-pad Up", down: "D-pad Down", left: "D-pad Left", right: "D-pad Right",
        ok: "OK", back: "Back", start: "Start", guide: "Guide",
        leftShoulder: "Left shoulder", rightShoulder: "Right shoulder",
        stickUp: "Stick up", stickDown: "Stick down", stickLeft: "Stick left", stickRight: "Stick right"
    })
    readonly property var remaining: essentials.filter(action => !detected.includes(action))
    onVisibleChanged: if (!visible) stopTest()
    Component.onDestruction: if (testing && osControls) osControls.testingPad = false
    Timer {
        objectName: "bluetoothTimeout"
        running: bluetooth.testing
        interval: 60000
        onTriggered: bluetooth.stopTest()
    }
    Connections {
        target: bluetooth.testing ? osControls : null
        function onTestingPadChanged() {
            if (!osControls.testingPad) bluetooth.stopTest()
        }
        function onPadTestInput(device, action) {
            if (!bluetooth.testing || !device || !Object.keys(bluetooth.inputNames).includes(action)) return
            if (device !== bluetooth.testDevice) {
                bluetooth.testDevice = device
                bluetooth.detected = []
            } else if (action === "back" && bluetooth.lastInput === "back") {
                bluetooth.stopTest()
                return
            }
            bluetooth.lastInput = action
            if (!bluetooth.detected.includes(action)) bluetooth.detected = bluetooth.detected.concat(action)
        }
    }
    function startTest() {
        if (!visible || !browsing) return
        osControls.testingPad = true
        if (!osControls.testingPad) return
        testing = true
        scroll.contentY = 0
        backButton.forceActiveFocus(Qt.TabFocusReason)
    }
    function stopTest() {
        if (!testing) return
        testing = false
        osControls.testingPad = false
        testDevice = ""
        lastInput = ""
        detected = []
        if (visible && browsing) testButton.forceActiveFocus(Qt.TabFocusReason)
    }
    // A review belongs to exactly one inventory. Never carry it into a refresh.
    onResultChanged: if (visible && selected) reset()
    onBusyChanged: if (visible && busy) reset()

    function start() {
        reset()
        if (!busy) request("list")
    }
    function clear() {
        stopTest()
        selected = null
        reviewing = ""
        operation = ""
        osControls.bluetoothClear()
    }
    function reset() {
        stopTest()
        selected = null
        reviewing = ""
        scroll.contentY = 0
        backButton.forceActiveFocus(Qt.TabFocusReason)
    }
    function request(action) {
        if (!visible || !browsing) return
        if (action !== "list" && !(action === "scan" && ready) &&
            !(action === "powerOn" && result?.state === "off")) return
        operation = action
        reset()
        osControls.bluetoothRequest({action: action})
    }
    function inspect(device) {
        if (!visible || !browsing || !device?.id) return
        selected = device
        scroll.contentY = 0
        backButton.forceActiveFocus(Qt.TabFocusReason)
    }
    function allowed(action) {
        if (!visible || testing || busy || !ready || !selected?.id) return false
        if (action === "pair") return !selected.paired
        if (!selected.paired) return false
        if (action === "disconnect") return selected.connected
        return !selected.connected && (action === "connect" || action === "forget")
    }
    function review(action) {
        if (reviewing || !allowed(action)) return
        reviewing = action
        scroll.contentY = 0
        cancelButton.forceActiveFocus(Qt.TabFocusReason)
    }
    function submit(action) {
        if (!allowed(action) || (action === "connect" ? !!reviewing : reviewing !== action)) return
        const packet = {action: action, id: selected.id}
        operation = action
        reset()
        osControls.bluetoothRequest(packet)
    }
    function back() {
        if (testing) stopTest()
        else if (reviewing) {
            reviewing = ""
            scroll.contentY = 0
            backButton.forceActiveFocus(Qt.TabFocusReason)
        } else if (selected) {
            const index = devices.findIndex(device => device.id === selected.id)
            reset()
            body.forceLayout()
            const target = (index < 0 ? null : rows.itemAt(index)) || backButton
            target.forceActiveFocus(Qt.TabFocusReason)
            reveal(target)
        } else closeRequested()
    }
    function status() {
        if (busy) {
            switch (operation) {
            case "powerOn": return "Turning on Bluetooth…"
            case "scan": return "Looking for controllers… Keep your controller in pairing mode."
            case "pair": return "Pairing controller…"
            case "connect": return "Connecting controller…"
            case "disconnect": return "Disconnecting controller…"
            case "forget": return "Forgetting controller…"
            default: return "Checking Bluetooth…"
            }
        }
        switch (result?.state) {
        case "ready": return (devices.length ? "" : "No controllers found. ") +
            "To add a controller, put it in pairing mode and choose Scan."
        case "off": return "Bluetooth is off."
        case "blocked": return "Bluetooth access is blocked. Check permissions and refresh."
        case "unsupported": return "This Bluetooth action isn’t supported. Try a USB cable."
        case "missing": return "Controller no longer available. Check its power and refresh."
        case "timeout": return "Bluetooth timed out. Refresh to check the connection."
        case "failed": return "Bluetooth request failed. Refresh and try again."
        default: return "Bluetooth is unavailable. Check your adapter and refresh."
        }
    }
    function describe(device) {
        return device.paired ? (device.connected ? "Connected" : "Paired") : "Unpaired"
    }

    function controls() {
        const items = [backButton, testButton, power, scan, refresh]
        for (let i = 0; i < rows.count; ++i) items.push(rows.itemAt(i))
        items.push(pairButton, connectButton, disconnectButton, forgetButton, cancelButton, confirmButton)
        return items.filter(item => item?.visible && item.enabled)
    }
    function activate() {
        if (!visible) return
        const button = controls().find(item => item.activeFocus)
        if (button) button.click()
    }
    function reveal(item) {
        if (item === backButton) { scroll.contentY = 0; return }
        const top = item.mapToItem(body, 0, 0).y
        scroll.contentY = Math.max(0, Math.min(top, Math.max(scroll.contentY, top + item.height - scroll.height)))
    }
    function step(delta) {
        const items = controls()
        const index = items.findIndex(item => item.activeFocus)
        const next = items[Math.max(0, Math.min(items.length - 1, index + delta))]
        if (next) next.forceActiveFocus(Qt.TabFocusReason)
    }
    Keys.onPressed: event => {
        if (!visible) return
        const key = event.key
        if ([Qt.Key_Back, Qt.Key_Escape, Qt.Key_Backspace].includes(key)) {
            if (!event.isAutoRepeat) back()
        } else if (key === Qt.Key_Left || key === Qt.Key_Up) step(-1)
        else if (key === Qt.Key_Right || key === Qt.Key_Down) step(1)
        else if ([Qt.Key_Return, Qt.Key_Enter, Qt.Key_Select, Qt.Key_Space].includes(key)) {
            if (!event.isAutoRepeat) activate()
        } else return
        event.accepted = true
    }

    component Label: Text {
        width: parent.width
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
        color: bluetooth.home.ink
        font.family: outfitFamily
        font.pixelSize: bluetooth.home.sky.railLabelSize
    }
    component Action: C.Button {
        // Only the focused item can override the Home window shortcuts.
        Keys.onShortcutOverride: event => {
            if (visible && [Qt.Key_Left, Qt.Key_Right, Qt.Key_Up, Qt.Key_Down,
                    Qt.Key_Space, Qt.Key_Enter, Qt.Key_Return, Qt.Key_Select,
                    Qt.Key_Escape, Qt.Key_Back, Qt.Key_Backspace].includes(event.key)) event.accepted = true
        }
        id: button
        width: parent.width
        height: Math.max(44, contentItem.implicitHeight + 14)
        onActiveFocusChanged: if (activeFocus) bluetooth.reveal(button)
        background: ControlFrost {
            bright: false; mood: bluetooth.home.finishColors
            resting: true; keyboard: button.activeFocus
            hovered: button.hovered; pressed: button.down
        }
        contentItem: Label {
            text: button.text; color: button.background.ink
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
        }
    }

    MouseArea { anchors.fill: parent }
    Item {
        anchors.fill: parent; anchors.margins: 20
        Label {
            width: parent.width - backButton.width - 12; height: 44
            verticalAlignment: Text.AlignVCenter
            font.pixelSize: bluetooth.home.sky.titleSize
            text: bluetooth.testing ? "Test buttons" : "Bluetooth controllers"
        }
        Action {
            id: backButton; objectName: "bluetoothBack"
            visible: !bluetooth.reviewing
            anchors.right: parent.right; width: 108
            text: bluetooth.testing ? "Done" : "Back"; onClicked: bluetooth.back()
        }
        Flickable {
            id: scroll; objectName: "bluetoothScroll"
            width: parent.width; y: 54; height: parent.height - y
            clip: true; contentHeight: body.implicitHeight
            boundsBehavior: Flickable.StopAtBounds
            C.ScrollBar.vertical: C.ScrollBar {}
            Column {
                id: body
                width: parent.width - 10; spacing: 10
                Label {
                    objectName: "bluetoothStatus"
                    visible: !bluetooth.selected && !bluetooth.testing
                    color: bluetooth.home.mint
                    text: bluetooth.status()
                }
                Action {
                    id: testButton; objectName: "bluetoothTest"
                    visible: bluetooth.browsing
                    text: "Test buttons"; onClicked: bluetooth.startTest()
                }
                Column {
                    visible: bluetooth.testing
                    width: parent.width; spacing: 10
                    Label {
                        objectName: "bluetoothLastInput"
                        color: bluetooth.home.mint
                        font.pixelSize: bluetooth.home.sky.topicTitle
                        text: bluetooth.lastInput ? "Last input  ·  " + bluetooth.inputNames[bluetooth.lastInput] :
                            "Press a button on a USB or Bluetooth controller."
                    }
                    Grid {
                        id: buttons
                        width: parent.width; columns: width < 396 ? 2 : width < 500 ? 4 : 5; spacing: 8
                        Repeater {
                            model: bluetooth.essentials.concat(["start", "guide", "leftShoulder", "rightShoulder"])
                            delegate: ControlFrost {
                                id: indicator
                                required property string modelData
                                objectName: "bluetoothInput_" + modelData
                                width: (buttons.width - (buttons.columns - 1) * buttons.spacing) / buttons.columns
                                height: 38
                                bright: false; mood: bluetooth.home.finishColors
                                resting: true; chosen: bluetooth.detected.includes(modelData)
                                Accessible.role: Accessible.StaticText
                                Accessible.name: bluetooth.inputNames[modelData] + (chosen ? " detected" : " untested")
                                Label {
                                    anchors.centerIn: parent
                                    horizontalAlignment: Text.AlignHCenter
                                    color: indicator.ink
                                    text: (indicator.chosen ? "✓  " : "") +
                                          (indicator.modelData === "leftShoulder" ? "L1 / LB" :
                                           indicator.modelData === "rightShoulder" ? "R1 / RB" :
                                           bluetooth.inputNames[indicator.modelData].replace("D-pad ", ""))
                                }
                            }
                        }
                    }
                    Label {
                        objectName: "bluetoothRemaining"
                        text: bluetooth.remaining.length ? "Try the D-pad, OK and Back. Shoulders, Start, Guide and the stick are optional." :
                            "D-pad, OK and Back detected."
                    }
                    Label {
                        color: bluetooth.home.mint
                        text: bluetooth.lastInput === "back" ? "Press Back again to finish." :
                            "Press Back twice to finish, or use OK on the remote."
                    }
                    Label {
                        text: "Switching controllers resets the test. It ends after one minute."
                    }
                }
                Action {
                    id: power; objectName: "bluetoothPower"
                    visible: bluetooth.browsing && bluetooth.result?.state === "off"
                    text: "Turn on Bluetooth"; onClicked: bluetooth.request("powerOn")
                }
                Row {
                    visible: bluetooth.browsing
                    width: parent.width; spacing: 10
                    Action {
                        id: scan; objectName: "bluetoothScan"
                        visible: bluetooth.ready
                        width: (parent.width - parent.spacing) / 2
                        text: "Scan"; onClicked: bluetooth.request("scan")
                    }
                    Action {
                        id: refresh; objectName: "bluetoothRefresh"
                        width: bluetooth.ready ? (parent.width - parent.spacing) / 2 : parent.width
                        text: "Refresh"; onClicked: bluetooth.request("list")
                    }
                }
                Repeater {
                    id: rows
                    model: bluetooth.browsing ? bluetooth.devices : []
                    delegate: Action {
                        id: device
                        required property int index
                        required property var modelData
                        objectName: "bluetoothDevice" + index
                        text: modelData.name
                        Accessible.name: text + ", " + bluetooth.describe(modelData)
                        background: ControlFrost {
                            bright: false; mood: bluetooth.home.finishColors
                            radius: bluetooth.home.sky.displayRadius
                            resting: true; chosen: device.modelData.connected
                            keyboard: device.activeFocus; hovered: device.hovered; pressed: device.down
                        }
                        contentItem: Column {
                            leftPadding: 14; rightPadding: 14; spacing: 2
                            Label {
                                width: parent.width - 28
                                text: device.text; color: device.background.ink
                                font.pixelSize: bluetooth.home.sky.chatText
                            }
                            Label {
                                width: parent.width - 28
                                text: bluetooth.describe(device.modelData)
                                color: device.background.secondary
                            }
                        }
                        onClicked: bluetooth.inspect(modelData)
                    }
                }
                Label {
                    objectName: "bluetoothName"
                    visible: !!bluetooth.selected
                    font.pixelSize: bluetooth.home.sky.topicTitle
                    text: bluetooth.selected?.name || ""
                }
                Label {
                    visible: !!bluetooth.selected
                    color: bluetooth.home.mint
                    text: bluetooth.selected ? bluetooth.describe(bluetooth.selected) : ""
                }
                Action {
                    id: pairButton; objectName: "bluetoothPair"
                    visible: bluetooth.inspecting && bluetooth.allowed("pair")
                    text: "Pair…"; onClicked: bluetooth.review("pair")
                }
                Action {
                    id: connectButton; objectName: "bluetoothConnect"
                    visible: bluetooth.inspecting && bluetooth.allowed("connect")
                    text: "Connect"; onClicked: bluetooth.submit("connect")
                }
                Action {
                    id: disconnectButton; objectName: "bluetoothDisconnect"
                    visible: bluetooth.inspecting && bluetooth.allowed("disconnect")
                    text: "Disconnect…"; onClicked: bluetooth.review("disconnect")
                }
                Action {
                    id: forgetButton; objectName: "bluetoothForget"
                    visible: bluetooth.inspecting && bluetooth.allowed("forget")
                    text: "Forget controller…"; onClicked: bluetooth.review("forget")
                }
                Label {
                    visible: !!bluetooth.reviewing
                    text: bluetooth.reviewing === "forget" ? "Forget this controller? You’ll need to pair it again." :
                          bluetooth.reviewing === "disconnect" ? "Disconnect this controller? Make sure you have another way to control Home." :
                          "Pair and connect this controller to Home? Only pair a controller you recognize."
                }
                Action {
                    id: cancelButton; objectName: "bluetoothCancel"
                    visible: !!bluetooth.reviewing
                    text: "Cancel"; onClicked: bluetooth.back()
                }
                Action {
                    id: confirmButton; objectName: "bluetoothConfirm"
                    visible: !!bluetooth.reviewing
                    text: bluetooth.reviewing === "forget" ? "Forget" :
                          bluetooth.reviewing === "disconnect" ? "Disconnect" : "Pair"
                    onClicked: bluetooth.submit(bluetooth.reviewing)
                }
            }
        }
    }
}
