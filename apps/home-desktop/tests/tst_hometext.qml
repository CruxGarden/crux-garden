// Run beside HomeText.qml with qmltestrunner -input .
import QtQuick
import QtTest

Item {
    width: 570
    height: 330
    HomeText {
        id: reader
        anchors.fill: parent
        family: "Helvetica"
        ink: "white"
        textSize: 18
        visible: false
        text: ""
        onBackRequested: {
            visible = false
            text = ""
        }
    }
    TestCase {
        name: "HomeText"
        when: windowShown
        function test_remoteAndPointer() {
            const page = reader.contentItem
            const body = findChild(reader, "fileReaderText")
            for (const back of [Qt.Key_Back, Qt.Key_Escape]) {
                reader.text = "<b>Unformatted</b>\n".repeat(76)
                reader.visible = true
                tryVerify(() => page.contentHeight > page.height && reader.activeFocus)
                compare(page.contentY, page.originY)
                compare(body.textFormat, TextEdit.PlainText)
                mouseClick(body, 22, 10)
                tryVerify(() => body.activeFocus)
                body.select(0, 3)
                compare(body.selectedText, "<b>")
                keyClick(Qt.Key_Down)
                verify(page.contentY > page.originY)
                keyClick(Qt.Key_End)
                const end = page.originY + page.contentHeight - page.height
                compare(page.contentY, end)
                keyClick(Qt.Key_Down)
                compare(page.contentY, end)
                keyClick(Qt.Key_PageUp)
                verify(page.contentY < end)
                keyClick(Qt.Key_Home)
                keyClick(Qt.Key_Up)
                compare(page.contentY, page.originY)
                keyClick(Qt.Key_PageDown)
                verify(page.contentY > page.originY)
                keyClick(back)
                verify(!reader.visible)
                compare(body.text, "")
                compare(body.selectedText || "", "")
            }
        }
    }
}
