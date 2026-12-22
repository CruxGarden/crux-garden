import QtQuick
import QtTest
import "Palettes.js" as Palette

Item {
    id: root
    width:720; height:540
    property bool systemStill:true
    property bool active:true
    property bool television:false
    property string outfitFamily:"Helvetica"
    property var finishColors:Palette.surfaces(Palette.solar(0),0,0,0)
    property var sky:Palette.daylight
    property color ink:finishColors.nightSelectedInk
    property color quietInk:finishColors.nightAccent
    property var gardenNavPartners:({games:["gog","gogLibrary","heroic","steam","retroarch"]})
    property var gardenNav:({busy:false,error:""})
    property int requests:0
    property string played:""
    property string core:""
    property int screen:2
    function showSection(index) { screen=index }
    property QtObject appHandoff:QtObject {
        property bool directRetro:true
        property string status:"ready"
        signal libraryReady(var games)
        function select(role,id) {}
        function clear() {}
        function loadGames(selected,core) {
            if (selected) { root.played=selected.id;root.core=core;return }
            root.requests++
            if (panel.retro) {
                libraryReady([{id:"1",title:"Coral",system:"NES",cores:["Nestopia","FCEUmm"]},
                              {id:"2",title:"Fern",system:"Game Boy",cores:[]}])
                return
            }
            libraryReady([{id:"17",title:"Zen",installed:true},{id:"441",title:"Fern",installed:false}])
        }
    }
    CompanionPanel { id:panel;host:root }
    TestCase {
        name:"Heroic"
        when:windowShown
        function init() {
            root.requests=0
            root.played=""
        }
        function cleanup() {
            panel.close()
            tryCompare(panel,"visible",false)
            root.appHandoff.status="ready"
        }
        function test_mountedRetro() {
            panel.present("games")
            tryCompare(panel,"opened",true)
            panel.choose(4)
            compare(root.requests,0)
            const scan=findChild(panel.contentItem,"scanRetro")
            const search=findChild(panel.contentItem,"retroFilter")
            const core=findChild(panel.contentItem,"retroCore")
            const play=findChild(panel.contentItem,"retroPlay")
            verify(scan.visible)
            verify(!play.visible)
            scan.click()
            tryCompare(search,"activeFocus",true)
            search.text="Fern"
            verify(!play.visible)
            verify(!core.visible)
            search.text="Coral"
            verify(core.visible)
            core.click()
            compare(root.played,"")
            verify(play.visible)
            play.click()
            compare(root.played,"1")
            compare(root.core,"FCEUmm")
            root.appHandoff.status="opened"
            const home=findChild(panel.contentItem,"companionHome")
            verify(home.visible)
            home.click()
            tryCompare(root,"screen",0)
        }
        function test_steamScanAndPlay() {
            panel.present("games")
            tryCompare(panel,"opened",true)
            panel.choose(3)
            compare(root.requests,0)
            const scan=findChild(panel.contentItem,"scanSteam")
            const search=findChild(panel.contentItem,"steamFilter")
            const play=findChild(panel.contentItem,"steamPlay")
            verify(scan.visible)
            verify(!play.visible)
            scan.click()
            compare(root.requests,1)
            tryCompare(search,"activeFocus",true)
            search.text="zen"
            compare(play.text,"Play in Steam")
            compare(root.played,"")
            root.appHandoff.status="changed"
            verify(!play.enabled)
            root.appHandoff.status="ready"
            play.click()
            compare(root.played,"17")
            panel.choose(2)
            compare(panel.titles.length,0)
            compare(search.text,"")
            verify(!play.visible)
        }
        function test_explicitActions() {
            panel.present("games")
            tryCompare(panel,"opened",true)
            panel.choose(2)
            compare(root.requests,0)
            const scan=findChild(panel.contentItem,"scanHeroic")
            const search=findChild(panel.contentItem,"heroicFilter")
            const play=findChild(panel.contentItem,"heroicPlay")
            verify(scan.visible)
            scan.click()
            compare(root.requests,1)
            tryCompare(search,"activeFocus",true)
            compare(play.text,"Play in Heroic")
            search.text="fer"
            compare(play.text,"Install in Heroic")
            compare(root.played,"")
            play.click()
            compare(root.played,"441")
            search.text="nothing"
            verify(!play.visible)
            panel.choose(0)
            compare(panel.titles.length,0)
            compare(search.text,"")
            panel.close()
        }
    }
}
