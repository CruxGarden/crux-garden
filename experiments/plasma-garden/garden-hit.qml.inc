MouseArea {
        anchors.fill: parent
        enabled: !win.engaged
        onClicked: win.toggleHome()
    }
    MouseArea {
        x: player.x; y:player.y; width:player.width; height:player.height
        enabled: !win.engaged && !win.quiet
        cursorShape: Qt.PointingHandCursor
        onClicked: win.muted=!win.muted
        Accessible.role: Accessible.Button
        Accessible.name: win.muted ? "Unmute garden" : "Mute garden"
    }
