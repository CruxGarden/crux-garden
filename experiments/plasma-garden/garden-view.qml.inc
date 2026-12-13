    // Use the same scaled stage as the settings icon and the rest of Home.
    Loader {
        id: deviceOverlay
        anchors.fill: parent
        z: 100
        Component.onCompleted: {
            if (television) setSource("OsPanel.qml", { home: win })
        }
    }
    Garden {
        id: understory
        anchors.fill: parent
        clockTime: win.cycle
        weather: win.weather
        bloom: win.flowering
        travel: win.shot
        lamp: Qt.vector4d(win.lampPosition.x,win.lampPosition.y,
                          win.intensity*win.presenceMix*(.83+.12*Math.sin(3*win.angle)+.33*win.flowering+.32*win.level),
                          win.showUI)
        resolution: Qt.vector2d(gardenBuffer.textureSize.width, gardenBuffer.textureSize.height)
    }
    ShaderEffectSource {
        id: gardenBuffer
        sourceItem: understory
        hideSource: true
        visible: false
        smooth: true
        live: true
        readonly property int pixels: Math.round(Math.min(maxGardenWidth, width * Screen.devicePixelRatio * parent.scale))
        textureSize: Qt.size(pixels, Math.round(pixels*9/16))
        anchors.fill: parent
    }
