import QtQuick
import QtQuick.Controls as C

Rectangle {
    id: bar
    required property var host
    property bool atlasViews: false
    readonly property bool browse: atlasViews && !!host.selected?.garden && !host.inTopic
    property real availableWidth: Infinity
    readonly property bool offersOrbit: browse && !host.finishColors.classic
    readonly property var conversations: atlasViews ? host.homeScene?.conversations : null
    readonly property bool discuss: !!conversations?.active && !host.privateView && !host.inTopic &&
        !!host.selected?.id && !host.selected.version && conversations.location===host.selected.id
    readonly property bool discussing: discuss && conversations.expanded && conversations.scope===host.selected.id
    readonly property int views: offersOrbit ? 4 : browse ? 3 : 2
    readonly property int slots: views+(discuss?1:0)
    function focusOrbit() { orbitButton.forceActiveFocus(Qt.TabFocusReason) }
    readonly property int selected: discussing ? views : atlasViews ? (host.showOrbit ? 3 : host.showBrowse ? 2 : host.showPreview ? 1 : 0) : (host.dimensions===3 ? 1 : 0)
    readonly property bool compact: host.navigator && host.width-host.gutter<485
    readonly property int unit: atlasViews ? Math.min(44,Math.max(0,Math.floor(availableWidth/slots))) : (compact ? 45 : 54)
    readonly property int labelRoom: atlasViews && !discussing && availableWidth>=slots*unit+60 ? 60 : 0
    width: slots*unit+labelRoom; height: 40; radius: height/2
    clip:true
    Behavior on width {
        enabled:bar.atlasViews && !bar.host.immediate
        NumberAnimation { duration:bar.host.mood.graph.seconds*1000; easing.type:Easing.OutCubic }
    }
    color: host.mood.well
    Rectangle {
        x: 3+bar.selected*bar.unit
        y: 3; width: Math.max(0,bar.unit+bar.labelRoom-6); height: bar.height-6; radius: height/2
        color: bar.host.mood.selected
        Behavior on x {
            enabled: !bar.host.immediate
            NumberAnimation { duration: bar.host.mood.graph.seconds*1000; easing.type: Easing.OutCubic }
        }
    }
    component Choice: RouteButton {
        required property int slot
        host:bar.host
        resting:false
        showLabel:!bar.atlasViews || (bar.selected===slot && bar.labelRoom>0 && slot!==bar.views)
        width:bar.unit+(bar.selected===slot ? bar.labelRoom : 0)
        height:bar.height
        Behavior on width {
            enabled:bar.atlasViews && !bar.host.immediate
            NumberAnimation { duration:bar.host.mood.graph.seconds*1000; easing.type:Easing.OutCubic }
        }
        objectName:bar.atlasViews ? "atlas"+(slot===1 ? "Meta" : text) : "graph"+text
        hint:bar.atlasViews ? text : text+" graph"
        Accessible.role:Accessible.RadioButton
        Accessible.checked:bar.selected===slot
    }
    Row {
        Choice {
            slot: 0; glyph:bar.atlasViews ? "graph" : ""; text: bar.atlasViews ? "Graph" : "2D"
            onClicked: bar.host.switchView(bar.atlasViews ? bar.host.dimensions : 2)
        }
        Choice {
            slot: 1; glyph:bar.atlasViews ? "meta" : ""; text: bar.atlasViews ? "Details" : "3D"
            onClicked: bar.host.switchView(bar.atlasViews ? 0 : 3)
        }
        Choice {
            slot: 2; glyph:"browse"; text: "Browse"; visible:bar.browse
            onClicked: bar.host.switchView(1)
        }
        Choice {
            id: orbitButton
            slot: 3; glyph:"orbit"; text: "Orbit"; visible:bar.offersOrbit
            objectName: bar.atlasViews ? "atlasOrbitToggle" : ""
            onClicked: {
                bar.host.switchView(GardenView.Orbit)
                bar.host.focusOrbit()
            }
            Keys.onDownPressed:bar.host.focusOrbit()
        }
        Choice {
            slot:bar.views; glyph:"visit"; text:qsTr("Conversations"); visible:bar.discuss
            objectName:bar.atlasViews ? "atlasConversations" : ""
            onClicked: bar.discussing ? bar.conversations.close() :
                bar.conversations.browse(bar.host.selected.id,bar.host.selected.title)
        }
    }
}
