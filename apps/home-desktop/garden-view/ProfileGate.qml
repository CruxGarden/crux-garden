pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C
import QtQuick.Layouts
import "Palettes.js" as Palette

Window {
    id: gate
    title: qsTr("Profiles")
    width: 800; height: 560
    minimumWidth: 320; minimumHeight: 420
    readonly property var finishColors: Palette.surfaces(Palette.solar(Palette.lightHours[5]),0,0,0)
    readonly property var sky: Palette.daylight
    readonly property var mood: ({family:picker.font.family})
    readonly property bool immediate: true
    color: finishColors.inset
    property var roster: ({people:[],admins:[],last:""})
    property bool creating: !roster.people.length
    readonly property bool adding: creating && roster.people.length>0
    // Only an empty, successfully read roster starts setup. The guide is
    // local to this window, before a private owner or AI service exists.
    property bool ready: false
    readonly property bool first: ready && !roster.people.length
    property string step: "welcome"
    readonly property bool welcome: first && step==="welcome"
    readonly property bool naming: first && step==="name"
    readonly property bool settingPin: first && (step==="pin" || step==="form")
    readonly property int padWidth: 296 // ProfilePad, either six letters or three digits per row.
    readonly property bool wideSetup: first && remote && width>=620
    property string warning: ""
    property var entry: null
    readonly property bool remote: profileGate.remote
    function showStep(next) {
        warning=""
        entry=null
        if (next==="welcome" || next==="name") { pin.clear(); repeatPin.clear() }
        step=next
        if (welcome) submitButton.forceActiveFocus(Qt.TabFocusReason)
        else if (username.visible) username.forceActiveFocus(Qt.TabFocusReason)
        else pin.forceActiveFocus(Qt.TabFocusReason)
    }
    function previous() {
        if (first && !welcome) showStep(step==="pin" ? "name" : "welcome")
    }
    function nextField() {
        if (!username.text.trim()) {
            warning=qsTr("Enter your name.")
            username.forceActiveFocus()
        } else if (naming) showStep("pin")
        else pin.forceActiveFocus()
    }
    function submit() {
        if (!ready) return
        warning=""
        if (first && (!username.text.trim() || pin.length<6)) {
            if (!username.text.trim()) nextField()
            else { warning=qsTr("Choose a 6–12 digit PIN."); pin.forceActiveFocus() }
            return
        }
        if (creating && pin.text!==repeatPin.text) {
            warning=qsTr("PINs don’t match")
            repeatPin.clear()
            repeatPin.forceActiveFocus()
            return
        }
        const input=creating ? {op:"create",name:username.text,pin:pin.text,
            role:adding ? role.currentValue : "admin",
            authorizer:adding ? admin.currentValue : "",pinForCurrent:currentPin.text}
            : {op:"unlock",id:picker.currentValue,pin:pin.text}
        const result=profileGate.transact(input)
        pin.clear(); repeatPin.clear(); currentPin.clear()
        if (result.error) {
            warning=result.error
            if (currentPin.visible) currentPin.forceActiveFocus()
            else pin.forceActiveFocus()
        }
    }
    Component.onCompleted: {
        const result=profileGate.transact({op:"list"})
        if (result.error) { warning=result.error; return }
        roster=result
        ready=true
        admin.currentIndex=Math.max(0,result.admins.findIndex(p=>p.id===result.last))
        picker.currentIndex=Math.max(0,result.people.findIndex(p=>p.id===result.last))
        if (first) showStep("welcome")
        else pin.forceActiveFocus()
    }
    function advance(field) {
        if (remote && !field.length) pad.focusAt(0)
        else if (field===currentPin) role.forceActiveFocus()
        else if (field===username && first) nextField()
        else if (field===username) pin.forceActiveFocus()
        else if (field===pin && creating) repeatPin.forceActiveFocus()
        else submit()
    }
    component Field: C.TextField {
        id:field
        Layout.fillWidth:true
        Layout.preferredHeight:44
        Accessible.name:placeholderText
        // Centered Qt fields hide the prompt as soon as the field takes focus.
        leftPadding:18; rightPadding:18
        font.pixelSize:18
        color:surface.ink; placeholderTextColor:surface.secondary
        background:ControlFrost {
            id:surface; mood:gate.finishColors; bright:false; resting:true
            keyboard:field.activeFocus || (pad.activeFocus && gate.entry===field)
        }
        onActiveFocusChanged:if (activeFocus) gate.entry=field
        onAccepted:gate.advance(field)
        Keys.onSelectPressed:e=>{ if (!e.isAutoRepeat) gate.advance(field) }
        Keys.onRightPressed:e=>{
            e.accepted=gate.remote && cursorPosition===length
            if (e.accepted) pad.focusAt(0)
        }
    }
    component Picker: C.ComboBox {
        Keys.onReturnPressed:e=>{
            e.accepted=gate.remote && !popup.visible
            if (e.accepted) popup.open()
        }
    }
    component Secret: Field {
        maximumLength:12
        echoMode:TextInput.Password
        passwordMaskDelay:0
        inputMethodHints:Qt.ImhDigitsOnly | Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
        validator:RegularExpressionValidator { regularExpression:/[0-9]{0,12}/ }
    }
    component Cue: C.Label {
        Layout.fillWidth:true
        horizontalAlignment:Text.AlignHCenter
        textFormat:Text.PlainText; wrapMode:Text.Wrap
        font.pixelSize:gate.sky.appLabelSize
        color:gate.finishColors.nightSelectedInk
    }
    C.Popup {
        id:help
        objectName:"profileHelp"
        parent:C.Overlay.overlay
        anchors.centerIn:parent
        width:Math.min(360,gate.width-24)
        padding:18; modal:true; focus:true
        onOpened:done.forceActiveFocus(Qt.TabFocusReason)
        onClosed:learn.forceActiveFocus(Qt.TabFocusReason)
        background:Rectangle { color:gate.finishColors.panel; radius:gate.sky.sheetRadius }
        contentItem:ColumnLayout {
            spacing:14
            Cue {
                text:gate.welcome ? qsTr("I can guide you offline, even with AI off. Setup won’t turn on your microphone or connect an account.") :
                     gate.naming ? qsTr("People here will see your name when choosing a profile. As Admin you can add people and manage their access.") :
                     qsTr("Your PIN controls access in this app. Keep it private and protect your device account. There’s no PIN reset.")
            }
            RouteButton {
                id:done; host:gate; Layout.fillWidth:true
                text:qsTr("Back"); glyph:"back"; showLabel:true
                onClicked:help.close()
                Keys.onBackPressed:help.close()
            }
        }
    }
    GridLayout {
        anchors.centerIn:parent
        Keys.onEscapePressed:e=>{
            e.accepted=gate.first && !gate.welcome
            if (e.accepted && !e.isAutoRepeat) gate.previous()
        }
        Keys.onBackPressed:e=>{
            e.accepted=gate.first && !gate.welcome
            if (e.accepted && !e.isAutoRepeat) gate.previous()
        }
        columns:gate.width>=660 || gate.wideSetup ? 2 : 1
        columnSpacing:22
        ColumnLayout {
            Layout.preferredWidth:Math.min(gate.first ? 350 : 300,
                                          gate.width-(gate.wideSetup ? gate.padWidth+44 : 40))
            Layout.preferredHeight:gate.first ? Math.min(400,gate.height-24) : -1
            Layout.alignment:Qt.AlignHCenter
            spacing:gate.adding || gate.first ? 6 : 10
            Item { visible:gate.first; Layout.fillHeight:true }
            RouteGlyph {
                visible:!gate.adding && !gate.settingPin && !(gate.welcome && gate.wideSetup)
                Layout.alignment:Qt.AlignHCenter
                Layout.preferredHeight:44; Layout.preferredWidth:44
                glyph:gate.welcome ? "orbit" : "account"; ink:gate.finishColors.nightSelectedInk
            }
            Cue {
                objectName:"profileCue"
                // Skip goes directly to the form. Keep the ownership and PIN
                // guidance in view without repeating the introduction.
                visible:gate.first && gate.step!=="form"
                font.pixelSize:gate.welcome ? gate.sky.eventSize : gate.sky.topicTitle
                text:gate.welcome ? qsTr("I’m Gyro.\nLet’s set up your Home.") :
                     gate.naming ? qsTr("What’s your name?") : qsTr("Your PIN opens your private space.")
            }
            Cue {
                objectName:"profileOwnership"
                visible:gate.first && !gate.welcome
                text:gate.naming ? qsTr("This name appears on the profile picker.") :
                     qsTr("Your Admin profile will own any existing Library on this device.")
            }
            Picker {
                id:picker; objectName:"profilePicker"
                visible:!gate.creating
                Layout.fillWidth:true
                textRole:"name"; valueRole:"id"; model:gate.roster.people
                Accessible.name:qsTr("Profile")
                onActivated:{ pin.clear(); pin.forceActiveFocus() }
                Keys.onDownPressed:e=>{
                    e.accepted=!popup.visible
                    if (e.accepted) pin.forceActiveFocus()
                }
            }
            Picker {
                id:admin; objectName:"profileAdmin"
                visible:gate.adding; Layout.fillWidth:true
                textRole:"name"; valueRole:"id"; model:gate.roster.admins
                Accessible.name:qsTr("Authorizing admin")
                displayText:qsTr("Admin · %1").arg(currentText)
                onActivated:{ currentPin.clear(); currentPin.forceActiveFocus() }
                Keys.onDownPressed:e=>{
                    e.accepted=!popup.visible
                    if (e.accepted) currentPin.forceActiveFocus()
                }
            }
            Secret {
                id:currentPin; objectName:"profileCurrent"
                visible:gate.adding
                placeholderText:qsTr("Admin PIN")
                KeyNavigation.up:admin
                KeyNavigation.down:role
            }
            Picker {
                id:role; objectName:"profileRole"
                visible:gate.adding; Layout.fillWidth:true
                Accessible.name:qsTr("New profile role")
                textRole:"label"; valueRole:"value"
                model:[{label:qsTr("Member"),value:"member"},{label:qsTr("Child"),value:"child"},
                       {label:qsTr("Admin"),value:"admin"}]
                onActivated:username.forceActiveFocus()
                KeyNavigation.up:currentPin
                KeyNavigation.down:username
            }
            Field {
                id:username; objectName:"profileName"; maximumLength:40
                visible:gate.adding || gate.naming || (gate.first && gate.step==="form")
                placeholderText:qsTr("Name")
                KeyNavigation.down:gate.naming ? submitButton : pin
            }
            Secret {
                id:pin; objectName:"profilePin"
                visible:gate.ready && (!gate.first || gate.settingPin)
                placeholderText:gate.settingPin ? qsTr("New PIN") : gate.creating ? qsTr("New PIN · 6–12 digits") : qsTr("PIN")
                KeyNavigation.up:gate.creating ? (username.visible ? username : null) : picker
                KeyNavigation.down:gate.creating ? repeatPin : submitButton
            }
            Secret {
                id:repeatPin; objectName:"profileRepeat"; visible:gate.adding || gate.settingPin
                placeholderText:qsTr("Repeat PIN")
                KeyNavigation.down:submitButton
            }
            Cue {
                visible:!!gate.warning || gate.settingPin
                text:gate.warning || qsTr("Use 6–12 digits. There’s no PIN reset.")
            }
            Item { visible:gate.first; Layout.fillHeight:true }
            RowLayout {
                Layout.fillWidth:true
                visible:gate.ready
                RouteButton {
                    id:back; host:gate; objectName:"profileBack"
                    visible:gate.first
                    Layout.fillWidth:true; Layout.preferredHeight:44; Layout.preferredWidth:1
                    text:gate.welcome ? qsTr("Skip") : qsTr("Back")
                    hint:gate.welcome ? qsTr("Skip introduction") : text
                    onClicked:gate.welcome ? gate.showStep("form") : gate.previous()
                    KeyNavigation.right:submitButton
                    KeyNavigation.up:gate.naming ? username : gate.settingPin ? repeatPin : null
                    KeyNavigation.down:learn
                }
                RouteButton {
                    id:submitButton; objectName:"profileSubmit"
                    Layout.fillWidth:true; Layout.preferredHeight:44; Layout.preferredWidth:1
                    host:gate; text:gate.welcome || gate.naming ? qsTr("Next") :
                                      gate.creating ? qsTr("Create profile") : qsTr("Unlock")
                    chosen:true
                    onClicked:{
                        if (gate.welcome) gate.showStep("name")
                        else if (gate.naming) gate.nextField()
                        else gate.submit()
                    }
                    KeyNavigation.left:gate.first ? back : null
                    KeyNavigation.up:gate.welcome ? null : gate.naming ? username : gate.creating ? repeatPin : pin
                    KeyNavigation.down:gate.first ? learn : more
                }
            }
            RouteButton {
                id:learn; host:gate; objectName:"profileLearn"
                Layout.alignment:Qt.AlignHCenter
                visible:gate.first
                glyph:"meta"; text:qsTr("Learn more"); showLabel:true
                onClicked:help.open()
                KeyNavigation.up:submitButton
            }
            RouteButton {
                id:more; objectName:"profileMore"; Layout.alignment:Qt.AlignHCenter
                visible:gate.roster.people.length>0
                host:gate; text:gate.creating ? qsTr("Back") : qsTr("Add profile")
                onClicked: {
                    currentPin.clear(); pin.clear(); repeatPin.clear(); username.clear()
                    gate.warning=""
                    gate.creating=!gate.creating
                    role.currentIndex=0
                    if (gate.creating) admin.forceActiveFocus()
                    else pin.forceActiveFocus()
                }
            }
        }
        // Reserve the remote keyboard's column so Next and Back stay put.
        RouteGlyph {
            visible:gate.welcome && gate.wideSetup
            Layout.alignment:Qt.AlignCenter
            Layout.preferredWidth:gate.padWidth
            Layout.preferredHeight:gate.sky.icons.focus.iconSize
            sourceSize:Qt.size(gate.sky.icons.focus.iconSize,gate.sky.icons.focus.iconSize)
            fillMode:Image.PreserveAspectFit
            glyph:"orbit"; ink:gate.finishColors.nightSelectedInk
        }
        ProfilePad {
            id:pad
            visible:gate.remote && !!gate.entry
            Layout.alignment:Qt.AlignHCenter
            entry:gate.entry; host:gate; letters:gate.entry===username
            onDone:accepted=>{
                const field=gate.entry
                field.forceActiveFocus(Qt.TabFocusReason)
                if (accepted) gate.advance(field)
            }
        }
    }
}
