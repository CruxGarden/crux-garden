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
    function clearInput(){}
    function resetChat(){topic={turns:[]}}
    function acceptChat(){}
    function showPartial(){}
    QtObject {
        id:desktop
        property bool cloudAvailable:true
        property bool deviceCloud:false
        property bool deviceLocal:false
        property bool cloudModel:false
        property bool localModel:false
        property bool browserAvailable:true
        property int accountVisits:0
        function openAccount(){++accountVisits;return true}
        property var requests:[]
        signal chatReply(var packet)
        signal changed()
        signal gyroFilesRevoked()
        signal gyroDraftsRevoked()
        signal failed()
        function chat(packet){
            requests=requests.concat([packet])
            if (packet.op==="off") cloudModel=false
            return true
        }
    }
    property string outfitFamily:"Helvetica"
    property var finishColors:Palette.surfaces(Palette.solar(0),0,0,0)
    property var sky:Palette.daylight
    property color ink:finishColors.nightSelectedInk
    property color quietInk:finishColors.nightAccent
    property color mint:quietInk
    property color rule:quietInk
    property bool connected:true
    property var changes:[]
    property var lights:[]
    property bool lightsOnly:false
    property bool dropTimer:false
    property string heldList:""
    signal calendarChanged()
    signal householdReply(string serial,var result)
    function household(serial,area,data) {
        if (data.op==="disconnect") connected=false
        if (!["tick","status","list","refresh","disconnect"].includes(data.op)) changes.push(data)
        if (data.op==="setLight") root.lights=root.lights.map(lamp=>lamp.id===data.id ?
            Object.assign({},lamp,{state:data.on?"on":"off"}) : lamp)
        if (data.op==="timer") {
            if (dropTimer) return true
            Qt.callLater(()=>householdReply(serial,{items:[{id:"single",kind:"reminder",title:"1-hour timer",timerSeconds:data.seconds,at:Date.now()+1000*data.seconds,repeat:"none"}],due:[],history:[]}))
            return true
        }
        if (data.op==="list") { heldList=serial; return true }
        Qt.callLater(()=>householdReply(serial,connected ? {
            connected:true,applied:1,failedIds:[],lights:root.lights,
            thermostats:lightsOnly?[]:["Den","Hall"].map(name=>({name,id:"climate."+name.toLowerCase(),state:"heat",current:65,
                target:68,min:55,max:85,unit:"°F",step:1,adjustable:true}))
        }:{connected:false,lights:[],thermostats:[]}))
        return true
    }
    Household { id:panel; host:root; session:root }
    QtObject {
        id:microphone
        property bool busy:false
        property int starts:0
        property string status:"Listening…"
        signal requested()
        signal completed(string text,string problem)
        function start(){++starts;busy=true}
        function cancel(){busy=false}
        function deliver(text,error){busy=false;completed(text,error)}
    }
    GyroChat {
        speech:root.engaged ? microphone : null
        id:chat
        host:root
        onRequestTimer:seconds=>panel.startTimer(seconds)
        onRequestLight:request=>panel.reviewLight(request)
        onRequestTemperature:(target,unit,name)=>panel.review(target,unit,name)
    }
    TestCase {
        name:"GyroTemperature"; when:windowShown
        function ready(){tryCompare(panel,"opened",true);tryCompare(panel,"busy",false)}
        function cleanup(){
            panel.close()
            tryCompare(panel,"visible",false)
            root.lightsOnly=false;root.changes=[];root.lights=[];root.connected=true;root.linked=true
            root.dropTimer=false;root.heldList=""
        }
        function test_includedChat(){
            root.fileSession=desktop
            const sheet=findChild(chat,"gyroModelPicker")
            const option=findChild(sheet.contentItem,"gyroGardenAI")
            try {
                chat.reviewCloud("garden")
                compare(chat.provider,"")
                root.args=[]
                desktop.deviceCloud=true
                chat.reviewCloud("garden")
                compare(chat.provider,"")
                desktop.deviceCloud=false
                findChild(chat,"gyroModel").click()
                tryCompare(sheet,"opened",true)
                verify(option.visible)
                option.click()
                compare(desktop.requests.length,0)
                verify(!findChild(sheet.contentItem,"gyroAPIKey").visible)
                compare(desktop.accountVisits,0)
                findChild(sheet.contentItem,"gyroGardenAccount").click()
                compare(desktop.accountVisits,1)
                compare(desktop.requests.length,0)
                findChild(sheet.contentItem,"gyroUseGardenAI").click()
                const review=desktop.requests[0]
                compare(review.op,"models")
                compare(review.provider,"garden")
                verify(review.confirm && !review.apiKey && !review.registrationId)
                desktop.chatReply({id:review.id,done:true,models:["garden-included"]})
                const connect=desktop.requests[1]
                compare(connect.op,"connect")
                compare(connect.model,"garden-included")
                desktop.cloudModel=true
                desktop.chatReply({id:connect.id,done:true,connected:true,cloud:true})
                tryCompare(sheet,"visible",false)
                verify(chat.active && !chat.apiSession)
                compare(findChild(chat,"gyroModel").text,"Crux Garden AI")
                root.topic={id:"topic",name:"Private",revision:"1",turns:["Hi","Hello"]}
                chat.send(root.topic,"More?")
                tryCompare(sheet,"opened",true)
                compare(desktop.requests.length,2)
                findChild(sheet.contentItem,"gyroShareTopic").click()
                const send=desktop.requests[2]
                verify(send.confirm && send.shareHistory && !send.createFiles)
                desktop.chatReply({id:send.id,done:true,gardenSessionEnded:true,error:"Reconnect"})
                verify(!chat.active && !chat.included)
                compare(chat.warning,"Reconnect")
            } finally {
                if (chat.provider) chat.disconnectModel()
                sheet.close()
                tryCompare(sheet,"visible",false)
                desktop.requests=[]
                desktop.accountVisits=0
                desktop.deviceCloud=false
                root.args=["--ai-off"]
                root.fileSession=null
            }
        }
        function startVoice(){
            const count=microphone.starts
            microphone.requested()
            const dialog=findChild(chat,"gyroSpeech")
            verify(dialog)
            tryCompare(dialog,"opened",true)
            compare(microphone.starts,count)
            findChild(dialog.contentItem,"speechStart").click()
            compare(microphone.starts,count+1)
            verify(microphone.busy)
            return dialog
        }
        function test_voiceTimer(){
            const dialog=startVoice()
            microphone.deliver("Gyro, set a one-hour timer","")
            compare(root.changes.length,0)
            const confirm=findChild(dialog.contentItem,"speechReview")
            compare(confirm.text,"Start timer · 1 hour")
            confirm.click()
            ready()
            compare(root.changes.length,1)
            compare(root.changes[0].op,"timer")
            compare(root.changes[0].seconds,3600)
            compare(panel.countdown(panel.timerAt),"Timer · 1:00:00")
            panel.updateTimers([],Date.now(),0)
        }
        function test_lostTimerReply_data(){
            return [{tag:"typed",voice:false},{tag:"voice",voice:true}]
        }
        function test_lostTimerReply(row){
            root.dropTimer=true
            if (row.voice) {
                startVoice()
                microphone.deliver("Gyro, set a one-hour timer","")
            } else verify(chat.offerTimer("Set a timer for 60 minutes"))
            const dialog=findChild(chat,"gyroSpeech")
            tryCompare(dialog,"opened",true)
            compare(root.changes.length,0)
            findChild(dialog.contentItem,"speechReview").click()
            tryCompare(panel,"opened",true)
            const sent=panel.request
            const original=JSON.stringify(root.changes[0])
            compare(root.changes[0].seconds,3600)
            verify(!!root.changes[0].nonce)
            const timeout=findChild(panel,"householdDeadline")
            verify(!!timeout)
            timeout.triggered()
            verify(!!root.heldList)
            const retry=findChild(panel.contentItem,"retryTimer")
            verify(!retry.enabled)
            root.householdReply(sent,{items:[],due:[],history:[]})
            verify(!retry.enabled)
            root.householdReply(root.heldList,{items:[],due:[],history:[]})
            ready()
            verify(retry.visible && retry.enabled)
            compare(root.changes.length,1)
            root.dropTimer=false
            retry.forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Return)
            verify(!retry.enabled)
            ready()
            compare(root.changes.length,2)
            compare(JSON.stringify(root.changes[1]),original)
            verify(!retry.visible)
            verify(!panel.notice.includes("Timer started"))
            panel.updateTimers([],Date.now(),0)
        }
        function test_typedTimer(){
            verify(chat.offerTimer("Set a timer for 60 minutes"))
            const dialog=findChild(chat,"gyroSpeech")
            tryCompare(dialog,"opened",true)
            compare(findChild(dialog.contentItem,"speechReview").text,"Start timer · 60 minutes")
            verify(!findChild(dialog.contentItem,"speechStart").visible)
            findChild(dialog.contentItem,"speechBack").click()
            tryCompare(dialog,"visible",false)
            compare(root.changes.length,0)
        }
        function test_voiceReview(){
            const starts=microphone.starts
            for (const confirm of [false,true]) {
                const dialog=startVoice()
                microphone.deliver("Gyro, set the temperature to seventy degrees.","")
                compare(root.changes.length,0)
                verify(!panel.visible)
                const review=findChild(dialog.contentItem,"speechReview")
                verify(review.visible)
                review.click()
                ready()
                compare(panel.proposal.target,70)
                const before=root.changes.length
                compare(before,0)
                const hall=findChild(panel.contentItem,"setTemperature_climate.hall")
                compare(hall.text,"Set 70°F")
                if (!confirm) {
                    findChild(panel.contentItem,"householdBack").click()
                    tryCompare(panel,"visible",false)
                    continue
                }
                hall.click()
                ready()
                compare(root.changes.length,1)
                const change=root.changes[0]
                compare(change.target,70)
                console.log("HOUSEHOLD_UI "+JSON.stringify({dictation:[
                    microphone.starts-starts===2,before,change.id,change.target,root.changes.length]}))
            }
        }
        function test_lightOnlyReview(){
            root.lightsOnly=true
            root.lights=[{id:"light.study",name:"Study",state:"off"}]
            for (const confirm of [false,true]) {
                const dialog=startVoice()
                microphone.deliver("Gyro, turn on the Study light.","")
                findChild(dialog.contentItem,"speechReview").click()
                ready()
                compare(panel.thermostats.length,0)
                compare(root.changes.length,0)
                const before=panel.lamps[0].state
                if (!confirm) {
                    findChild(panel.contentItem,"householdBack").click()
                    tryCompare(panel,"visible",false)
                    continue
                }
                findChild(panel.contentItem,"confirmLight").click()
                ready()
                compare(root.changes.length,1)
                compare(panel.lamps[0].state,"on")
                console.log("HOUSEHOLD_UI "+JSON.stringify({"light-request":[
                    before,panel.lamps[0].state,root.changes.length,root.changes[0].id]}))
            }
        }
        function test_typedLight(){
            root.lights=[{id:"light.study",name:"Study",state:"off"},{id:"light.den",name:"Den",state:"on"}]
            verify(chat.disabledByHost)
            verify(chat.offerLight("Gyro, turn on the Study light"))
            ready()
            const button=findChild(panel.contentItem,"confirmLight")
            compare(button.text,"Turn on Study")
            verify(button.enabled && !button.activeFocus)
            verify(!findChild(panel.contentItem,"switch_light.den"))
            compare(root.changes,[])
            button.click()
            panel.confirmLight()
            ready()
            compare(root.changes,[{op:"setLight",id:"light.study",on:true}])
            compare(panel.lightReview,null)
            verify(!button.visible)
            compare(panel.notice,"Change verified.")
        }
        function test_voiceLight(){
            root.lights=[{id:"light.desk",name:"Study lamp",state:"on"}]
            const dialog=startVoice()
            microphone.deliver("Gyro, turn off the Study light.","")
            const review=findChild(dialog.contentItem,"speechReview")
            verify(review.visible && !review.activeFocus)
            compare(review.text,"Review light")
            verify(!panel.visible)
            review.click()
            ready()
            compare(root.changes,[])
            const button=findChild(panel.contentItem,"confirmLight")
            compare(button.text,"Turn off Study lamp")
            button.click()
            ready()
            compare(root.changes,[{op:"setLight",id:"light.desk",on:false}])
        }
        function test_lightNotUnique(){
            const lamp={id:"light.study",name:"Study",state:"off"}
            for (const lamps of [[],[{id:"light.study",name:"Study",state:"unavailable"}],
                                  [lamp,{id:"light.desk",name:"Study Light",state:"on"}]]) {
                root.lights=lamps
                verify(chat.offerLight("Turn on the Study light"))
                ready()
                verify(!findChild(panel.contentItem,"confirmLight").visible)
                panel.confirmLight()
                compare(root.changes,[])
                panel.close()
                tryCompare(panel,"visible",false)
            }
        }
        function test_lightCleared(){
            root.lights=[{id:"light.study",name:"Study",state:"off"}]
            for (const action of ["householdBack","refreshDevices","disconnectDevices","unlink"]) {
                root.connected=true
                verify(chat.offerLight("Turn on the Study light"))
                ready()
                verify(findChild(panel.contentItem,"confirmLight").enabled)
                if (action==="unlink") root.linked=false
                else findChild(panel.contentItem,action).click()
                tryCompare(panel,"busy",false)
                tryCompare(panel,"lightReview",null)
                panel.confirmLight()
                compare(root.changes,[])
                panel.close()
                tryCompare(panel,"visible",false)
            }
        }
        function test_lightNoConnection(){
            root.connected=false
            verify(chat.offerLight("Turn on the Study light"))
            ready()
            compare(panel.lightReview,null)
            verify(!findChild(panel.contentItem,"confirmLight").visible)
            compare(root.changes,[])
        }
        function test_lightHelp(){
            verify(!chat.offerLight("Open Files"))
            verify(chat.offerLight("Turn on all the lights"))
            tryCompare(chat,"choosing",true)
            verify(!panel.visible)
            compare(root.changes,[])
            keyClick(Qt.Key_Escape)
            tryCompare(chat,"choosing",false)
        }
        function test_voiceCancel(){
            const dialog=startVoice()
            findChild(dialog.contentItem,"speechStart").click()
            verify(!microphone.busy)
            findChild(dialog.contentItem,"speechStart").click()
            verify(microphone.busy)
            root.engaged=false
            tryCompare(dialog,"visible",false)
            verify(!microphone.busy)
            microphone.deliver("Set the thermostat to 70","")
            verify(!panel.visible)
            compare(dialog.transcript,"")
            compare(root.changes.length,0)
            root.engaged=true
        }
        function test_voiceDeclined(){
            const dialog=startVoice()
            microphone.deliver("","Microphone access denied")
            const review=findChild(dialog.contentItem,"speechReview")
            verify(!review.visible)
            compare(dialog.problem,"Microphone access denied")
            findChild(dialog.contentItem,"speechStart").click()
            microphone.deliver("Set the temperature to 70 or 80","")
            verify(!review.visible)
            findChild(dialog.contentItem,"speechBack").click()
            tryCompare(dialog,"visible",false)
            compare(root.changes.length,0)
        }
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
            verify(findChild(panel.contentItem,"setTemperature_climate.den").enabled)
            const hall=findChild(panel.contentItem,"setTemperature_climate.hall")
            compare(hall.text,"Set 70°F")
            hall.click()
            compare(root.changes,[{op:"temperature",id:"climate.hall",target:70}])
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
