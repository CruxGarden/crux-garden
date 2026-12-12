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
    Timer { interval: 1700; running: true; onTriggered: console.log("Live window",win.width,win.height,Screen.devicePixelRatio,vista.width,vista.height,Screen.width,Screen.height) }
    property bool muted: true
    color: fieldTint
    // Local visual prototype. All dialogue and voice activity are scripted.
    property bool engaged: false
    readonly property bool demoPath: controlled && !exerciseInteraction
    property real localTime: 0
    property real advance: 0
    property real departure: 0
    readonly property real shot: systemStill ? (advance>=.5?1:0) : smooth(advance)
    // Drive both ways from one progress value, even on an early exit.
    // Let panels physically cross the frame before hiding the native field.
    function travel(start,span) { return systemStill ? 0 : smooth((advance-start)/span) }
    readonly property real topTravel: travel(.033,.388)
    readonly property real clockTravel: travel(.012,.36)
    readonly property real dateTravel: travel(.042,.467)
    readonly property real greetingTravel: travel(.067,.478)
    readonly property real searchTravel: travel(.103,.483)
    readonly property real playerTravel: travel(.074,.442)
    readonly property real navTravel: travel(.042,.419)
    readonly property real placeTravel: travel(.014,.402)
    readonly property real homeLevel: systemStill ? 1-smooth(advance/.48) : 1-travel(.59,.06)
    readonly property real overlay: systemStill ? smooth((advance-.52)/.48) : smooth((advance-.61)/.29)
    readonly property real returnTravel: systemStill ? 1 : travel(.55,.38)
    readonly property real cueTravel: systemStill ? 1 : travel(.57,.39)
    readonly property real listen: (1-smooth((localTime-5.35)/.52)+smooth((localTime-13.35)/.6))*shot
    readonly property real reflectTime: smooth((localTime-5.35)/.52)*(1-smooth((localTime-6.95)/.46))*shot
    readonly property real speak: smooth((localTime-6.95)/.46)*(1-smooth((localTime-13.35)/.6))*shot
    readonly property real wake: !systemStill && engaged ? smooth(localTime/.19)*(1-smooth((localTime-.19)/.88)) : 0
    readonly property real level: systemStill?0:rhythm(localTime)*shot
    readonly property string stateText: localTime<5.6 || localTime>=13.67 ? "Listening" : localTime<7.2 ? "Thinking" : "Speaking"
    function smooth(p) {
        let x = Math.min(1,Math.max(0,p))
        return x*x*x*(10+x*(-15+6*x))
    }
    function phrase(a,b) {
        return smooth((localTime-a)/.36)*(1-smooth((localTime-b)/.34))
    }
    function rhythm(t) {
        const beats = [3.02,3.33,3.82,4.14,4.48,4.94,7.53,7.84,8.20,8.52,8.95,10.15,10.48,10.88,11.19,11.60,11.89,12.38,12.95]
        const stress = [.63,.38,.82,.36,.42,.78,.27,.73,.62,.32,1.,.42,.76,.92,.33,.74,.38,.72,.96]
        let amp=0
        for(let i=0;i<beats.length;++i) {
            let x=(t-beats[i])/(.085+.058*stress[i])
            if(Math.abs(x)<3)amp+=Math.exp(-x*x)*stress[i]
        }
        return amp
    }
    function enter() {
        if(engaged) return
        engaged=true
        localTime=0
    }
    function leave() {
        if(!engaged)return
        engaged=false
        departure=elapsed
    }
    function tick(dt) {
        elapsed += dt
        if(demoPath && elapsed>=1.8 && departure===0)enter()
        if(demoPath && elapsed>=17.1)leave()
        if(engaged)localTime+=dt
        advance=Math.min(1,Math.max(0,advance+(engaged?1:-1)*dt/(systemStill?.18:2.32)))
        if(!systemStill)soul.sync(elapsed)
        board.snapshot(dt)
    }
    readonly property real searchEdge: searchPanel.x+searchPanel.width
    readonly property real dockEdge: Math.min(navBar.y,player.y)
    FrameAnimation { running: !controlled && win.visible && !paced; onTriggered: win.tick(Math.min(frameTime,.05)) }
    Shortcut { sequence: "Space"; onActivated: win.engaged ? win.leave() : win.enter() }
    Shortcut { sequence: "Escape"; onActivated: win.leave() }
    Presence { id: soul; mood: win.tokens; manual: true }
    Orb {
        id: vista
        property vector4d framing: Qt.vector4d(win.shot,win.wake,win.reflectTime,win.speak)
        property vector4d voiceCue: Qt.vector4d(win.level,win.listen,systemStill?0:win.localTime,win.homeLevel)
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
            gauge: panel.height>70 ? 3.2 : 2.8
        }
        radius: 26
        fuse: false
        lean: 0
        formIn: false
    }
    PlasmaProvider {
        id: board
        opacity: win.homeLevel
        anchors.fill: parent
        sourceItem: vista
        ground: "clear"
        fieldZ: -1
        theme: "dark"
        paused: true
        stretch: 0
        quality: 2
        formIn: false
        tint: win.fieldTint
        tintOpacity: .47
        frost: .31
        elevation: .21
        wash: 0
        grain: 0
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
            opacity: 1-win.smooth((win.topTravel-.20)/.72)
            x: 40; y: 30-98*win.topTravel; spacing: 10
            Image {source: scenePath+"mark.png"; width: 40; height: 40; mipmap: true }
            Label {
                text: "Crux Garden"; font.family: wordmarkFamily
                font.pixelSize: 28; anchors.verticalCenter: parent.verticalCenter
            }
        }
        Pane {
            id: navBar
            x: 420; y: 486+157*win.navTravel; width: 318; height: 54; radius: 27
            Row {
                anchors.centerIn: parent
                Repeater {
                    model: ["Home","Library","Media","Apps"]
                    delegate: Rectangle {
                        required property int index
                        required property string modelData
                        width: 76; height: 39; radius: 19.5
                        color: index===0 ? win.glazed : win.clear
                        Silver { visible: parent.index===0; origin: Qt.point(navBar.x+7,navBar.y+7.5); corner: 19.5; gauge: 1.15 }
                        Label { text: parent.modelData; anchors.centerIn: parent; color: parent.index===0 ? win.mint : win.ink; font.pixelSize: 14 }
                    }
                }
            }
        }
        Row {
            anchors.right: parent.right
            anchors.rightMargin: 43
            opacity: 1-win.smooth((win.clockTravel-.21)/.65)
            y: 39-91*win.clockTravel
            spacing: 19
            Label { text: "8:42 PM"; color: win.ink; font.pixelSize: 15; anchors.verticalCenter: parent.verticalCenter }
            Icon {inkColor: win.ink; pathData: "M3 5 H13 M18 5 H21 M3 12 H6 M11 12 H21 M3 19 H12 M17 19 H21 M18 5 A2.5 2.5 0 1 1 13 5 A2.5 2.5 0 1 1 18 5 M11 12 A2.5 2.5 0 1 1 6 12 A2.5 2.5 0 1 1 11 12 M17 19 A2.5 2.5 0 1 1 12 19 A2.5 2.5 0 1 1 17 19"}
        }
        Label {
            opacity: 1-win.smooth((win.dateTravel-.025)/.61)
            x: 44-298*win.dateTravel; y: 158
            text: "SATURDAY, DECEMBER 12"
            font.pixelSize: 12; font.letterSpacing: 2.35; color: win.mint
        }
        Label {
            opacity: 1-win.smooth((win.greetingTravel-.03)/.66)
            x: 41-364*win.greetingTravel; y: 183
            text: "Good evening,\nDaniel"
            font.family: wordmarkFamily; font.pixelSize: 47
            lineHeightMode: Text.FixedHeight; lineHeight: 49
        }
        Pane {
            id: searchPanel
            x: 41-408*win.searchTravel; y: 310; width: 326; height: 54; radius: 27
            Icon {
                x: 21; anchors.verticalCenter: parent.verticalCenter
                pathData: "M17.4 10.4 A7.2 7.2 0 1 1 3 10.4 A7.2 7.2 0 1 1 17.4 10.4 M15.8 15.8 L21 21"
            }
            Label { x: 57; anchors.verticalCenter: parent.verticalCenter; text: "Ask Gyro or search"; color: win.soft; font.pixelSize: 16 }
            Rectangle {
                x: 298-width/2
                anchors.verticalCenter: parent.verticalCenter
                width: 40+24*win.wake; height: width; radius: width/2
                color: win.clear; border.color: win.mint; border.width: 1
                opacity: win.wake*.58
            }
            Rectangle { x: 278; anchors.verticalCenter: parent.verticalCenter; width: 40; height: 40; radius: 20; color: win.glazed
                Silver { origin: Qt.point(searchPanel.x+278,searchPanel.y+7); corner: 20; gauge: 1.35 }
                Icon { anchors.centerIn: parent; inkColor: win.mint; pathData: "M9 6 A3 3 0 0 1 15 6 V12 A3 3 0 0 1 9 12 Z M5.5 11.5 A6.5 6.5 0 0 0 18.5 11.5 M12 18 V21" }
            }
        }
        Pane {
            id: player
            x: 33; y: 469+172*win.playerTravel; width: 366; height: 88; radius: 25
            Rectangle {
                x: 15; y: 15; width: 58; height: 58; radius: 10; color: win.pane
                Image {
                    anchors.fill: parent
                    source: scenePath+"cover.jpg"
                    layer.enabled: true
                    layer.effect: ShaderEffect { fragmentShader: "qrc:/sleeve.frag.qsb" }
                    sourceSize.width: 1350
                    fillMode: Image.PreserveAspectCrop
                    sourceClipRect: Qt.rect(743,280,118,118)
                    mipmap: true
                }
            }
            Label { x: 89; y: 16; text: "Afterglow"; font.pixelSize: 16 }
            Label { x: 89; y: 38; text: "Mira Vale"; color: win.soft; font.pixelSize: 13 }
            Rectangle {
                x: 89; y: 65; width: 138; height: 3; radius: 2; color: win.rule
                Rectangle { width: parent.width*.34; height: parent.height; color: win.mint; radius: 2 }
            }
            Icon { x: 244; y:35; width: 17; solid: true; pathData: "M5 5 V19 M19 5 L8 12 L19 19 Z" }
            Icon { x: 280; y:31; width: 24; solid: true; pathData: "M7 4 L20 12 L7 20 Z" }
            Icon { x: 322; y:35; width: 17; solid: true; pathData: "M19 5 V19 M5 5 L16 12 L5 19 Z" }
        }
        Pane {
            width: 166; height: 54; radius: 27; x: 759; y: 486+157*win.placeTravel
            Icon {x: 16; y: 17; width: 20; inkColor: win.mint; pathData: "M10 3 Q11 12 19 13 Q11 14 10 22 Q9 14 1 13 Q9 12 10 3 Z M19 1 V7 M16 4 H22"}
            Label { x: 43; anchors.verticalCenter: parent.verticalCenter; text: "Deep Space"; font.pixelSize: 14 }
            Icon { x: 134; y: 18; width: 18; pathData: "M9 6 L15 12 L9 18" }
        }
    }
    }
    // One gesture enters from Home. The same path reverses at any point.
    MouseArea {
        enabled: !win.engaged
        x: 608; y: 150; width: 198; height: 198
        cursorShape: Qt.PointingHandCursor
        onClicked: win.enter()
        Accessible.role: Accessible.Button
        Accessible.name: "Talk to Gyro"
    }
    MouseArea {
        enabled: !win.engaged && win.homeLevel>.8
        x: searchPanel.x; y:310; width:326; height:54
        cursorShape: Qt.PointingHandCursor
        onClicked: win.enter()
    }
    Item {
        anchors.fill: parent
        visible: opacity>0
        opacity: win.overlay
        Item {
            x: 34-142*(1-win.returnTravel); y: 28; width: 92; height: 42
            Icon { x: 4; y: 11; width: 19; pathData: "M15 5 L8 12 L15 19" }
            Label { x: 30; y: 11; text: "Home"; font.pixelSize: 15 }
            MouseArea {
                anchors.fill: parent
                cursorShape: Qt.PointingHandCursor
                onClicked: win.leave()
                Accessible.role: Accessible.Button
                Accessible.name: "Return Home"
            }
        }
        Row {
            id: cue
            anchors.horizontalCenter: parent.horizontalCenter
            y: 426+193*(1-win.cueTravel); spacing: 12
            Row {
                spacing: 3; height: 24
                Repeater {
                    model: 7
                    Rectangle {
                        required property int index
                        anchors.verticalCenter: parent.verticalCenter
                        width: 2.3
                        radius: width/2
                        readonly property real env: Math.exp(-.12*(index-3)*(index-3))
                        readonly property real phraseLevel: win.rhythm(win.localTime-.045*Math.abs(index-3))
                        readonly property real wave: .5+.5*Math.cos(win.localTime*5-index*1.05)
                        height: systemStill ? 4+env*10 : 3+win.reflectTime*10*wave+(1-win.reflectTime)*env*(3+wave*3+phraseLevel*(11+6*wave))
                        color: win.mint
                    }
                }
            }
            Label { text: win.stateText; font.pixelSize: 15; color: win.mint; font.letterSpacing: 1; anchors.verticalCenter: parent.verticalCenter }
        }
        Repeater {
            model: [
                [2.82,5.48,"Gyro, what do you see?"],
                [7.25,9.41,"A thin line of blue."],
                [9.82,13.70,"It’s still morning somewhere down there."]
            ]
            Label {
                required property var modelData
                anchors.horizontalCenter: parent.horizontalCenter
                font.family: wordmarkFamily
                font.pixelSize: 34
                opacity: win.phrase(modelData[0],modelData[1])
                text: modelData[2]
                y: 463+193*(1-win.cueTravel)+(systemStill?0:11*(1-opacity))
            }
        }
    }
}
