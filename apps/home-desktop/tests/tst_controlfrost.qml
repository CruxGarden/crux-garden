import QtQuick
import QtTest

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
        const saved = surface.color
        surface.keyboard = true
        verify(waitForRendering(surface))
        const frame = grabImage(surface)
        const x = surface.width / 2
        const y = surface.height / 2
        // Sample the rendered edge, including any antialiasing.
        for (const [px, py] of [[0, y], [surface.width - 1, y], [x, 0], [x, surface.height - 1]]) {
            const edge = frame.pixel(px, py)
            verify(contrast(edge, surface.color) >= 3)
            verify(contrast(edge, saved) >= 3)
        }
        // The label area stays clear, including the former underline position.
        compare(frame.pixel(x, surface.height-6), surface.color)
        surface.keyboard = false
        verify(waitForRendering(surface))
        compare(grabImage(surface).pixel(x, 0), saved)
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

        compare(surface.border.width, surface.keyboard ? surface.mood.focusStroke : 0)
        compare(surface.color.a, 1)
        const ratio = contrast(surface.ink, surface.color)
        verify(ratio >= 4.5, "Control text contrast " + ratio)
    }
}
