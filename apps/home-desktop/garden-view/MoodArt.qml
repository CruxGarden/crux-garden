import QtQuick

Item {
    id: scene
    required property var art
    visible:!!art && !art.professional
    clip:true
    readonly property string style:art?.layout || ""
    Image {
        anchors.fill:parent; source:scene.art?.image || ""
        sourceSize.width:Math.min(2880,Math.ceil(Screen.width*Screen.devicePixelRatio))
        asynchronous:true; cache:false
        fillMode:Image.PreserveAspectCrop
        objectName:"localArtwork"
    }
    Rectangle {
        anchors.fill:parent
        color:scene.art?.base || "transparent"
        opacity:scene.style==="signal" ? .14 : .10
    }
    Rectangle {
        anchors.fill:parent
        gradient:Gradient {
            orientation:scene.style==="map" || scene.style==="journal" || scene.style==="pop" ?
                Gradient.Vertical : Gradient.Horizontal
            GradientStop {position:0; color:Qt.alpha(scene.art?.base || "black",.74)}
            GradientStop {position:.62; color:"transparent"}
            GradientStop {position:1; color:Qt.alpha(scene.art?.base || "black",.27)}
        }
    }
}
