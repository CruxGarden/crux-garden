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

    function test_focusCue() {
        surface.resting = true
        surface.chosen = true
        surface.keyboard = true
        waitForRendering(surface)
        const frame = grabImage(surface)
        const y = surface.height - surface.mood.focusInset - Math.ceil(surface.mood.focusHeight / 2)
        compare(frame.pixel(surface.width / 2, y), surface.ink)
        compare(frame.pixel(surface.width / 4, y), surface.color)
        surface.keyboard = false
        verify(waitForRendering(surface))
        compare(grabImage(surface).pixel(surface.width / 2, y), surface.color)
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
        const ink = luminance(surface.ink)
        const fill = luminance(surface.color)
        const ratio = (Math.max(ink, fill) + 0.05) / (Math.min(ink, fill) + 0.05)
        verify(ratio >= 4.5, "Control text contrast " + ratio)
    }
}
