import QtQuick
import QtQuick.Controls
import QtQuick.Dialogs

ApplicationWindow {
    id: win
    visible: true
    width: displayOnly ? 540 : 1100
    height: displayOnly ? 540 : 720
    minimumWidth: 320
    minimumHeight: 320
    title: "Gyro"
    property var mood: catalog.mood
    property bool panel: !displayOnly
    property bool preview: demoMovie
    property bool muted: true
    property bool pads: true
    property bool cues: true
    property string pad: "warm"
    readonly property string mode: soul.mode
    readonly property real level: soul.motion.level
    property string caption: ""
    property string message: ""
    property real position: 0
    readonly property bool narrow: width < 740
    readonly property int rounding: 16 * parseFloat(mood.radiusSm)
    readonly property int storyDuration: statesMovie ? 32 : 24
    readonly property var story: statesMovie ? [[0, "idle"], [3, "listening"], [7, "thinking"], [11, "uncertain"], [15, "error"], [19, "speaking"], [24, "delighted"], [28, "idle"]] : [[0, "idle", ""], [3, "listening", "What should we plant by the window?"], [8, "thinking", ""], [12, "speaking", "Basil would love that morning light."], [17, "delighted", "And we could make pesto."], [21, "idle", ""]]
    // Qt may report the variable font family with its default weight suffix.
    function family(stack) {
        const name = stack.split(",")[0].replace(/'/g, "").trim();
        if (name === "Outfit")
            return outfitFamily;
        if (name === "Cormorant Garamond")
            return wordmarkFamily;
        return name;
    }
    function change(k, v) {
        const next = Object.assign({}, mood);
        next[k] = String(v);
        mood = next;
    }
    function sound(cue) {
        if (!controlled && !muted)
            audio.play(soul.mode, pad, pads, cues && cue, false);
        else
            audio.stop();
    }
    function selectMode(key, text) {
        const changed = soul.mode !== key;
        soul.mode = key;
        caption = text || "";
        if (changed)
            sound(true);
    }
    function receive(e) {
        if (e.state === undefined && typeof e.level !== "number" && typeof e.text !== "string")
            return;
        if (e.state !== undefined && (typeof e.state !== "string" || catalog.stateKeys.indexOf(e.state) < 0))
            return;
        preview = false;
        if (e.state !== undefined && e.state !== soul.mode)
            selectMode(e.state, "");
        if (typeof e.text === "string")
            caption = e.text.slice(0, 180);
        if (typeof e.level === "number" && isFinite(e.level))
            soul.level(e.level);
    }
    function tick(dt) {
        if (soul.paused)
            return;
        if (preview) {
            position = (position + dt) % storyDuration;
            let scene = story[0];
            for (const item of story)
                if (item[0] <= position + 1e-8)
                    scene = item;
            if (scene[1] !== soul.mode)
                selectMode(scene[1], scene[2]);
            if (["speaking", "listening", "delighted"].includes(soul.mode)) {
                const x = position - scene[0];
                soul.level((.38 + .27 * Math.sin(12 * x) + .18 * Math.sin(23 * x)) * Math.min(1, x * 3) * (.57 + .43 * Math.sin(4 * x)));
            }
        }
        soul.advance(dt);
    }
    function checkClearance() {
        const rings = large.ringGeometry;
        return rings.w > 0 && Math.min(rings.y - rings.x, rings.z - rings.y) > 2 * rings.w;
    }
    function checkMotion() {
        soul.reset();
        for (let i = 0; i < 1920; i++) {
            tick(1 / 60);
            const phase = soul.phases;
            if (!checkClearance() || Math.abs(phase.x + phase.y) > 1e-6 || Math.abs(phase.x - phase.z) > 1e-6)
                return false;
        }
        if (Math.abs(soul.phases.x - 2 * Math.PI) > 1e-6)
            return false;
        return true;
    }
    function checkFraming() {
        const scale = large.viewport.w;
        const radii = large.ringGeometry;
        for (const key of catalog.stateKeys) {
            choose(key);
            for (let i = 0; i < 120; i++) {
                if (i === 30)
                    soul.level(1);
                tick(1 / 60);
                const current = large.ringGeometry;
                if (large.viewport.w !== scale || current.x !== radii.x || current.y !== radii.y || current.z !== radii.z)
                    return false;
            }
        }
        soul.zoom = 1.2;
        tick(.05);
        const zoomed = large.viewport.w > scale;
        choose("idle");
        soul.reset();
        return zoomed && large.viewport.w === scale;
    }
    function checkPause() {
        const x = soul.phases.x;
        soul.paused = true;
        tick(.05);
        if (soul.phases.x !== x)
            return false;
        soul.paused = false;
        soul.reduced = true;
        tick(.05);
        if (soul.phases.x !== 0 || soul.elapsed !== 0)
            return false;
        soul.reduced = false;
        return true;
    }
    function choose(key) {
        preview = false;
        selectMode(key, "");
    }
    Connections {
        target: host
        function onReceived(event) {
            win.receive(event);
        }
    }
    Presence {
        id: soul
        mood: win.mood
        manual: true
        reduced: systemStill
    }
    FrameAnimation {
        running: !controlled && !soul.paused && win.visible && win.visibility !== Window.Minimized && (!soul.still || win.preview)
        onTriggered: win.tick(frameTime)
    }
    Shortcut {
        sequence: "Space"
        onActivated: soul.paused = !soul.paused
    }
    Shortcut {
        sequence: "P"
        onActivated: win.panel = !win.panel
    }
    Shortcut {
        sequence: "Escape"
        onActivated: win.panel = true
    }
    Shortcut {
        sequence: "R"
        onActivated: soul.reset()
    }
    Shortcut {
        sequence: "F"
        onActivated: win.visibility === Window.FullScreen ? win.showNormal() : win.showFullScreen()
    }
    component Copy: Label {
        color: win.mood.text
        font.family: win.family(win.mood.fontBody)
        font.weight: Number(win.mood.fontWeightBody)
        font.pixelSize: 14 * Number(win.mood.fontScale)
        textFormat: Text.PlainText
    }
    component Action: Button {
        id: action
        property bool chosen: false
        implicitHeight: 36
        implicitWidth: Math.max(68, contentItem.implicitWidth + 24)
        contentItem: Copy {
            text: action.text
            color: action.chosen ? win.mood.accent : win.mood.text
            verticalAlignment: Text.AlignVCenter
            horizontalAlignment: Text.AlignHCenter
            elide: Text.ElideRight
        }
        background: Rectangle {
            color: action.chosen ? win.mood.accentMuted : action.hovered ? win.mood.border : win.mood.surface
            radius: win.rounding
            border.width: action.visualFocus ? parseFloat(win.mood.focusRingWidth) : 1
            border.color: action.visualFocus || action.chosen ? win.mood.accent : win.mood.border
        }
    }
    component Section: Column {
        id: section
        property string title
        property bool expanded: false
        default property alias items: body.data
        width: parent.width
        spacing: 8
        Rectangle {
            width: parent.width
            height: 1
            color: win.mood.border
        }
        Button {
            width: parent.width
            flat: true
            height: 32
            text: section.title
            onClicked: section.expanded = !section.expanded
            contentItem: Copy {
                text: section.title
                font.bold: true
                verticalAlignment: Text.AlignVCenter
                Copy {
                    anchors.right: parent.right
                    text: section.expanded ? "−" : "+"
                    color: win.mood.accent
                }
            }
            background: Rectangle {
                color: parent.visualFocus ? win.mood.border : win.mood.panel
            }
        }
        Column {
            id: body
            width: parent.width
            spacing: 9
            visible: section.expanded
        }
    }
    component Dial: Column {
        id: dial
        required property string label
        required property string token
        property real limit: 2
        width: parent.width
        Copy {
            text: dial.label
            width: parent.width
            Copy {
                anchors.right: parent.right
                color: win.mood.accent
                text: Number(win.mood[dial.token]).toFixed(2)
            }
        }
        Slider {
            width: parent.width
            from: dial.token.endsWith("Size") ? .1 : 0
            to: dial.limit
            stepSize: .01
            value: Number(win.mood[dial.token])
            Accessible.name: dial.label
            onMoved: win.change(dial.token, value)
            palette.highlight: win.mood.accent
            palette.window: win.mood.surface
            palette.button: win.mood.text
        }
    }
    Item {
        id: stage
        anchors {
            left: parent.left
            top: parent.top
            bottom: parent.bottom
        }
        width: win.width - (win.panel && !win.narrow ? sidebar.width : 0)
        Orb {
            id: large
            anchors.fill: parent
            driver: soul
            compact: false
        }
        MouseArea {
            anchors.fill: parent
            property point origin
            onPressed: mouse => origin = Qt.point(mouse.x, mouse.y)
            onPositionChanged: mouse => {
                if (win.mood.personaRenderStyle !== "flat" && !soul.still) {
                    soul.yaw += (mouse.x - origin.x) * .006;
                    soul.pitch += (mouse.y - origin.y) * .006;
                }
                origin = Qt.point(mouse.x, mouse.y);
            }
            onWheel: event => soul.zoom = Math.max(.5, Math.min(1.6, soul.zoom + event.angleDelta.y * .0005))
            onDoubleClicked: win.panel = !win.panel
        }
        Copy {
            visible: win.panel && !win.narrow
            text: "Gyro"
            anchors {
                left: parent.left
                top: parent.top
                margins: 26
            }
            font.family: win.family(win.mood.fontDisplay)
            font.weight: parseInt(win.mood.fontWeightDisplay) || Font.Medium
            font.pixelSize: 38 * Number(win.mood.fontScale)
        }
        Copy {
            visible: win.panel || win.preview || win.caption.length > 0
            anchors {
                top: parent.top
                horizontalCenter: parent.horizontalCenter
                topMargin: parent.height * .054
            }
            text: catalog.states[soul.mode].label
            font.letterSpacing: statesMovie ? 5 : 3
            font.pixelSize: (statesMovie ? 19 : 16) * Number(win.mood.fontScale)
            font.capitalization: Font.AllLowercase
            color: large.tint
        }
        Copy {
            anchors {
                bottom: parent.bottom
                horizontalCenter: parent.horizontalCenter
                bottomMargin: parent.height * .042
            }
            width: parent.width * .88
            text: win.caption
            wrapMode: Text.WordWrap
            maximumLineCount: 2
            elide: Text.ElideRight
            font.pixelSize: 17 * Number(win.mood.fontScale)
            horizontalAlignment: Text.AlignHCenter
        }
    }
    Rectangle {
        id: sidebar
        anchors {
            right: parent.right
            top: parent.top
            bottom: parent.bottom
        }
        width: Math.min(328, win.width)
        visible: win.panel
        color: win.mood.panel
        ScrollView {
            anchors.fill: parent
            anchors.margins: 18
            contentWidth: availableWidth
            clip: true
            Column {
                width: parent.width
                spacing: 12
                Row {
                    spacing: 6
                    Action {
                        text: win.preview ? "Stop demo" : "Play demo"
                        onClicked: {
                            win.preview = !win.preview;
                            win.position = 0;
                            win.selectMode("idle", "");
                            soul.paused = false;
                        }
                    }
                    Action {
                        text: soul.paused ? "Resume" : "Pause"
                        onClicked: soul.paused = !soul.paused
                    }
                    Action {
                        text: "Focus"
                        onClicked: win.panel = false
                        ToolTip.visible: hovered
                        ToolTip.text: "Double-click or press P to return"
                    }
                }
                Section {
                    title: "State"
                    expanded: true
                    Grid {
                        columns: 2
                        spacing: 6
                        width: parent.width
                        Repeater {
                            model: catalog.stateKeys
                            Action {
                                required property string modelData
                                width: (parent.width - 6) / 2
                                text: catalog.states[modelData].label
                                chosen: soul.mode === modelData
                                onClicked: win.choose(modelData)
                            }
                        }
                    }
                }
                Section {
                    title: "Soundscape"
                    expanded: true
                    Row {
                        spacing: 6
                        Action {
                            text: win.muted ? "Sound off" : "Sound on"
                            chosen: !win.muted
                            onClicked: {
                                win.muted = !win.muted;
                                win.sound(true);
                            }
                        }
                        Action {
                            text: "Pad"
                            chosen: win.pads
                            onClicked: {
                                win.pads = !win.pads;
                                win.sound(false);
                            }
                        }
                        Action {
                            text: "Cues"
                            chosen: win.cues
                            onClicked: {
                                win.cues = !win.cues;
                                win.sound(true);
                            }
                        }
                    }
                    Row {
                        width: parent.width
                        spacing: 4
                        Repeater {
                            model: ["warm", "airy", "analog", "deep"]
                            Action {
                                required property string modelData
                                text: catalog.padStyles[modelData].label
                                chosen: win.pad === modelData
                                width: (parent.width - 12) / 4
                                onClicked: {
                                    win.pad = modelData;
                                    win.sound(false);
                                }
                            }
                        }
                    }
                }
                Section {
                    title: "Avatars"
                    expanded: true
                    Row {
                        anchors.horizontalCenter: parent.horizontalCenter
                        height: 82
                        spacing: 22
                        Repeater {
                            model: [32, 48, 80]
                            Orb {
                                required property int modelData
                                driver: soul
                                width: modelData
                                height: width
                                anchors.verticalCenter: parent.verticalCenter
                            }
                        }
                    }
                }
                Section {
                    title: "Material"
                    expanded: true
                    Dial {
                        label: "Plasma nucleus"
                        token: "personaPlasma"
                        limit: 1
                    }
                    Dial {
                        label: "Iridescence"
                        token: "personaPearlescence"
                        limit: 1
                    }
                    Grid {
                        width: parent.width
                        columns: 2
                        spacing: 6
                        Repeater {
                            model: catalog.renderStyles
                            Action {
                                required property var modelData
                                text: modelData.label
                                width: (parent.width - 6) / 2
                                chosen: win.mood.personaRenderStyle === modelData.key
                                onClicked: {
                                    win.change("personaRenderStyle", modelData.key);
                                    if (modelData.key === "flat")
                                        soul.reset();
                                }
                            }
                        }
                    }
                }
                Section {
                    title: "Movement"
                    Action {
                        text: "Reset view"
                        onClicked: soul.reset()
                    }
                    Dial {
                        label: "Motion scale"
                        token: "motionScale"
                    }
                    Dial {
                        label: "Overall size"
                        token: "personaIdleSize"
                    }
                    Repeater {
                        model: ["Speed", "InnerSpeed", "MiddleSpeed", "OuterSpeed", "Pulse"]
                        Dial {
                            required property string modelData
                            label: modelData === "Speed" ? modelData : modelData.replace("Speed", " speed")
                            token: soul.prefix + modelData
                        }
                    }
                }
                Section {
                    title: "Light"
                    Action {
                        text: "State color"
                        onClicked: {
                            picker.token = soul.prefix + "Color";
                            picker.selectedColor = soul.hue;
                            picker.open();
                        }
                    }
                    Repeater {
                        model: ["Glow", "GlowSpread", "Flow", "Iridescence", "RgbSplit"]
                        Dial {
                            required property string modelData
                            label: ({
                                    "Iridescence": "Color cycling",
                                    "GlowSpread": "Glow spread",
                                    "RgbSplit": "RGB split"
                                })[modelData] || modelData
                            token: soul.prefix + modelData
                            limit: modelData === "Glow" ? 3 : 1
                        }
                    }
                }
                Section {
                    title: "Mood"
                    Copy {
                        text: "Plasma palette"
                    }
                    Row {
                        spacing: 8
                        Repeater {
                            model: ["Midnight", "Canopy", "Leaf", "Glass", "Accent", "Text"]
                            Button {
                                required property int index
                                required property string modelData
                                width: 40
                                height: 32
                                Accessible.name: modelData
                                ToolTip.visible: hovered
                                ToolTip.text: modelData
                                readonly property string token: index < 3 ? "plasmaField" : ["plasmaTint", "accent", "text"][index - 3]
                                background: Rectangle {
                                    color: parent.index < 3 ? large.field[parent.index] : parent.index === 3 ? large.glassTint : win.mood[parent.token]
                                    radius: win.rounding
                                    border.color: parent.visualFocus || parent.hovered ? win.mood.accent : win.mood.border
                                }
                                onClicked: {
                                    picker.token = token;
                                    picker.fieldIndex = index;
                                    picker.selectedColor = background.color;
                                    picker.open();
                                }
                            }
                        }
                    }
                    Dial {
                        label: "Rim light"
                        token: "plasmaRim"
                    }
                    Dial {
                        label: "Rim width"
                        token: "plasmaRimWidth"
                        limit: 3
                    }
                    Dial {
                        label: "Glass opacity"
                        token: "plasmaOpacity"
                        limit: 1
                    }
                    Dial {
                        label: "Edge highlight"
                        token: "plasmaEdgeLine"
                    }
                    Row {
                        spacing: 6
                        Action {
                            text: "Open"
                            onClicked: reader.open()
                        }
                        Action {
                            text: "Save"
                            onClicked: writer.open()
                        }
                        Action {
                            text: "Restore"
                            onClicked: {
                                win.mood = catalog.mood;
                                soul.reset();
                                win.message = "";
                            }
                        }
                    }
                    Copy {
                        text: win.message
                    }
                }
                Copy {
                    text: "P   Focus      R   Reset      F   Full screen"
                    color: win.mood.textMuted
                }
            }
        }
    }
    ColorDialog {
        id: picker
        property string token
        property int fieldIndex
        onAccepted: {
            if (token === "plasmaField") {
                const colors = large.field.slice();
                colors[fieldIndex] = selectedColor.toString();
                win.change(token, colors.join(" "));
            } else {
                win.change(token, selectedColor.toString());
            }
        }
    }
    FileDialog {
        id: reader
        nameFilters: ["Mood (*.json)"]
        onAccepted: {
            const data = host.load(selectedFile);
            if (data.bg) {
                win.mood = data;
                win.message = "Mood loaded";
            } else
                win.message = "Invalid Mood";
        }
    }
    FileDialog {
        id: writer
        fileMode: FileDialog.SaveFile
        defaultSuffix: "json"
        onAccepted: win.message = host.save(selectedFile, win.mood) ? "Saved" : "Save failed"
    }
}
