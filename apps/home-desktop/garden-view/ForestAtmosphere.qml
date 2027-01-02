import QtQuick
import "Palettes.js" as Palette

// Grade the same live forest behind Atlas and Builder. Downsample before
// blurring so even a 4K display only filters a small image, never the UI.
ShaderEffect {
    id: grade
    required property variant panorama
    required property vector4d weatherLight
    required property real monochrome
    required property vector2d orbitAmount
    readonly property real orbitBrightness: Palette.daylight.orbitBrightness
    readonly property bool filtering: visible && (orbitAmount.x>0 || orbitAmount.y>0)
    property variant softened: filtering ? blur : panorama
    fragmentShader: "qrc:/atmosphere.frag.qsb"

    ShaderEffect {
        id: pass
        anchors.fill: parent
        visible: grade.filtering
        property variant panorama: grade.panorama
        readonly property real radius: Palette.daylight.orbitBlurWidth
        readonly property vector2d stride: Qt.vector2d(radius,radius*width/Math.max(1,height))
        fragmentShader: "qrc:/orbit-forest.frag.qsb"
    }
    ShaderEffectSource {
        id: blur
        visible: false
        sourceItem: grade.filtering ? pass : null
        hideSource: true
        smooth: true
        // One output pixel per eight texels of the default 1280-wide forest.
        textureSize: Qt.size(160,Math.max(1,Math.round(160*grade.height/Math.max(1,grade.width))))
    }
}
