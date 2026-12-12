import QtQuick
import QtQuick.Shapes
import Crux.Plasma 1.0
import "Palettes.js" as Palette

Window {
    id: win
    width: 960
    height: 600
    visible: true
    title: "Crux Garden Home"
    readonly property var tokens: catalog.mood
    readonly property var sw: Palette.swatches[1]
    readonly property color ink: sw[10]
    readonly property color mint: sw[5]
    readonly property color fieldTint: sw[1]
    readonly property color pane: sw[4]
    readonly property color soft: Qt.alpha(ink,.78)
    readonly property color glazed: Qt.alpha(mint,.13)
    readonly property color rule: Qt.alpha(ink,.22)
    readonly property color clear: Qt.alpha(ink,0)
    readonly property bool rendering: board.supported
    readonly property string issue: board.renderError
    property real elapsed: 0
    property bool muted: true
    color: fieldTint
    function tick(dt) {
        elapsed += dt
        soul.sync(elapsed)
        board.snapshot(dt)
    }
    Presence { id: soul; mood: win.tokens; manual: true }
    Orb {
        id: vista
        driver: soul
        emblem: Qt.vector2d(1,0)
        ground: win.fieldTint
        compact: false
        anchors.fill: parent
    }
    component Label: Text {
        color: win.ink
        font.family: outfitFamily
        font.pixelSize: 15
        renderType: Text.NativeRendering
    }
    component Icon: Item {
        id: symbol
        required property string pathData
        property color inkColor: win.ink
        property bool solid: false
        property real weight: 1.65
        width: 22
        height: width
        Shape {
            width: 24; height: 24
            scale: symbol.width/24
            transformOrigin: Item.TopLeft
            preferredRendererType: Shape.CurveRenderer
            ShapePath {
                fillColor: symbol.solid ? symbol.inkColor : win.clear
                strokeColor: symbol.inkColor
                strokeWidth: symbol.weight
                capStyle: ShapePath.RoundCap
                joinStyle: ShapePath.RoundJoin
                PathSvg { path: symbol.pathData }
            }
        }
    }
    component Silver: ShaderEffect {
        required property real corner
        required property point origin
        property real gauge: 3.25
        property vector4d region: Qt.vector4d(origin.x, origin.y, width, height)
        property vector4d camera: Qt.vector4d(win.width,win.height,vista.scene,win.elapsed)
        property variant panorama: vista.panorama
        property color pearl: win.mint
        property color dark: win.fieldTint
        anchors.fill: parent
        fragmentShader: "qrc:/silver.frag.qsb"
    }
    component Pane: Plasma {
        id: panel
        Silver {
            z: -1
            corner: panel.radius
            origin: Qt.point(panel.x,panel.y)
            gauge: panel.height>70 ? 4.15 : 3.65
        }
        radius: 26
        fuse: false
        lean: 0
        formIn: false
    }
    PlasmaProvider {
        id: board
        anchors.fill: parent
        sourceItem: vista
        fieldZ: -1
        theme: "dark"
        paused: true
        quality: 2
        formIn: false
        tint: win.fieldTint
        tintOpacity: .63
        frost: .31
        elevation: .21
        wash: 0
        grain: .14
        glow: .02
        flow: 0
        shimmerSpeed: 0
        pointerPull: false
        pointerDrop: false
        refraction: 1.63
        dispersion: .32
        pearlTint: win.mint
        pearlescence: .06
        rimColor: "pearl"
        rim: 0
        rimWidth: 1.1
        highlight: .06
        edgeLine: 0
        Item {
        anchors.fill: parent
        visible: !unframed
        Row {
            x: 40; y: 30; spacing: 10
            Image {source: scenePath+"mark.png"; width: 40; height: 40; mipmap: true }
            Label {
                text: "Crux Garden"; font.family: wordmarkFamily
                font.pixelSize: 28; anchors.verticalCenter: parent.verticalCenter
            }
        }
        Pane {
            x: 420; y: 486; width: 318; height: 54; radius: 27
            Row {
                anchors.centerIn: parent
                Repeater {
                    model: ["Home","Library","Media","Apps"]
                    delegate: Rectangle {
                        required property int index
                        required property string modelData
                        width: 76; height: 39; radius: 19.5
                        color: index===0 ? win.glazed : win.clear
                        Silver { visible: parent.index===0; origin: Qt.point(427,493.5); corner: 19.5; gauge: 1.15 }
                        Label { text: parent.modelData; anchors.centerIn: parent; color: parent.index===0 ? win.mint : win.ink; font.pixelSize: 14 }
                    }
                }
            }
        }
        Row {
            anchors.right: parent.right
            anchors.rightMargin: 43
            y: 39
            spacing: 19
            Label { text: "8:42 AM"; color: win.pane; font.pixelSize: 15; anchors.verticalCenter: parent.verticalCenter }
            Icon {inkColor: win.pane; pathData: "M3 5 H13 M18 5 H21 M3 12 H6 M11 12 H21 M3 19 H12 M17 19 H21 M18 5 A2.5 2.5 0 1 1 13 5 A2.5 2.5 0 1 1 18 5 M11 12 A2.5 2.5 0 1 1 6 12 A2.5 2.5 0 1 1 11 12 M17 19 A2.5 2.5 0 1 1 12 19 A2.5 2.5 0 1 1 17 19"}
        }
        Label {
            x: 44; y: 158
            text: "SATURDAY, DECEMBER 12"
            font.pixelSize: 12; font.letterSpacing: 2.35; color: win.mint
        }
        Label {
            x: 41; y: 183
            text: "Good morning,\nDaniel"
            font.family: wordmarkFamily; font.pixelSize: 47
            lineHeightMode: Text.FixedHeight; lineHeight: 49
        }
        Pane {
            x: 41; y: 310; width: 326; height: 54; radius: 27
            Icon {
                x: 21; anchors.verticalCenter: parent.verticalCenter
                pathData: "M17.4 10.4 A7.2 7.2 0 1 1 3 10.4 A7.2 7.2 0 1 1 17.4 10.4 M15.8 15.8 L21 21"
            }
            Label { x: 57; anchors.verticalCenter: parent.verticalCenter; text: "Ask Gyro or search"; color: win.soft; font.pixelSize: 16 }
            Rectangle { x: 278; anchors.verticalCenter: parent.verticalCenter; width: 40; height: 40; radius: 20; color: win.glazed
                Silver { origin: Qt.point(319,317); corner: 20; gauge: 1.35 }
                Icon { anchors.centerIn: parent; inkColor: win.mint; pathData: "M9 6 A3 3 0 0 1 15 6 V12 A3 3 0 0 1 9 12 Z M5.5 11.5 A6.5 6.5 0 0 0 18.5 11.5 M12 18 V21" }
            }
        }
        Pane {
            x: 33; y: 469; width: 366; height: 88; radius: 25
            Rectangle {
                x: 15; y: 15; width: 58; height: 58; radius: 10; color: win.pane
                Image {
                    anchors.fill: parent
                    source: scenePath+"lakeside_sunrise.jpg"
                    layer.enabled: true
                    layer.effect: ShaderEffect { fragmentShader: "qrc:/sleeve.frag.qsb" }
                    sourceSize.width: 1350
                    fillMode: Image.PreserveAspectCrop
                    sourceClipRect: Qt.rect(743,280,118,118)
                    mipmap: true
                }
            }
            Label { x: 89; y: 16; text: "Morning Light"; font.pixelSize: 16 }
            Label { x: 89; y: 38; text: "Mira Vale"; color: win.soft; font.pixelSize: 13 }
            Rectangle {
                x: 89; y: 65; width: 138; height: 3; radius: 2; color: win.rule
                Rectangle { width: parent.width*(.34+win.elapsed/250); height: parent.height; color: win.mint; radius: 2 }
            }
            Icon { x: 244; y:35; width: 17; solid: true; pathData: "M5 5 V19 M19 5 L8 12 L19 19 Z" }
            Icon { x: 280; y:31; width: 24; solid: true; pathData: "M6 5 H9 V19 H6 Z M15 5 H18 V19 H15 Z" }
            Icon { x: 322; y:35; width: 17; solid: true; pathData: "M19 5 V19 M5 5 L16 12 L5 19 Z" }
        }
        Pane {
            width: 166; height: 54; radius: 27; x: 759; y: 486
            Icon {x: 16; y: 17; width: 20; inkColor: win.mint; pathData: "M2 19 L9 7 L16 19 Z M13 14 L16 10 L22 19 H16 M19 5 A2 2 0 1 1 15 5 A2 2 0 1 1 19 5"}
            Label { x: 43; anchors.verticalCenter: parent.verticalCenter; text: "Sky Garden"; font.pixelSize: 14 }
            Icon { x: 134; y: 18; width: 18; pathData: "M9 6 L15 12 L9 18" }
        }
    }
    }
}
