import QtQuick

// Paint only a local matrix. The white quiet zone belongs to the QR symbol.
Canvas {
    required property var modules
    required property real maxSize
    readonly property int side:modules.length+8
    readonly property int scaleFactor:Math.max(1,Math.floor(maxSize/side))
    width:side*scaleFactor; height:width
    anchors.horizontalCenter:parent.horizontalCenter
    onModulesChanged:requestPaint()
    onAvailableChanged:if (available) requestPaint()
    onPaint:{
        const ctx=getContext("2d")
        ctx.clearRect(0,0,width,height)
        if (!modules.length) return
        // Preserve full scanner contrast and a four-module quiet zone.
        ctx.fillStyle="white"
        ctx.fillRect(0,0,width,height)
        ctx.fillStyle="black"
        const size=scaleFactor
        for (let y=0;y<modules.length;y++)
            for (let x=0;x<modules.length;x++)
                if (modules[y][x]==="1") ctx.fillRect((x+4)*size,(y+4)*size,size,size)
    }
}
