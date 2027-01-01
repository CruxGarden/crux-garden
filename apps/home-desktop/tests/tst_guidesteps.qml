import QtQuick
import QtTest
import "Palettes.js" as Palette

Item {
    id:root
    width:960;height:540
    property bool systemStill:true
    property bool visitOnTV:true
    property bool frozen:false
    property bool systemAccess:true
    property bool online:false
    property int activeTab:0
    property int arrangement:0
    property int lightChoice:0
    property string action:""
    property string route:""
    readonly property var lighting:["Local time","Dawn"]
    property string guideNote:""
    readonly property string outfitFamily:"Helvetica"
    readonly property var finishColors:Palette.surfaces(Palette.solar(0),0,0,0)
    readonly property var sky:Palette.daylight
    readonly property color ink:finishColors.nightSelectedInk
    readonly property color quietInk:finishColors.nightAccent
    readonly property color mint:ink
    function choose(row,value) { if (row===2) lightChoice=value }
    QtObject {
        id:owner
        property var profile:({})
        property bool locked:false
        property int reads:0
        property var changes:[]
        function connected() { ++reads; return root.online }
        function transact(change) {
            if (locked) return {error:"Locked"}
            changes=[...changes,change]
            profile=Object.assign({},profile,change)
            return {profile}
        }
    }
    QuickStart {
        id:popup
        host:root;device:true;aiEnabled:false
        walkthrough:Component { GuideSteps { guide:popup;identity:owner } }
        onChosen:value=>root.route=value
    }
    TestCase {
        name:"GuidedSetup"
        when:windowShown
        function init() {
            root.systemAccess=true;root.online=false;root.route=""
            owner.locked=false;owner.reads=0;owner.changes=[]
            owner.profile={homeName:"Home",desktopGuide:"welcome"}
        }
        function cleanup() { popup.close();tryVerify(()=>!popup.visible) }
        function begin(key) {
            popup.open()
            tryVerify(()=>popup.opened && popup.lesson?.page.key===key)
        }
        function click(name) {
            const button=findChild(popup.lesson,name)
            verify(button?.visible && button.enabled,name)
            button.click()
        }
        function test_permissions() {
            root.systemAccess=false
            owner.profile={homeName:"Home",desktopGuide:"network"}
            begin("note")
            compare(owner.reads,0)
            click("guideBack")
            compare(popup.lesson.page.key,"mood")
            click("guideLight")
            compare(root.lightChoice,1)
            click("guideSkip")
            compare(popup.lesson.page.key,"note")
            click("guideSkip")
            compare(popup.lesson.page.key,"find")
            compare(root.route,"")
        }
        function retryWithRemote() {
            const wifi=findChild(popup.lesson,"guideWifi")
            wifi.forceActiveFocus()
            keyClick(Qt.Key_Down)
            compare(wifi.Window.window.activeFocusItem.text,"Retry")
            keyClick(Qt.Key_Return)
        }
        function test_offline() {
            owner.profile={homeName:"Home",desktopGuide:"network"}
            begin("network")
            click("guideWifi")
            tryCompare(root,"route","guide-wifi")
            // No network grant or password ever enters progress.
            compare(owner.changes.length,0)
            // Returning offline after an unsuccessful join must leave Wi-Fi
            // available. Retrying cannot silently mark a step complete.
            begin("network")
            retryWithRemote()
            tryVerify(()=>findChild(popup.lesson,"guideWifi").activeFocus)
            compare(popup.lesson.page.key,"network")
            compare(owner.changes.length,0)
            click("guideNext")
            compare(popup.lesson.page.key,"note")
            compare(owner.changes,[{op:"preferences",desktopGuide:"note"}])
            click("guideBack")
            compare(popup.lesson.page.key,"network")
            root.online=true
            retryWithRemote()
            compare(popup.lesson.page.key,"note")
            compare(owner.profile.desktopGuide,"note")
            popup.close();tryVerify(()=>!popup.visible)
            owner.profile={homeName:"Home",desktopGuide:"network"}
            begin("note")
            click("guideBack")
            compare(popup.lesson.page.key,"mood")
        }
        function test_linked() {
            begin("welcome")
            click("guideNext")
            const field=findChild(popup.contentItem,"guideName")
            field.text="Will’s House"
            click("guideMore")
            compare(field.text,"Will’s House")
            owner.locked=true
            click("guideNext")
            compare(popup.lesson.page.key,"personalize")
            owner.locked=false
            click("guideNext")
            compare(owner.profile.homeName,"Will’s House")
            compare(popup.lesson.page.key,"mood")
            popup.close();tryVerify(()=>!popup.visible)
            begin("mood")
        }
        function test_installedShortcut() {
            begin("welcome")
            tryVerify(()=>findChild(popup.contentItem,"guideNext").activeFocus)
            keyClick(Qt.Key_Down);keyClick(Qt.Key_Return)
            tryVerify(()=>!!findChild(popup.contentItem,"quickStart_home")?.activeFocus)
            compare(owner.profile.desktopGuide,"done")
            for (let i=0;i<3;i++) keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Return)
            tryCompare(root,"route","visit")
        }
    }
}
