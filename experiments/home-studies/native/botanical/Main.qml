import QtQuick
import QtQuick.Controls
import QtQuick.Dialogs
import "Palettes.js" as Palettes

ApplicationWindow {
    id: win
    property bool diagram: axisGuide
    visible: true
    color: iconExport ? "transparent" : mood.bg
    width: iconExport ? 512 : logoLayout === 1 ? 900 : displayOnly ? 540 : 1100
    height: colorStudy ? 660 : iconExport ? 512 : logoLayout === 1 ? 320 : displayOnly ? 540 : 720
    minimumWidth: 320
    minimumHeight: 320
    title: "Gyro"
    property var mood: catalog.mood
    property bool panel: !displayOnly
    property bool preview: demoMovie && !ambientMovie
    property bool muted: true
    property string pad: "warm"
    readonly property string mode: soul.mode
    readonly property real level: soul.motion.level
    property string caption: ""
    readonly property string workLabel: soul.progress < 0 ? "Working" : soul.progress === 1 ? "100%" : Math.min(99, Math.round(soul.progress * 100)) + "%"
    property string message: ""
    property string matchMessage: ""
    property string artMessage: ""
    function describe(text) {
        const query = text.toLowerCase();
        let count = 0;
        const presets = catalog.studio.editions;
        const edition = presets.findIndex(x => query.includes(x.personaEdition.toLowerCase()));
        if (edition >= 0) {
            applyEdition(edition, false);
            count++;
        }
        const sets = {
            personaMaterial: "materials",
            personaNucleus: "nuclei",
            personaEnvironment: "places",
            personaAtmosphere: "layers",
            personaVoice: "voices",
            personaTemperament: "personalities"
        };
        for (let key in sets) {
            for (let value of catalog.studio[sets[key]]) {
                if (query.includes(value.toLowerCase()) || (value === "Clear glass" && query.includes("glass"))) {
                    change(key, value);
                    count++;
                    break;
                }
            }
        }
        matchMessage = count ? "Matched " + count + " settings" : "Use an edition, setting, material or voice name";
    }
    property real position: 0
    readonly property bool narrow: width < 740
    readonly property int rounding: 16 * parseFloat(mood.radiusSm)
    readonly property int timbre: catalog.studio.voices.indexOf(mood.personaVoice)
    readonly property var rotation: catalog.studio.rotation
    readonly property real rotationRate: Number(mood.personaRotationRate)
    property int editionIndex: 0
    property int settingIndex: 0
    property var previousTheme: mood
    property real dissolve: 0
    property real titleStrength: 1
    readonly property var filmCuts: [[0, 0], [8, 1], [16, 9], [22, 6], [28, 2], [36, 5], [42, 8], [48, 7], [54, 11], [60, 3], [66, 10], [72, 4], [80, 13], [88, 12]]
    function smooth(t) {
        const v = Math.max(0, Math.min(1, t));
        return v * v * (3 - 2 * v);
    }
    property int speedIndex: 0
    // Rates beyond the studio range are confined to the high-speed film.
    readonly property var speedCuts: fastMovie ? [[0, 1], [2, 4], [6, 8], [10, 16], [14, 32], [20, 1]] : rotation.presets.map((p, i) => [i * 8, p.rate])
    readonly property real filmRate: speedCuts[speedIndex][1]
    Performance {
        id: show
        stage: win
        driver: soul
    }
    readonly property int storyDuration: show.active ? show.duration : fastMovie ? 24 : speedGrid ? 16 : speedMovie ? 8 * rotation.presets.length : settingsMovie ? 36 : filmMovie ? 96 : collectionMovie ? 80 : statesMovie ? 32 : 24
    readonly property var story: collectionMovie ? [[0, "idle"], [4, "listening"], [7, "thinking"], [10, "speaking"], [13, "idle"]] : statesMovie ? [[0, "idle"], [3, "listening"], [7, "thinking"], [11, "uncertain"], [15, "error"], [19, "speaking"], [24, "delighted"], [28, "idle"]] : [[0, "idle", ""], [3, "listening", "What should we plant by the window?"], [8, "thinking", ""], [12, "speaking", "Basil would love that morning light."], [17, "delighted", "And we could make pesto."], [21, "idle", ""]]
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
        if (["personaVoice", "personaSignature", "personaResonance"].includes(k))
            sound(false);
    }
    function perform(key) {
        if (!catalog.studio.gestures.includes(key))
            return;
        soul.gesture.play(key);
    }
    function startRotation(rate) {
        change("personaRotationRate", speedMovie ? filmRate : rate);
        soul.reset();
        for (let i = 0; i < comparisons.count; i++)
            comparisons.itemAt(i).driver.reset();
    }
    function applyEdition(i, transition) {
        if (i < 0 || i >= catalog.studio.editions.length)
            return;
        previousTheme = mood;
        dissolve = transition && !soul.still && !soul.paused ? 1 : 0;
        editionIndex = i;
        mood = Object.assign({}, mood, catalog.studio.editions[i]);
        if (controlled && !collectionMovie && !filmMovie)
            soul.reset();
        sound(false);
    }
    function pluck(i) {
        if (!soul.still && !soul.paused && !soul.asleep)
            soul.touch = 1;
        if (!controlled && !muted && !soul.paused && !soul.asleep)
            audio.pluck(i);
    }
    function sound(cue) {
        if (controlled)
            return;
        if (!muted && !soul.paused && !soul.asleep)
            audio.play(soul.mode, pad, cue, timbre, Number(mood.personaSignature), Number(mood.personaResonance));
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
        if (e.state !== undefined && (typeof e.state !== "string" || catalog.stateKeys.indexOf(e.state) < 0))
            return;
        if (catalog.studio.layers.includes(e.atmosphere))
            change("personaAtmosphere", e.atmosphere);
        if (catalog.studio.personalities.includes(e.temperament))
            change("personaTemperament", e.temperament);
        if (catalog.studio.mechanisms.includes(e.mechanism))
            change("personaMechanism", e.mechanism);
        if (catalog.studio.axes.includes(e.axis))
            change("personaAxis", e.axis);
        if (typeof e.speed === "number" && host.validRotationRate(e.speed))
            change("personaRotationRate", e.speed);
        if (typeof e.sleep === "boolean")
            soul.asleep = e.sleep;
        if (e.light === null)
            soul.lightInput = -1;
        if (typeof e.light === "number")
            soul.lightInput = Math.min(1, Math.max(0, e.light));

        if (Number.isInteger(e.ring) && e.ring >= 0 && e.ring < 3)
            pluck(e.ring);
        if (typeof e.edition === "string")
            applyEdition(catalog.studio.editions.findIndex(item => item.personaEdition === e.edition), true);
        if (typeof e.phase === "number")
            soul.sync(e.phase);
        if (e.state !== undefined && e.state !== soul.mode)
            selectMode(e.state, "");
        const task = e.progress !== undefined && soul.work(e.progress);
        if (!task && e.state === undefined && typeof e.level !== "number" && typeof e.text !== "string" && !catalog.studio.gestures.includes(e.gesture))
            return;
        preview = false;
        if (typeof e.text === "string")
            caption = e.text.slice(0, 180);
        if (e.gesture !== undefined)
            perform(e.gesture);
        if (typeof e.level === "number" && isFinite(e.level))
            soul.level(e.level);
    }
    function discharge() {
        if (!soul.still)
            soul.charge = audio.discharge();
        if (speedGrid) {
            for (let i = 0; i < comparisons.count; i++)
                comparisons.itemAt(i).driver.charge = soul.charge;
        }
    }
    function tick(dt) {
        if (soul.paused)
            return;
        dissolve = soul.still ? 0 : Math.max(0, dissolve - dt / (filmMovie ? 1.42 : .89));
        if (show.active) {
            show.advance(dt);
        } else if (speedGrid) {
            for (let i = 0; i < comparisons.count; i++)
                comparisons.itemAt(i).driver.advance(dt);
        } else if (speedMovie) {
            position += dt;
            if (speedIndex + 1 < speedCuts.length && position + 1e-7 >= speedCuts[speedIndex + 1][0]) {
                ++speedIndex;
                if (!fastMovie)
                    change("personaRotationRate", filmRate);
            }
            const local = position - speedCuts[speedIndex][0];
            const end = speedIndex + 1 < speedCuts.length ? speedCuts[speedIndex + 1][0] : storyDuration;
            titleStrength = smooth((local - .32) / .57) * smooth((end - position) / .55);
        } else if (settingsMovie) {
            position += dt;
            const scene = Math.floor((position + 1e-7) / 6);
            if (scene !== settingIndex)
                study(scene);
            const local = position - 6 * scene;
            titleStrength = smooth((local - .75) / .84) * smooth((6 - local) / .75);
        } else if (filmMovie) {
            position += dt;
            let i = 0;
            while (i + 1 < filmCuts.length && position + 1e-7 >= filmCuts[i + 1][0])
                ++i;
            if (editionIndex !== filmCuts[i][1])
                applyEdition(filmCuts[i][1], true);
            const start = filmCuts[i][0], end = i + 1 < filmCuts.length ? filmCuts[i + 1][0] : storyDuration;
            titleStrength = smooth((position - start - .78) / .86) * smooth((end - position) / .75);
        } else if (preview) {
            position = (position + dt) % storyDuration;
            const local = collectionMovie ? position % 16 : position;
            if (collectionMovie) {
                const i = Math.floor(position / 16);
                if (i !== editionIndex)
                    applyEdition(i, true);
            }
            let scene = story[0];
            for (const item of story)
                if (item[0] <= local + 1e-8)
                    scene = item;
            if (scene[1] !== soul.mode)
                selectMode(scene[1], scene[2]);
            if (["speaking", "listening", "delighted"].includes(soul.mode)) {
                const x = local - scene[0];
                soul.level((.38 + .27 * Math.sin(12 * x) + .18 * Math.sin(23 * x)) * Math.min(1, x * 3) * (.57 + .43 * Math.sin(4 * x)));
            }
        }
        soul.melt = .49 * Math.sin(Math.PI * dissolve);
        soul.advance(dt);
        if (!controlled)
            discharge();
        if (demoMovie || !muted)
            audio.orbit(soul.phases.x, soul.phases.y, soul.phases.z);
    }
    function study(i) {
        applyEdition(12, settingsMovie && i > 0);
        settingIndex = i;
        if (settingsMovie && !i)
            soul.reset();
        const places = ["Atrium", "Grove", "Deep water", "Night sky", "Lagoon", "Garden"];
        const layers = ["Still", "Pollen", "Rain", "Still", "Ripples", "Contours"];
        change("personaEnvironment", places[i]);
        change("personaAtmosphere", layers[i]);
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
    function checkRotation() {
        const arc = Number(mood.personaTrailLength) * Math.PI / 16;
        const scale = large.viewport.w;
        const rates = [rotation.minimum, ...rotation.presets.map(p => p.rate), rotation.maximum];
        for (const rate of rates) {
            startRotation(rate);
            const period = 32 / rate;
            const frames = Math.ceil(period * 16);
            for (let i = 0; i < frames; i++) {
                tick(period / frames);
                const p = soul.phases;
                if (Math.abs(p.x + p.y) > 1e-6 || Math.abs(p.x - p.z) > 1e-6 || Math.abs(soul.sweep.x - arc) > 1e-5 || large.viewport.w !== scale)
                    return false;
            }
            if (Math.abs(soul.phases.x - 2 * Math.PI) > 1e-6 || Math.abs(soul.elapsed - period) > 1e-6)
                return false;
        }
        // A mid-turn change must retarget velocity, preserving the pose.
        soul.sync(8);
        receive({
            speed: rotation.minimum
        });
        if (Math.abs(soul.phases.x - Math.PI / 2) > 1e-6)
            return false;
        let previous = rotation.maximum;
        for (let i = 0; i < 120; ++i) {
            const x = soul.phases.x;
            tick(1 / 60);
            const speed = (soul.phases.x - x) * 960 / Math.PI;
            if (speed > previous + 1e-6 || speed < rotation.minimum - 1e-6 || (i === 0 && speed < 2.4) || Math.abs(soul.sweep.x - arc) > 1e-5)
                return false;
            previous = speed;
        }
        const settled = Math.abs(previous - rotation.minimum) < .001;
        startRotation(1);
        return settled;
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
        objectName: "presence"
        mood: win.mood
        rotationRate: fastMovie ? win.filmRate : win.rotationRate
        manual: true
        reduced: systemStill
        onStillChanged: if (still)
            win.dissolve = 0
        onPausedChanged: win.sound(false)
        onAsleepChanged: win.sound(false)
        onTaskFinished: {
            if (!win.muted && !paused && !asleep)
                audio.pluck(2);
        }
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
    component Pick: Row {
        id: pick
        required property string label
        required property string token
        required property var options
        width: parent.width
        height: 36
        Copy {
            width: parent.width * .37
            text: pick.label
            anchors.verticalCenter: parent.verticalCenter
            color: win.mood.textMuted
        }
        ComboBox {
            id: optionsBox
            width: parent.width * .63
            height: parent.height
            Accessible.name: pick.label
            font.family: win.family(win.mood.fontBody)
            font.pixelSize: 15 * Number(win.mood.fontScale)
            model: pick.options
            currentIndex: pick.options.indexOf(pick.token === "personaState" ? win.mode : win.mood[pick.token])
            onActivated: i => {
                if (pick.token === "personaEdition")
                    win.applyEdition(i, true);
                else if (pick.token === "personaState")
                    win.choose(pick.options[i]);
                else {
                    win.change(pick.token, pick.options[i]);
                    if (pick.token === "personaTemperament")
                        win.perform("greet");
                }
            }
            palette.window: win.mood.panel
            palette.base: win.mood.panel
            palette.text: win.mood.text
            palette.buttonText: win.mood.text
            palette.windowText: win.mood.text
            palette.highlightedText: win.mood.accent
            palette.highlight: win.mood.accentMuted
            background: Rectangle {
                color: win.mood.surface
                radius: win.rounding
                border.color: optionsBox.visualFocus ? win.mood.accent : win.mood.border
            }
            indicator: Copy {
                x: optionsBox.width - width - 13
                y: (optionsBox.height - height) / 2 - 2
                text: "⌄"
                color: win.mood.accent
            }
            contentItem: Copy {
                text: optionsBox.displayText
                leftPadding: 6
                verticalAlignment: Text.AlignVCenter
                elide: Text.ElideRight
            }
        }
    }
    component Dial: Column {
        id: dial
        required property string label
        required property string token
        property real minimum: token.endsWith("Size") ? .1 : 0
        property real limit: 2
        property string readout: Number(win.mood[token]).toFixed(2)
        width: parent.width
        Copy {
            text: dial.label
            width: parent.width
            Copy {
                anchors.right: parent.right
                color: win.mood.accent
                text: dial.readout
            }
        }
        Slider {
            width: parent.width
            from: dial.minimum
            to: dial.limit
            stepSize: .01
            value: Number(win.mood[dial.token])
            Accessible.name: dial.label
            onMoved: win.change(dial.token, Number(value.toFixed(2)))
            palette.highlight: win.mood.accent
            palette.window: win.mood.surface
            palette.button: win.mood.text
        }
    }
    // Both mounts use the same front-facing task display. A short dissolve
    // avoids interpolating opposing 3D normals through a zero-length vector.
    component Display: Orb {
        id: display
        readonly property real transition: driver.linked ? win.smooth((m.gather - .06) / .57) : 0
        linked: driver.linked && transition < 1
        Loader {
            anchors.fill: parent
            active: display.transition > 0 && display.transition < 1
            opacity: display.transition
            sourceComponent: Orb {
                driver: display.driver
                theme: display.theme
                compact: display.compact
                linked: false
            }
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
        Display {
            id: large
            objectName: "hero"
            readonly property var sw: Palettes.swatches[1]
            ground: sw[1]
            canopy: sw[2]
            sprout: sw[3]
            glassTint: sw[4]
            tint: sw[5]
            accent: sw[5]
            highlight: sw[6]
            lowerLip: sw[7]
            middleLip: sw[8]
            upperLip: sw[9]
            paletteStyle: 1.25
            center: logoLayout === 1 ? Qt.vector2d((width - nameplate.width - nameplate.gap) / (2 * width), .5) : Qt.vector2d(.5, win.diagram ? .340 : logoLayout === 2 ? .404 : .5)
            emblem: Qt.vector2d(logoLayout || iconExport ? 1 : 0, iconExport ? 1 : win.diagram ? -1 : 0)
            iconScale: iconExport ? 1.28 : logoLayout === 1 ? nameplate.baseSize * 2.04 / Math.min(width, height) : win.diagram ? .672 : logoLayout === 2 ? .654 : 1
            visible: !speedGrid && !colorStudy
            anchors.fill: parent
            driver: soul
            compact: false
        }
        Display {
            anchors.fill: parent
            driver: soul
            compact: false
            theme: win.previousTheme
            opacity: win.smooth(win.dissolve)
            visible: win.dissolve > 0
        }
        Grid {
            visible: colorStudy
            anchors.fill: parent
            columns: 1
            Repeater {
                model: colorStudy ? Palettes.swatches : []
                delegate: Item {
                    id: tile
                    required property var modelData
                    required property int index
                    readonly property var sw: modelData
                    width: stage.width
                    height: stage.height / 3
                    Orb {
                        anchors.fill: parent
                        driver: soul
                        compact: false
                        emblem: Qt.vector2d(1,0)
                        center: Qt.vector2d(.214,.5)
                        iconScale: 1.075
                        ground: tile.sw[1]
                        canopy: tile.sw[2]
                        sprout: tile.sw[3]
                        glassTint: tile.sw[4]
                        tint: tile.sw[5]
                        accent: tile.sw[5]
                        highlight: tile.sw[6]
                        lowerLip: tile.sw[7]
                        middleLip: tile.sw[8]
                        upperLip: tile.sw[9]
                        paletteStyle: tile.index === 0 ? 0 : tile.index === 1 ? 1.25 : 1
                    }
                    Text {
                        anchors.horizontalCenter: parent.horizontalCenter
                        anchors.horizontalCenterOffset: parent.width * .168
                        id: paletteName
                        text: "Crux Garden"
                        font.family: wordmarkFamily
                        font.weight: Number(win.mood.fontWeightDisplay)
                        font.pixelSize: 49
                        font.letterSpacing: .62
                        color: tile.sw[10]
                        renderType: Text.NativeRendering
                        y: parent.height * .437 - baselineOffset + metrics.capitalHeight / 2
                        FontMetrics { id: metrics; font: paletteName.font }
                    }
                    Text {
                        anchors.horizontalCenter: parent.horizontalCenter
                        anchors.horizontalCenterOffset: parent.width * .168
                        anchors.verticalCenter: parent.verticalCenter
                        anchors.verticalCenterOffset: parent.height * .153
                        text: tile.sw[0].toUpperCase()
                        color: tile.sw[5]
                        font.family: outfitFamily
                        font.letterSpacing: 2.3
                        font.pixelSize: 12
                    }
                }
            }
        }
        // Native, same-frame comparison. The four views share light, audio
        // accents, and the starting pose, with independent angular velocities.
        Grid {
            anchors.fill: parent
            columns: 2
            visible: speedGrid
            Repeater {
                id: comparisons
                model: speedGrid ? win.rotation.presets : []
                Display {
                    id: sample
                    required property var modelData
                    width: parent.width / 2
                    height: parent.height / 2
                    compact: false
                    driver: Presence {
                        manual: true
                        mood: Object.assign({}, win.mood, {
                            personaRotationRate: String(sample.modelData.rate)
                        })
                    }
                    Copy {
                        anchors.bottom: parent.bottom
                        anchors.horizontalCenter: parent.horizontalCenter
                        anchors.bottomMargin: parent.height * .041
                        font.pixelSize: 14 * Number(win.mood.fontScale)
                        text: sample.modelData.name + "   ·   " + sample.modelData.rate + "×"
                    }
                }
            }
        }
        Row {
            visible: win.diagram
            x: 12
            y: 354
            Repeater {
                model: win.diagram ? 4 : 0
                delegate: Item {
                    required property int index
                    width: 129
                    height: 178
                    Orb {
                        driver: soul
                        anchors.horizontalCenter: parent.horizontalCenter
                        y: 12
                        width: 126
                        height: 126
                        compact: false
                        emblem: Qt.vector2d(1, -2 - parent.index)
                        iconScale: .975
                    }
                    Text {
                        y: 146
                        anchors.horizontalCenter: parent.horizontalCenter
                        font.family: outfitFamily
                        font.letterSpacing: 1.5
                        font.pixelSize: 11
                        text: ["INNER", "MIDDLE", "OUTER", "PEARL"][parent.index]
                        color: ["#87ebd4","#d4b6fc","#f6ce89","#f6ce89"][parent.index]
                    }
                }
            }
        }
        // Compose around the type's actual width. The name stays still as
        // the icon rotates, with the field continuing behind both.
        Text {
            id: nameplate
            visible: logoLayout !== 0 && !win.diagram && !colorStudy
            text: visible ? "Crux Garden" : ""
            color: large.sw[10]
            font.family: wordmarkFamily
            font.weight: Number(win.mood.fontWeightDisplay)
            readonly property real baseSize: Math.round(logoLayout === 1 ? Math.min(parent.width / 9.8, parent.height * .29) : Math.min(parent.width, parent.height) * .11)
            readonly property real em: Math.round(baseSize * wordmarkScale)
            font.pixelSize: em
            font.letterSpacing: em * .014
            renderType: Text.NativeRendering
            readonly property real gap: baseSize * .32
            x: logoLayout === 1 ? large.center.x * parent.width + Math.min(parent.width, parent.height) * large.viewport.w * 1.082 + gap : (parent.width - width) / 2
            y: parent.height * (logoLayout === 1 ? .5 : .777) - baselineOffset + capMetrics.capitalHeight / 2
            FontMetrics {
                id: capMetrics
                font: nameplate.font
            }
        }
        MouseArea {
            enabled: !logoLayout
            anchors.fill: parent
            property point origin
            property point press
            onClicked: mouse => {
                if (Math.hypot(mouse.x - press.x, mouse.y - press.y) > Qt.styleHints.startDragDistance)
                    return;
                const unit = Math.min(width, height) * large.viewport.w;
                const x = (mouse.x - width / 2) / unit, y = (mouse.y - height / 2) / unit;
                const r = Math.hypot(x, y);
                if (r <= 1.1) {
                    win.pluck(r < .50 ? 0 : r < .85 ? 1 : 2);
                    soul.gesture.orient(x, y);
                }
            }
            onPressed: mouse => press = origin = Qt.point(mouse.x, mouse.y)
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
            color: win.mood.text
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
        Row {
            visible: show.activity && avatarStudy
            anchors.horizontalCenter: parent.horizontalCenter
            y: parent.height * .925 - height / 2
            spacing: 20
            opacity: show.activity ? win.smooth((show.elapsed - 2) / .67) * win.smooth((13.8 - show.elapsed) / .6) : 0
            Repeater {
                model: show.activity && avatarStudy ? [32, 48, 64] : []
                Display {
                    required property int modelData
                    driver: soul
                    width: modelData
                    height: width
                    anchors.verticalCenter: parent.verticalCenter
                }
            }
        }
        Copy {
            visible: show.active ? show.comparison || (show.activity && avatarStudy) : speedMovie ? !speedGrid : !filmMovie && (win.panel || win.preview || win.caption.length > 0)
            opacity: speedMovie ? win.titleStrength : 1
            anchors {
                top: parent.top
                horizontalCenter: parent.horizontalCenter
                topMargin: parent.height * .054
            }
            text: show.active ? show.label : speedMovie ? Number((32 / win.filmRate).toFixed(1)) + " s per turn" : soul.working ? win.workLabel : catalog.states[soul.mode].label
            font.letterSpacing: speedMovie ? 1.8 : statesMovie ? 5 : 3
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
            opacity: win.titleStrength
            visible: !speedGrid && (!show.active || show.comparison)
            text: {
                if (show.active)
                    return win.mood.personaTemperament;
                if (speedMovie)
                    return (fastMovie ? "" : win.rotation.presets[win.speedIndex].name + "   ·   ") + win.filmRate + "×";
                if (settingsMovie)
                    return win.mood.personaEnvironment + (win.mood.personaAtmosphere === "Still" ? "" : "   ·   " + win.mood.personaAtmosphere);
                if (filmMovie)
                    return win.mood.personaEdition;
                if (collectionMovie)
                    return win.mood.personaEdition + "   ·   " + win.mood.personaVoice;
                return win.caption;
            }
            font.family: win.family(filmMovie || collectionMovie ? win.mood.fontDisplay : win.mood.fontBody)
            wrapMode: Text.WordWrap
            maximumLineCount: 2
            elide: Text.ElideRight
            font.pixelSize: (filmMovie ? 27 : collectionMovie ? 24 : 17) * Number(win.mood.fontScale)
            horizontalAlignment: Text.AlignHCenter
        }
        Rectangle {
            anchors.fill: parent
            visible: show.comparison && show.fade < 1
            color: win.mood.bg
            opacity: 1 - show.fade
        }
    }
    Rectangle {
        id: sidebar
        anchors {
            right: parent.right
            top: parent.top
            bottom: parent.bottom
        }
        width: Math.min(362, win.width)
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
                            soul.work(null);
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
                Pick {
                    label: "Edition"
                    token: "personaEdition"
                    options: catalog.studio.editions.map(x => x.personaEdition)
                }
                Row {
                    width: parent.width
                    spacing: 4
                    Repeater {
                        model: catalog.studio.editions
                        Button {
                            id: option
                            required property int index
                            required property var modelData
                            width: (parent.width - 4 * (catalog.studio.editions.length - 1)) / catalog.studio.editions.length
                            height: 26
                            Accessible.name: modelData.personaEdition
                            ToolTip.visible: hovered
                            ToolTip.text: modelData.personaEdition
                            onClicked: win.applyEdition(index, true)
                            background: Rectangle {
                                anchors.centerIn: parent
                                width: Math.min(option.width, 21)
                                height: width
                                radius: width / 2
                                border.color: option.visualFocus || option.hovered || win.mood.personaEdition === option.modelData.personaEdition ? win.mood.text : option.modelData.accent
                                border.width: win.mood.personaEdition === option.modelData.personaEdition ? 2 : 1
                                gradient: Gradient {
                                    GradientStop {
                                        position: 0
                                        color: option.modelData.accent
                                    }
                                    GradientStop {
                                        position: .58
                                        color: option.modelData.plasmaTint
                                    }
                                    GradientStop {
                                        position: 1
                                        color: option.modelData.plasmaField.split(" ")[1]
                                    }
                                }
                            }
                        }
                    }
                }
                Pick {
                    label: "State"
                    token: "personaState"
                    options: catalog.stateKeys
                }
                Pick {
                    label: "Mechanism"
                    token: "personaMechanism"
                    options: catalog.studio.mechanisms
                }
                Pick {
                    label: "Axis"
                    token: "personaAxis"
                    options: catalog.studio.axes
                    visible: soul.linked
                }
                Dial {
                    label: "Orbit depth"
                    token: "personaOrbitDepth"
                    visible: !soul.linked
                    limit: 1
                }
                Section {
                    title: "Personality"
                    expanded: true
                    Pick {
                        label: "Temperament"
                        token: "personaTemperament"
                        options: catalog.studio.personalities
                    }
                    Dial {
                        label: "Expressiveness"
                        token: "personaExpression"
                        limit: 1.25
                    }
                    Grid {
                        width: parent.width
                        columns: 3
                        spacing: 5
                        Repeater {
                            model: catalog.studio.gestures
                            Action {
                                required property string modelData
                                width: (parent.width - 10) / 3
                                text: modelData[0].toUpperCase() + modelData.slice(1)
                                chosen: soul.gesture.action === modelData
                                enabled: soul.gesture.enabled && !soul.asleep && !soul.paused
                                onClicked: {
                                    win.preview = false;
                                    win.perform(modelData);
                                }
                            }
                        }
                    }
                    Row {
                        spacing: 6
                        Action {
                            text: "Spontaneous gestures"
                            chosen: win.mood.personaAutonomy === "on"
                            onClicked: win.change("personaAutonomy", chosen ? "off" : "on")
                        }
                        Action {
                            text: soul.asleep ? "Wake" : "Sleep"
                            chosen: soul.asleep
                            onClicked: soul.asleep = !soul.asleep
                        }
                    }
                }
                Section {
                    title: "Progress"
                    expanded: true
                    Row {
                        width: parent.width
                        spacing: 6
                        Action {
                            text: "Busy"
                            chosen: soul.working && soul.progress < 0
                            enabled: !soul.asleep && soul.mode !== "error"
                            onClicked: win.receive({
                                progress: "busy"
                            })
                        }
                        Action {
                            text: "Finish"
                            enabled: soul.working
                            onClicked: win.receive({
                                progress: 1
                            })
                        }
                        Action {
                            text: "Cancel"
                            enabled: soul.working
                            onClicked: win.receive({
                                progress: null
                            })
                        }
                    }
                    Row {
                        width: parent.width
                        Slider {
                            width: parent.width * .65
                            from: 0
                            to: 1
                            stepSize: .01
                            enabled: !soul.asleep && soul.mode !== "error"
                            value: soul.working ? Math.max(0, soul.progress) : 0
                            Accessible.name: "Task progress"
                            onMoved: win.receive({
                                progress: value
                            })
                            palette.highlight: win.mood.accent
                            palette.window: win.mood.surface
                            palette.button: win.mood.text
                        }
                        Copy {
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width * .21
                            text: soul.working ? win.workLabel : "Idle"
                        }
                        GyroIndicator {
                            objectName: "taskIcon"
                            label: "Task preview"
                            anchors.verticalCenter: parent.verticalCenter
                            width: 36
                            height: width
                            mood: win.mood
                            reducedMotion: soul.still
                            paused: soul.paused
                            progress: !soul.working ? null : soul.progress < 0 ? "busy" : soul.progress
                        }
                    }
                    Dial {
                        label: "Inner compactness"
                        token: "personaCompactness"
                        minimum: .4
                        limit: 1
                    }
                    Dial {
                        label: "Seconds per turn"
                        token: "personaWorkPeriod"
                        minimum: 1
                        limit: 8
                    }
                }
                Section {
                    title: "Rotation"
                    expanded: true
                    Dial {
                        label: "Ring speed"
                        token: "personaRotationRate"
                        minimum: win.rotation.minimum
                        limit: win.rotation.maximum
                        readout: win.rotationRate.toFixed(2) + "×"
                    }
                    Row {
                        width: parent.width
                        spacing: 4
                        Repeater {
                            model: win.rotation.presets
                            Action {
                                required property var modelData
                                width: (parent.width - 12) / 4
                                text: modelData.name
                                chosen: win.rotationRate === modelData.rate
                                Accessible.name: text + " " + modelData.rate + "×"
                                ToolTip.visible: hovered || visualFocus
                                ToolTip.text: modelData.rate + "×"
                                onClicked: win.change("personaRotationRate", modelData.rate)
                            }
                        }
                    }
                }
                Section {
                    title: "Sound effects"
                    expanded: true
                    Pick {
                        label: "Voice"
                        token: "personaVoice"
                        options: catalog.studio.voices
                    }
                    Action {
                        text: win.muted ? "Effects off" : "Effects on"
                        chosen: !win.muted
                        onClicked: {
                            win.muted = !win.muted;
                            win.sound(true);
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
                    Dial {
                        label: "Room resonance"
                        token: "personaResonance"
                        limit: 1
                        visible: win.timbre > 0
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
                            Display {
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
                    title: "Setting"
                    expanded: true
                    Pick {
                        label: "Backdrop"
                        token: "personaEnvironment"
                        options: catalog.studio.places
                    }
                    Pick {
                        label: "Atmosphere"
                        token: "personaAtmosphere"
                        options: catalog.studio.layers
                    }
                    Dial {
                        label: "Layer intensity"
                        token: "personaDensity"
                        visible: win.mood.personaAtmosphere !== "Still"
                    }
                    Dial {
                        label: "Background detail"
                        token: "personaDetail"
                        limit: 1.5
                    }
                    Row {
                        spacing: 6
                        Action {
                            text: "Daylight"
                            chosen: win.mood.personaDaylight === "on"
                            onClicked: win.change("personaDaylight", chosen ? "off" : "on")
                        }
                        Action {
                            text: "Palette from image"
                            onClicked: artwork.open()
                        }
                    }
                    Copy {
                        text: win.artMessage
                        visible: text.length > 0
                        color: win.mood.textMuted
                    }
                }
                Section {
                    title: "Orbits"
                    expanded: true
                    Dial {
                        label: "Translucent sweep"
                        token: "personaTrail"
                    }
                    Dial {
                        label: "Trail seconds at 1×"
                        token: "personaTrailLength"
                        minimum: .5
                        limit: 7
                    }
                    Pick {
                        label: "Rings"
                        token: "personaOrbitCount"
                        options: ["1", "2", "3"]
                    }
                    Dial {
                        label: "Thickness"
                        token: "personaThickness"
                        minimum: .5
                        limit: 1.2
                    }
                    Dial {
                        label: "Spacing"
                        token: "personaSpacing"
                        minimum: .8
                        limit: 1.65
                    }
                    Dial {
                        label: "Nucleus size"
                        token: "personaCoreScale"
                        minimum: .45
                        limit: 1.55
                    }
                }
                Section {
                    title: "Signature"
                    Row {
                        spacing: 6
                        Action {
                            text: "Alignments"
                            chosen: win.mood.personaRituals === "on"
                            onClicked: win.change("personaRituals", chosen ? "off" : "on")
                        }
                        Action {
                            text: "Vary"
                            onClicked: win.change("personaSignature", Math.floor(Math.random() * 10000))
                        }
                    }
                    Copy {
                        text: "Signature   " + win.mood.personaSignature
                        color: win.mood.textMuted
                    }
                    TextField {
                        id: description
                        width: parent.width
                        maximumLength: 120
                        placeholderText: "Try “curious glass in deep water”"
                        placeholderTextColor: win.mood.textMuted
                        color: win.mood.text
                        Accessible.name: "Match a description to preset names"
                        font.family: win.family(win.mood.fontBody)
                        background: Rectangle {
                            color: win.mood.surface
                            radius: win.rounding
                            border.color: description.activeFocus ? win.mood.accent : win.mood.border
                        }
                        onAccepted: win.describe(text)
                    }
                    Action {
                        text: "Match preset names"
                        onClicked: win.describe(description.text)
                    }
                    Copy {
                        text: win.matchMessage
                        visible: text.length > 0
                        color: win.mood.textMuted
                    }
                }
                Section {
                    title: "Material"
                    expanded: true
                    Pick {
                        label: "Surface"
                        token: "personaMaterial"
                        options: catalog.studio.materials
                    }
                    Pick {
                        label: "Nucleus"
                        token: "personaNucleus"
                        options: catalog.studio.nuclei
                    }
                    Dial {
                        label: "Relief"
                        token: "personaRelief"
                    }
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
                            label: modelData === "Speed" ? catalog.states[soul.mode].label + " speed" : soul.linked && modelData === "InnerSpeed" ? "Rotor speed" : soul.linked && modelData === "MiddleSpeed" ? "Hinge speed" : modelData.replace("Speed", " speed")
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
                                win.sound(false);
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
        id: artwork
        nameFilters: ["Image (*.png *.jpg *.jpeg *.webp)"]
        onAccepted: {
            const palette = host.sample(selectedFile);
            if (palette.plasmaField)
                win.mood = Object.assign({}, win.mood, palette);
            win.artMessage = palette.plasmaField ? "Palette sampled locally" : "Could not read this image";
        }
    }
    FileDialog {
        id: reader
        nameFilters: ["Mood (*.json)"]
        onAccepted: {
            const data = host.load(selectedFile);
            if (data.bg) {
                win.mood = data;
                win.sound(false);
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
