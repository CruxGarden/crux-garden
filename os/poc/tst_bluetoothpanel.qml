// Stage with BluetoothPanel.qml, ControlFrost.qml and Palettes.js.
import QtQuick
import QtTest
import "Palettes.js" as Palette

Item {
    id: app
    width: 960; height: 540
    property string outfitFamily: "Helvetica"
    property var sky: Palette.daylight
    property color ink: sky.nightSelectedInk
    property color mint: sky.nightAccent
    property color rule: sky.rule
    property color fieldTint: sky.nightTint
    property var finishColors: sky
    property int shortcuts: 0
    Shortcut { sequence: "Return"; onActivated: ++app.shortcuts }
    Shortcut { sequence: "Escape"; onActivated: ++app.shortcuts }
    Shortcut { sequence: "Space"; onActivated: ++app.shortcuts }
    QtObject {
        id: osControls
        property bool bluetoothBusy: false
        property var bluetoothResult: ({})
        property bool testingPad: false
        signal padTestInput(string device, string action)
        property var sent: []
        function bluetoothClear() { bluetoothResult = {} }
        function bluetoothRequest(packet) {
            sent.push(packet)
            bluetoothBusy = true
        }
        function finish(state = "ready", devices = [
            {id:"a", name:"<b>Joy</b>", paired:false, connected:false},
            {id:"b", name:"Pad", paired:true, connected:false},
            {id:"c", name:"Pad", paired:true, connected:true}
        ]) {
            bluetoothResult = {state: state, devices: devices}
            bluetoothBusy = false
        }
    }
    BluetoothPanel {
        id: panel
        home: app; visible: false; anchors.centerIn: parent
        onCloseRequested: visible = false
        onVisibleChanged: if (!visible) clear()
    }
    Component {
        id: disposable
        BluetoothPanel { home: app }
    }
    TestCase {
        name: "BluetoothPanel"
        when: windowShown
        function control(name) {
            const item = findChild(panel, "bluetooth" + name)
            verify(!!item, name)
            return item
        }
        function press(name) {
            const item = control(name)
            verify(item.visible && item.enabled, name)
            item.click()
        }
        function init() {
            osControls.sent = []
            panel.visible = true
            panel.start()
            compare(osControls.sent, [{action:"list"}])
            verify(control("Back").activeFocus)
            verify(!control("Scan").visible)
            verify(!control("Test").visible)
            panel.startTest()
            verify(!osControls.testingPad)
            osControls.finish()
        }
        function cleanup() {
            panel.visible = false
            osControls.bluetoothBusy = false
            compare(osControls.bluetoothResult, {})
            compare(panel.selected, null)
            compare(panel.reviewing, "")
            verify(!panel.testing && !osControls.testingPad)
            compare(panel.detected, [])
            compare(app.shortcuts, 0)
        }
        function test_remotePair() {
            for (let i=0; i<4; ++i) keyClick(Qt.Key_Down)
            verify(control("Device0").activeFocus)
            keyClick(Qt.Key_Select)
            compare(control("Name").text, "<b>Joy</b>")
            compare(control("Name").textFormat, Text.PlainText)
            verify(!control("Connect").visible && !control("Forget").visible)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Return)
            verify(control("Cancel").activeFocus)
            keyClick(Qt.Key_Back)
            compare(panel.reviewing, "")
            keyClick(Qt.Key_Escape)
            verify(control("Device0").activeFocus)
            keyClick(Qt.Key_Space)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            verify(control("Cancel").activeFocus)
            compare(osControls.sent.length, 1)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Enter)
            compare(osControls.sent[1], {action:"pair", id:"a"})
            verify(control("Back").activeFocus)
            verify(!control("Refresh").visible)
            panel.submit("pair")
            panel.request("scan")
            compare(osControls.sent.length, 2)
            keyClick(Qt.Key_Back)
            verify(!panel.visible)
        }
        function test_savedControllers() {
            press("Device1")
            verify(!control("Disconnect").visible && !control("Pair").visible)
            press("Connect")
            compare(osControls.sent[1], {action:"connect", id:"b"})
            osControls.finish()
            press("Device2")
            verify(!control("Forget").visible && !control("Connect").visible)
            press("Disconnect")
            verify(control("Cancel").activeFocus)
            press("Confirm")
            compare(osControls.sent[2], {action:"disconnect", id:"c"})
            osControls.finish()
            press("Device1")
            press("Forget")
            keyClick(Qt.Key_Return)
            compare(osControls.sent.length, 3)
            press("Forget")
            press("Confirm")
            compare(osControls.sent[3], {action:"forget", id:"b"})
        }
        function test_inventoryChanged() {
            press("Device1")
            panel.submit("forget")
            compare(osControls.sent.length, 1)
            press("Forget")
            osControls.finish("ready", [{id:"d", name:"Pad", paired:true, connected:false}])
            verify(!control("Confirm").visible)
            verify(control("Back").activeFocus)
            panel.submit("forget")
            compare(osControls.sent.length, 1)
        }
        function test_longList() {
            const devices = []
            for (let i=0; i<32; ++i)
                devices.push({id:String(i), name:"Wireless controller", paired:false, connected:i===31})
            osControls.finish("ready", devices)
            waitForRendering(panel)
            for (let i=0; i<35; ++i) keyClick(Qt.Key_Down)
            const last = control("Device31")
            verify(last.activeFocus)
            verify(last.mapToItem(panel, 0, last.height).y <= panel.height)
            panel.activate()
            verify(!control("Disconnect").visible)
            press("Pair")
            panel.step(1)
            panel.activate()
            compare(osControls.sent[1], {action:"pair", id:"31"})
        }
        function test_usbWithoutRadio() {
            osControls.finish("unavailable", [])
            keyClick(Qt.Key_Down)
            verify(control("Test").activeFocus)
            keyClick(Qt.Key_Select)
            verify(panel.testing && osControls.testingPad)
            verify(control("Back").activeFocus)
            verify(!control("Refresh").visible && !control("Test").visible)
            osControls.padTestInput("1", "stickUp")
            verify(control("LastInput").text.includes("Stick up"))
            verify(!control("Input_up").chosen)
            for (const action of ["up","down","left","right","ok","start","guide","back"])
                osControls.padTestInput("1", action)
            verify(control("Input_guide").chosen)
            verify(control("Input_start").chosen)
            compare(panel.remaining, [])
            verify(control("LastInput").text.includes("Back"))
            verify(panel.testing && osControls.testingPad)
            osControls.padTestInput("1", "back")
            verify(!panel.testing && !osControls.testingPad)
            verify(panel.visible && control("Test").activeFocus)
            compare(osControls.sent, [{action:"list"}])
        }
        function test_optionalShoulders() {
            press("Test")
            const required = ["up", "down", "left", "right", "ok", "back"]
            for (const side of ["left", "right"]) {
                const action = side + "Shoulder"
                const indicator = control("Input_" + action)
                verify(!indicator.chosen)
                osControls.padTestInput("1", action)
                verify(indicator.chosen)
                verify(control("LastInput").text.includes(side === "left" ? "Left shoulder" : "Right shoulder"))
                compare(panel.remaining, required)
            }
            for (const action of required) osControls.padTestInput("1", action)
            compare(panel.remaining, [])
            osControls.padTestInput("1", "leftShoulder")
            osControls.padTestInput("1", "back")
            verify(panel.testing && osControls.testingPad)
            osControls.padTestInput("2", "rightShoulder")
            compare(panel.detected, ["rightShoulder"])
            compare(panel.remaining, required)
            verify(!control("Input_leftShoulder").chosen)
            compare(osControls.sent, [{action:"list"}])
        }
        function test_buttonGridFits() {
            press("Test")
            const grid = control("Input_up").parent
            const scroll = control("Scroll")
            tryVerify(() => grid.height > 0 && scroll.contentHeight > 0 && scroll.contentHeight <= scroll.height)
            for (const input of panel.essentials.concat(["start", "guide", "leftShoulder", "rightShoulder"]))
                osControls.padTestInput("1", input)
            compare(grid.columns, 5)
            const right = control("Input_rightShoulder")
            tryVerify(() => right.y > 0)
            verify(right.x + right.width <= grid.width + 1)
            verify(right.y + right.height <= grid.height + 1)
            for (const input of panel.detected) {
                const indicator = control("Input_" + input)
                // ControlFrost also owns a Loader for the Classic border.
                const label = indicator.children.find(child => child instanceof Text)
                verify(!!label, input)
                verify(label.paintedWidth <= indicator.width && label.paintedHeight <= indicator.height, input)
            }
            tryVerify(() => scroll.contentHeight > 0 && scroll.contentHeight <= scroll.height)
        }
        function test_switchControllers() {
            press("Test")
            osControls.padTestInput("11", "ok")
            osControls.padTestInput("11", "ok")
            osControls.padTestInput("11", "back")
            compare(panel.detected, ["ok", "back"])
            osControls.padTestInput("12", "back")
            verify(panel.testing)
            compare(panel.detected, ["back"])
            verify(!control("Input_ok").chosen)
            verify(control("Input_back").chosen)
            osControls.padTestInput("12", "up")
            osControls.padTestInput("12", "back")
            compare(panel.detected, ["back", "up"])
            osControls.padTestInput("11", "unknown")
            compare(panel.detected, ["back", "up"])
            panel.request("scan")
            panel.inspect(panel.devices[1])
            panel.submit("connect")
            compare(panel.selected, null)
            compare(osControls.sent.length, 1)
            keyClick(Qt.Key_Escape)
            verify(!osControls.testingPad)
            osControls.padTestInput("11", "down")
            compare(panel.detected, [])
        }
        function test_remoteExit() {
            for (const key of [Qt.Key_Back, Qt.Key_Return, Qt.Key_Select, Qt.Key_Space]) {
                press("Test")
                keyClick(Qt.Key_Down)
                compare(panel.detected, [])
                keyClick(key)
                verify(panel.visible && !osControls.testingPad && !panel.testing)
            }
            press("Device0")
            verify(!control("Test").visible)
            panel.startTest()
            verify(!osControls.testingPad)
            compare(osControls.sent.length, 1)
        }
        function test_endCapture() {
            press("Test")
            osControls.testingPad = false
            verify(!panel.testing)
            press("Test")
            panel.clear()
            verify(!osControls.testingPad)
            press("Test")
            osControls.bluetoothBusy = true
            verify(!osControls.testingPad)
            osControls.finish()
            press("Test")
            panel.visible = false
            verify(!osControls.testingPad)
            const temp = disposable.createObject(app)
            temp.startTest()
            verify(osControls.testingPad)
            temp.destroy()
            tryCompare(osControls, "testingPad", false)
        }
        function test_timeout() {
            const timer = control("Timeout")
            compare(timer.interval, 60000)
            timer.interval = 50
            press("Test")
            osControls.padTestInput("1", "start")
            tryCompare(osControls, "testingPad", false)
            timer.interval = 60000
            verify(panel.visible && !panel.testing)
            compare(panel.detected, [])
            compare(panel.testDevice, "")
        }
        function test_discovery() {
            press("Refresh")
            compare(osControls.sent[1], {action:"list"})
            osControls.finish("off")
            verify(!control("Scan").visible)
            press("Power")
            compare(osControls.sent[2], {action:"powerOn"})
            osControls.finish("ready", [])
            verify(control("Status").text.includes("pairing mode"))
            press("Scan")
            compare(osControls.sent[3], {action:"scan"})
            for (const state of ["blocked","unavailable","failed","unsupported","missing","timeout"]) {
                osControls.finish(state)
                verify(!control("Power").visible && !control("Scan").visible)
                compare(panel.devices.length, 0)
                verify(control("Status").text.length > 0)
                press("Refresh")
                compare(osControls.sent[osControls.sent.length-1], {action:"list"})
            }
        }
    }
}
