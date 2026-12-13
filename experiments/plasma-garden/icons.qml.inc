        // Rasterize the same paths at high resolution for the GL capture path.
        Image {
            anchors.fill: parent
            sourceSize: Qt.size(96,96)
            mipmap: true
            source: "data:image/svg+xml;charset=utf-8,"+encodeURIComponent(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="96" height="96"><path fill="'+
                (symbol.solid ? symbol.inkColor : "none")+'" stroke="'+symbol.inkColor+
                '" stroke-width="'+symbol.weight+'" stroke-linecap="round" stroke-linejoin="round" d="'+symbol.pathData+'"/></svg>')
        }
