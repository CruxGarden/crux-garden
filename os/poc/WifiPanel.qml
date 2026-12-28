import QtQuick
import QtQuick.Controls as C

// The native controls own discovery and connections. Keep only the selected
// network here, and keep its password in the masked field until approval.
Rectangle {
    id: wifi
    objectName: "wifiPanel"
    required property var home
    signal closeRequested()
    width: Math.min(600, parent.width - 32)
    height: Math.min(parent.height - 28, Math.max(224,
            Math.min(parent.height - (typing ? 48 : 128), body.implicitHeight + 96)))
    radius: home.sky.sheetRadius
    color: home.fieldTint
    border.color: home.rule

    readonly property var result: visible ? osControls.wifiResult : null
    readonly property bool busy: osControls.wifiBusy
    readonly property var networks: result?.networks || []
    property var selected: null
    property string reviewing: ""
    property string operation: ""
    readonly property bool connected: networks.some(network => network.active)
    readonly property bool personal: selected?.security === "personal"
    readonly property bool needsPassword: personal && !selected?.saved && !selected?.active
    readonly property bool supported: !!result?.wifi && (personal || selected?.security === "open")
    readonly property bool conflict: !!result?.wifi && selected?.security === "conflict"
    readonly property bool canJoin: supported && !connected && selected?.strength >= 0
    readonly property bool canDisconnect: (supported || conflict) && !!selected?.active
    readonly property bool canForget: (supported || conflict) && !selected?.active && !!selected?.saved
    readonly property string action: reviewing === "forget" ? "Forget" :
                                     reviewing === "disconnect" ? "Disconnect" : "Connect"

    property bool typing: false
    property bool caps: false
    property bool symbols: false
    readonly property string letters: "1234567890qwertyuiopasdfghjkl-zxcvbnm_./"
    readonly property string characters: symbols ? "1234567890!\"#$%&'()*+,/:;<=>?@[\\]^_`{|}~" :
                                         caps ? letters.toUpperCase() : letters

    function showKeys() {
        if (!password.visible || busy || typing) return
        caps = false
        symbols = false
        typing = true
        keyboard.forceLayout()
        body.forceLayout()
        keys.itemAt(20).forceActiveFocus(Qt.TabFocusReason)
    }
    function pressKey(index) {
        if (!typing || !password.visible || busy) return
        if (index === 40) {
            caps = !caps
            symbols = false
        } else if (index === 41) symbols = !symbols
        else if (index === 43) {
            if (password.length) password.remove(password.length - 1, password.length)
        } else if (index === 44) {
            if (password.length) review("connect")
        } else if (password.length < password.maximumLength) {
            password.insert(password.length, index === 42 ? " " : characters[index])
        }
    }
    function moveKey(index, direction) {
        // Character rows have ten keys. Each command below spans two columns.
        const commands = index >= 40
        const width = commands ? 5 : 10
        const x = index % width
        const row = index - x
        let target = index
        if (direction === Qt.Key_Left) target = row + (x + width - 1) % width
        else if (direction === Qt.Key_Right) target = row + (x + 1) % width
        else if (direction === Qt.Key_Up)
            target = commands ? 30 + 2*x : index < 10 ? 40 + Math.floor(x/2) : index - 10
        else if (direction === Qt.Key_Down)
            target = commands ? 2*x : index >= 30 ? 40 + Math.floor(x/2) : index + 10
        keys.itemAt(target).forceActiveFocus(Qt.TabFocusReason)
    }

    function start() {
        reset()
        check("scan")
    }
    function clear() {
        reset()
        password.focus = false
        operation = ""
        osControls.wifiClear()
    }
    function reset() {
        typing = false
        password.text = ""
        reviewing = ""
        selected = null
        scroll.contentY = 0
    }
    function check(op) {
        if (!visible || busy) return
        operation = op
        backButton.forceActiveFocus(Qt.TabFocusReason)
        osControls.wifiRequest({op: op})
    }
    function describe(network) {
        if (!network) return ""
        const state = network.active ? "Connected" : network.saved ? "Saved" : ""
        const security = network.security === "open" ? "Open" :
                         network.security === "conflict" ? "Security mismatch" :
                         network.security === "personal" ? "Personal" : "Unsupported security"
        const signalText = network.strength < 0 ? "Out of range" : network.strength + "% signal"
        return [state, security, signalText].filter(Boolean).join("  ·  ")
    }
    function inspect(network) {
        if (!visible || busy || selected || !network?.id) return
        selected = network
        scroll.contentY = 0
        backButton.forceActiveFocus(Qt.TabFocusReason)
        if (needsPassword && canJoin) password.forceActiveFocus(Qt.TabFocusReason)
    }
    function back() {
        if (typing) {
            typing = false
            password.text = ""
            body.forceLayout()
            password.forceActiveFocus(Qt.TabFocusReason)
        } else if (reviewing) {
            password.text = ""
            reviewing = ""
            scroll.contentY = 0
            backButton.forceActiveFocus(Qt.TabFocusReason)
        } else if (selected) {
            const index = networks.findIndex(n => n.id === selected.id)
            reset()
            body.forceLayout()
            const target = (index < 0 ? null : rows.itemAt(index)) || backButton
            target.forceActiveFocus(Qt.TabFocusReason)
            reveal(target)
        } else closeRequested()
    }
    function allowed(op) {
        if (op === "disconnect") return canDisconnect
        if (op === "forget") return canForget
        return op === "connect" && canJoin && (!needsPassword || password.length > 0)
    }
    function review(op) {
        if (!visible || busy || reviewing || !allowed(op)) return
        typing = false
        reviewing = op
        body.forceLayout()
        scroll.contentY = 0
        cancelButton.forceActiveFocus(Qt.TabFocusReason)
    }
    function submit() {
        if (!visible || busy || !allowed(reviewing)) return
        const packet = {op: reviewing, id: selected.id}
        if (reviewing !== "connect" || !personal) packet.confirm = true
        else if (needsPassword) packet.password = password.text
        operation = reviewing
        reset()
        backButton.forceActiveFocus(Qt.TabFocusReason)
        osControls.wifiRequest(packet)
    }

    // Enter/Space can also arrive through Home's global activate shortcut.
    function controls() {
        const items = [backButton, scan, refresh]
        for (let i = 0; i < rows.count; ++i) items.push(rows.itemAt(i))
        if (typing) {
            for (let i = 0; i < keys.count; ++i) items.push(keys.itemAt(i))
        }
        items.push(password, remoteButton, connectButton, disconnectButton, forgetButton, cancelButton, confirmButton)
        return items.filter(item => item?.visible && item.enabled)
    }
    function activate() {
        if (!visible) return
        const item = controls().find(button => button.activeFocus)
        if (item === password) password.length ? review("connect") : showKeys()
        else if (item) item.click()
    }
    function reveal(item) {
        if (item === backButton) { scroll.contentY = 0; return }
        const top = item.mapToItem(body, 0, 0).y
        scroll.contentY = Math.max(0, Math.min(top, Math.max(scroll.contentY, top + item.height - scroll.height)))
    }
    function step(delta) {
        const buttons = controls()
        const index = buttons.findIndex(item => item.activeFocus)
        const next = buttons[Math.max(0, Math.min(buttons.length - 1, index + delta))]
        if (!next) return
        next.forceActiveFocus(Qt.TabFocusReason)
        reveal(next)
    }
    Keys.onPressed: event => {
        if (!visible) return
        const key = event.key
        if (key === Qt.Key_Back || key === Qt.Key_Escape || key === Qt.Key_Backspace && !password.activeFocus) {
            if (!event.isAutoRepeat) back()
        } else if (key === Qt.Key_Up || (key === Qt.Key_Left && !password.activeFocus)) step(-1)
        else if (key === Qt.Key_Down || (key === Qt.Key_Right && !password.activeFocus)) step(1)
        else if ([Qt.Key_Return, Qt.Key_Enter, Qt.Key_Select].includes(key)) {
            if (!event.isAutoRepeat) activate()
        } else return
        event.accepted = true
    }

    component Label: Text {
        width: parent.width
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
        color: wifi.home.ink
        font.family: outfitFamily
        font.pixelSize: wifi.home.sky.railLabelSize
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
        height: 42
        font.family: outfitFamily
        font.pixelSize: wifi.home.sky.railLabelSize
        onActiveFocusChanged: if (activeFocus) wifi.reveal(button)
        background: ControlFrost {
            bright: false; mood: wifi.home.finishColors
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
            width: parent.width - backButton.width - 12; height: 42
            verticalAlignment: Text.AlignVCenter
            font.pixelSize: wifi.home.sky.titleSize
            text: wifi.typing && password.y + password.height <= scroll.contentY && password.length ?
                  "Wi-Fi  " + password.displayText : "Wi-Fi"
            wrapMode: Text.NoWrap
            elide: Text.ElideRight
        }
        Action {
            id: backButton; objectName: "wifiBack"
            visible: !wifi.reviewing
            anchors.right: parent.right; width: 108
            text: "Back"; onClicked: wifi.back()
        }
        Flickable {
            id: scroll
            width: parent.width; y: 54; height: parent.height - y
            clip: true; contentHeight: body.implicitHeight
            boundsBehavior: Flickable.StopAtBounds
            C.ScrollBar.vertical: C.ScrollBar {}
            Column {
                id: body
                width: parent.width - 10; spacing: 10
                Label {
                    objectName: "wifiStatus"
                    visible: !wifi.selected
                    color: wifi.home.mint
                    text: wifi.busy ? (wifi.operation === "scan" ? "Scanning for networks…" :
                          wifi.operation === "refresh" ? "Checking connections…" :
                          wifi.operation === "forget" ? "Forgetting network…" :
                          wifi.operation === "disconnect" ? "Disconnecting…" : "Connecting…") :
                          wifi.result?.error || (!wifi.result ? "" :
                          [wifi.result.wired ? "Ethernet connected" : "",
                           wifi.result.message || (wifi.result.wifi ?
                               (wifi.networks.length ? "Choose a network" : "No networks in range") :
                               "Wi-Fi is unavailable")].filter(Boolean).join("  ·  "))
                }
                Row {
                    visible: !wifi.selected && !wifi.busy
                    width: parent.width; spacing: 10
                    Action {
                        id: scan; objectName: "wifiScan"
                        width: (parent.width - parent.spacing) / 2
                        text: "Scan again"; onClicked: wifi.check("scan")
                    }
                    Action {
                        id: refresh; objectName: "wifiRefresh"
                        width: (parent.width - parent.spacing) / 2
                        text: "Refresh status"; onClicked: wifi.check("refresh")
                    }
                }
                Repeater {
                    id: rows
                    model: wifi.selected || wifi.busy ? [] : wifi.networks
                    delegate: Action {
                        id: network
                        required property int index
                        required property var modelData
                        objectName: "wifiNetwork" + index
                        text: modelData.name
                        Accessible.name: text + ", " + wifi.describe(modelData)
                        height: Math.max(60, contentItem.implicitHeight + 14)
                        background: ControlFrost {
                            bright: false; mood: wifi.home.finishColors
                            radius: wifi.home.sky.displayRadius
                            resting: true; chosen: network.modelData.active
                            keyboard: network.activeFocus; hovered: network.hovered; pressed: network.down
                        }
                        contentItem: Column {
                            leftPadding: 14; rightPadding: 14; spacing: 2
                            Label {
                                width: parent.width - 28
                                text: network.text; color: network.background.ink
                                font.pixelSize: wifi.home.sky.chatText
                            }
                            Label {
                                width: parent.width - 28
                                text: wifi.describe(network.modelData)
                                color: network.background.secondary
                            }
                        }
                        onClicked: wifi.inspect(modelData)
                    }
                }
                Label {
                    visible: !!wifi.selected
                    font.pixelSize: wifi.home.sky.topicTitle
                    text: wifi.selected?.name || ""
                }
                Label {
                    visible: !!wifi.selected
                    color: wifi.home.mint
                    text: wifi.describe(wifi.selected)
                }
                Label {
                    visible: !!wifi.selected && !wifi.reviewing && !wifi.typing
                    text: wifi.conflict ? "Wi-Fi security differs for this name. Check your router before reconnecting." :
                          !wifi.supported ? "Home can manage personal and open Wi-Fi networks on an available adapter." :
                          wifi.canDisconnect ? (wifi.selected.saved ? "Disconnect before forgetting this saved network." :
                              "Connected for this session. This network was not saved.") :
                          wifi.connected ? "Disconnect the current Wi-Fi network first." :
                          wifi.canForget && wifi.personal ? "To change the saved password, forget this network and connect again." :
                          wifi.needsPassword && wifi.canJoin ? "Press OK for the on-screen keyboard or type the password." : ""
                }
                C.TextField {
                    id: password; objectName: "wifiPassword"
                    visible: !wifi.reviewing && wifi.needsPassword && wifi.canJoin
                    width: parent.width; height: 44; leftPadding: 16; rightPadding: 16
                    placeholderText: "Wi-Fi password"; placeholderTextColor: wifi.home.mint
                    Accessible.name: placeholderText
                    echoMode: TextInput.Password; passwordMaskDelay: 0
                    readOnly: wifi.typing
                    activeFocusOnPress: !wifi.typing
                    maximumLength: 128
                    inputMethodHints: Qt.ImhSensitiveData | Qt.ImhNoPredictiveText | Qt.ImhHiddenText | Qt.ImhNoAutoUppercase
                    color: wifi.home.ink; font.family: outfitFamily; font.pixelSize: wifi.home.sky.chatText
                    background: Rectangle {
                        color: wifi.home.finishColors.inset
                        radius: height / 2; border.width: password.activeFocus ? wifi.home.sky.focusStroke : 0
                        border.color: wifi.home.mint
                    }
                    Keys.onShortcutOverride: event => {
                        if ([Qt.Key_Space, Qt.Key_Enter, Qt.Key_Return, Qt.Key_Backspace,
                             Qt.Key_Left, Qt.Key_Right, Qt.Key_Up, Qt.Key_Down].includes(event.key)) event.accepted = true
                    }
                    onActiveFocusChanged: if (activeFocus) wifi.reveal(password)
                    Keys.onEnterPressed: event => { if (!event.isAutoRepeat) wifi.activate() }
                    Keys.onReturnPressed: event => { if (!event.isAutoRepeat) wifi.activate() }
                }
                Action {
                    id: remoteButton; objectName: "wifiRemote"
                    visible: password.visible && !wifi.typing
                    text: "On-screen keyboard"; onClicked: wifi.showKeys()
                }
                Flow {
                    id: keyboard
                    visible: wifi.typing && password.visible
                    width: parent.width; spacing: 4
                    Repeater {
                        id: keys
                        model: wifi.typing ? 45 : 0
                        delegate: Action {
                            required property int index
                            objectName: "wifiKey" + index
                            leftPadding: 0; rightPadding: 0
                            width: (index < 40 ? 1 : 2) * Math.floor((keyboard.width + keyboard.spacing) / 10) - keyboard.spacing
                            text: index < 40 ? wifi.characters[index] : [
                                wifi.caps ? "abc" : "ABC", wifi.symbols ? "Letters" : "#+=",
                                "Space", "Erase", "Next"
                            ][index - 40]
                            onClicked: wifi.pressKey(index)
                            Keys.onPressed: event => {
                                if ([Qt.Key_Up, Qt.Key_Down, Qt.Key_Left, Qt.Key_Right].includes(event.key))
                                    wifi.moveKey(index, event.key)
                                else if ([Qt.Key_Select, Qt.Key_Enter, Qt.Key_Return, Qt.Key_Space].includes(event.key)) {
                                    if (!event.isAutoRepeat) wifi.pressKey(index)
                                } else return
                                event.accepted = true
                            }
                        }
                    }
                }
                Action {
                    id: connectButton; objectName: "wifiConnect"
                    visible: wifi.canJoin && !wifi.reviewing && !wifi.typing
                    enabled: !wifi.needsPassword || password.length > 0
                    text: "Connect…"; onClicked: wifi.review("connect")
                }
                Action {
                    id: disconnectButton; objectName: "wifiDisconnect"
                    visible: wifi.canDisconnect && !wifi.reviewing
                    text: "Disconnect…"; onClicked: wifi.review("disconnect")
                }
                Action {
                    id: forgetButton; objectName: "wifiForget"
                    visible: wifi.canForget && !wifi.reviewing
                    text: "Forget network…"; onClicked: wifi.review("forget")
                }
                Label {
                    visible: !!wifi.reviewing
                    text: wifi.reviewing === "forget" ? "Remove this saved connection from this device?" :
                          wifi.reviewing === "disconnect" ? "Disconnect this device from the network now?" :
                          wifi.personal ? "Connect and allow this device to reconnect automatically? Home saves the password on this device." :
                          "This network is open. Others may be able to see your traffic. Connect now? Home saves the network for manual connection."
                }
                Action {
                    id: cancelButton; objectName: "wifiCancel"
                    visible: !!wifi.reviewing
                    text: "Cancel"; onClicked: wifi.back()
                }
                Action {
                    id: confirmButton; objectName: "wifiConfirm"
                    visible: !!wifi.reviewing
                    text: wifi.action; onClicked: wifi.submit()
                }
            }
        }
    }
}
