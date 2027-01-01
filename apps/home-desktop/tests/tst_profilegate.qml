// Disposable picker only. No profile index, personal service or network.
import QtQuick
import QtTest

Item {
    id:root
    width:960; height:540
    property var profileGate:owner
    QtObject {
        id:owner
        property bool remote:false
        property var roster:({people:[],admins:[],last:""})
        property bool deny:false
        property var calls:[]
        function transact(input) {
            // Record the result of validation without retaining a PIN.
            calls=[...calls,{op:input.op,name:input.name,role:input.role,id:input.id,
                authorized:input.authorizer==="adult" && input.pinForCurrent==="246810",
                valid:/^[0-9]{6,12}$/.test(input.pin || "")}]
            if (input.op==="list") return roster
            return deny ? {error:"Try again."} : {ok:true}
        }
    }
    Component { id:picker; ProfileGate { visible:true } }
    TestCase {
        name:"ProfileIntro"
        when:windowShown
        property var gate:null
        function item(name) { return findChild(gate,"profile"+name) }
        function checkPrompt(name) {
            const field=item(name)
            verify(field.activeFocus && field.length===0,name)
            // Check the label drawn by the Basic style, not just its value.
            tryVerify(()=>field.children.some(child=>child.visible && child.width>0 &&
                child.text===field.placeholderText),1000,name+" prompt missing on focus")
        }
        function launch(remote=false,width=800,height=560) {
            owner.remote=remote
            gate=createTemporaryObject(picker,root,{width,height})
            verify(gate)
            gate.requestActivate()
            tryVerify(()=>gate.active)
            if (gate.ready) tryVerify(()=>item(gate.first ? "Submit" : "Pin").activeFocus)
            compare(owner.calls.length,1)
            compare(owner.calls[0].op,"list")
        }
        function cleanup() {
            if (gate) gate.close()
            gate=null
            owner.calls=[]
            owner.deny=false
            owner.roster={people:[],admins:[],last:""}
        }
        function test_remoteSetup() {
            launch(true,960,540)
            verify(item("Cue").text.includes("Gyro"))
            const primary=()=>item("Submit").mapToItem(gate.contentItem,0,0)
            verify(waitForPolish(gate))
            const welcomeButton=primary()
            keyClick(Qt.Key_Down)
            verify(item("Learn").activeFocus)
            keyClick(Qt.Key_Return)
            tryVerify(()=>item("Help").opened)
            keyClick(Qt.Key_Escape)
            tryVerify(()=>!item("Help").visible)
            keyClick(Qt.Key_Up)
            keyClick(Qt.Key_Return)
            checkPrompt("Name")
            verify(!item("Pin").visible)
            verify(waitForPolish(gate))
            compare(primary(),welcomeButton)
            // Installed TV journey. Pick the first letter, then OK.
            keyClick(Qt.Key_Return)
            keyClick(Qt.Key_Return)
            for (let i=0;i<5;i++) keyClick(Qt.Key_Right)
            for (let i=0;i<4;i++) keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Return)
            compare(item("Name").text,"A")
            verify(item("Pin").activeFocus)
            verify(waitForPolish(gate))
            compare(primary(),welcomeButton)
            verify(item("Ownership").visible && item("Ownership").text.includes("Admin") &&
                   item("Ownership").text.includes("Library"))
            for (const field of ["Pin","Repeat"]) {
                checkPrompt(field)
                compare(owner.calls.length,1)
                for (const key of [Qt.Key_Return,Qt.Key_Return,Qt.Key_Right,Qt.Key_Return,
                         Qt.Key_Right,Qt.Key_Return,Qt.Key_Down,Qt.Key_Return,Qt.Key_Down,Qt.Key_Return,
                         Qt.Key_Left,Qt.Key_Return,Qt.Key_Right,Qt.Key_Down,Qt.Key_Return]) keyClick(key)
            }
            compare(owner.calls.length,2)
            compare(owner.calls[1].op,"create")
            compare(owner.calls[1].role,"admin")
            verify(owner.calls[1].valid)
            compare(item("Pin").length+item("Repeat").length,0)
        }
        function test_backAndHelp() {
            launch()
            item("Submit").click()
            item("Submit").click()
            verify(!!gate.warning && item("Name").activeFocus)
            item("Name").text="River"
            keyClick(Qt.Key_Return)
            item("Pin").text="123456"
            item("Learn").click()
            tryVerify(()=>item("Help").opened)
            keyClick(Qt.Key_Return)
            tryVerify(()=>!item("Help").visible)
            compare(item("Pin").length,6)
            keyClick(Qt.Key_Escape)
            verify(item("Name").activeFocus)
            compare(item("Name").text,"River")
            compare(item("Pin").length,0)
            item("Back").click()
            verify(gate.welcome)
            compare(owner.calls.length,1)
        }
        function test_skipRequiresProfile() {
            launch(false,320,420)
            keyClick(Qt.Key_Left)
            keyClick(Qt.Key_Return)
            verify(item("Name").visible && item("Pin").visible && item("Repeat").visible)
            function checkForm() {
                verify(waitForPolish(gate))
                let bottom=0
                for (const name of ["Ownership","Name","Pin","Repeat","Submit","Learn"]) {
                    const field=item(name)
                    verify(field.visible,name)
                    const y=field.mapToItem(gate.contentItem,0,0).y
                    verify(y>=bottom,name+" overlaps the preceding control")
                    bottom=y+field.height
                    verify(bottom<=gate.height,name+" extends below the window")
                }
            }
            checkForm()
            checkPrompt("Name")
            item("Submit").click()
            item("Name").text="Fern"
            item("Pin").text="1234"
            item("Repeat").text="1234"
            item("Submit").click()
            item("Pin").text="123456"
            item("Submit").click()
            compare(item("Repeat").length,0)
            compare(owner.calls.length,1)
            owner.deny=true
            item("Repeat").text="123456"
            item("Submit").click()
            compare(owner.calls.length,2)
            verify(!!gate.warning)
            checkForm()
            compare(item("Pin").length+item("Repeat").length,0)
        }
        function test_existingProfiles() {
            const people=[{id:"adult",name:"Alex"},{id:"member",name:"Robin"}]
            owner.roster={people,admins:[people[0]],last:"member"}
            launch()
            verify(!item("Cue").visible && !item("Learn").visible)
            checkPrompt("Pin")
            item("Pin").text="246810"
            owner.deny=true
            keyClick(Qt.Key_Return)
            compare(owner.calls[1].op,"unlock")
            compare(owner.calls[1].id,"member")
            compare(item("Pin").length,0)
            item("More").click()
            verify(item("Admin").activeFocus)
            keyClick(Qt.Key_Down)
            verify(item("Current").activeFocus)
            item("Current").text="246810"
            item("Role").currentIndex=1
            item("Name").text="Alexis"
            item("Pin").text="012345"
            item("Repeat").text="012345"
            item("Submit").click()
            compare(owner.calls[2].role,"child")
            verify(owner.calls[2].authorized)
            compare(item("Current").length+item("Pin").length+item("Repeat").length,0)
        }
        function test_rosterError() {
            owner.roster={error:"Profiles unavailable"}
            launch()
            verify(!gate.first && !item("Submit").visible)
            gate.submit()
            compare(owner.calls.length,1)
        }
    }
}
