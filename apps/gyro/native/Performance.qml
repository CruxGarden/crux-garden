import QtQuick

// Fixed-clock films exercise the same events as the studio. No per-frame
// camera keys or separate animation paths for the demo.
QtObject {
    required property var stage
    required property var driver
    readonly property bool comparison: performanceMode === "personalities"
    readonly property bool activity: performanceMode === "progress"
    readonly property bool mechanism: performanceMode === "gimbal"
    readonly property bool active: performanceMode !== ""
    readonly property int duration: mechanism ? 16 : activity ? 18 : comparison ? catalog.studio.personalities.length * 12 : 32
    property real elapsed: 0
    property int take: -1
    property int cue: -1
    property string label: ""
    property real fade: 1

    readonly property var audition: [[0, "greeting",
            {
                gesture: "greet"
            }
        ], [3, "listening",
            {
                state: "listening"
            }
        ], [6.7, "recalling",
            {
                state: "thinking",
                gesture: "recall"
            }
        ], [9.45, "discovery",
            {
                state: "delighted",
                gesture: "discover"
            }
        ]]
    readonly property var scene: [[0, "",
            {
                sleep: true
            }
        ], [1, "",
            {
                sleep: false
            }
        ], [4, "",
            {
                state: "listening"
            }
        ], [10.7, "",
            {
                state: "thinking"
            }
        ], [13.5, "",
            {
                state: "uncertain"
            }
        ], [16.2, "",
            {
                state: "thinking",
                gesture: "recall"
            }
        ], [19.35, "",
            {
                state: "delighted",
                gesture: "discover"
            }
        ], [22, "",
            {
                state: "speaking"
            }
        ], [28.3, "",
            {
                state: "idle"
            }
        ]]

    function task() {
        if (elapsed < 2) {
            label = "at rest";
        } else if (elapsed < 6) {
            if (cue < 0) {
                stage.receive({
                    progress: "busy"
                });
                cue = 0;
            }
            label = "working";
        } else if (elapsed < 13.5) {
            // Feed the same discrete task reports a producer would send.
            const fraction = Math.floor(100 * stage.smooth((elapsed - 6) / 7.5));
            if (fraction !== cue || driver.progress < 0) {
                stage.receive({
                    progress: fraction / 100
                });
                cue = fraction;
            }
            label = stage.workLabel;
        } else {
            if (cue !== 100) {
                stage.receive({
                    progress: 1
                });
                cue = 100;
            }
            label = elapsed < 14.2 ? "100%" : elapsed < 16.8 ? "complete" : "";
        }
    }
    function advance(dt) {
        elapsed += dt;
        if (mechanism)
            return;
        if (activity) {
            task();
            return;
        }
        const shot = comparison ? Math.floor((elapsed + 1e-7) / 12) : 0;
        const local = elapsed - 12 * shot;
        if (take !== shot) {
            take = shot;
            cue = -1;
            if (comparison) {
                stage.change("personaTemperament", catalog.studio.personalities[shot]);
                stage.selectMode("idle", "");
                driver.reset();
            }
        }
        const timeline = comparison ? audition : scene;
        if (cue + 1 < timeline.length && local + 1e-7 >= timeline[cue + 1][0]) {
            ++cue;
            label = timeline[cue][1];
            stage.receive(timeline[cue][2]);
            if (!comparison && cue === 0)
                driver.sleeping = 1;
        }
        const t = local - timeline[cue][0];
        if (driver.mode === "listening" || driver.mode === "speaking") {
            // A break between phrases gives the listener room to acknowledge.
            const end = comparison ? 1.81 : driver.mode === "listening" ? 6.08 : 5.72;
            const gap = t > 1.81 && t < 3.42;
            const syllables = .49 + .21 * Math.sin(12 * t) + .18 * Math.sin(21 * t + 1.4);
            driver.level(t < end && !gap ? syllables * stage.smooth(t * 4) : 0);
        }
        fade = comparison ? stage.smooth(local / .36) * stage.smooth((12 - local) / .43) : 1;
    }
}
