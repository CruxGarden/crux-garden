import QtQuick
import "Classic.js" as Style

Rectangle {
    id: frame
    property bool inset: false
    property color fill: inset ? Style.paper : Style.face
    color: inset ? Style.paper : Style.ink
    Rectangle {
        width: parent.width-1; height: parent.height-1
        color: frame.inset ? Style.shadow : Style.paper
    }
    Rectangle {
        anchors.fill: parent; anchors.margins: 1
        color: frame.inset ? Style.face : Style.shadow
        Rectangle {
            width: parent.width-1; height: parent.height-1
            color: frame.inset ? Style.ink : Style.face
        }
    }
    Rectangle { anchors.fill: parent; anchors.margins: 2; color: frame.fill }
}
