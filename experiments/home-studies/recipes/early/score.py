p='main.cpp'
s=open(p).read().replace('  const bool ambient=', '  const bool film=args.contains("--film");\n  const bool ambient=').replace('demo = ambient ||','demo = film || ambient ||').replace('  engine.rootContext()->setContextProperty("ambientMovie",','  engine.rootContext()->setContextProperty("filmMovie",film);\n  engine.rootContext()->setContextProperty("ambientMovie",').replace('path = ambient?', 'path = film?"evidence/Gyro.mp4":ambient?')
open(p,'w').write(s)
p='Orb.qml'
s=open(p).read().replace('    readonly property var theme:', '    property var theme:')
open(p,'w').write(s)
p='Main.qml'
s=open(p).read().replace('    property int nextEdition: -1','''    property var previousTheme: mood
    property real dissolve: 0
    property real titleStrength: 1
    readonly property var filmCuts: [[0,0],[8,1],[16,9],[22,6],[28,2],[36,5],[42,8],[48,7],[54,11],[60,3],[66,10],[72,4],[80,13],[88,12]]
    function smooth(t){
        const v=Math.max(0,Math.min(1,t));
        return v*v*(3-2*v);
    }''').replace('readonly property int timbre: catalog.', 'readonly property int timbre: filmMovie ? catalog.studio.voices.indexOf("Understory") : catalog.').replace('readonly property int storyDuration: collectionMovie','readonly property int storyDuration: filmMovie ? 96 : collectionMovie')
a=s.index('        if (transition && !soul.still')
b=s.index('        editionIndex = i;',a)
s=s[:a]+'''        previousTheme=mood;
        dissolve=transition && !soul.still && !soul.paused ? 1 : 0;
'''+s[b:]
s=s.replace('if (controlled && !collectionMovie)', 'if (controlled && !collectionMovie && !filmMovie)')
s=s.replace('        if (preview) {','''        dissolve = soul.still ? 0 : Math.max(0,dissolve-dt/(filmMovie?1.42:.89));
        if(filmMovie){
            position+=dt;
            let i=0;
            while(i+1<filmCuts.length && position+1e-7>=filmCuts[i+1][0])++i;
            if(editionIndex!==filmCuts[i][1])applyEdition(filmCuts[i][1],true);
            const start=filmCuts[i][0], end=i+1<filmCuts.length?filmCuts[i+1][0]:storyDuration;
            titleStrength=smooth((position-start-.78)/.86)*smooth((end-position)/.75);
        } else if (preview) {''')
s=s.replace('if(i !== editionIndex) applyEdition(i,false);','if(i !== editionIndex) applyEdition(i,true);')
s=s.replace('                soul.melt = position < 1.1 ? 0 : Math.max(0,1-Math.min(local,16-local)/1.1);','')
a=s.index('        if (!collectionMovie) {')
b=s.index('        soul.advance(dt);',a)
s=s[:a]+'''        soul.melt=.49*Math.sin(Math.PI*dissolve);
'''+s[b:]
s=s.replace('        MouseArea {\n            anchors.fill: parent', '''        Orb {
            anchors.fill: parent
            driver: soul
            compact:false
            theme:win.previousTheme
            opacity: win.smooth(win.dissolve)
            visible: win.dissolve>0
        }
        MouseArea {
            anchors.fill: parent''')
s=s.replace('visible: win.panel || win.preview || win.caption.length > 0','visible: !filmMovie && (win.panel || win.preview || win.caption.length > 0)')
s=s.replace('text: collectionMovie ? win.mood.personaEdition','opacity: win.titleStrength\n            text: filmMovie ? win.mood.personaEdition : collectionMovie ? win.mood.personaEdition').replace('win.family(collectionMovie ?', 'win.family(filmMovie || collectionMovie ?').replace('font.pixelSize: (collectionMovie ?', 'font.pixelSize: (filmMovie ? 27 : collectionMovie ?')
s=s.replace('        if (e.state !== undefined && (typeof e.state !== "string" || catalog.stateKeys.indexOf(e.state) < 0))\n            return;','').replace('    function receive(e) {','''    function receive(e) {
        if (e.state !== undefined && (typeof e.state !== "string" || catalog.stateKeys.indexOf(e.state) < 0))
            return;''')
open(p,'w').write(s)
