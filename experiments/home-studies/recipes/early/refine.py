from pathlib import Path
p=Path('Gestures.qml')
s=p.read_text().replace('    id: body','    objectName: "gestures"').replace('    property real previousLevel: 0','''    property real previousLevel: 0
    property point focus

    // Keep taps separate from view manipulation. A diagonal tap turns the
    // mechanism in both axes, even when the view was already rotated.
    function orient(x,y) {
        if (!enabled || driver.asleep || driver.paused) return;
        focus = Qt.point(x,y);
        play("touch");
    }''').replace('        action = "";\n        age = quiet','        action = "";\n        spontaneous = false;\n        age = quiet')
s=s.replace('        if (!action && !follow && attention < .0001 && previousLevel < .0001 && !pose.length() && !light.length())','        if (!action && !follow && attention < .0001 && previousLevel < .0001 && !pose.length() && !light.length() && drive === 1 && breath === 0)')
s=s.replace('        case "listening":\n            // Open the orbits, listen, then settle into the held state.\n            scale = .84; align = .17*a; brake = .82*a; inward = true;', '''        case "touch":
            scale = .19; turn = -.49*focus.x*a; tilt = .49*focus.y*a+.11*b;
            align = .11*a; brake = .44*a; spark = .46;
            break;
        case "listening":
            // The same invitation can elicit a still, open posture, a
            // double take, a bow, a rocking turn or a slow sideways glance.
            inward = true;
            brake = .77*a;
            if (character === "Curious") {
                turn = .25*a; bank = .31*b; scale = .92;
            } else if (character === "Dignified") {
                scale = .86; tilt = .18*a; brake = .91*a;
            } else if (character === "Playful") {
                align = -.16*a; turn = -.31*b; scale = .92; brake = .42*a;
            } else if (character === "Mysterious") {
                turn = -.32*a; scale = .82; brake = .84*b;
            } else {
                align = .15*a; scale = .79;
            }''')
s=s.replace('scale = .41; tilt = .49*a-.14*b; align = .22*a;', 'scale = .39; tilt = .64*a-.17*b; align = .1*a;')
s=s.replace('scale = .53; align = .42*a;', 'scale = .63; align = .21*a;').replace('scale = .63; turn = -.23*b; align = .47*arc(t,.42,1.61,2.89);','scale = .71; turn = -.29*b; align = .24*arc(t,.42,1.61,2.89);')
s=s.replace('scale = .73; tilt = -.26*b; align = .42*arc(t,0,.51,1.34);','scale = .81; tilt = -.32*b; align = .25*arc(t,0,.51,1.34);')
s=s.replace('Math.min(.94, gain*(scale*shape[3]+align)+strength*.2*attention)','Math.max(0, Math.min(.94, gain*(scale*shape[3]+align)+strength*.11*attention))')
s=s.replace('        let shape = signature(t);','        const shape = signature(t);')
p.write_text(s)
p=Path('Main.qml')
s=p.read_text().replace('        id: soul\n','        id: soul\n        objectName: "presence"\n')
s=s.replace('        if (!catalog.studio.gestures.includes(key)) return;', '        if (!catalog.studio.gestures.includes(key)) return;')
s=s.replace('            property point origin\n','            property point origin\n            property point press\n')
s=s.replace('''                const r = Math.hypot(mouse.x - width / 2, mouse.y - height / 2) / (Math.min(width, height) * large.viewport.w);
                if (r <= 1.1)
                    win.pluck(r < .50 ? 0 : r < .85 ? 1 : 2);''','''                if (Math.hypot(mouse.x-press.x,mouse.y-press.y)>Qt.styleHints.startDragDistance)
                    return;
                const unit = Math.min(width,height)*large.viewport.w;
                const x = (mouse.x-width/2)/unit, y = (mouse.y-height/2)/unit;
                const r = Math.hypot(x,y);
                if (r <= 1.1) {
                    win.pluck(r < .50 ? 0 : r < .85 ? 1 : 2);
                    soul.gesture.orient(x,y);
                }''')
s=s.replace('onPressed: mouse => origin = Qt.point(mouse.x, mouse.y)','onPressed: mouse => press = origin = Qt.point(mouse.x, mouse.y)')
s=s.replace('        if (!soul.still)\n            soul.touch = 1;', '        if (!soul.still && !soul.asleep)\n            soul.touch = 1;')
s=s.replace('if (!soul.still && !soul.paused)\n            soul.touch', 'if (!soul.still && !soul.paused && !soul.asleep)\n            soul.touch')
p.write_text(s)
p=Path('Presence.qml')
s=p.read_text().replace('if (!paused && !still) {','if (!paused && !still && !asleep) {')
p.write_text(s)
p=Path('gyro.frag')
s=p.read_text().replace('(.15+.67*bead+.12*rim)','(.078+.47*bead+.074*rim)').replace('(.52+.81*bead)','(.39+.69*bead)')
p.write_text(s)
p=Path('main.cpp')
s=p.read_text().replace('  if (args.contains("--events"))','''  // Prime the opening pose before the first captured frame.
  if ((personalities || living) &&
      !QMetaObject::invokeMethod(window, "tick", Q_ARG(QVariant, 0.0)))
    return 1;
  if (args.contains("--events"))''')
p.write_text(s)
