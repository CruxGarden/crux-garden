import QtQuick

ShaderEffect {
    required property real clockTime
    required property real bloom
    required property real travel
    required property vector2d resolution
    required property vector4d lamp
    required property vector4d weather
    fragmentShader: "qrc:/garden.frag.qsb"
}
