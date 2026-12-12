import QtQuick

// Drive one or several views of the same persona. Keep phase and velocity
// through interruptions, including transitions back to resting.
Item {
    id: root
    required property var mood
    property string mode: "idle"
    property bool paused: false
    property bool manual: false
    property bool reduced: false
    readonly property bool still: reduced || Number(mood.motionScale) === 0
    readonly property string prefix: "persona" + catalog.states[mode].label
    property real elapsed: 0
    property real input: 0
    property real hold: 0
    property real yaw: 0
    property real pitch: 0
    property real zoom: 1
    property var phases: ({
            x: 0,
            y: 0,
            z: 0
        })
    property var motion: ({})
    property var velocity: ({})
    readonly property color hue: mood[prefix + "Color"]
    readonly property var target: ({
            r: hue.r,
            g: hue.g,
            b: hue.b,
            // Use one user-selected size for every state.
            size: Math.pow(Number(mood.personaIdleSize), .68),
            pulse: value("Pulse"),
            speed: value("Speed"),
            inner: value("InnerSpeed"),
            middle: value("MiddleSpeed"),
            outer: value("OuterSpeed"),
            flow: value("Flow"),
            glow: value("Glow"),
            spread: value("GlowSpread"),
            cycle: value("Iridescence"),
            split: value("RgbSplit"),
            incline: ({
                    idle: 0,
                    listening: -.19,
                    thinking: .13,
                    speaking: -.055,
                    delighted: -.17,
                    uncertain: .06,
                    error: .08
                })[mode],
            roll: ({
                    idle: 0,
                    listening: .13,
                    thinking: -.21,
                    speaking: -.12,
                    delighted: .29,
                    uncertain: -.32,
                    error: .05
                })[mode],
            trouble: mode === "error" ? 1 : 0,
            talk: mode === "speaking" ? 1 : 0,
            level: input,
            yaw: yaw,
            pitch: pitch,
            zoom: zoom
        })
    function value(suffix) {
        return Number(mood[prefix + suffix]);
    }
    function level(x) {
        if (!paused && !still) {
            input = Math.max(0, Math.min(1, x));
            hold = .105;
        }
    }
    function reset() {
        yaw = 0;
        pitch = 0;
        zoom = 1;
        input = 0;
        hold = 0;
        elapsed = 0;
        phases = {
            x: 0,
            y: 0,
            z: 0
        };
        velocity = {};
        motion = Object.assign({}, target);
    }
    onStillChanged: if (still)
        reset()
    onTargetChanged: if (still)
        motion = Object.assign({}, target)
    Component.onCompleted: reset()
    function advance(seconds) {
        if (paused || still)
            return;
        hold -= seconds;
        if (hold <= 0)
            input = 0;
        const dt = Math.min(.08, seconds);
        const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
        const tempo = Math.max(.12, Math.min(3, Number(mood.motionScale)));
        const rate = 400 / Math.max(180, parseFloat(mood.motionDurationSlow));
        const next = {};
        // Plasma's damped spring, with longer settling for the outer silhouette.
        for (let key in target) {
            let x = motion[key] ?? target[key], v = velocity[key] ?? 0;
            const dest = target[key];
            const w = (key === "level" ? 24 : (key === "roll" || key === "incline" ? 4.1 : 6.4)) * rate * tempo;
            for (let i = 0; i < n; i++) {
                v += (w * w * (dest - x) - 1.78 * w * v) * h;
                x += v * h;
            }
            velocity[key] = v;
            next[key] = x;
        }
        motion = next;
        elapsed += dt * tempo;
        const delta = dt * tempo * (Math.PI / 16) * (next.speed / Number(catalog.mood.personaIdleSpeed)) / (1 + 1.94 * Math.max(0, next.speed - .18));
        // Normalize against Idle, so each default revolution takes 32 seconds.
        const base = catalog.mood;
        phases = {
            x: phases.x + delta * next.inner / Number(base.personaIdleInnerSpeed),
            y: phases.y - delta * next.middle / Number(base.personaIdleMiddleSpeed),
            z: phases.z + delta * next.outer / Number(base.personaIdleOuterSpeed)
        };
    }
    FrameAnimation {
        running: !root.manual && !root.paused && !root.still && root.visible
        onTriggered: root.advance(frameTime)
    }
}
