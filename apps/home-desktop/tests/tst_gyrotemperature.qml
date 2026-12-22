// Run beside the generated Home scene. No model or network needed.
import QtQuick
import QtTest
import "Palettes.js" as Palette

Item {
    id:root
    width:960; height:540
    property bool systemStill:true
    property bool television:false
    property bool linked:true
    property bool engaged:true
    property var args:["--ai-off"]
    property var fileSession:null
    property var topic:({turns:[]})
    property string outfitFamily:"Helvetica"
    property var finishColors:Palette.surfaces(Palette.solar(0),0,0,0)
    property var sky:Palette.daylight
    property color ink:finishColors.nightSelectedInk
    property color quietInk:finishColors.nightAccent
    property color mint:quietInk
    property color rule:quietInk
    property bool connected:true
    property var changes:[]
    signal householdReply(string serial,var result)
    function household(serial,area,data) {
        if (!["tick","status","list"].includes(data.op)) changes.push(data)
        Qt.callLater(()=>householdReply(serial,connected ? {
            connected:true,applied:1,failedIds:[],lights:[],
            thermostats:["Den","Hall"].map(name=>({name,id:"climate."+name,state:"heat",current:65,
                target:68,min:55,max:85,unit:"°F",step:1,adjustable:true}))
        }:{connected:false,lights:[],thermostats:[]}))
        return true
    }
    Household { id:panel; host:root; session:root }
    GyroChat {
        id:chat
        host:root
        onRequestTemperature:(target,unit,name)=>panel.review(target,unit,name)
    }
    TestCase {
        name:"GyroTemperature"; when:windowShown
        function ready(){tryCompare(panel,"opened",true);tryCompare(panel,"busy",false)}
        function cleanup(){panel.close();tryCompare(panel,"visible",false);root.changes=[];root.connected=true}
        function test_noConnection(){
            root.connected=false
            verify(chat.offerTemperature("Gyro, set the temperature to 70 degrees"))
            ready()
            compare(panel.devices.connected,false)
            compare(panel.proposal.target,70)
            compare(root.changes.length,0)
        }
        function test_choose(){
            verify(chat.disabledByHost)
            verify(chat.offerTemperature("Gyro, set the temperature to 70 degrees"))
            ready()
            compare(root.changes.length,0)
            verify(findChild(panel.contentItem,"setTemperature_climate.Den").enabled)
            const hall=findChild(panel.contentItem,"setTemperature_climate.Hall")
            compare(hall.text,"Set 70°F")
            hall.click()
            compare(root.changes,[{op:"temperature",id:"climate.Hall",target:70}])
            ready()
        }
        function test_localHelp(){
            verify(chat.offerTemperature("Set thermostat to 70 or 80"))
            tryCompare(chat,"choosing",true)
            verify(!panel.visible)
            compare(root.changes.length,0)
            keyClick(Qt.Key_Escape)
            tryCompare(chat,"choosing",false)
        }
    }
}
