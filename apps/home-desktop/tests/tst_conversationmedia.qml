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
            dock.browse("place","Notes")
            reply({people:[],threads:[]})
            dock.start("home","Home")
            service.calls=[]
        }
        function cleanup() { dock.close(); dock.drafts={} }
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
            dock.browse("elsewhere","Other")
            reply({people:[],threads:[]})
            dock.start("home","Home")
            compare(input.text,"Original draft")
            verify(!dock.attachment)
            // A stale dialog acceptance after switching must be ignored.
            dock.chooseFile("file:///unused.png")
            verify(!dock.attachment)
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
