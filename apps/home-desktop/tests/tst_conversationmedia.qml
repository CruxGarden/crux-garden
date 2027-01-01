import QtQuick
import QtTest
import "Palettes.js" as Palette

Item {
    id:root
    width:960; height:540
    property bool systemStill:true
    property bool television:false
    property bool active:true
    property bool canVisit:false
    property bool headerEnabled:true
    property bool editingText:dock.typing
    readonly property var activeFocusItem:Window.window?.activeFocusItem
    readonly property string outfitFamily:"Helvetica"
    readonly property var finishColors:Palette.surfaces(Palette.solar(0),0,0,0)
    readonly property var sky:Palette.daylight
    readonly property color ink:finishColors.nightSelectedInk
    readonly property color quietInk:finishColors.nightAccent
    readonly property color mint:ink
    readonly property color rule:quietInk
    property var fileSession:service
    QtObject {
        id:service
        signal failed()
        signal householdReply(string id,var result)
        property var calls:[]
        property int serial:0
        property int releases:0
        property string name:"Me"
        property var profile:({id:"me",role:"admin",shared:true,homeChat:true,homeName:"Home"})
        property var lastUpdate:null
        function transact(input) {
            lastUpdate=input
            if (input.op==="preferences") {
                profile=Object.assign({},profile,{homeName:input.homeName})
                return {profile}
            }
            if (input.op!=="manage" || input.pin!=="113355") return {error:"Denied"}
            return {profiles:[profile,{id:"other",name:"Alex",role:input.role || "member",ai:!!input.ai,
                        homeChat:!!input.homeChat,shared:!!input.shared}]}
        }
        function requestId() { return "id-"+ ++serial }
        function household(id,area,value) {
            calls=[...calls,{id,area,value}]
            return true
        }
        function releaseConversationMedia(all) { ++releases }
        function chooseConversationFile(url) {
            return url.toString().endsWith("/clip.wav") ? {kind:"audio",bytes:100,upload:"selected"} : {}
        }
        function receiveConversationFile(mime,size,offset,data) {
            return data==="last" ? {offset:size,media:{kind:"audio",source:""}} : {offset:49152}
        }
    }
    ConversationDock {
        id:dock
        anchors.fill:parent
        host:root; identity:service; agent:({disabledByHost:false})
        active:root.active; place:""; location:""; visitVisible:false; modalTool:false; canLock:true
    }
    TestCase {
        name:"ConversationMedia"
        when:windowShown
        readonly property var audio:({id:"audio",name:"River",text:"",attachment:{mime:"audio/wav",bytes:49158}})
        function reply(value) { service.householdReply(dock.pending,value) }
        function last() { return service.calls[service.calls.length-1].value }
        function init() {
            dock.location="place"
            dock.place="Notes"
            dock.browse("place","Notes")
            reply({people:[],threads:[]})
            dock.start("home","Home")
            service.calls=[]
        }
        function cleanup() {
            dock.close(); dock.drafts={}
            service.profile={id:"me",role:"admin",shared:true,homeChat:true,homeName:"Home"}
            root.canVisit=false
            root.television=false
            root.systemStill=true
        }
        function test_tvProfileFocus_data() {
            return [{tag:"focusable scroll views",focusable:true},{tag:"platform"},
                    {tag:"buttons outside Tab order",clickOnly:true},{tag:"opening pane",motion:true}]
        }
        function test_tvProfileFocus(data) {
            dock.close()
            root.television=true
            root.systemStill=!data.motion
            // The earlier native attachment chooser can leave the offscreen
            // test window inactive. Restore focus before sending D-pad keys.
            root.Window.window.requestActivate()
            tryVerify(()=>root.Window.window.active)
            keyClick(Qt.Key_PageDown)
            tryVerify(()=>dock.expanded)
            reply({people:[],threads:data.clickOnly ? [{id:"peer",name:"Alex"}] : []})
            // D-pad order must not depend on the host keyboard's Tab policy.
            const inbox=findChild(dock,"conversationInbox")
            const previous=inbox.activeFocusOnTab
            if (data.focusable) inbox.activeFocusOnTab=true
            const account=findChild(dock,"profileAction")
            const policy=account.focusPolicy
            if (data.clickOnly) account.focusPolicy=Qt.ClickFocus
            const close=findChild(dock,"closeConversations")
            tryCompare(close,"activeFocus",true)
            for (const name of ["locationConversation","gyroConversation","homeConversation"]) {
                keyClick(Qt.Key_Down)
                compare(root.activeFocusItem?.objectName,name)
            }
            if (data.clickOnly) {
                keyClick(Qt.Key_Down)
                compare(root.activeFocusItem?.text,"Alex")
            }
            keyClick(Qt.Key_Down)
            compare(root.activeFocusItem,account)
            verify(account.activeFocus)
            if (data.focusable) inbox.activeFocusOnTab=previous
            keyClick(Qt.Key_Return)
            if (data.clickOnly) account.focusPolicy=policy
            compare(dock.mode,"lock")
            if (data.focusable) findChild(dock,"profileSettings").activeFocusOnTab=true
            keyClick(Qt.Key_Down)
            const field=findChild(dock,"profileHomeName")
            tryVerify(()=>field.activeFocus)
            keyClick(Qt.Key_Return)
            const keypad=findChild(dock,"profileKeypad")
            tryVerify(()=>keypad.opened)
            keyClick(Qt.Key_Return)
            compare(field.text,"Homea")
            keyClick(Qt.Key_Escape)
            tryVerify(()=>!keypad.visible)
            const pin=findChild(dock,"managePIN")
            const save=findChild(dock,"saveHomeName")
            keyClick(Qt.Key_Down)
            tryVerify(()=>save.activeFocus)
            keyClick(Qt.Key_Up)
            tryVerify(()=>field.activeFocus)
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Down)
            tryVerify(()=>pin.activeFocus)
            keyClick(Qt.Key_Return)
            tryVerify(()=>keypad.opened)
            keyClick(Qt.Key_Return)
            compare(pin.text,"1")
            keyClick(Qt.Key_Escape)
            tryVerify(()=>!keypad.visible)
        }
        function test_childAccess() {
            service.profile={id:"me",role:"child",shared:false,homeChat:false,homeName:"River"}
            dock.browse()
            reply({people:[],threads:[]})
            verify(!findChild(dock,"homeConversation").visible)
            verify(!findChild(dock,"sharedAction").visible)
            verify(!findChild(dock,"profileConnections").visible)
            // A desktop child can still use the approved owner chooser.
            root.canVisit=true
            verify(findChild(dock,"profileConnections").visible)
            dock.go("lock")
            verify(!findChild(dock,"managePIN").visible)
            const field=findChild(dock,"profileHomeName")
            compare(field.text,"River")
            field.text="Hill"
            findChild(dock,"saveHomeName").click()
            compare(service.lastUpdate,{op:"preferences",homeName:"Hill"})
            compare(dock.audienceName("home","Home"),"Everyone at Hill")
        }
        function test_manageProfiles() {
            dock.go("lock")
            const pin=findChild(dock,"managePIN")
            const submit=findChild(dock,"manageProfiles")
            pin.text="000000"
            submit.click()
            compare(pin.text,"")
            compare(dock.warning,"Denied")
            verify(!findChild(dock,"managePerson").visible)
            pin.text="113355"
            submit.click()
            compare(pin.text,"")
            compare(findChild(dock,"managePerson").count,1)
            findChild(dock,"manage-child").click()
            for (const name of ["grantShared","grantHomeChat","grantAI"]) {
                const option=findChild(dock,name)
                verify(option.visible && !option.checked)
            }
            findChild(dock,"grantShared").click()
            verify(!submit.enabled)
            pin.text="113355"
            submit.click()
            compare(pin.text,"")
            compare(service.lastUpdate,{op:"manage",pin:"113355",target:"other",role:"child",
                                            shared:true,homeChat:false,ai:false})
            pin.text="123456"
            dock.back()
            dock.go("lock")
            compare(findChild(dock,"managePIN").text,"")
            verify(!findChild(dock,"managePerson").visible)
        }
        function test_captionOptional() {
            dock.attachment={kind:"audio",bytes:49158,upload:"upload-id"}
            compare(service.calls.length,0)
            dock.send()
            compare(last(),{op:"upload",upload:"upload-id",offset:0})
            reply({offset:49152})
            compare(last(),{op:"upload",upload:"upload-id",offset:49152})
            dock.failed()
            dock.send()
            compare(last(),{op:"upload",upload:"upload-id",offset:49152})
            reply({offset:49158})
            const request=last()
            compare(request,{op:"send",to:"home",text:"",attachment:"upload-id",
                requestId:request.requestId,start:true,scope:"place"})
            dock.failed()
            dock.send()
            compare(last(),request)
            reply({room:"thread",messages:[audio]})
            verify(!dock.attachment && !dock.pending && !dock.media)
            compare(service.calls.length,5)
            compare(dock.room,"thread")
        }
        function test_explicitChooser() {
            if (Qt.platform.pluginName!=="offscreen") skip("Use the isolated offscreen file picker")
            const action=findChild(dock,"attachMessageMedia")
            verify(action.visible && action.enabled)
            action.click()
            const picker=findChild(dock,"conversationFilePicker")
            verify(picker && picker.visible)
            // Supply the result a platform chooser would report. Calling
            // accept() would replace it with the offscreen backend's empty selection.
            picker.selectedFile=Qt.resolvedUrl("clip.wav")
            picker.accepted()
            // Emitting the signal alone leaves Qt 6.11's modal picker
            // intercepting the next test's keys. Close it before the
            // loader releases the dialog on the next event loop turn.
            picker.close()
            verify(!picker.visible)
            tryVerify(()=>!!dock.attachment && !dock.pickerKey)
            compare(service.calls.length,0)
            dock.send()
            compare(last(),{op:"upload",upload:"selected",offset:0})
        }
        function test_cancelUpload() {
            dock.attachment={kind:"image",bytes:12,upload:"one"}
            dock.send()
            const id=dock.pending
            dock.close()
            service.householdReply(id,{offset:12})
            compare(service.calls.length,1)
            verify(!dock.pending && !dock.attachment)
        }
        function test_changeScope() {
            const input=findChild(dock,"conversationInput")
            input.text="Private caption"
            dock.attachment={kind:"image",bytes:12,upload:"one"}
            const other=JSON.stringify(["elsewhere","home",true])
            dock.drafts[other]={text:"Original draft"}
            dock.location="elsewhere"
            dock.browse("elsewhere","Other")
            reply({people:[],threads:[]})
            dock.start("home","Home")
            compare(input.text,"Original draft")
            verify(!dock.attachment)
            // A stale dialog acceptance after switching must be ignored.
            dock.chooseFile("file:///unused.png")
            verify(!dock.attachment)
        }
        function test_panelSwitch() {
            const input=findChild(dock,"conversationInput")
            input.text="Do not transfer"
            dock.attachment={kind:"image",bytes:10,upload:"active"}
            dock.send()
            const old=dock.pending
            dock.place="Calendar"
            dock.location="calendar"
            verify(!dock.scope && !dock.scopeTitle && !dock.attachment && !dock.room)
            compare(input.text,"")
            compare(dock.mode,"inbox")
            compare(last(),{op:"list"})
            service.householdReply(old,{offset:10})
            compare(last(),{op:"list"})
            reply({threads:[]})
            dock.browse("place","Old")
            verify(!dock.scope)
            const link=findChild(dock,"locationConversation")
            verify(link.visible)
            link.click()
            compare(last(),{op:"list",scope:"calendar"})
            reply({threads:[]})
            dock.start("home","Home")
            input.text="New question"
            dock.send()
            compare(last().scope,"calendar")
            const send=dock.pending
            dock.location=""
            service.householdReply(send,{room:"old",messages:[audio]})
            verify(!dock.scope && !dock.room && !dock.messages.length && !link.visible)
        }
        function test_explicitOpen() {
            dock.go("chat","home","Home","thread")
            reply({room:"thread",messages:[audio]})
            compare(service.calls.length,1)
            verify(!dock.media)
            dock.openFile(audio)
            compare(last(),{op:"download",message:"audio",offset:0})
            reply({offset:49152,data:"first"})
            compare(last(),{op:"download",message:"audio",offset:49152})
            reply({offset:49158,data:"last"})
            const viewer=findChild(dock,"homeMedia")
            verify(viewer && viewer.visible && !viewer.playing)
            const releases=service.releases
            dock.refresh()
            compare(last().op,"read")
            reply({error:"Access withdrawn"})
            verify(!dock.media && !dock.messages.length && service.releases>releases)
        }
        function test_ownerLost() {
            dock.attachment={kind:"image",bytes:12,upload:"photo"}
            dock.send()
            const id=dock.pending
            service.failed()
            service.householdReply(id,{offset:12})
            verify(!dock.attachment && !dock.pending && !dock.messages.length)
            compare(service.calls.length,1)
        }
        function test_rejectOffset() {
            dock.openFile(audio)
            reply({offset:7,data:"short"})
            verify(!dock.opening && !dock.media && !!dock.warning)
            compare(service.calls.length,1)
        }
        function test_captionOnly() {
            dock.go("chat","home","Home","thread")
            reply({room:"thread",messages:[audio,{id:"photo",name:"River",text:"Review",attachment:{mime:"image/png",bytes:64}}]})
            dock.picking=true
            dock.picks=["audio","photo"]
            dock.queue=["helper"]
            compare(dock.preview,"Review")
            dock.askNext()
            compare(last().messageIds,["photo"])
            verify(!("attachment" in last()))
            reply({room:"thread",messages:[]})
        }
    }
}
