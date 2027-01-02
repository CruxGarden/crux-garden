import QtQuick
import QtTest
import "Palettes.js" as Palette

// Run beside the generated scene's ControlFrost.qml and Palettes.js.
TestCase {
    name: "ControlFrost"
    width: 200
    height: 52
    visible: true
    when: windowShown

    ControlFrost {
        id: surface
        anchors.fill: parent
        bright: false
    }

    function luminance(c) {
        function linear(v) {
            return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b)
    }

    function contrast(a, b) {
        const x = luminance(a)
        const y = luminance(b)
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
    }

    function test_interruptedLight() {
        const a=Palette.solar(22), b=Palette.solar(0), c=Palette.solar(5.75)
        const visible=Palette.blendSun(a,b,.4)
        const next=Palette.blendSun(visible,c,.5)
        compare(Palette.blendSun(visible,c,0),visible)
        compare(Palette.blendSun(visible,c,1),c)
        fuzzyCompare(next.midnight,.2,.0001)
        fuzzyCompare(next.blue,.5,.0001)
        fuzzyCompare(next.weights.reduce((n,w)=>n+w,0),1,.0001)
        const surface=s=>Palette.surfaces(s,.3,0,0).panel
        const air=s=>Palette.forest(s,0,0,0,[100,100,100,100,100])[0]
        fuzzyCompare(surface(next).r,(surface(visible).r+surface(c).r)/2,.0001)
        fuzzyCompare(air(next),(air(visible)+air(c))/2,.0001)
    }

    function test_civilClock() {
        const dawn = Palette.solar(5.75)
        const dusk = Palette.solar(19.25)
        compare(dawn.level, dusk.level)
        verify(dawn.bearing < 0 && dusk.bearing > 0)
        compare(Palette.lightHours.slice(1), [5.75, 12.5, 19.25, 20.5, 22, 0])
        compare(Palette.solar(0), Palette.solar(24))
        compare(Palette.solar(-1), Palette.solar(23))
        compare(Palette.solar(12.5).level, 1)
        compare(Palette.solar(0).midnight, 1)
        const midnight = Palette.surfaces(Palette.solar(0), 0, 0, 0)
        const night = Palette.surfaces(Palette.solar(22), 0, 0, 0)
        verify(luminance(midnight.panel) < luminance(night.panel))
        const evening = Palette.surfaces(Palette.solar(20.5), 0, 0, 0)
        verify(evening.panel.g > evening.panel.b)
        verify(night.panel.b > night.panel.g)
        compare(midnight.panel.r, midnight.panel.g)
        compare(midnight.panel.g, midnight.panel.b)
        for (const entry of Palette.solarPath) {
            const before = Palette.solar(entry[0] - .0001)
            const after = Palette.solar(entry[0] + .0001)
            fuzzyCompare(before.level, after.level, .00001)
            fuzzyCompare(before.midnight, after.midnight, .00001)
            const a = Palette.surfaces(before, 0, 0, 0)
            const b = Palette.surfaces(after, 0, 0, 0)
            compare(a.panel, b.panel)
            compare(a.nightSelectedInk, b.nightSelectedInk)
        }
    }

    function test_forestMix() {
        const full=[100,100,100,100,100]
        const day=Palette.solar(12.5)
        const clear=Palette.forest(day,0,0,0,full)
        const rain=Palette.forest(day,1,0,0,full)
        const storm=Palette.forest(day,0,1,0,full)
        compare(clear[3],0)
        verify(rain[3]>0 && storm[0]>clear[0])
        verify(rain[1]<clear[1] && rain[2]<clear[2])
        compare(rain[4],0)
        const night=Palette.forest(Palette.solar(0),0,0,0,full)
        compare(night[4],0)
        verify(night[0]<clear[0])
        const off=Palette.forest(day,0,1,0,[0,0,0,0,0])
        compare(off,[0,0,0,0,0,0])
        for (let minute=0;minute<1440;minute++) {
            const sun=Palette.solar(minute/60)
            const mix=Palette.forest(sun,0,1,0,full)
            verify(mix.every(v=>v>=0 && v<=1))
        }
    }

    function test_windResponse() {
        const wind = Palette.atmosphere.wind
        verify(0 < wind.snow && wind.snow < wind.rain && wind.rain < wind.storm)
        const gust = Palette.windSample(9)
        // The pulse reaches the left edge earlier, and petals move before stems.
        verify(gust.x > Palette.windSample(9 - wind.crossing).x)
        verify(gust.x > gust.y && gust.y > gust.z && gust.z > gust.w)
        const easing = Palette.windSample(14)
        verify(easing.x < easing.y && easing.y < easing.z && easing.z < easing.w)
        compare(Palette.windSample(-wind.crossing), Palette.windSample(24 - wind.crossing))
        compare(Palette.windSample(24), Palette.windSample(0))
        let previous = Palette.windSample(0)
        for (let frame = 1; frame <= 1440; ++frame) {
            const current = Palette.windSample(frame / 60)
            verify(current.minus(previous).length() < .025)
            previous = current
        }
    }

    function test_weatherContrast() {
        const cases = [[0,0,0], [1,0,0], [0,1,0], [0,0,1], [.5,.5,0], [0,.5,.5]]
        for (let i = 0; i < 288; ++i) {
            const sun = Palette.solar(i / 12)
            for (const [rain, storm, snow] of cases) {
                const m = Palette.surfaces(sun, rain, storm, snow)
                for (const fill of [m.panel, m.inset, m.nightSelection, m.controlNightRest,
                                     m.controlNightHover, m.controlNightFocus]) {
                    const ratio = contrast(m.nightSelectedInk, fill)
                    verify(ratio >= 4.5, "Text at " + i/12 + "h on " + fill + " ratio " + ratio)
                    verify(contrast(m.nightAccent, fill) >= 3, "Focus on " + fill)
                }
                verify(contrast(m.nightAccent, m.panel) >= 4.5)
                verify(contrast(m.controlActiveInk, m.controlActive) >= 4.5)
                for (const other of [m.panel, m.controlNightRest, m.nightSelection, m.controlNightHover])
                    verify(contrast(m.controlActive, other) >= 3,
                           "Focus fill at " + i/12 + "h on " + other + " ratio " + contrast(m.controlActive, other))
            }
        }
    }

    function test_focusCue_data() {
        return [{tag: "night", bright: false}, {tag: "day", bright: true}]
    }

    function test_focusCue(data) {
        surface.bright = data.bright
        surface.chosen = true
        surface.hovered = false
        surface.pressed = false
        surface.keyboard = false
        waitForRendering(surface)
        const saved = Qt.color(surface.color.toString())
        surface.keyboard = true
        verify(waitForRendering(surface))
        const frame = grabImage(surface)
        const x = surface.width / 2
        const y = surface.height / 2
        // The whole pill lights up. No separate outline or underline.
        const hover = Qt.color(data.bright ? surface.mood.controlDayHover : surface.mood.controlNightHover)
        verify(luminance(surface.color) > luminance(hover))
        verify(luminance(surface.color) > luminance(saved))
        compare(surface.border.width, 0)
        for (const [px, py] of [[0, y], [surface.width - 1, y], [x, 0], [x, surface.height - 1]]) {
            const edge = frame.pixel(px, py)
            // Allow only a few channel levels for antialiasing at the curve.
            for (const channel of ["r", "g", "b"])
                fuzzyCompare(edge[channel], frame.pixel(x, y)[channel], 4 / 255)
        }
        // The label area stays clear, including the former underline position.
        compare(frame.pixel(x, surface.height-6), surface.color)
        surface.keyboard = false
        verify(waitForRendering(surface))
        compare(grabImage(surface).pixel(x, y), saved)
    }

    function test_readableFill_data() {
        const rows = []
        for (const bright of [false, true]) {
            for (const state of ["resting", "chosen", "hovered", "chosenHover", "pressed", "keyboard"])
                rows.push({tag: (bright ? "day-" : "night-") + state, bright, state})
        }
        return rows
    }

    function test_readableFill(data) {
        surface.bright = data.bright
        surface.resting = data.state === "resting"
        surface.chosen = data.state === "chosen" || data.state === "chosenHover"
        surface.hovered = data.state === "hovered" || data.state === "chosenHover"
        surface.pressed = data.state === "pressed"
        surface.keyboard = data.state === "keyboard"

        compare(surface.border.width, 0)
        compare(surface.color.a, 1)
        const ratio = contrast(surface.ink, surface.color)
        verify(ratio >= 4.5, "Control text contrast " + ratio)
    }
}
