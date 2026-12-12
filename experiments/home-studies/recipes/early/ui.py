p="Main.qml"
s=open(p).read().replace('    property string message: ""','''    property string message: ""
    property string matchMessage: ""
    property string artMessage: ""
    function describe(text) {
        const query=text.toLowerCase();
        let count=0;
        const presets=catalog.studio.editions;
        const edition=presets.findIndex(x=>query.includes(x.personaEdition.toLowerCase()));
        if (edition>=0) {applyEdition(edition,false);count++;}
        const sets={personaMaterial:"materials",personaNucleus:"nuclei",personaEnvironment:"places",personaVoice:"voices",personaTemperament:"personalities"};
        for (let key in sets){
            for(let value of catalog.studio[sets[key]]) {
                if(query.includes(value.toLowerCase()) || (value==="Clear glass" && query.includes("glass"))){
                    change(key,value);
                    count++;
                    break;
                }
            }
        }
        matchMessage=count ? "Matched "+count+" settings" : "Use an edition, setting, material or voice name";
    }''')
s=s.replace('    component Dial:',open('build/pick').read()+'    component Dial:').replace('        property real limit: 2','        property real minimum: token.endsWith("Size") ? .1 : 0\n        property real limit: 2').replace('from: dial.token.endsWith("Size") ? .1 : 0', 'from: dial.minimum')
s=s.replace('pick.options.indexOf(win.mood[pick.token])','pick.options.indexOf(pick.token==="personaState" ? win.mode : win.mood[pick.token])').replace('                else win.change(pick.token', '                else if(pick.token==="personaState") win.choose(pick.options[i]);\n                else win.change(pick.token')
s=s.replace('width: Math.min(328, win.width)','width: Math.min(362, win.width)')
a=s.index('                Section {\n                    title: "State"')
b=s.index('                Section {\n                    title: "Soundscape"',a)
s=s[:a]+open('build/panel').read()+s[b:]
s=s.replace('title: "Soundscape"\n                    expanded: true','''title: "Soundscape"
                    expanded: true
                    Pick {label:"Voice";token:"personaVoice";options:catalog.studio.voices}''')
s=s.replace('                    text: "Pad"','                    text: "Ambience"')
s=s.replace('                }\n                Section {\n                    title: "Avatars"','''                    Dial {label:"Room resonance";token:"personaResonance";limit:1;visible:win.timbre>0}
                }
                Section {
                    title: "Avatars"''')
s=s.replace('                Section {\n                    title: "Material"',open('build/editor').read()+'''                Section {
                    title: "Material"''').replace('                    Dial {\n                        label: "Plasma nucleus"', '''                    Pick {label:"Surface";token:"personaMaterial";options:catalog.studio.materials}
                    Pick {label:"Nucleus";token:"personaNucleus";options:catalog.studio.nuclei}
                    Dial {label:"Relief";token:"personaRelief"}
                    Dial {
                        label: "Plasma nucleus"''')
s=s.replace('    FileDialog {\n        id: reader','''    FileDialog {
        id: artwork
        nameFilters:["Image (*.png *.jpg *.jpeg *.webp)"]
        onAccepted:{
            const palette=host.sample(selectedFile);
            if(palette.plasmaField)win.mood=Object.assign({},win.mood,palette);
            win.artMessage=palette.plasmaField?"Palette sampled locally":"Could not read this image";
        }
    }
    FileDialog {
        id: reader''')
s=s.replace('            visible: win.panel && !win.narrow','            visible: win.panel && !win.narrow\n            color:win.mood.text')
s=s.replace('    function pluck(i)', '    function pluck(i)')
open(p,'w').write(s)
p='generate.mjs'
s=open(p).read().replace('personaIdleColor:accent, accent, text:highlight,','''personaIdleColor:accent, accent, text:highlight,
    ...(name==="Sumi" ? {panel: "#e4e0d5", surface:"#f6f2e6", border:"#b4ad9e", textMuted:"#514e45",accentMuted:"#ced6ca"} : {panel:data.mood.panel,surface:data.mood.surface,border:data.mood.border,textMuted:data.mood.textMuted,accentMuted:data.mood.accentMuted}),''')
open(p,'w').write(s)
