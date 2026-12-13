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
    Shortcut { enabled: !win.menuOpen; sequence: "L"; onActivated: win.lit=!win.lit }
    Shortcut { enabled: !win.menuOpen; sequence: "G"; onActivated: win.hidden=!win.hidden }
    // Only automatic idle consumes the wake gesture. A deliberate H or
    // background click still leaves the manual ambient controls available.
    property bool exploring: false
    property real inactive: 0
    property bool returning: false
    function activity() {
        inactive = 0
        if (!exploring) return
        exploring = false
        returning = true
        quiet = false
    }
    function idleTick(dt) {
        if (idleTour && cycle >= 19.5) {
            activity()
        } else if (menuOpen || engaged || advance > 0 || quiet || visibilityMix < 1 ||
                   frozen || systemStill || !visible) {
            inactive = 0
        } else {
            inactive += dt
            if (inactive >= idleSeconds) {
                exploring = true
                quiet = true
            }
        }
    }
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
    // Real use follows local civil time. A 24 s lighting study is opt-in.
    readonly property real localHour: now.getHours()+now.getMinutes()/60+now.getSeconds()/3600
    readonly property real sunHour: weatherTour ? cycle : localHour
    readonly property real daylight: smooth((sunHour-3)/5)*(1-smooth((sunHour-17)/5))
    property real nextShower: 150
    onFrozenChanged: {
        if (frozen && fieldTime>=nextShower) nextShower=fieldTime+280
    }
    readonly property real weatherTime: noWeather || frozen ? 24 : weatherTour ? cycle :
        (fieldTime < nextShower ? 24 : Math.min(24,fieldTime-nextShower))
    readonly property bool weatherActive: weatherTime < 24
    readonly property var conditions: weatherActive ? weatherProfile[Math.floor(weatherTime*30)] : [0,0,0]
    readonly property vector4d weather: Qt.vector4d(daylight,conditions[0],conditions[1],conditions[2]*(1-shot))
    Shortcut {
        sequence: "W"
        enabled: !win.menuOpen && !weatherTour && !noWeather && !frozen && !weatherActive
        onActivated: win.nextShower=win.fieldTime
    }
    function sceneTick(dt) {
        if (!frozen) fieldTime += dt
        if (fieldTime >= nextShower+24) nextShower=fieldTime+280+260*Math.random()
        if (idleSeconds > 0 && !tour && !weatherTour) idleTick(dt)
        if (weatherTour && !startHome && !noGyro) {
            quiet = cycle<8.25 || cycle>=19.75
        } else if (tour) {
            quiet = cycle < 4.75 || cycle >= 20.45
            if (cycle >= 11.4 && cycle < 16.45) enter()
            else if (engaged) leave()
        }
        const duration = exploring ? 3.6 : returning ? 1.45 : 2.78
        visibilityMix = systemStill ? (quiet?0:1) :
            Math.min(1,Math.max(0,visibilityMix+(quiet?-1:1)*dt/duration))
        if (visibilityMix >= 1) returning = false
    }
    function toggleHome() {
        returning = false
        if (engaged) leave()
        quiet = !quiet
    }
    Shortcut { enabled: !win.menuOpen; sequence: "H"; onActivated: win.toggleHome() }
    Shortcut { enabled: !win.menuOpen; sequence: "M"; onActivated: win.muted = !win.muted }
    Shortcut { enabled: !win.menuOpen; sequence: "R"; onActivated: win.frozen = !win.frozen }

    readonly property bool menuOpen: deviceOverlay.item !== null && deviceOverlay.item.opened
    function activateHome() {
        if (menuOpen) deviceOverlay.item.select(deviceOverlay.item.choice)
        else if (engaged) leave()
        else enter()
    }
    function backHome() {
        if (menuOpen) deviceOverlay.item.cancel()
        else if (engaged) leave()
        else toggleHome()
    }
    function quitOrMenu() {
        if (television) deviceOverlay.item.openMenu()
        else Qt.quit()
    }
