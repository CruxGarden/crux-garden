import QtQuick
import QtTest
import "Palettes.js" as Palette

// Run beside the generated scene's Route*.qml, GraphMode, ControlFrost and palette.
TestCase {
    id: test
    name:"RouteControls"
    width:720; height:200; visible:true; when:windowShown
    property bool systemStill:false
    property bool immediate:false
    property bool navigator:true
    property int gutter:0
    property bool showPreview:false
    property bool showBrowse:false
    property bool showOrbit:false
    property int dimensions:3
    property bool inTopic:false
    property var selected:({garden:true})
    readonly property var finishColors:Palette.surfaces(Palette.solar(8),0,0,0)
    readonly property var mood:({family:"Arial",well:finishColors.panel,selected:finishColors.nightSelection,
                                 graph:{seconds:Palette.daylight.chatSeconds}})
    function switchView(value) {
        showPreview=value===0
        showBrowse=value===1
        showOrbit=value===4
    }
    function focusOrbit() {}
    RouteLoader {
        id:page
        presented:false
        instant:test.immediate
        sourceComponent:Item {}
    }
    GraphMode {
        id:modes
        host:test; atlasViews:true; availableWidth:320
    }
    RouteButton { id:button; host:test; y:60; text:"Home"; glyph:"home" }
    function init() {
        immediate=true
        switchView(3)
        page.authorized=true
        page.presented=false
        modes.availableWidth=320
    }
    function test_handoff() {
        immediate=false
        const original=page.item
        verify(original)
        page.presented=true
        tryCompare(page,"routeProgress",1)
        page.presented=false
        verify(!page.enabled && page.visible)
        tryVerify(()=>page.routeProgress>0 && page.routeProgress<1)
        page.presented=true
        verify(page.visible && page.enabled && page.routeProgress>0)
        tryCompare(page,"routeProgress",1)
        compare(page.item,original)
        page.presented=false
        tryCompare(page,"visible",false)
        compare(page.item,original)
    }
    function test_immediateAndRevoke() {
        page.presented=true
        compare(page.routeProgress,1)
        page.presented=false
        compare(page.routeProgress,0)
        immediate=false
        page.presented=true
        tryCompare(page,"routeProgress",1)
        page.presented=false
        immediate=true
        compare(page.routeProgress,0)
        immediate=false
        page.authorized=false
        compare(page.routeProgress,0)
        verify(!page.enabled && !page.visible)
        page.presented=true
        verify(!page.visible)
    }
    function test_toolbar() {
        const graph=findChild(modes,"atlasGraph")
        const meta=findChild(modes,"atlasMeta")
        const browse=findChild(modes,"atlasBrowse")
        verify(graph.showLabel && !meta.showLabel && !browse.showLabel)
        meta.forceActiveFocus(Qt.TabFocusReason)
        keyClick(Qt.Key_Return)
        verify(meta.showLabel && !graph.showLabel)
        compare(meta.Accessible.name,"Details")
        browse.click()
        verify(browse.showLabel && !meta.showLabel)
        modes.availableWidth=180
        verify(modes.width<=180 && !browse.showLabel)
        compare(browse.Accessible.name,"Browse")
        verify(browse.Accessible.checked)
    }
    function test_plainLabel() {
        button.glyph=""
        compare(button.showLabel,true)
        verify(button.implicitWidth>=58)
        button.glyph="home"
        compare(button.implicitWidth,40)
    }
    function test_glyphs() {
        const glyphs=Palette.daylight.icons.compact.tools
        for (const glyph of ["graph","meta","browse","grid","list","orbit","home","fit","spin","pause",
                             "close","add","back","forward","saved","split","tabs"])
            verify(!!glyphs[glyph],glyph)
        for (const glyph of Object.keys(glyphs)) {
            button.glyph=glyph
            const image=button.contentItem.children[0]
            tryCompare(image,"status",Image.Ready)
            verify(image.paintedWidth>0 && image.paintedHeight>0)
            compare(button.Accessible.name,"Home")
        }
    }
}
