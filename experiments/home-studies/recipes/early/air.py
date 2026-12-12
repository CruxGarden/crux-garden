p='gyro.frag'
s=open(p).read().replace('trailsSettings','setting').replace('vec3 environment(vec2 p,float cycle){',open('build/air').read()+'''vec3 environment(vec2 p,float cycle){''').replace('    return base+sprout.rgb*(form.w','    return base+atmosphere(p,cycle)+sprout.rgb*(form.w')
open(p,'w').write(s)
p='studio.json'
s=open(p).read().replace('  "voices": [','  "layers": ["Still", "Pollen", "Rain", "Contours", "Ripples"],\n  "voices": [')
open(p,'w').write(s)
p='../../../packages/garden-ui/src/lib/moods/garden-dark.ts'
s=open(p).read().replace('  personaDetail: "1",','  personaDetail: "1",\n  personaAtmosphere: "Still",\n  personaDensity: "1",')
open(p,'w').write(s)
p='Orb.qml'
s=open(p).read().replace('trailsSettings: Qt.vector4d(Number(theme.personaDetail), 0, 0, 0)','setting: Qt.vector4d(Number(theme.personaDetail), catalog.studio.layers.indexOf(theme.personaAtmosphere), Number(theme.personaDensity), 0)')
open(p,'w').write(s)
p='Main.qml'
s=open(p).read().replace('            personaEnvironment: "places",','            personaEnvironment: "places",\n            personaAtmosphere: "layers",')
s=s.replace('                    Dial {\n                        label: "Background detail"', '''                    Pick {
                        label: "Atmosphere"
                        token: "personaAtmosphere"
                        options: catalog.studio.layers
                    }
                    Dial {
                        label: "Layer intensity"
                        token: "personaDensity"
                        visible: win.mood.personaAtmosphere!=="Still"
                    }
                    Dial {
                        label: "Background detail"''')
s=s.replace('        if (typeof e.sleep === "boolean")','''        if (catalog.studio.layers.includes(e.atmosphere))
            change("personaAtmosphere",e.atmosphere);
        if (typeof e.sleep === "boolean")''')
s=s.replace('    function checkClearance() {','''    function study(i){
        applyEdition(12,false);
        const places=["Atrium","Grove","Deep water","Night sky","Lagoon","Garden"];
        const layers=["Still","Pollen","Rain","Still","Ripples","Contours"];
        change("personaEnvironment",places[i]);
        change("personaAtmosphere",layers[i]);
    }
    function checkClearance() {''')
s=s.replace('        if (typeof e.edition === "string")','        if (typeof e.edition === "string")')
open(p,'w').write(s)
p='host.h'
s=open(p).read().replace('{"personaEnvironment", "places"},','{"personaEnvironment", "places"},\n          {"personaAtmosphere","layers"},').replace('(k == "personaDetail" && x > 1.5)', '(k == "personaDensity" && x > 2) ||\n            (k == "personaDetail" && x > 1.5)')
a=s.index('      const QMap<QString, QString> options')
b=s.index('      if (options.contains',a)
options=s[a:b].replace('      const QMap','    static const QMap')
s=s[:a]+s[b:]
s=s.replace('    const auto tokens = doc.object();',options+'    const auto tokens = doc.object();')
open(p,'w').write(s)
p='main.cpp'
s=open(p).read().replace('  const bool plates =', '  const bool settings=args.contains("--settings-stills");\n  const bool plates = settings ||').replace('        bool ok = QDir().mkpath("build/collection");','''        const auto folder=settings?QString("build/settings"):QString("build/collection");
        bool ok = QDir().mkpath(folder);''').replace('i < editions.size() && ok','i < (settings?6:editions.size()) && ok').replace('ok = apply(i) && window->grabWindow().save(\n                               QString("build/collection/%1.png").arg(i));','''ok = (settings?QMetaObject::invokeMethod(window,"study",Q_ARG(QVariant,i)):apply(i))
            && window->grabWindow().save(folder+QString("/%1.png").arg(i));''')
open(p,'w').write(s)
