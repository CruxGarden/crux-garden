import QtQuick
import "Palettes.js" as Palettes

Window {
    id: win
    visible: true
    width: wide ? 900 : 540
    height: wide ? 300 : 540
    color: "#050e0d"
    readonly property var sw: Palettes.swatches[1]
    property real seconds: 0
    function seek(t) {
        seconds = t % 24
        soul.sync(seconds*4/3)
    }
    Presence { id: soul; mood: catalog.mood; manual: true }
    Item {
        id: frame
        objectName: "plate"
        width: wide ? 2160 : 1080
        height: wide ? 720 : 1080
        transformOrigin: Item.TopLeft
        scale: win.width / width
        readonly property real diameter: symbolOnly ? height*.76 : wide ? height*.608 : height*.462
        readonly property real gap: height*.099
        readonly property real cx: wide ? (width-gap-nameplate.width)/2 : width*.5
        readonly property real cy: height*(symbolOnly || wide ? .5 : .404)
        Garden {
            id: understory
            width: 1280; height: 720
            clockTime: win.seconds
            weather: Qt.vector4d(0,0,0,0)
            bloom: .13*(1-Math.cos(win.seconds*Math.PI/6))
            travel: 0
            lamp: Qt.vector4d(.726,.411,.83+.12*Math.sin(Math.PI*win.seconds/4),1)
            resolution: Qt.vector2d(width,height)
        }
        ShaderEffectSource {
            id: buffer
            sourceItem: understory
            hideSource: true
            visible: false
            smooth: true
            live: true
            textureSize: Qt.size(1280,720)
        }
        Orb {
            id: gyro
            anchors.fill: parent
            compact: false
            driver: soul
            emblem: Qt.vector2d(1,0)
            center: Qt.vector2d(frame.cx/frame.width,frame.cy/frame.height)
            iconScale: frame.diameter/(frame.height*.351*2*1.079*m.size*m.zoom)
            ground: win.sw[1]
            canopy: win.sw[2]
            sprout: win.sw[3]
            glassTint: win.sw[4]
            tint: win.sw[5]
            accent: win.sw[5]
            highlight: win.sw[6]
            lowerLip: win.sw[7]
            middleLip: win.sw[8]
            upperLip: win.sw[9]
            paletteStyle: 1.25
            plasmaReturn: .21
            heart: Qt.vector4d(pulse,0,0,0)
            property variant panorama: buffer
            property real showUI: 1
            property real focusTravel: 0
            property real presenceMix: clearPlate ? 2 : 1
        }
        Text {
            id: nameplate
            visible: !symbolOnly
            text: "Crux Garden"
            color: win.sw[10]
            font.family: wordmarkFamily
            font.pixelSize: wide ? 214 : 131
            font.letterSpacing: (wide ? 214 : 131)*.014
            font.weight: 500
            renderType: Text.CurveRendering
            x: wide ? frame.cx+frame.diameter/2+frame.gap : (frame.width-width)/2
            y: frame.height*(wide ? .5 : .777)-baselineOffset+cap.capitalHeight/2
            FontMetrics {id: cap; font: nameplate.font}
        }
    }
}
