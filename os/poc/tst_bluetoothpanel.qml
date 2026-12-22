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
            osControls.finish()
        }
        function cleanup() {
            panel.visible = false
            osControls.bluetoothBusy = false
            compare(osControls.bluetoothResult, {})
            compare(panel.selected, null)
            compare(panel.reviewing, "")
            compare(app.shortcuts, 0)
        }
        function test_remotePair() {
            for (let i=0; i<3; ++i) keyClick(Qt.Key_Down)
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
            for (let i=0; i<34; ++i) keyClick(Qt.Key_Down)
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
