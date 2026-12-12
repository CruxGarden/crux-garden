from pathlib import Path
def edit(file, before, after):
 p=Path(file)
 s=p.read_text()
 assert s.count(before)==1,(file,before)
 p.write_text(s.replace(before,after))
edit("CMakeLists.txt","Main.qml Orb.qml Presence.qml","Main.qml Orb.qml Presence.qml Gestures.qml")
edit("Gestures.qml","required property Presence driver","required property var driver")
edit("../../../packages/garden-ui/src/lib/moods/garden-dark.ts",'  personaTemperament: "Serene",','''  personaTemperament: "Serene",
  personaExpression: "1",
  personaAutonomy: "on",''')
edit("host.h",'k == "personaRituals"', 'k == "personaRituals" || k == "personaAutonomy"')
edit("host.h",'(k == "personaDensity" && x > 2)', '(k == "personaExpression" && x > 1.25) ||\n            (k == "personaDensity" && x > 2)')
edit('studio.json','  "personalities":', '''  "gestures": ["greet", "nod", "ponder", "recall", "discover", "settle"],
  "personalities":''')
edit("Presence.qml","    property bool asleep: false",'''    property bool asleep: false
    property alias gesture: response
    Gestures {
        id: response
        driver: root
    }
    onModeChanged: response.react(mode)
    onAsleepChanged: response.rest(asleep)''')
edit("Presence.qml","        charge = eclipse = sleeping = touch = melt = ritualTime = 0;","        response.reset();\n        charge = eclipse = sleeping = touch = melt = ritualTime = 0;")
edit("Presence.qml","        const orbitDt = dt * next.rotationRate;",'''        response.advance(dt*Math.max(.12,Math.min(3,Number(mood.motionScale))),next.level);
        const orbitDt = dt * next.rotationRate * response.drive;''')
edit("Orb.qml","    readonly property real turn: m.roll","""    readonly property var gesture: driver.gesture
    readonly property real turn: m.roll + gesture.pose.z
    property vector4d expression: Qt.vector4d(gesture.light.x, gesture.light.y, gesture.light.z, gesture.pose.w)""")
edit("Orb.qml","Qt.vector4d(m.yaw, m.pitch, m.incline, driver.charge)","Qt.vector4d(m.yaw + gesture.pose.x, m.pitch + gesture.pose.y, m.incline, driver.charge)")
edit("Orb.qml","Qt.vector4d(pulse, m.level,","Qt.vector4d(pulse + gesture.breath, m.level,")
edit('gyro.frag','    vec4 eventPhase;','    vec4 expression; // traveling light per hoop, convergence in the local frame\n    vec4 eventPhase;')
edit('gyro.frag','    float align=max(eventPhase.x,eventPhase.z);','''    // Steer the actual ring planes around their common center. Independent
    // radii and the underlying phase are preserved even during a deep bow.
    if(expression.w>0.){
        vec3 aim=orbit(vec3(0.,0.,1.),inner,0.);
        for(int i=0;i<3;i++)
            planes[i]=normalize(mix(planes[i],aim,expression.w));
    }
    float align=max(eventPhase.x,eventPhase.z);''')
edit('gyro.frag','                rgb=tone*mix(.75,1.1,finish[i]*.74)*(.99-.16*v.y);','                rgb=tone*mix(.75,1.1,finish[i]*.74)*(.99-.16*v.y)+highlight.rgb*.22*expression[i];')
edit('gyro.frag','        front=p.z;', '''        if(expression[id]>0.){
            float path=phase-2.*cycle-pose[id]+float(id)*2.094;
            float bead=pow(.5+.5*cos(path*2.),9.);
            mat+=mix(dye,highlight.rgb,.56)*expression[id]*(.15+.67*bead+.12*rim);
            strength+=expression[id]*(.52+.81*bead);
        }
        front=p.z;''')
edit("Main.qml",'    function startRotation(rate) {','''    function perform(key) {
        if (!catalog.studio.gestures.includes(key)) return;
        soul.gesture.play(key);
    }
    function startRotation(rate) {''')
edit('Main.qml','        if (typeof e.speed === "number" && host.validRotationRate(e.speed))','''        if (catalog.studio.personalities.includes(e.temperament))
            change("personaTemperament", e.temperament);
        if (typeof e.speed === "number" && host.validRotationRate(e.speed))''')
edit('Main.qml','        if (e.state === undefined && typeof e.level !== "number" && typeof e.text !== "string")','        if (e.state === undefined && typeof e.level !== "number" && typeof e.text !== "string" && !catalog.studio.gestures.includes(e.gesture))')
edit('Main.qml','        if (typeof e.level === "number" && isFinite(e.level))','        if (e.gesture !== undefined) perform(e.gesture);\n        if (typeof e.level === "number" && isFinite(e.level))')
edit('Main.qml','                else\n                    win.change(pick.token, pick.options[i]);','''                else {
                    win.change(pick.token, pick.options[i]);
                    if (pick.token === "personaTemperament")
                        win.perform("greet");
                }''')
p=Path("Main.qml")
s=p.read_text()
i=s.index('                Section {\n                    title: "Character"')
j=s.index('                    Row {',i)
s=s[:i]+s[j:]
s=s.replace('                    title: "Signature"', '                    title: "Signature"')
s=s[:i]+'''                Section {
                    title: "Signature"
'''+s[i:]
s=s.replace('                Section {\n                    title: "Rotation"', '''                Section {
                    title: "Personality"
                    expanded: true
                    Pick {
                        label: "Temperament"
                        token: "personaTemperament"
                        options: catalog.studio.personalities
                    }
                    Dial {
                        label: "Expressiveness"
                        token: "personaExpression"
                        limit: 1.25
                    }
                    Grid {
                        width: parent.width
                        columns: 3
                        spacing: 5
                        Repeater {
                            model: catalog.studio.gestures
                            Action {
                                required property string modelData
                                width: (parent.width - 10) / 3
                                text: modelData[0].toUpperCase() + modelData.slice(1)
                                chosen: soul.gesture.action === modelData
                                enabled: soul.gesture.enabled && !soul.asleep && !soul.paused
                                onClicked: {
                                    win.preview = false;
                                    win.perform(modelData);
                                }
                            }
                        }
                    }
                    Row {
                        spacing: 6
                        Action {
                            text: "Spontaneous gestures"
                            chosen: win.mood.personaAutonomy === "on"
                            onClicked: win.change("personaAutonomy",chosen ? "off" : "on")
                        }
                        Action {
                            text: soul.asleep ? "Wake" : "Sleep"
                            chosen: soul.asleep
                            onClicked: soul.asleep = !soul.asleep
                        }
                    }
                }
                Section {
                    title: "Rotation"''')
i=s.index('                    title: "Signature"')
j=s.index('                        Action {\n                            text: "Alignments"',i)
s=s[:s.index('                        Action {',i)]+s[j:]
p.write_text(s)
