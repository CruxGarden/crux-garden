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
    property vector4d viewport: Qt.vector4d((compact ? -1 : 1) * width, height, t, (compact ? .394 : .351) * m.zoom * m.size * (1. + .009 * breathing + .026 * m.level + .12 * pulse))
    property vector4d pose: Qt.vector4d(driver.phases.x, driver.phases.y, driver.phases.z, turn)
    property vector4d gaze: Qt.vector4d(m.yaw, m.pitch, m.incline, 0)
    // Each tube occupies a spherical shell around the same center. Positive
    // separation expands both gaps, independent of phase and viewing angle.
    readonly property real separation: Math.max(0, .018 * m.turn + .022 * m.level)
    property vector4d ringGeometry: Qt.vector4d(.836 - separation, .939, 1.042 + separation, finish.w === 3 ? .048 : (finish.w === 2 ? .023 : .040))
    property vector4d optics: Qt.vector4d(m.glow, m.spread, m.flow, m.cycle)
    property vector4d heart: Qt.vector4d(pulse, m.level, Number(theme.filmGrain), m.split)
    property vector4d finish: Qt.vector4d(Number(theme.personaRingInnerShade), Number(theme.personaRingMiddleShade), Number(theme.personaRingOuterShade), ["glow", "metal", "flat", "cartoon"].indexOf(theme.personaRenderStyle))
    property color tint: Qt.rgba(m.r, m.g, m.b, 1)
    property color ground: theme.bg
    property real nacre: Number(theme.personaPearlescence)
    property real plasma: Number(theme.personaPlasma)
    property color ink: theme.personaOutlineColor
    fragmentShader: "qrc:/gyro.frag.qsb"
}
