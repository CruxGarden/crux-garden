from pathlib import Path
p=Path('Palettes.js')
s=p.read_text().splitlines()
p.write_text('\n'.join(s[:4]+[' ["Botanical Plasma", "#050e0d","#125742","#48c69b","#102321","#9fe8d0","#eff4ec","#b995cd","#48c69b","#e9d6a0","#eff4ec"],',s[4].rstrip(','),']','']))
p=Path("Main.qml")
s=p.read_text().replace('height: colorStudy ? (brandStudy ? 810 : 756)', 'height: colorStudy ? 660')
start=s.index('        Grid {\n            visible: colorStudy')
end=s.index('        // Native, same-frame',start)
tile=s[start:end].replace('columns: 2','columns: 1').replace('width: stage.width / 2','width: stage.width').replace('Qt.vector2d(.5, brandStudy ? .376 : .425)','Qt.vector2d(.224,.5)').replace('brandStudy ? .75 : .96','1.075').replace('tile.index === 5 ? 2 : 1','tile.index === 1 ? 1.25 : 1').replace('brandStudy ? "Crux Garden" : tile.sw[0]', '"Crux Garden"').replace('brandStudy ? 32 : 25','49').replace('brandStudy ? .46 : .38','.62').replace('parent.height * (brandStudy ? .765 : .895)','parent.height * .437').replace('                        visible: brandStudy\n','').replace('parent.height * .394','parent.height * .153').replace('tile.index === 5 ? tile.sw[10] : tile.sw[5]','tile.sw[5]').replace('font.pixelSize: 10','font.pixelSize: 12').replace('anchors.horizontalCenter: parent.horizontalCenter','anchors.horizontalCenter: parent.horizontalCenter\n                        anchors.horizontalCenterOffset: parent.width * .146')
s=s[:start]+tile+s[end:]
s=s.replace('            objectName: "hero"','''            objectName: "hero"
            readonly property var sw: Palettes.swatches[1]
            ground: sw[1]
            canopy: sw[2]
            sprout: sw[3]
            glassTint: sw[4]
            tint: sw[5]
            accent: sw[5]
            highlight: sw[6]
            lowerLip: sw[7]
            middleLip: sw[8]
            upperLip: sw[9]
            paletteStyle: 1.25''')
s=s.replace('text: visible ? "Crux Garden" : ""\n            color: win.mood.text','text: visible ? "Crux Garden" : ""\n            color: large.sw[10]')
p.write_text(s)
p=Path('gyro.frag')
s=p.read_text().replace('    vec3 mid=mix(lowerLip.rgb', '''    if(paletteStyle>1.1 && paletteStyle<1.4){
        // Light through jade, grading to straw on the crown.
        vec3 jade=middleLip.rgb;
        vec3 lagoon=jade*vec3(.52,.94,1.26);
        vec3 hue=mix(lagoon,jade,smoothstep(.125,.325,phase));
        hue=mix(hue,mix(jade,upperLip.rgb,.25),smoothstep(.33,.46,phase));
        hue=mix(hue,upperLip.rgb,smoothstep(.46,.572,phase));
        // A thin returning reflection at the lower lip.
        float fire=(phase-.100)/.044;
        return mix(hue,lowerLip.rgb,.86*exp(-fire*fire));
    }
    vec3 mid=mix(lowerLip.rgb''')
s=s.replace('            vec3 prismatic=pow(spectrum(hue),vec3(1.35));','''            vec3 prismatic=pow(spectrum(hue),vec3(1.35));
            if(paletteStyle>1.1 && paletteStyle<1.4){
                // Thin-film color comes and goes with the turned shoulder.
                float flash=exp(-sq((u-.81)/.15))*pow(.5+.5*cos(3.*phase+2.*cycle+.84*float(id)),4.);
                vec3 opal=.5+.5*cos(6.283185*(hue+.11*refl.x+vec3(0.,.33,.67)));
                prismatic=mix(prismatic,opal,.7*flash);
            }''')
s=s.replace('            if(paletteStyle>1.5)body*=.81;', '''            if(paletteStyle>1.1 && paletteStyle<1.4)
                silk=mix(middleLip.rgb*.74,mix(lowerLip.rgb,accent.rgb,.49)*.83,.5-.5*local.z);
            if(paletteStyle>1.5)body*=.81;''')
p.write_text(s)
