import QtQuick

// A silent, independent task indicator. The host supplies Gyro's catalog
// through the QML context and can bind progress directly to its job.
Item {
    id: root
    implicitWidth: 48
    implicitHeight: 48
    property var mood: catalog.mood
    property string label: qsTr("Progress")
    property var progress: null
    property bool reducedMotion: false
    property bool paused: false
    readonly property bool active: task.working
    readonly property bool indeterminate: active && task.progress < 0
    readonly property real value: Math.max(0, task.progress)
    readonly property real from: 0
    readonly property real to: 1
    signal completed

    Accessible.role: Accessible.ProgressBar
    Accessible.ignored: !active
    Accessible.name: label
    Accessible.description: indeterminate ? qsTr("Working") : value === 1 ? "100%" : Math.min(99, Math.round(value * 100)) + "%"
    property bool ready: false
    Component.onCompleted: {
        ready = true;
        task.work(progress);
    }
    onProgressChanged: if (ready)
        task.work(progress)

    Presence {
        id: task
        mood: root.mood
        // A progress glyph uses the separate UI motion, even when the
        // host has selected rigid gimbals for its conversation persona.
        linked: false
        paused: root.paused
        reduced: root.reducedMotion
        visible: root.active || motion.gather > .001
        onTaskFinished: root.completed()
    }
    Orb {
        anchors.fill: parent
        driver: task
        visible: task.visible
        opacity: Math.min(1, task.motion.gather * 3)
    }
}
