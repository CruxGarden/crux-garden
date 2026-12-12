from pathlib import Path
import os
def read(p):return (Path(os.environ['GYRO_SRC'])/p).read_text()
s=read("gyro.frag")
s=s.replace('vec3 radii;', '''// Fixed diameters. The same one-parameter rotation carries the
// ring plane and its inlay. No parenting or camera transforms.
void shaft(int i, vec3 axis, float start, float travel){
    float a=start+travel;
    vec3 normal=vec3(axis.y*sin(a),-axis.x*sin(a),cos(a));
    planes[i]=normal;
    poles[i]=axis;
    marks[i]=cross(axis,normal);
}
vec3 tracerColor(int i){
    return i==0?vec3(.38,1.,.85):i==1?vec3(.85,.65,1.):vec3(1.,.83,.53);
}
vec3 radii;''')
s=s.replace('bool cutout=emblem.y>.5;', '''bool cutout=emblem.y>.5;
    int diagram=int(-emblem.y+.5);
    int solo=diagram-2;
    bool guide=diagram>0;
    bool fixedLogo=emblem.x>.5 && !cutout;''')
s=s.replace('    if(axle.w>.5){\n        planes=mat3','''    if(fixedLogo){
        // Top ends of the shafts lie on the two approved diagonals
        // (43.42 degrees each side of vertical), and the vertical.
        const float roll=2.50579633-7.*.0174532925199433;
        vec3 right=vec3(sin(roll),-cos(roll),0.);
        shaft(0,right,-1.104,-pose.x);
        shaft(1,vec3(-right.x,right.y,0.),-1.104,-pose.y);
        shaft(2,vec3(0.,1.,0.),0.,-pose.z);
    }else if(axle.w>.5){
        planes=mat3''')
s=s.replace('    radii.xy=mix(radii.xy,vec2(radii.z-.114),alignment);','''    if(fixedLogo){
        // No optical size matching. Keep a constant clear gap at every crossing.
        radii=vec3(.850,.946,1.042);
        if(solo>=0)for(int i=0;i<3;++i)if(i!=solo)radii[i]=4.;
    }else radii.xy=mix(radii.xy,vec2(radii.z-.114),alignment);''')
s=s.replace('wire*=1.-.14*alignment;', '''if(fixedLogo)wire=solo>=0?.049:.037;
    else wire*=1.-.14*alignment;''')
s=s.replace('}else axis=poles[i];','}else {axis=poles[i]; if(emblem.x>.5)direction*=-1.;}')
s=s.replace('    vec3 rgb=bg;','    if(solo>=0)bg=ground.rgb;\n    vec3 rgb=bg;')
s=s.replace('if(!toon && !flatLook){\n            // Matched','if(!fixedLogo && !toon && !flatLook){\n            // Matched')
s=s.replace('        if(id==2 && activity.x>.0001)mat=', '''        if(fixedLogo){
            // A single inlay, mounted away from either axle end, shows
            // where a physical point on the ring goes during the turn.
            vec3 inlay=normalize(.39*poles[id]+.92*marks[id]);
            float d=length(outwards-inlay);
            vec3 color=guide?tracerColor(id):mix(accent.rgb,highlight.rgb,.67);
            float inFront=mix(.34,1.,smoothstep(-.75,.65,p.z));
            float width=guide?.115:.063;
            mat+=color*inFront*(.24*exp(-sq(d/.22))+.57*exp(-sq(d/width)));
            mat=mix(mat,color*(.44+.56*inFront),(guide?.95:.7)*(1.-smoothstep(.015,width,d)));
            if(guide)mat=mix(mat,tracerColor(id),.16);
        }
        if(id==2 && activity.x>.0001)mat=''')
s=s.replace('rgb+=wake(uv,front,cycle)*(1.-alignment);','rgb+=wake(uv,front,cycle)*(1.-alignment)*(guide?.34:1.);')
s=s.replace('    if(cutout){\n        float alpha=', '''    if(guide){
        for(int i=0;i<3;++i){
            if(solo>=0 && i!=solo) continue;
            vec2 d=poles[i].xy;
            float across=abs(dot(uv,vec2(-d.y,d.x)));
            float along=abs(dot(uv,d));
            float len=solo>=0?1.30:1.242;
            float pixel=1./unit;
            vec3 col=tracerColor(i);
            float axisLine=1.-smoothstep(.0001,pixel*(solo>=0?1.24:.96),across);
            float dotted=smoothstep(.32,.52,fract(along/(solo>=0?.098:.064)));
            rgb=mix(rgb,col,axisLine*(1.-smoothstep(len-pixel,len,along))*mix(.16,.82,dotted)*smoothstep(radius,radius+.05,l)*(solo>=0?.96:.7));
            float tip=length(vec2(across,along-len));
            rgb=mix(rgb,col,1.-smoothstep(.018,.021+pixel,tip));
            vec3 point=normalize(.39*poles[i]+.92*marks[i])*radii[i];
            float dist=length(uv-point.xy);
            float depth=mix(.44,1.,smoothstep(-.55,.72,point.z));
            float r=(solo>=0?.089:.063)*(.68+.32*depth);
            // Respect occlusion by the pearl and by other nearer arcs.
            float exposed=1.-smoothstep(.08,.17,front-point.z);
            rgb+=col*.28*exp(-sq(dist/(r*1.9)))*exposed;
            rgb=mix(rgb,col*depth,(1.-smoothstep(r-pixel,r+pixel,dist))*exposed);
            rgb+=vec3(.48)*depth*exposed*exp(-sq(dist/(r*.53)));
        }
    }
    if(cutout){
        float alpha=''')
Path('gyro.frag').write_text(s)
s=read('Main.qml').replace('    id: win','    id: win\n    property bool diagram: axisGuide')
s=s.replace('iconExport ? 1 : 0)','iconExport ? 1 : win.diagram ? -1 : 0)').replace('logoLayout === 2 ? .404 : .5','win.diagram ? .340 : logoLayout === 2 ? .404 : .5').replace('logoLayout === 2 ? .654 : 1','win.diagram ? .672 : logoLayout === 2 ? .654 : 1')
s=s.replace('            visible: logoLayout !== 0','            visible: logoLayout !== 0 && !win.diagram')
pos=s.index('        // Compose around')
s=s[:pos]+'''        Row {
            visible: win.diagram
            x: 12
            y: 354
            Repeater {
                model: win.diagram ? 3 : 0
                delegate: Item {
                    required property int index
                    width: 172
                    height: 178
                    Orb {
                        driver: soul
                        anchors.horizontalCenter: parent.horizontalCenter
                        width: 150
                        height: 150
                        compact: false
                        emblem: Qt.vector2d(1, -2 - parent.index)
                        iconScale: .975
                    }
                    Text {
                        y: 146
                        anchors.horizontalCenter: parent.horizontalCenter
                        font.family: outfitFamily
                        font.letterSpacing: 1.5
                        font.pixelSize: 10
                        text: ["INNER", "MIDDLE", "OUTER"][parent.index]
                        color: ["#87ebd4","#d4b6fc","#f6ce89"][parent.index]
                    }
                }
            }
        }
'''+s[pos:]
Path('Main.qml').write_text(s)
s=read('main.cpp').replace('  engine.load(QUrl("qrc:/Main.qml"));','''  engine.rootContext()->setContextProperty("axisGuide",qEnvironmentVariableIsSet("GUIDES"));
  engine.load(QUrl("qrc:/Main.qml"));''')
s=s.replace('      if (test) {','''      if(qEnvironmentVariableIsSet("CHECK_ANGLES")){
        for(int k=0; k<=8; ++k){
          if(k)for(int j=0;j<240;j++)QMetaObject::invokeMethod(window,"tick",Q_ARG(QVariant,1./60));
          auto item=window->findChild<QObject *>("hero");
          if(item)qInfo()<<k<<item->property("pose")<<item->property("ringGeometry");
          window->grabWindow().save(QString("angle-%1.png").arg(k));
        }
        app.exit(0); return;
      }
      if (test) {''')
Path('main.cpp').write_text(s)
