import QtQuick
import "ServiceMarks.js" as Marks

// The button or label already announces the service. Keep the mark decorative
// and center the mark and text together, even when the text is elided.
Text {
    id: label
    property string service: ""
    readonly property int markSize: Math.round(font.pixelSize * 1.25)
    readonly property bool centered: horizontalAlignment === Text.AlignHCenter
    textFormat: Text.PlainText
    verticalAlignment: Text.AlignVCenter
    elide: Text.ElideRight
    leftPadding: mark.active ? markSize + 9 : 0
    Loader {
        id: mark
        active: !!label.service
        width: label.markSize
        height: width
        x: label.centered ? Math.max(0, Math.round((label.width-label.contentWidth-label.leftPadding)/2)) : 0
        anchors.verticalCenter: parent.verticalCenter
        sourceComponent: Image {
            objectName: "serviceMark_" + label.service
            Accessible.ignored: true
            fillMode: Image.PreserveAspectFit
            source: Marks.source(label.service, label.color.toString())
            sourceSize.width: label.markSize*4
            mipmap: true
        }
    }
}
