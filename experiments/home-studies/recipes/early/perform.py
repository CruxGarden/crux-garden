from pathlib import Path
p=Path("main.cpp")
s=p.read_text().replace('  const bool scenery =', '''  const bool personalities=args.contains("--personality-movie");
  const bool living=args.contains("--living-movie");
  const bool scenery =''').replace('  const bool film = speeds ||','  const bool film = personalities || living || speeds ||').replace('  engine.rootContext()->setContextProperty("fastMovie", fast);','''  engine.rootContext()->setContextProperty("performanceMode",QString(personalities?"personalities":living?"living":""));
  engine.rootContext()->setContextProperty("fastMovie", fast);''').replace('  double rate = 1;', '''  QString character;
  for (const auto &arg : args)
    if (arg.startsWith("--temperament=")) {
      character=arg.mid(14);
      if(!catalog["studio"].toMap()["personalities"].toStringList().contains(character) ||
         !QMetaObject::invokeMethod(window,"change",Q_ARG(QVariant,QString("personaTemperament")),Q_ARG(QVariant,character)))return 1;
    }
  double rate = 1;''')
s=s.replace('save(studio && customSpeed', 'save(studio && !character.isEmpty()?"evidence/personality.png":studio && customSpeed')
s=s.replace('const QString path = fast','const QString path = personalities ? "evidence/Personalities.mp4" : living ? "evidence/Living.mp4" : fast')
p.write_text(s)
print(len('--temperament='))
p=Path('Main.qml')
s=p.read_text().replace('    readonly property int storyDuration: fastMovie ?', '''    Performance {
        id: show
        stage: win
        driver: soul
    }
    readonly property int storyDuration: show.active ? show.duration : fastMovie ?''').replace('        if (speedGrid) {\n            for (let i = 0; i < comparisons.count; i++)\n                comparisons.itemAt(i).driver.advance(dt);','''        if (show.active) {
            show.advance(dt);
        } else if (speedGrid) {
            for (let i = 0; i < comparisons.count; i++)
                comparisons.itemAt(i).driver.advance(dt);''')
s=s.replace('            visible: speedMovie ? !speedGrid', '            visible: show.active ? show.comparison : speedMovie ? !speedGrid').replace('            text: speedMovie ? Number((32', '            text: show.active ? show.label : speedMovie ? Number((32').replace('            visible: !speedGrid\n            text: {','            visible: !speedGrid && (!show.active || show.comparison)\n            text: {\n                if(show.active)return win.mood.personaTemperament;')
s=s.replace('            visible: !speedGrid\n            anchors.fill: parent','            visible: !speedGrid\n            anchors.fill: parent')
s=s.replace('            horizontalAlignment: Text.AlignHCenter\n        }\n    }\n    Rectangle {\n        id: sidebar', '''            horizontalAlignment: Text.AlignHCenter
        }
        Rectangle {
            anchors.fill:parent
            visible: show.comparison && show.fade<1
            color: win.mood.bg
            opacity:1-show.fade
        }
    }
    Rectangle {
        id: sidebar''')
p.write_text(s)
p=Path('CMakeLists.txt')
p.write_text(p.read_text().replace('Presence.qml Gestures.qml','Presence.qml Gestures.qml Performance.qml'))
