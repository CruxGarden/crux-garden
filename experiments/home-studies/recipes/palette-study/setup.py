from pathlib import Path
p=Path('main.cpp')
s=p.read_text().replace('  engine.load(QUrl("qrc:/Main.qml"));','''  engine.rootContext()->setContextProperty("colorStudy",qEnvironmentVariableIsSet("PALETTES"));
  engine.rootContext()->setContextProperty("brandStudy",qEnvironmentVariableIsSet("LOCKUPS"));
  engine.load(QUrl("qrc:/Main.qml"));''')
s=s.replace('      if(qEnvironmentVariableIsSet("CHECK_ANGLES")){','''      if(qEnvironmentVariableIsSet("SWATCH_STILLS")){
        for(int k=0; k<=4; ++k){
          if(k)for(int j=0;j<95;j++)QMetaObject::invokeMethod(window,"tick",Q_ARG(QVariant,1./60));
          if(!window->grabWindow().save(QString("study-%1.png").arg(k))){app.exit(1);return;}
        }
        app.exit(0); return;
      }
      if(qEnvironmentVariableIsSet("CHECK_ANGLES")){''')
p.write_text(s)
p=Path("Main.qml")
s=p.read_text().replace("import QtQuick.Dialogs","import QtQuick.Dialogs\nimport \"Palettes.js\" as Palettes").replace("height: iconExport ? 512", "height: colorStudy ? (brandStudy ? 810 : 756) : iconExport ? 512")
s=s.replace('visible: !speedGrid\n            anchors.fill: parent','visible: !speedGrid && !colorStudy\n            anchors.fill: parent').replace('visible: logoLayout !== 0 && !win.diagram','visible: logoLayout !== 0 && !win.diagram && !colorStudy')
i=s.index('        // Native, same-frame')
s=s[:i]+'''        Grid {
            visible: colorStudy
            anchors.fill: parent
            columns: 2
            Repeater {
                model: colorStudy ? Palettes.swatches : []
                delegate: Item {
                    id: tile
                    required property var modelData
                    required property int index
                    readonly property var sw: modelData
                    width: stage.width / 2
                    height: stage.height / 3
                    Orb {
                        anchors.fill: parent
                        driver: soul
                        compact: false
                        emblem: Qt.vector2d(1,0)
                        center: Qt.vector2d(.5, brandStudy ? .376 : .425)
                        iconScale: brandStudy ? .75 : .96
                        ground: tile.sw[1]
                        canopy: tile.sw[2]
                        sprout: tile.sw[3]
                        glassTint: tile.sw[4]
                        tint: tile.sw[5]
                        accent: tile.sw[5]
                        highlight: tile.sw[6]
                        lowerLip: tile.sw[7]
                        middleLip: tile.sw[8]
                        upperLip: tile.sw[9]
                        paletteStyle: tile.index === 0 ? 0 : tile.index === 5 ? 2 : 1
                    }
                    Text {
                        anchors.horizontalCenter: parent.horizontalCenter
                        text: brandStudy ? "Crux Garden" : tile.sw[0]
                        font.family: wordmarkFamily
                        font.weight: Number(win.mood.fontWeightDisplay)
                        font.pixelSize: brandStudy ? 32 : 25
                        font.letterSpacing: brandStudy ? .46 : .38
                        color: tile.sw[10]
                        renderType: Text.NativeRendering
                        y: parent.height * (brandStudy ? .765 : .895) - baselineOffset + metrics.capitalHeight / 2
                        FontMetrics { id: metrics; font: parent.font }
                    }
                    Text {
                        visible: brandStudy
                        anchors.horizontalCenter: parent.horizontalCenter
                        anchors.verticalCenter: parent.verticalCenter
                        anchors.verticalCenterOffset: parent.height * .394
                        text: tile.sw[0].toUpperCase()
                        color: tile.index === 5 ? tile.sw[10] : tile.sw[5]
                        font.family: outfitFamily
                        font.letterSpacing: 2.3
                        font.pixelSize: 10
                    }
                }
            }
        }
''' +s[i:]
p.write_text(s)
p=Path("Orb.qml")
s=p.read_text().replace('    fragmentShader:', '''    property color lowerLip: accent
    property color middleLip: accent
    property color upperLip: accent
    property real paletteStyle: 0
    fragmentShader:''')
p.write_text(s)
p=Path('gyro.frag')
s=p.read_text().replace('    float plasma;', '''    float plasma;
    vec4 lowerLip;
    vec4 middleLip;
    vec4 upperLip;
    float paletteStyle;''')
s=s.replace('    return .5+.5*cos(6.283185*(phase+vec3(0.,.33,.67)));','''    if(paletteStyle<.5)return .5+.5*cos(6.283185*(phase+vec3(0.,.33,.67)));
    vec3 mid=mix(lowerLip.rgb,middleLip.rgb,smoothstep(.055,.36,phase));
    return mix(mid,upperLip.rgb,smoothstep(.32,.56,phase));''')
s=s.replace('    return base+sprout.rgb*(.044*leaves','''    if(paletteStyle>1.5) return mix(ground.rgb,canopy.rgb,.27*pool+.23*canopyLight+.05*leaves);
    return base+sprout.rgb*(.044*leaves''')
s=s.replace('        bg+=c*.028*exp(-1.8*l*l);','''        bg+=c*.028*exp(-1.8*l*l);
        if(paletteStyle>1.5)bg-=vec3(.13,.093,.052)*exp(-2.8*l*l);''')
s=s.replace('            body=mix(body,silk,','''            if(paletteStyle>.5)silk=mix(lowerLip.rgb,middleLip.rgb,.5+.5*local.z)*.72+.09*c;
            if(paletteStyle>1.5)body*=.81;
            body=mix(body,silk,''')
s=s.replace('    rgb=mix(rgb,ringColor,coverage);','''    if(paletteStyle>1.5)ringColor=ringColor*.73;
    rgb=mix(rgb,ringColor,coverage);''')
s=s.replace('        rgb+=wake(uv,front,cycle)*(1.-alignment)*(guide?.34:1.);','''        rgb+=wake(uv,front,cycle)*(1.-alignment)*(guide?.34:1.)*(paletteStyle>1.5?vec3(-1.25,-.68,-.22):vec3(1.));''')
s=s.replace('    rgb+=dye*strength*haze;', '''    if(paletteStyle>1.5)strength*=-.23;
    rgb+=dye*strength*haze;''')
s=s.replace('    rgb=rgb-min(vec3(.68),max(vec3(0.),rgb-.76))*.48;', '''    if(paletteStyle<1.5)rgb=rgb-min(vec3(.68),max(vec3(0.),rgb-.76))*.48;''')
p.write_text(s)
