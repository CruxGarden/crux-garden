// Stage beside both panels, ControlFrost.qml and Palettes.js. No native bridge.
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
    property var finishColors: Object.assign({}, sky, {inset: sky.nightTint})
    property bool customizing: false
    function clearInput() {}
    Shortcut { sequence: "Space"; onActivated: panel.select(panel.choice) }
    Shortcut { sequence: "Return"; onActivated: panel.select(panel.choice) }
    Shortcut { sequence: "Enter"; onActivated: panel.select(panel.choice) }
    Shortcut { sequence: "Escape"; onActivated: panel.cancel() }
    QtObject {
        id: osControls
        property string renderer: ""
        property string timing: ""
        property string powerError: ""
        property var builds: ({})
        function previewBuilds() { return builds }
        property bool bluetoothBusy: false
        property var bluetoothResult: ({})
        function bluetoothClear() { bluetoothResult = {} }
        function bluetoothRequest(packet) { bluetoothResult = {state:"unavailable", devices:[]} }
        property bool wifiBusy: false
        property var wifiResult: ({})
        property var sent: []
        function measure(value) {}
        function wifiClear() { wifiResult = {} }
        function wifiRequest(packet) {
            if (packet.password !== undefined)
                packet.password = packet.password === "abc defgh" ? "match" : "unexpected"
            sent.push(packet)
            wifiResult = {wifi:true, wired:true, networks:[
                {id:"a", name:"<b>Test</b>", strength:90, security:"personal", saved:false, active:false},
                {id:"b", name:"Cafe", strength:42, security:"open", saved:false, active:false},
                {id:"c", name:"Offline", strength:-1, security:"personal", saved:true, active:false},
                {id:"d", name:"School", strength:81, security:"unsupported", saved:false, active:false},
                {id:"e", name:"Saved", strength:78, security:"personal", saved:true, active:false}
            ]}
        }
    }
    OsPanel { id: panel; anchors.fill: parent; home: app }
    TestCase {
        name: "WifiPanel"
        when: windowShown
        function control(name) {
            const item = findChild(panel, "wifi" + name)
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
            panel.openWifi()
            compare(osControls.sent, [{op:"scan"}])
        }
        function cleanup() {
            panel.opened = false
            compare(control("Password").text, "")
            verify(!control("Password").activeFocus)
            compare(osControls.wifiResult, {})
        }
        function test_remoteAndSecret() {
            for (let i=0; i<3; ++i) keyClick(Qt.Key_Down)
            verify(control("Network0").activeFocus)
            keyClick(Qt.Key_Return)
            const field = control("Password")
            verify(field.activeFocus)
            compare(field.echoMode, TextInput.Password)
            compare(field.passwordMaskDelay, 0)
            field.text = "abc"
            keyClick(Qt.Key_Space)
            field.text += "defgh"
            verify(!field.displayText.includes("abc"))
            keyClick(Qt.Key_Enter)
            verify(control("Cancel").activeFocus)
            compare(osControls.sent.length, 1)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(osControls.sent[1], {op:"connect",id:"a",password:"match"})
            compare(field.text, "")
            verify(!field.activeFocus)
            press("Network0")
            field.text = "temporary"
            keyClick(Qt.Key_Escape)
            compare(field.text, "")
            verify(!field.activeFocus)
            keyClick(Qt.Key_Escape)
            verify(!panel.opened)
            panel.openMenu()
            panel.select(4)
            verify(panel.wifiOpen)
            panel.cancel()
            verify(panel.opened && !panel.wifiOpen)
            compare(panel.choice, 4)
            panel.cancel()
            panel.openWifi()
            press("Network0")
            field.text = "temporary"
            panel.opened = false
            compare(field.text, "")
            verify(!field.activeFocus)
            panel.openWifi()
            press("Network0")
            keyClick(Qt.Key_Z, Qt.ControlModifier)
            compare(field.text, "")
        }
        function test_passwordWithJustRemote() {
            for (let i=0; i<3; ++i) keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            verify(control("Password").activeFocus)
            keyClick(Qt.Key_Return)
            verify(control("Key20").activeFocus)
            // The last row should be visible before the first D-pad move.
            const sheet = control("Panel")
            const nextKey = control("Key44")
            tryVerify(() => nextKey.mapToItem(sheet, 0, nextKey.height).y <= sheet.height - 20, 500)
            keyClick(Qt.Key_Select) // a
            keyClick(Qt.Key_Down)
            for (let i=0; i<4; ++i) keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Enter) // b
            keyClick(Qt.Key_Left)
            keyClick(Qt.Key_Left)
            keyClick(Qt.Key_Select) // c
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Right)
            verify(control("Key42").activeFocus)
            keyClick(Qt.Key_Return) // space
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Left)
            keyClick(Qt.Key_Left)
            keyClick(Qt.Key_Select) // d
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Select) // e
            keyClick(Qt.Key_Down)
            for (let i=0; i<3; ++i) {
                keyClick(Qt.Key_Right)
                keyClick(Qt.Key_Select)
            }
            const field = control("Password")
            compare(field.length, 9)
            verify(!field.displayText.includes("abc"))
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_Right)
            verify(control("Key44").activeFocus)
            keyClick(Qt.Key_Return)
            verify(control("Cancel").activeFocus)
            verify(!findChild(panel, "wifiKey44")?.visible)
            compare(osControls.sent.length, 1)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Select)
            compare(osControls.sent[1], {op:"connect", id:"a", password:"match"})
            compare(field.text, "")
        }
        function test_remoteOnShortScreen() {
            const before = [app.width, app.height]
            try {
                app.width = 384
                app.height = 216
                press("Network0")
                keyClick(Qt.Key_Return)
                const panelItem = control("Panel")
                function inside(key) {
                    const button = control("Key"+key)
                    if (!button.activeFocus) return false
                    const pt = button.mapToItem(panelItem, 0, 0)
                    return pt.y >= 74 && pt.y + button.height <= panelItem.height - 20 &&
                        pt.x >= 0 && pt.x+button.width <= panelItem.width
                }
                tryVerify(() => inside(20), 500)
                keyClick(Qt.Key_Return)
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Down)
                keyClick(Qt.Key_Left)
                tryVerify(() => inside(44), 500)
                keyClick(Qt.Key_Down)
                tryVerify(() => inside(8), 500)
                keyClick(Qt.Key_Up)
                keyClick(Qt.Key_Return)
                verify(control("Cancel").activeFocus)
                compare(osControls.sent.length, 1)
            } finally {
                app.width = before[0]
                app.height = before[1]
            }
        }
        function test_remoteSymbolsAndCancellation() {
            press("Network0")
            keyClick(Qt.Key_Down)
            verify(control("Remote").activeFocus)
            keyClick(Qt.Key_Select)
            const field = control("Password")
            const chars = new Set()
            function collect() {
                for (let i=0; i<40; ++i) chars.add(control("Key"+i).text)
            }
            collect()
            press("Key40")
            collect()
            press("Key20")
            compare(field.text, "A")
            press("Key41")
            collect()
            for (let i=33; i<=126; ++i) verify(chars.has(String.fromCharCode(i)), "Printable "+i)
            press("Key10")
            compare(field.length, 2)
            press("Key43")
            compare(field.text, "A")
            keyClick(Qt.Key_Back)
            verify(!findChild(panel, "wifiKey20")?.visible)
            verify(field.activeFocus)
            compare(field.text, "")
            keyClick(Qt.Key_Enter)
            compare(control("Key20").text, "a")
            keyClick(Qt.Key_Select)
            compare(field.length, 1)
            panel.opened = false
            compare(field.text, "")
            compare(osControls.sent.length, 1)
        }
        function test_previewOnlyAfterStaging() {
            const label = findChild(panel, "osVersion")
            panel.openMenu()
            verify(!label.visible)
            osControls.builds = {running:"397", staged:""}
            panel.openMenu()
            compare(label.text, "Preview 397")
            osControls.builds = {running:"397", staged:"398"}
            panel.refreshPreview()
            verify(label.text.includes("Restart") && label.text.includes("398"))
            compare(panel.choice, 0)
            compare(panel.confirmation, 0)
            panel.select(2)
            compare(panel.choice, 0)
            verify(label.text.includes("398"))
            panel.cancel()
            panel.select(3)
            verify(!label.text.includes("Restart"))
            panel.cancel()
            osControls.builds = {}
        }
        function test_confirmations() {
            press("Network1")
            verify(!control("Password").visible)
            press("Connect")
            press("Cancel")
            compare(osControls.sent.length, 1)
            press("Connect")
            press("Confirm")
            compare(osControls.sent[1], {op:"connect",id:"b",confirm:true})
            press("Network2")
            verify(!control("Connect").visible)
            press("Forget")
            press("Confirm")
            compare(osControls.sent[2], {op:"forget",id:"c",confirm:true})
            press("Network3")
            verify(!control("Connect").visible && !control("Forget").visible)
            press("Back")
            press("Network4")
            verify(!control("Password").visible)
            press("Connect")
            press("Confirm")
            compare(osControls.sent[3], {op:"connect",id:"e"})
        }
        function test_temporaryConnection() {
            osControls.wifiResult = {wifi:true, wired:false, networks:[
                {id:"temp", name:"Session", strength:80, security:"personal", saved:false, active:true}
            ]}
            press("Network0")
            verify(!control("Password").visible && !control("Connect").visible && !control("Forget").visible)
            press("Disconnect")
            press("Confirm")
            compare(osControls.sent[1], {op:"disconnect",id:"temp",confirm:true})
            osControls.wifiResult = {wifi:true, wired:false, networks:[
                {id:"other", name:"Elsewhere", strength:78, security:"unsupported", saved:false, active:true}
            ]}
            press("Network0")
            verify(!control("Disconnect").visible && !control("Forget").visible)
        }
        function test_securityConflict() {
            const row = {id:"conflict", name:"Garden", strength:80, security:"conflict", saved:true, active:true}
            osControls.wifiResult = {wifi:true, wired:false, networks:[row]}
            press("Network0")
            verify(!control("Connect").visible && !control("Forget").visible)
            press("Disconnect")
            compare(osControls.sent.length, 1)
            press("Confirm")
            compare(osControls.sent[1], {op:"disconnect",id:"conflict",confirm:true})
            osControls.wifiResult = {wifi:true, wired:false, networks:[Object.assign({}, row, {active:false})]}
            press("Network0")
            verify(!control("Password").visible && !control("Connect").visible && !control("Disconnect").visible)
            press("Forget")
            compare(osControls.sent.length, 2)
            press("Confirm")
            compare(osControls.sent[2], {op:"forget",id:"conflict",confirm:true})
        }
        function test_activeAndRecovery() {
            const snapshot = osControls.wifiResult
            snapshot.networks[4].active = true
            osControls.wifiResult = Object.assign({}, snapshot)
            press("Network0")
            verify(!control("Connect").visible)
            press("Back")
            press("Network4")
            verify(!control("Forget").visible)
            press("Disconnect")
            press("Confirm")
            compare(osControls.sent[1], {op:"disconnect",id:"e",confirm:true})
            osControls.wifiResult = {error:"Wi-Fi is unavailable"}
            compare(control("Status").text, "Wi-Fi is unavailable")
            press("Refresh")
            compare(osControls.sent[2], {op:"refresh"})
        }
    }
}
