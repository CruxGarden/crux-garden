    property bool lit: !noLamp
    property bool hidden: noGyro
    property real intensity: lit ? 1 : 0
    property real presenceMix: hidden && quiet ? 0 : 1
    Behavior on intensity { NumberAnimation { duration: 850 } }
    Behavior on presenceMix { NumberAnimation { duration: 950 } }
    readonly property real angle: fieldTime * Math.PI / 12
    readonly property vector2d lampPosition: {
        const x=.535+.148*Math.cos(angle+.94)
        const y=.465+.085*Math.sin(angle*2-.38)+.028*Math.sin(angle)
        return Qt.vector2d(x+(.726-.226*shot-x)*showUI,
                           y+(.411-.025*shot-y)*showUI-.056*Math.sin(Math.PI*showUI))
    }
    Shortcut { sequence: "L"; onActivated: win.lit=!win.lit }
    Shortcut { sequence: "G"; onActivated: win.hidden=!win.hidden }
    property bool quiet: !startHome
    property bool muted: silent
    property bool frozen: systemStill
    property real fieldTime: 0
    property real visibilityMix: quiet ? 0 : 1
    // Gyro leads. The same timeline runs backwards on dismissal.
    readonly property real showUI: smooth(visibilityMix/.72)
    readonly property real panelReveal: smooth((visibilityMix-.21)/.38)
    function arriving(start, span) {
        return systemStill ? 0 : 1-smooth((visibilityMix-start)/span)
    }
    readonly property real cycle: fieldTime % 24
    readonly property real flowering: (pulseAt(8) + .78*pulseAt(19))*(1-.72*shot)
    function pulseAt(t) {
        return smooth((cycle-t+2.5)/2.5) * (1-smooth((cycle-t)/3.6))
    }
    function sceneTick(dt) {
        if (!frozen) fieldTime += dt
        if (tour) {
            quiet = cycle < 4.75 || cycle >= 20.45
            if (cycle >= 11.4 && cycle < 16.45) enter()
            else if (engaged) leave()
        }
        visibilityMix = systemStill ? (quiet?0:1) :
            Math.min(1,Math.max(0,visibilityMix+(quiet?-1:1)*dt/2.78))
    }
    function toggleHome() {
        if (engaged) leave()
        quiet = !quiet
    }
    Shortcut { sequence: "H"; onActivated: win.toggleHome() }
    Shortcut { sequence: "M"; onActivated: win.muted = !win.muted }
    Shortcut { sequence: "R"; onActivated: win.frozen = !win.frozen }
