import QtQuick

ShaderEffect {
    id: orb
    required property Presence driver
    property bool compact: Math.min(width, height) < 160
    readonly property var m: driver.motion
    readonly property var theme: driver.mood
    readonly property real t: driver.elapsed
    readonly property real breathing: Math.sin(t * Math.PI / 4) + .26 * Math.sin(t * Math.PI / 8)
    readonly property real pulse: m.pulse * (.59 * breathing + .35 * m.talk * Math.sin(t * 4.7) + .47 * m.trouble * Math.pow(Math.max(0, Math.sin(t * 3.9)), 4))
    readonly property real turn: m.roll
    property vector4d viewport: Qt.vector4d((compact ? -1 : 1) * width, height, t, (compact ? .394 : .351) * m.zoom * m.size)
    property vector4d pose: Qt.vector4d(driver.phases.x, driver.phases.y, driver.phases.z, turn)
    property vector4d gaze: Qt.vector4d(m.yaw, m.pitch, m.incline, 0)
    // Speech and breathing animate the nucleus without rescaling the rings.
    property vector4d ringGeometry: Qt.vector4d(.836, .939, 1.042, finish.w === 3 ? .048 : (finish.w === 2 ? .023 : .040))
    property vector4d optics: Qt.vector4d(m.glow, m.spread, m.flow, m.cycle)
    property vector4d heart: Qt.vector4d(pulse, m.level, Number(theme.filmGrain), m.split)
    property vector4d finish: Qt.vector4d(Number(theme.personaRingInnerShade), Number(theme.personaRingMiddleShade), Number(theme.personaRingOuterShade), ["glow", "metal", "flat", "cartoon"].indexOf(theme.personaRenderStyle))
    property color tint: Qt.rgba(m.r, m.g, m.b, 1)
    readonly property var field: theme.plasmaField.trim().split(/\s+/)
    property color ground: field[0]
    property color canopy: field[1]
    property color sprout: field[2]
    property color glassTint: theme.plasmaTint.startsWith("#") ? theme.plasmaTint : theme.panel
    property color accent: theme.accent
    property color highlight: theme.text
    property vector4d glass: Qt.vector4d(Number(theme.plasmaRim), Number(theme.plasmaRimWidth), Number(theme.plasmaOpacity), Number(theme.plasmaEdgeLine))
    property real nacre: Number(theme.personaPearlescence)
    property real plasma: Number(theme.personaPlasma)
    property color ink: theme.personaOutlineColor
    fragmentShader: "qrc:/gyro.frag.qsb"
}
