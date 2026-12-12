p="instrument.h"
s=open(p).read().replace('  Instrument(){','  double discharge() const {return canopy.envelope;}\n  Instrument(){')
open(p,'w').write(s)
p="host.h"
s=open(p).read().replace('  Q_INVOKABLE void orbit', '''  Q_INVOKABLE double discharge() const {return selection==6?instrument.discharge():0.;}
  Q_INVOKABLE void orbit''')
open(p,'w').write(s)
p="Presence.qml"
s=open(p).read().replace('    property real touch: 0','    property real touch: 0\n    property real charge: 0')
open(p,'w').write(s)
p="Orb.qml"
s=open(p).read().replace('m.incline, 0)','m.incline, driver.charge)')
open(p,'w').write(s)
p="Main.qml"
s=open(p).read().replace('    property bool preview: demoMovie','    property bool preview: demoMovie && !ambientMovie').replace('    function tick(dt) {','''    function discharge() {
        if(!soul.still) soul.charge = audio.discharge();
    }
    function tick(dt) {''').replace('        soul.advance(dt);','        soul.advance(dt);\n        if(!controlled) discharge();').replace('if (collectionMovie || !muted)','if (demoMovie || !muted)').replace('        if (preview) {','        if (preview) {').replace('            const local = collectionMovie ? position % 16 : position;', '            const local = collectionMovie ? position % 16 : position;').replace('                soul.melt = Math.max(0,1-Math.min(local,16-local)/1.1);','                soul.melt = position < 1.1 ? 0 : Math.max(0,1-Math.min(local,16-local)/1.1);')
open(p,'w').write(s)
p="main.cpp"
s=open(p).read().replace('  const bool collection=', '  const bool ambient=args.contains("--ambient-movie");\n  const bool collection=').replace('demo = collection ||','demo = ambient || collection ||').replace('  engine.rootContext()->setContextProperty("collectionMovie"', '  engine.rootContext()->setContextProperty("ambientMovie",ambient);\n  engine.rootContext()->setContextProperty("collectionMovie"').replace('path = collection?', 'path = ambient?"evidence/ambient.mp4":collection?').replace('demo, states, audio)', 'demo, states, audio, ambient)')
open(p,'w').write(s)
p='capture.h'
s=open(p).read().replace('bool states, Soundscape &audio) {','bool states, Soundscape &audio, bool ambient) {').replace('duration = demo ?', 'duration = demo && !ambient ?').replace('      if (pcm.write','      QMetaObject::invokeMethod(window,"discharge");\n      if (pcm.write').replace('  return QProcess::execute(', '''  if(lastVoice)mix="afade=t=in:d=0.35,"+mix+",loudnorm=I=-21:LRA=10:TP=-2,aresample=48000";
  return QProcess::execute(''')
open(p,'w').write(s)
p='gyro.frag'
s=open(p).read().replace('// camera, aperture, reserved','// camera, aperture, plasma discharge')
s=s.replace('            vec3 color=mix(canopy.rgb,accent.rgb,blade*.84)+highlight.rgb*.38*vein;', '''            float crossSection=(v.x-.21*v.y*(1.-v.y))/max(.002,.32*v.y*(1.-v.y)*(1.+1.7*v.y));
            float lip=smoothstep(.68,1.,abs(crossSection));
            float ribs=pow(.5+.5*cos(74.*v.y-8.*abs(crossSection)),9.);
            float light=.7+.3*dot(normalize(cross(dir,width)),vec3(.6,.8,.0));
            vec3 color=mix(glassTint.rgb,accent.rgb,blade*.66*light)+highlight.rgb*(.26*vein+.07*ribs+.27*lip);
            color+=sprout.rgb*.21*(1.-crossSection*crossSection)*light;''')
s=s.replace('        if(glow){\n            mat+=highlight', '''        if(glow && gaze.w>.00001){
            float travel=-log(gaze.w)*.54;
            float crest=pow(.5+.5*cos(phase-travel+float(id)*2.094),24.);
            mat+=mix(dye,highlight.rgb,.53)*crest*.7*exp(-travel*.71)*smoothstep(0.,.3,travel);
        }
        if(glow){
            mat+=highlight''').replace('    rgb+=accent.rgb*.16*eventPhase.w','    rgb+=accent.rgb*.15*gaze.w*exp(-sq(l*2.5));\n    rgb+=accent.rgb*.16*eventPhase.w')
s=s.replace('            mat*=shade;\n        }\n        if(glow && gaze','''            mat+=glass.w*highlight.rgb*(.61*gleam(refl,vec3(-.26,.94,.65),32.)+.53*gleam(refl,vec3(.84,-.45,.68),44.));
            mat+=glass.x*nacre*.64*spectrum(.28+.25*outwards.y+.04*u+.025*sin(cycle))*border;
            mat*=shade;
        }
        if(glow && gaze''')
s=s.replace('vec3 color=mix(glassTint.rgb','vec3 color=mix(glassTint.rgb').replace('float flow=sin(6.*turn.x+sin(7.*turn.z))+cos(7.*turn.y+sin(turn.x*9.));','''float flow=sin(6.*turn.x+sin(7.*turn.z))+cos(7.*turn.y+sin(turn.x*9.));
            flow+=.21*sin(17.*turn.z+2.*sin(22.*turn.x))+.08*sin(51.*turn.y);''')
s=s.replace('if(core==1){','if(core==1){').replace('sprout.rgb*.16*flow*flow','sprout.rgb*.045*flow*flow').replace('float level=(.98*','float level=(1.43*').replace('(.53+.49*bright)','(.36+.56*bright)').replace('.3-.28*bright','.32-.3*bright').replace('(.45+.55*bright)','(.35+.45*bright)').replace('abs(face)-.52+.05*line)*27.', 'abs(face)-.52+.05*line)*14.')
open(p,'w').write(s)
