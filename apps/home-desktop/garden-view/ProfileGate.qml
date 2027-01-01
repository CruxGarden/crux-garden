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
    readonly property var finishColors: Palette.surfaces(Palette.solar(Palette.lightHours[4]),0,0,0)
    readonly property var sky: Palette.daylight
    readonly property var mood: ({family:picker.font.family})
    readonly property bool immediate: true
    color: finishColors.inset
    property var roster: ({people:[],admins:[],last:""})
    property bool creating: !roster.people.length
    readonly property bool adding: creating && roster.people.length>0
    property string warning: ""
    property var entry: null
    readonly property bool remote: profileGate.remote
    function submit() {
        warning=""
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
        admin.currentIndex=Math.max(0,result.admins.findIndex(p=>p.id===result.last))
        picker.currentIndex=Math.max(0,result.people.findIndex(p=>p.id===result.last))
        if (creating) username.forceActiveFocus()
        else pin.forceActiveFocus()
    }
    function advance(field) {
        if (remote && !field.length) pad.focusAt(0)
        else if (field===currentPin) role.forceActiveFocus()
        else if (field===username) pin.forceActiveFocus()
        else if (field===pin && creating) repeatPin.forceActiveFocus()
        else submit()
    }
    component Field: C.TextField {
        id:field
        Layout.fillWidth:true
        Layout.preferredHeight:44
        Accessible.name:placeholderText
        horizontalAlignment:Text.AlignHCenter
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
    GridLayout {
        anchors.centerIn:parent
        columns:gate.width>=660 ? 2 : 1
        columnSpacing:22
        ColumnLayout {
            Layout.preferredWidth:Math.min(300,gate.width-40)
            Layout.alignment:Qt.AlignHCenter
            spacing:gate.adding ? 5 : 10
            RouteGlyph {
                visible:!gate.adding
                Layout.alignment:Qt.AlignHCenter
                Layout.preferredHeight:44; Layout.preferredWidth:44
                glyph:"account"; ink:gate.finishColors.nightSelectedInk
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
                id:username; objectName:"profileName"; visible:gate.creating; maximumLength:40
                placeholderText:qsTr("Name")
                KeyNavigation.down:pin
            }
            Secret {
                id:pin; objectName:"profilePin"
                placeholderText:gate.creating ? qsTr("New PIN · 6–12 digits") : qsTr("PIN")
                KeyNavigation.up:gate.creating ? username : picker
                KeyNavigation.down:gate.creating ? repeatPin : submitButton
            }
            Secret {
                id:repeatPin; objectName:"profileRepeat"; visible:gate.creating
                placeholderText:qsTr("Repeat PIN")
                KeyNavigation.down:submitButton
            }
            C.Label {
                visible:!!text; text:gate.warning; textFormat:Text.PlainText
                Layout.fillWidth:true; wrapMode:Text.Wrap; horizontalAlignment:Text.AlignHCenter
                color:gate.finishColors.nightSelectedInk
            }
            RouteButton {
                id:submitButton
                Layout.fillWidth:true; Layout.preferredHeight:44
                host:gate; text:gate.creating ? qsTr("Create profile") : qsTr("Unlock")
                chosen:true; onClicked:gate.submit()
                KeyNavigation.up:gate.creating ? repeatPin : pin
                KeyNavigation.down:more
            }
            RouteButton {
                id:more; Layout.alignment:Qt.AlignHCenter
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
