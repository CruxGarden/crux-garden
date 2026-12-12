import QtQuick

ShaderEffect {
    id: orb
    required property Presence driver
    property bool compact: Math.min(width, height) < 160
    readonly property var m: driver.motion
    property var theme: driver.mood
    readonly property real t: driver.elapsed
    readonly property real breathing: Math.sin(t * Math.PI / 4) + .26 * Math.sin(t * Math.PI / 8)
    readonly property real pulse: m.pulse * (.59 * breathing + .35 * m.talk * Math.sin(t * 4.7) + .47 * m.trouble * Math.pow(Math.max(0, Math.sin(t * 3.9)), 4))
    readonly property var gesture: driver.gesture
    readonly property real free: 1 - m.gather
    // A vertical mount holds its line through gestures. The assembly
    // keeps its two hinge angles and wheel phase in either orientation.
    property bool linked: driver.linked
    readonly property bool upright: linked && theme.personaAxis !== "Horizontal pivot"
    readonly property real turn: linked && !upright ? Math.PI / 2 : 0
    // A gesture can bank the hoops without ever unwinding their azimuths.
    // The printed mark uses the same 45-degree diagonals as the animation.
    readonly property real bearingOffset: emblem.x > .5 ? 3 * Math.PI / 4 : 2.50579633
    property vector4d bearings: Qt.vector4d(driver.phases.x + bearingOffset, driver.phases.y - bearingOffset, driver.phases.z, (m.roll + gesture.pose.z) * free)
    readonly property var rig: linked ? driver.rig : null
    readonly property var prior: linked ? driver.previousRig : null
    property vector4d axle: rig ? Qt.vector4d(rig.axle.x, rig.axle.y, rig.axle.z, 1) : Qt.vector4d(0, 0, 0, 0)
    property vector3d cage: rig ? rig.cage : Qt.vector3d(0, 0, 0)
    property vector3d carrier: rig ? rig.outer : Qt.vector3d(0, 0, 0)
    property vector3d marker: rig ? rig.mark : Qt.vector3d(0, 0, 0)
    property vector3d oldAxle: prior ? prior.axle : Qt.vector3d(0, 0, 0)
    property vector3d oldCage: prior ? prior.cage : Qt.vector3d(0, 0, 0)
    property vector3d oldCarrier: prior ? prior.outer : Qt.vector3d(0, 0, 0)
    property vector4d expression: Qt.vector4d(gesture.light.x, gesture.light.y, gesture.light.z, gesture.pose.w * free)
    property vector4d activity: driver.activityVector
    property vector2d emblem: Qt.vector2d(0, 0)
    property vector2d center: Qt.vector2d(.5, .5)
    property real iconScale: 1
    property vector4d viewport: Qt.vector4d((compact ? -1 : 1) * width, height, t, (compact ? .394 : .351) * m.zoom * m.size * iconScale)
    property vector4d pose: Qt.vector4d(driver.phases.x, driver.phases.y, driver.phases.z, turn)
    readonly property real headMotion: driver.rotorUp ? 0 : free
    property vector4d gaze: Qt.vector4d(m.yaw * free + gesture.pose.x * headMotion, m.pitch * free + gesture.pose.y * headMotion, m.incline, driver.charge)
    // Speech and breathing animate the nucleus without rescaling the rings.
    readonly property real band: Math.min(.048, (finish.w === 3 ? .048 : (finish.w === 2 ? .023 : .040)) * Number(theme.personaThickness))
    readonly property real gap: Math.max(2 * band + .007, .103 * Number(theme.personaSpacing))
    // Contract the tubes around the pearl, never the camera. At icon scale
    // give the three strokes more space to remain distinct at 32 px.
    readonly property real outerRadius: 1.042
    readonly property real contraction: (compact ? .15 : .354) * m.compression
    readonly property real envelope: outerRadius - contraction
    readonly property real workGap: compact ? .185 : Math.max(.123, 2 * band + .007)
    readonly property real spacing: gap + (workGap - gap) * m.gather
    property vector4d ringGeometry: Qt.vector4d(envelope - 2 * spacing, envelope - spacing, outerRadius, band)
    property vector4d design: Qt.vector4d(catalog.studio.materials.indexOf(theme.personaMaterial), catalog.studio.nuclei.indexOf(theme.personaNucleus), catalog.studio.places.indexOf(theme.personaEnvironment), Number(theme.personaSignature))
    property vector4d form: Qt.vector4d(Number(theme.personaCoreScale), Number(theme.personaOrbitCount), Number(theme.personaRelief), driver.daylight)
    property vector4d trails: Qt.vector4d(driver.sweep.x, driver.sweep.y, driver.sweep.z, compact || driver.still ? 0 : Number(theme.personaTrail))
    // At icon sizes keep the pearl readable. Leave the progress display
    // clear as the two smaller rings gather around the center.
    readonly property real orbitDepth: compact || linked ? 0 : Number(theme.personaOrbitDepth) * free
    property vector4d setting: Qt.vector4d(Number(theme.personaDetail), catalog.studio.layers.indexOf(theme.personaAtmosphere), Number(theme.personaDensity), orbitDepth)
    property vector4d eventPhase: Qt.vector4d(driver.eclipse, driver.melt, driver.sleeping, driver.touch)
    property vector4d optics: Qt.vector4d(m.glow, m.spread, m.flow, m.cycle)
    property vector4d heart: Qt.vector4d(pulse + gesture.breath, m.level, Number(theme.filmGrain), m.split)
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
    property color lowerLip: accent
    property color middleLip: accent
    property color upperLip: accent
    property real paletteStyle: 0
    property real plasmaReturn: 0
    property real pixelsPerPoint: Screen.devicePixelRatio
    property real checkSilhouette: silhouetteOnly ? 1 : 0
    property variant panorama: Image {
        source: orb.emblem.x > .5 ? panoSource : ""
        visible: false
        sourceSize.width: 1586
        mipmap: true
        smooth: true
        asynchronous: false
        cache: true
    }
    property real quiet: quietMode ? 1.25 : unframed ? 1 : 0
    property real scene: panoIndex
    property real samples: supersample
    fragmentShader: emblem.x > .5 && String(panoSource).length ? "qrc:/photo.frag.qsb" : "qrc:/gyro.frag.qsb"
}
