import QtQuick
import "Gimbal.js" as Gimbal

// Drive one or several views of the same persona. Keep phase and velocity
// through interruptions, including transitions back to resting.
Item {
    id: root
    required property var mood
    property string mode: "idle"
    property real rotationRate: Number(mood.personaRotationRate)
    property bool linked: mood.personaMechanism === "Gimbal"
    // Gesture, sleep and work adjust the cone, never the joint constraints.
    readonly property real cone: .18 * (1 - .78 * response.pose.w) * (1 - .9 * Math.max(eclipse, sleeping, motion.gather || 0))
    // Present a clearer rim for status by turning the support as a unit.
    readonly property real mount: .61 - .345 * (motion.gather || 0)
    readonly property bool rotorUp: linked && mood.personaAxis === "Vertical rotor"
    readonly property var rig: linked ? Gimbal.frame(Math.PI + 2 * phases.y, 8 * phases.x, cone, mount, rotorUp) : null
    readonly property var previousRig: linked && !still && Number(mood.personaTrail) > 0 ? Gimbal.frame(Math.PI + 2 * (phases.y - sweep.y), 0, cone, mount, rotorUp) : rig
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
    property bool asleep: false
    property alias gesture: response
    Gestures {
        id: response
        driver: root
    }
    onModeChanged: {
        if (mode === "error")
            work(null);
        response.react(mode);
    }
    onAsleepChanged: {
        if (asleep)
            work(null);
        response.rest(asleep);
    }
    // Work is independent of the conversation. A job can outlast a phrase.
    // Keep the last reading through the release so the arc fades in place.
    property bool working: false
    property real progress: -1
    property real finishHold: 0
    signal taskFinished
    function work(value) {
        if (value === null) {
            working = false;
            finishHold = 0;
            return true;
        }
        if (asleep || mode === "error" || (value !== "busy" && !(typeof value === "number" && value >= 0 && value <= 1)))
            return false;
        if (!working && progress === 1 && value === 1)
            return true;
        if (!working || progress !== value)
            finishHold = 0;
        progress = value === "busy" ? -1 : value;
        working = !(still && value === 1);
        if (!working)
            taskFinished();
        return true;
    }
    property real lightInput: -1
    property real daylight: 0
    property real ritualTime: 0
    readonly property int temperament: catalog.studio.personalities.indexOf(mood.personaTemperament)
    function sync(seconds) {
        if (still || paused || !isFinite(seconds))
            return;
        clearHistory();
        elapsed = (seconds % 32 + 32) % 32;
        const a = elapsed * Math.PI / 16;
        phases = {
            x: a,
            y: -a,
            z: a
        };
    }
    property real eclipse: 0
    property real melt: 0
    property real sleeping: 0
    property real touch: 0
    property real charge: 0
    property var history: []
    property real clock: 0
    property vector3d sweep: Qt.vector3d(0, 0, 0)
    function clearHistory() {
        history = [];
        clock = 0;
        const angle = Number(mood.personaTrailLength) * Math.PI / 16;
        sweep = Qt.vector3d(angle, -angle, angle);
    }
    function trace(dt) {
        clock += dt;
        const then = clock - Number(mood.personaTrailLength);
        if (!history.length || clock - history[history.length - 1].at >= 1 / 60)
            history.push({
                at: clock,
                p: phases
            });
        while (history.length > 1 && history[1].at < clock - 7)
            history.shift();
        let i = history.length - 1;
        while (i > 0 && history[i].at > then)
            --i;
        const a = history[i], b = history[i + 1] || {
            at: clock,
            p: phases
        };
        const weight = Math.max(0, (then - a.at) / Math.max(.000001, b.at - a.at));
        const lead = Math.max(0, a.at - then) * Math.PI / 16;
        function arc(k, dir) {
            return phases[k] - a.p[k] - (b.p[k] - a.p[k]) * weight + dir * lead;
        }
        sweep = Qt.vector3d(arc("x", 1), arc("y", -1), arc("z", 1));
    }
    property var phases: ({
            x: 0,
            y: 0,
            z: 0
        })
    property var motion: ({})
    property vector4d activityVector
    onMotionChanged: activityVector = Qt.vector4d(motion.gather, motion.measured, motion.fraction, still ? 1 : 0)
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
            rotationRate: root.rotationRate,
            gather: working ? 1 : 0,
            compression: working ? Number(mood.personaCompactness) : 0,
            separation: Number(mood.personaProgressSeparation),
            measured: progress >= 0 ? 1 : 0,
            fraction: Math.max(0, progress),
            workRate: 32 / Number(mood.personaWorkPeriod),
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
        if (!paused && !still && !asleep) {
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
        clearHistory();
        elapsed = 0;
        response.reset();
        charge = eclipse = sleeping = touch = melt = ritualTime = 0;
        phases = {
            x: 0,
            y: 0,
            z: 0
        };
        velocity = {};
        motion = Object.assign({}, target);
    }
    onStillChanged: if (still) {
        if (progress === 1)
            work(null);
        reset();
    }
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
        sleeping += ((asleep ? 1 : 0) - sleeping) * (1 - Math.exp(-dt * 1.6));
        touch *= Math.exp(-dt * 2.8);
        ritualTime += dt;
        if (mood.personaDaylight === "on") {
            const date = new Date();
            const light = lightInput >= 0 ? lightInput : .5 - .5 * Math.cos((date.getHours() + date.getMinutes() / 60) * Math.PI / 12);
            daylight += (light - daylight) * (1 - Math.exp(-dt * .8));
        } else
            daylight = 0;
        const ritual = (ritualTime + Number(mood.personaSignature)) % 97;
        const align = !working && mood.personaRituals === "on" && mode === "idle" ? Math.exp(-Math.pow((ritual - 48) / 2.6, 2)) : 0;
        eclipse += (align - eclipse) * (1 - Math.exp(-dt * 2.5));
        const motionScale = Math.max(.12, Math.min(3, Number(mood.motionScale)));
        const tempo = motionScale * [1, 1.08, .76, 1.27, .69][temperament];
        const rate = 400 / Math.max(180, parseFloat(mood.motionDurationSlow));
        const next = {};
        // Plasma's damped spring, with longer settling for the outer silhouette.
        for (let key in target) {
            let x = motion[key] ?? target[key], v = velocity[key] ?? 0;
            let dest = target[key];
            if (key === "incline" && temperament === 1)
                dest += .095 * Math.sin(elapsed * Math.PI / 8);
            if (key === "roll" && temperament === 3)
                dest += .13 * Math.sin(elapsed * Math.PI / 4);
            if (key === "roll" && temperament === 4)
                dest -= .09 * Math.sin(elapsed * Math.PI / 16);
            const w = (key === "level" ? 24 : key === "fraction" ? 20 : (key === "roll" || key === "incline" ? 4.1 : 6.4)) * rate * tempo;
            // Critically damp speed changes so a fast-to-slow change lands
            // on the chosen rate without dipping below it.
            const damping = key === "rotationRate" || key === "workRate" || key === "gather" || key === "compression" || key === "separation" || key === "measured" || key === "fraction" ? 2 : 1.78;
            for (let i = 0; i < n; i++) {
                v += (w * w * (dest - x) - damping * w * v) * h;
                x += v * h;
            }
            velocity[key] = v;
            next[key] = x;
        }
        motion = next;
        elapsed += dt * tempo;
        // Use the same clock for rotation and trail history. The swept arc
        // keeps its width while breathing, light and gestures run in real time.
        response.advance(dt * motionScale, next.level);
        // Gather before accelerating, then coast back into the uninterrupted
        // orbit. Work has a single period across states and temperaments.
        const blend = next.gather * next.gather;
        const freeDt = dt * next.rotationRate * response.drive * (1 - blend);
        const workDt = dt * next.workRate * blend * motionScale;
        const step = (1 - .94 * sleeping) * (Math.PI / 16);
        const base = catalog.mood;
        const delta = step * freeDt * tempo * (next.speed / Number(base.personaIdleSpeed)) / (1 + 1.94 * Math.max(0, next.speed - .18));
        // In the linked rig one work turn means one wheel turn.
        // The material on the wheel normally makes eight turns per phase.
        const spin = step * workDt;
        const mechanicalSpin = linked ? spin / 8 : spin;
        phases = {
            x: phases.x + delta * next.inner / Number(base.personaIdleInnerSpeed) + mechanicalSpin,
            y: phases.y - delta * next.middle / Number(base.personaIdleMiddleSpeed) - mechanicalSpin,
            z: phases.z + delta * next.outer / Number(base.personaIdleOuterSpeed) + spin
        };
        if (Number(mood.personaTrail) > 0)
            trace(freeDt + workDt);
        else if (history.length)
            clearHistory();
        if (working && progress === 1 && next.fraction >= .998) {
            finishHold += dt;
            if (finishHold >= .38) {
                work(null);
                response.play("discover", .65);
                taskFinished();
            }
        }
    }
    FrameAnimation {
        running: !root.manual && !root.paused && !root.still && root.visible
        onTriggered: root.advance(frameTime)
    }
}
