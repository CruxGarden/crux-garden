import QtQuick
import QtQuick.Controls
ApplicationWindow {
    id: win
    visible:true
    width: 480
    height: 600
    title:"Gyro"
    property var mood: catalog.mood
    Presence {id: soul; mood:win.mood; manual:controlled; reduced:systemStill }
    Orb {anchors.fill:parent;driver:soul}
}
