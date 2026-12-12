import QtQuick

// A gesture steers the whole gimbal. It never owns the camera or the orbit
// phases. Pose is yaw, pitch, roll and the amount of convergence of the hoops.
QtObject {
    objectName: "gestures"
    required property var driver
    readonly property string character: driver.mood.personaTemperament
    readonly property real strength: Number(driver.mood.personaExpression)
    readonly property bool autonomous: driver.mood.personaAutonomy === "on"
    readonly property bool enabled: !driver.still && strength > 0
    property vector4d pose
    property vector3d light
    property real drive: 1
    property real breath: 0
    property string action: ""
    property real age: 0
    property bool spontaneous: false
    property real weight: 1
    property real quiet: 0
    property int interval: 0
    property real silence: 0
    property real voiced: 0
    property real cooldown: 0
    property real attention: 0
    property real previousLevel: 0
    property point focus

    // Keep taps separate from view manipulation. A diagonal tap turns the
    // mechanism in both axes, even when the view was already rotated.
    function orient(x, y) {
        if (!enabled || driver.asleep || driver.paused)
            return;
        focus = Qt.point(x, y);
        play("touch");
    }

    function reset() {
        pose = Qt.vector4d(0, 0, 0, 0);
        light = Qt.vector3d(0, 0, 0);
        drive = 1;
        breath = attention = previousLevel = 0;
        action = "";
        spontaneous = false;
        age = quiet = interval = voiced = silence = cooldown = 0;
    }
    onEnabledChanged: if (!enabled)
        reset()
    function play(key, amount = 1) {
        if (!enabled || driver.asleep || driver.paused)
            return;
        action = key;
        spontaneous = false;
        weight = amount;
        age = quiet = 0;
    }
    function react(state) {
        voiced = silence = 0;
        cooldown = 1.35;
        play(state);
    }
    function rest(sleep) {
        action = "";
        voiced = silence = quiet = 0;
        if (!sleep)
            play("greet");
    }

    // One response to a phrase, never one per incoming level event. Hold a
    // little attention through the silence, then let the mechanism unwind.
    function observe(dt, level) {
        const mode = driver.mode;
        cooldown = Math.max(0, cooldown - dt);
        if (mode === "listening" || mode === "speaking") {
            if (level > .13) {
                voiced += dt;
                silence = 0;
            } else if (level < .07) {
                silence += dt;
                if (silence > .32) {
                    if (voiced > .34 && cooldown <= 0 && age > 1.25) {
                        play(mode === "listening" ? "nod" : "settle", .61);
                        cooldown = 2.7;
                    }
                    voiced = 0;
                }
            }
        }
        quiet += dt;
        const seed = Number(driver.mood.personaSignature) + interval * 47;
        const offset = .5 + .5 * Math.sin(1.62 * seed + .7);
        if (mode === "idle" && quiet > 35 + 21 * offset) {
            // Leave a full uninterrupted default turn between idle gestures.
            ++interval;
            play(interval % 3 === 0 ? "recall" : "glance", .34 + .17 * offset);
            spontaneous = true;
        } else if (mode === "thinking" && quiet > 6 + 3 * offset) {
            ++interval;
            play(interval % 2 ? "recall" : "ponder", .64);
        }
    }

    function ease(t) {
        t = Math.min(1, Math.max(0, t));
        return t * t * (3 - 2 * t);
    }
    function arc(t, start, peak, end) {
        return ease((t - start) / (peak - start)) * ease((end - t) / (end - peak));
    }

    // Each signature has a different line of action and follow-through.
    // Return a turn, bow, bank and convergence in the machine's local frame.
    function signature(t) {
        switch (character) {
        case "Curious":
            // Look across, hesitate, then peer back from a second angle.
            const look = arc(t, 0, .6, 1.58);
            const peek = arc(t, .91, 1.62, 2.56);
            return [.48 * look - .23 * peek, -.13 * look + .14 * peek, .55 * look - .31 * peek, .34 * look + .13 * peek];
        case "Dignified":
            // Gather before the bow. The outer hoop takes its time to rise.
            const bow = arc(t, .27, 1.23, 2.47);
            return [0, .82 * bow, -.1 * bow, .8 * arc(t, 0, .87, 2.64)];
        case "Playful":
            // An anticipation and two progressively smaller rebounds.
            const skip = arc(t, 0, .36, .9) - .86 * arc(t, .45, 1.04, 1.68) + .38 * arc(t, 1.22, 1.7, 2.22);
            return [.26 * skip, .25 * arc(t, .1, .62, 1.12) - .21 * arc(t, .85, 1.4, 2.1), .71 * skip, .36 * arc(t, .4, .89, 1.43) + .2 * arc(t, 1.24, 1.64, 2.16)];
        case "Mysterious":
            // Turn the nested circles almost edge-on, then slowly unveil.
            const veil = arc(t, .08, 1.54, 3.19);
            return [-.94 * veil, .48 * veil, -.62 * arc(t, .3, 1.85, 3.27), .91 * arc(t, 0, 1.4, 3.12)];
        default:
            // A slow intake and release with a small trailing rotation.
            return [.08 * arc(t, 0, 1, 2.55), -.19 * arc(t, .2, 1.25, 2.9), .22 * arc(t, .52, 1.57, 2.89), .58 * arc(t, 0, 1.12, 2.86)];
        }
    }

    function advance(dt, level) {
        if (!enabled)
            return;
        const engaged = !driver.asleep && !driver.working && autonomous;
        if (engaged)
            observe(dt, level);
        const speaking = driver.mode === "speaking";
        const listening = driver.mode === "listening";
        const follow = engaged && (listening || speaking) ? level : 0;
        attention += (follow - attention) * (1 - Math.exp(-dt * (follow > attention ? 6 : 1.75)));
        const accent = Math.max(0, attention - previousLevel);
        previousLevel += (attention - previousLevel) * (1 - Math.exp(-dt * 2.2));
        if (!action && !follow && attention < .0001 && previousLevel < .0001 && !pose.length() && !light.length() && drive === 1 && breath === 0)
            return;

        const rate = 400 / Math.max(180, parseFloat(driver.mood.motionDurationSlow));
        age += dt * rate;
        const key = action;
        const gain = key ? weight * strength : 0;
        const t = age * (key === "nod" ? 1.58 : key === "delighted" || key === "discover" ? 1.24 : 1);
        const a = arc(t, 0, .82, 2.48);
        const b = arc(t, .75, 1.55, 2.86);
        const shape = signature(t);
        let scale = 1, turn = 0, tilt = 0, bank = 0, align = 0, brake = 0, spark = 1;
        let inward = false;
        switch (key) {
        case "greet":
            tilt = .1 * a - .08 * b;
            brake = .59 * a;
            break;
        case "touch":
            scale = .19;
            turn = -.49 * focus.x * a;
            tilt = .49 * focus.y * a + .11 * b;
            align = .11 * a;
            brake = .44 * a;
            spark = .46;
            break;
        case "listening":
            // The same invitation can elicit a still, open posture, a
            // double take, a bow, a rocking turn or a slow sideways glance.
            inward = true;
            brake = .77 * a;
            if (character === "Curious") {
                turn = .25 * a;
                bank = .31 * b;
                scale = .92;
            } else if (character === "Dignified") {
                scale = .86;
                tilt = .18 * a;
                brake = .91 * a;
            } else if (character === "Playful") {
                align = -.16 * a;
                turn = -.31 * b;
                scale = .92;
                brake = .42 * a;
            } else if (character === "Mysterious") {
                turn = -.32 * a;
                scale = .82;
                brake = .84 * b;
            } else {
                align = .15 * a;
                scale = .79;
            }
            break;
        case "nod":
            scale = .39;
            tilt = .64 * a - .17 * b;
            align = .1 * a;
            brake = .56 * a;
            spark = .64;
            break;
        case "thinking":
        case "ponder":
            scale = .63;
            align = .21 * a;
            bank = -.33 * a + .18 * b;
            brake = .59 * a - .24 * b;
            inward = true;
            break;
        case "recall":
            scale = .71;
            turn = -.29 * b;
            align = .24 * arc(t, .42, 1.61, 2.89);
            bank = -.45 * a + .23 * b;
            brake = .83 * b;
            inward = true;
            break;
        case "uncertain":
            scale = .52;
            turn = .24 * a - .16 * b;
            bank = .36 * a - .23 * b;
            brake = .91 * a;
            spark = .49;
            break;
        case "error":
            scale = .22;
            tilt = -.41 * a;
            align = .48 * a;
            brake = .94 * a;
            spark = .36;
            break;
        case "speaking":
            scale = .45;
            tilt = -.22 * a + .1 * b;
            align = .19 * a;
            spark = .62;
            break;
        case "delighted":
        case "discover":
            scale = .81;
            tilt = -.32 * b;
            align = .25 * arc(t, 0, .51, 1.34);
            bank = -.16 * a + .37 * b;
            brake = .61 * a - .92 * b;
            spark = 1.33;
            break;
        case "glance":
            turn = .27 * a;
            brake = .32 * a;
            spark = .49;
            break;
        case "idle":
        case "settle":
            scale = .33;
            tilt = .22 * a;
            brake = .64 * a;
            spark = .45;
            break;
        }

        // Low-pass the pose itself so interrupts can arrive on any frame.
        const k = 1 - Math.exp(-dt * rate * 9);
        const inflection = strength * (speaking ? -.48 * accent : .12 * attention);
        const target = Qt.vector4d(gain * (scale * shape[0] + turn), gain * (scale * shape[1] + tilt) + inflection, gain * (scale * shape[2] + bank), Math.max(0, Math.min(.94, gain * (scale * shape[3] + align) + strength * .11 * attention)));
        pose = pose.plus(target.minus(pose).times(k));
        // A passing glance does not change the user's idle rotation period.
        drive += ((spontaneous ? 1 : Math.max(.12, 1 - gain * brake)) - drive) * k;

        // A current propagates from shell to center while receiving and in
        // the opposite direction when replying. Offset the rings in time.
        const delay = character === "Playful" ? .13 : character === "Mysterious" ? .36 : .22;
        const wave = i => {
            const u = t - delay * (inward ? 2 - i : i);
            const echo = character === "Playful" ? .57 * arc(u, .88, 1.22, 1.73) : 0;
            return gain * spark * (arc(u, .03, .52, 1.35) + echo) + strength * accent * (.6 + .5 * i);
        };
        const radiance = Qt.vector3d(wave(0), wave(1), wave(2));
        light = light.plus(radiance.minus(light).times(k));
        breath += (gain * .075 * (a - .41 * b) - breath) * k;
        if (t > 3.4)
            action = "";
        if (!action && pose.length() < .0001 && light.length() < .0001 && Math.abs(drive - 1) < .0001 && Math.abs(breath) < .0001) {
            pose = Qt.vector4d(0, 0, 0, 0);
            light = Qt.vector3d(0, 0, 0);
            breath = 0;
            drive = 1;
        }
    }
}
