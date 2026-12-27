// Run beside HomeDocument.qml, ControlFrost.qml and Palettes.js.
import QtQuick
import QtTest
import "Palettes.js" as Palette

Item {
    id: root
    width: 570
    height: 330
    QtObject {
        id: owner
        property int calls: 0
        property int requestedWidth: 0
        signal documentReady(string token, int page, var result)
        function documentPage(token, page, width) {
            ++calls
            requestedWidth = width
            return true
        }
    }
    HomeDocument {
        id: reader
        anchors.fill: parent
        title: "Sample"
        session: owner
        media: null
        finishColors: Palette.daylight
        mood: ({ink: "white", secondary: "grey", family: "Helvetica", type: Palette.daylight})
    }
    TestCase {
        name: "Document"
        when: windowShown
        function init() {
            owner.calls = 0
            reader.media = {document: "first", kind: "pdf"}
            verify(reader.busy)
            compare(owner.calls, 1)
        }
        function cleanup() {
            reader.media = null
            reader.targetWidth = reader.width
        }
        function test_openingWidth() {
            reader.targetWidth = 1776 / reader.Screen.devicePixelRatio
            reader.media = {document: "opening", kind: "pdf"}
            compare(owner.requestedWidth, 1776)
        }
        function test_failedFirstPage() {
            owner.documentReady("first", 1, {})
            verify(reader.failed)
            keyClick(Qt.Key_Right)
            keyClick(Qt.Key_PageDown)
            compare(reader.page, 1)
            compare(owner.calls, 1)
        }
        function test_retiredPage() {
            reader.wide = true
            reader.media = {document: "second", kind: "pdf"}
            compare(owner.calls, 2)
            owner.documentReady("first", 1, {pages: 5, image: "ignored"})
            verify(reader.busy)
            compare(reader.pages, 0)
            verify(!reader.wide)
            compare(findChild(reader,"documentImage").source.toString(), "")
            owner.documentReady("second", 1, {})
            verify(reader.failed)
            reader.media = null
            verify(!reader.failed)
            verify(!reader.busy)
        }
    }
}
