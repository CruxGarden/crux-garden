import QtQuick
import "Palettes.js" as Palette

// Local paths in one coordinate system. The current control supplies ink.
Image {
    id: mark
    required property string glyph
    required property color ink
    readonly property string outline: Palette.daylight.icons.compact.tools[glyph] || ""
    sourceSize:Qt.size(60,60)
    source:!outline ? "" : "data:image/svg+xml;charset=utf-8,"+encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="none" stroke="'+
        Qt.rgba(ink.r,ink.g,ink.b,1)+'" stroke-opacity="'+ink.a+'" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="'+outline+'"/></svg>')
}
