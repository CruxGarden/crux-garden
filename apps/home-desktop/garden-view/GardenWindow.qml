import QtQuick

Window {
    id: window
    visible: true
    title: fileMode?"Crux Garden    ·    Files Preview":"Crux Garden    ·    Garden View Preview"
    width: fixedClock ? testWidth : Math.min(1440,Screen.desktopAvailableWidth*.91)
    height: fixedClock ? testHeight : Math.min(900,Screen.desktopAvailableHeight*.88)
    minimumWidth: fileMode?340:860
    minimumHeight: fileMode?420:580
    GardenView { id: surface; anchors.fill: parent }
    property alias current: surface.current
    property alias expanded: surface.expanded
    property alias rows: surface.rows
    property alias layoutMode: surface.layoutMode
    property alias screenPoints: surface.screenPoints
    property alias displayClock: surface.displayClock
    property alias clockPaused: surface.clockPaused
    function tick(dt) { return surface.tick(dt) }
    function exercise() { return surface.exercise() }
    function checkFiles() { return surface.checkFiles() }
    function fileFrame(i,still) { return surface.fileFrame(i,still) }
    function tourFrame(i,still) { return surface.tourFrame(i,still) }
}
