p='../../../packages/garden-ui/src/lib/moods/garden-dark.ts'
s=open(p).read().replace('  personaRelief: "1",','''  personaRelief: "1",
  personaTrail: "0",
  personaTrailLength: "3.6",
  personaDetail: "1",''')
open(p,'w').write(s)
p='gyro.frag'
s=open(p).read().replace('    vec4 eventPhase;', '    vec4 trails;  // signed phase swept in each orbit and optical density\n    vec4 trailsSettings;\n    vec4 eventPhase;').replace('void main(){',open('build/trails').read()+'void main(){').replace('    float width=.034', '''    if(trails.w>0. && l<1.05 && glow)
        rgb+=wake(uv,front,cycle,inner,outer);
    float width=.034''').replace('bg=environment(frame,cycle);', 'bg=mix(ground.rgb,environment(frame,cycle),trailsSettings.x);')
open(p,'w').write(s)
p='Orb.qml'
s=open(p).read().replace('    property vector4d eventPhase:', '''    property vector4d trails: Qt.vector4d(driver.sweep.x,driver.sweep.y,driver.sweep.z, compact || driver.still ? 0 : Number(theme.personaTrail))
    property vector4d trailsSettings: Qt.vector4d(Number(theme.personaDetail),0,0,0)
    property vector4d eventPhase:''')
open(p,'w').write(s)
p='Presence.qml'
s=open(p).read().replace('    property real charge: 0','''    property real charge: 0
    property var history: []
    property real clock: 0
    property vector3d sweep: Qt.vector3d(0,0,0)
    function clearHistory(){
        history=[];
        clock=0;
        const angle = Number(mood.personaTrailLength)*Math.PI/16;
        sweep=Qt.vector3d(angle,-angle,angle);
    }
    function trace(dt){
        clock+=dt;
        const then = clock-Number(mood.personaTrailLength);
        if (!history.length || clock-history[history.length-1].at>=1/60)
            history.push({at:clock,p:phases});
        while(history.length>1 && history[1].at<clock-7)history.shift();
        let i=history.length-1;
        while(i>0 && history[i].at>then)--i;
        const a=history[i],b=history[i+1]||{at:clock,p:phases};
        const weight=Math.max(0,(then-a.at)/Math.max(.000001,b.at-a.at));
        const lead=Math.max(0,a.at-then)*Math.PI/16;
        function arc(k,dir){return phases[k]-a.p[k]-(b.p[k]-a.p[k])*weight+dir*lead;}
        sweep=Qt.vector3d(arc("x",1),arc("y",-1),arc("z",1));
    }''').replace('        elapsed = (seconds', '        clearHistory();\n        elapsed = (seconds').replace('        elapsed = 0;', '        clearHistory();\n        elapsed = 0;').replace('        };\n    }\n    FrameAnimation','        };\n        if (Number(mood.personaTrail)>0) trace(dt); else if (history.length) clearHistory();\n    }\n    FrameAnimation')
open(p,'w').write(s)
p='host.h'
s=open(p).read().replace('(k=="personaRelief"&&x>2)', '''(k=="personaTrail"&&x>2) ||
            (k=="personaTrailLength"&&(x<.5||x>7)) ||
            (k=="personaDetail"&&x>1.5) ||
            (k=="personaRelief"&&x>2)''')
open(p,'w').write(s)
p='main.cpp'
s=open(p).read().replace('  if (args.contains("--events"))', '''  for(auto arg:args)if(arg.startsWith("--trail=")){
    bool ok=false;
    double n=arg.mid(8).toDouble(&ok);
    if(!ok||!std::isfinite(n)||n<0||n>2)return 1;
    QMetaObject::invokeMethod(window,"change",Q_ARG(QVariant,QString("personaTrail")),Q_ARG(QVariant,QString::number(n)));
  }
  if (args.contains("--events"))''')
open(p,'w').write(s)
