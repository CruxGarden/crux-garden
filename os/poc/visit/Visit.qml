import QtQuick
import QtWebEngine

Window {
    id: window
    visibility: Window.FullScreen
    width: 960
    height: 540
    property bool seenFocus: false
    onActiveChanged: {
        if (active) seenFocus = true
        else if (seenFocus) Qt.quit()
    }

    // The answer page can initiate the approved connection. Never start it
    // behind another window, even when the compositor refuses focus.
    Timer {
        running: !window.seenFocus
        interval: 10000
        onTriggered: Qt.exit(25)
    }

    WebEngineProfile {
        id: temporary
        offTheRecord: true
        persistentPermissionsPolicy: WebEngineProfile.AskEveryTime
        onDownloadRequested: download => download.cancel()
    }
    WebEngineView {
        id: page
        objectName: "visitWebPage"
        audioMuted: simulatedCapture
        anchors.fill: parent
        profile: temporary
        settings.localStorageEnabled: false
        settings.javascriptCanOpenWindows: false
        settings.javascriptCanAccessClipboard: false
        settings.localContentCanAccessFileUrls: false
        settings.screenCaptureEnabled: false
        focus: true
        url: window.seenFocus ? visitOrigin + "/" : ""
        onTitleChanged: if (title === "Visit ended") {
            console.info("Visit closed by page")
            Qt.quit()
        } else if (title === "Call paused") {
            if (review.visible) review.finish(false)
        } else if (title === "Review assisted setup") {
            // Return to Home's setup review. This is never an authorization.
            Qt.exit(window.active && !review.visible && page.url.toString() === visitOrigin + "/" ? 43 : 2)
        } else if (title === "Review group again") {
            // Exit this isolated window. Home revalidates the group before
            // opening a new review. No route, invitation or permission carries over.
            Qt.exit(window.active && !review.visible && page.url.toString() === visitOrigin + "/" ? 42 : 2)
        }
        onRenderProcessTerminated: Qt.exit(26)
        onLoadingChanged: request => {
            if (request.status === WebEngineLoadingInfo.LoadFailedStatus)
                Qt.exit(27)
            else if (request.status === WebEngineLoadingInfo.LoadSucceededStatus &&
                     window.active && page.url.toString() === visitOrigin + "/")
                console.info("TV call screen loaded")
        }
        onContextMenuRequested: request => request.accepted = true
        // The user already chose this relay and started this visit.
        // Keep the pass out of URLs, the DOM and the loopback service.
        onJavaScriptDialogRequested: request => {
            request.accepted = true
            const origin = request.securityOrigin.toString()
            if (typeof relayTicket !== "undefined" && window.active && !review.visible &&
                    request.type === JavaScriptDialogRequest.DialogTypePrompt &&
                    request.message === "TV family relay" && page.url.toString() === visitOrigin + "/" &&
                    (origin === visitOrigin || origin === visitOrigin + "/")) {
                const grant = relayTicket.take(request.defaultText)
                if (grant) {
                    request.dialogAccept(grant)
                    return
                }
            }
            request.dialogReject()
        }
        onFileDialogRequested: request => {
            request.accepted = true
            request.dialogReject()
        }
        onNavigationRequested: request => {
            if (request.url.toString() !== visitOrigin + "/") request.reject()
        }
        onPermissionRequested: permission => {
            const type = permission.permissionType
            const mic = type === WebEnginePermission.PermissionType.MediaAudioCapture
            const contact = typeof contactCall !== "undefined" && contactCall
            const camera = type === WebEnginePermission.PermissionType.MediaVideoCapture &&
                           (contact || (typeof relayTicket !== "undefined" && relayTicket.groupExchanged()))
            const both = !contact && type === WebEnginePermission.PermissionType.MediaAudioVideoCapture
            const origin = permission.origin.toString()
            if (!window.active || review.visible || title === "Call paused" ||
                    (!mic && !both && !camera) ||
                    (origin !== visitOrigin && origin !== visitOrigin + "/")) {
                permission.deny()
                return
            }
            review.cameraNext = both
            review.capture = camera ? "camera" : "microphone"
            review.allow = false
            review.request = permission
            review.forceActiveFocus()
        }
    }

    Rectangle {
        id: review
        objectName: "review"
        property var request: null
        property bool allow: false
        property string capture
        property bool cameraNext: false
        visible: request !== null
        anchors.fill: parent
        color: palette.window
        MouseArea { anchors.fill: parent }
        function finish(accepted) {
            // One WebEngine request can cover both devices. Keep it pending
            // until each has its own decision. Cancel at either step grants
            // neither. Keep the original timeout and default to Cancel again.
            if (accepted && window.active && cameraNext) {
                cameraNext = false
                allow = false
                capture = "camera"
                return
            }
            const pending = request
            request = null
            page.forceActiveFocus()
            if (accepted && window.active) {
                pending.grant()
                console.info("Visit decision allow")
            } else {
                pending.deny()
                console.info("Visit decision deny")
            }
            // Fedora Qt 6.11 can remember the last decision for this page
            // even with AskEveryTime. Every new capture needs a new review.
            pending.reset()
        }
        Timer {
            running: review.visible
            interval: 30000
            onTriggered: review.finish(false)
        }
        Keys.onReleased: event => event.accepted = true
        Keys.onPressed: event => {
            event.accepted = true
            if (event.isAutoRepeat) return
            switch (event.key) {
            case Qt.Key_Right: allow = true; break
            case Qt.Key_Left: allow = false; break
            case Qt.Key_Enter: case Qt.Key_Return: case Qt.Key_Select: finish(allow); break
            case Qt.Key_Back: case Qt.Key_Escape: finish(false); break
            }
        }
        Column {
            anchors.centerIn: parent
            width: parent.width * 0.9
            spacing: 24
            Text {
                text: simulatedCapture
                    ? "Use the simulated " + review.capture + " for this call?"
                    : "Share this TV’s " + review.capture + " for this call?"
                width: parent.width
                horizontalAlignment: Text.AlignHCenter
                color: palette.windowText
                wrapMode: Text.WordWrap
                font.pixelSize: Math.min(36, window.width / 18)
            }
            Row {
                anchors.horizontalCenter: parent.horizontalCenter
                spacing: 20
                Repeater {
                    model: ["Cancel", "Allow once"]
                    Rectangle {
                        required property int index
                        required property string modelData
                        readonly property bool selected: index === Number(review.allow)
                        width: window.width * 0.4
                        height: label.implicitHeight + 28
                        color: selected ? palette.highlight : palette.window
                        Text {
                            id: label
                            anchors.centerIn: parent
                            color: parent.selected ? palette.highlightedText : palette.windowText
                            text: parent.modelData
                            font.pixelSize: Math.min(30, window.width / 20)
                        }
                    }
                }
            }
        }
    }
}
