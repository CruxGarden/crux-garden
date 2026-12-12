from pathlib import Path
p=Path("gyro.frag")
s=Path('../opal/gyro.frag').read_text()
s=s.replace('    float plasmaReturn;', '''    float plasmaReturn;
    float checkSilhouette;''')
s=s.replace('float wire;','''float wire;
float nearDepth;
// Distance to an orthographically projected circular centerline, in its
// principal frame. Used near logo alignment, well away from edge-on views.
float oval(vec2 q,float a,float b){
    if(length(q)>a+.12 || length(q)<b-.12)return 2.;
    float theta=atan(a*q.y,b*q.x);
    for(int k=0;k<5;k++){
        vec2 point=vec2(a*cos(theta),b*sin(theta));
        vec2 tangent=vec2(-a*sin(theta),b*cos(theta));
        vec2 delta=point-q;
        theta=clamp(theta-dot(tangent,delta)/max(.005,dot(tangent,tangent)-dot(point,delta)),0.,1.57079633);
    }
    return length(vec2(a*cos(theta),b*sin(theta))-q);
}''')
s=s.replace('    return sqrt(h*h+r*r)-wire;', '''    vec3 d=sqrt(h*h+r*r)-wire;
    if(nearDepth<1.){
        // Shorten the first ring's projected depth so its over/under
        // crossings stay distinct even as the two silhouettes match.
        vec3 q=vec3(p.xy,p.z/nearDepth);
        float a=dot(q,planes[0]);
        float b=sqrt(max(0.,dot(q,q)-a*a))-radii.x;
        d.x=(length(vec2(a,b))-wire)*nearDepth;
    }
    return d;''')
s=s.replace('    // Resolve one quadrant', '''    bool paired=(fixedLogo && !guide) || cutout;
    float balance=cutout?1.:(paired?alignment:0.);
    float finishPose=smoothstep(.83,.99998,balance);
    nearDepth=1.-.23*balance;
    // Resolve one quadrant''')
s=s.replace('    if(cutout){\n        uv=abs(uv);','    if(cutout && !paired){\n        uv=abs(uv);')
s=s.replace('    if(fixedLogo){\n        // Equal horizontal','    if(fixedLogo || cutout){\n        // Equal horizontal')
s=s.replace('    if(fixedLogo){\n        // No optical size matching. Keep a constant clear gap at every crossing.\n        radii=vec3(.850,.946,1.042);','''    if(fixedLogo || cutout){
        // Preserve the mean span and the outer diameter. The separation
        // moves into depth at the two brand poses.
        radii=vec3(mix(vec2(.850,.946),vec2(.898),balance),1.042);''')
s=s.replace("if(fixedLogo)wire=solo", "if(fixedLogo || cutout)wire=solo")
s=s.replace('        vec3 outwards=normalize(p-n*dot(p,n));\n        vec3 normal=normalize(p-radii[id]*outwards);','''        vec3 q=id==0 ? vec3(p.xy,p.z/nearDepth) : p;
        vec3 outwards=normalize(q-n*dot(q,n));
        vec3 normal=normalize(q-radii[id]*outwards);
        if(id==0)normal=normalize(vec3(normal.xy,normal.z/nearDepth));''')
s=s.replace('    // Resolve partial tube coverage', '''    // Give both diagonals identical subpixel coverage when viewed as
    // the logo. Keep the same continuously turning projected axes.
    if(finishPose>0.){
        vec2 sym=round(uv*unit*2.)*.5/unit;
        vec2 d=abs(vec2(sym.x+sym.y,sym.x-sym.y))*.70710678118;
        float b0=radii.x*abs(planes[0].z), b1=radii.y*abs(planes[1].z);
        float outer=abs(length(vec2(sym.x*abs(planes[2].z),sym.y))-radii.z*abs(planes[2].z));
        if(balance>.999999){
            d=vec2(max(d.x,d.y),min(d.x,d.y));
            b0=radii.x*cos(1.104);
            b1=b0;
            outer=abs(length(sym)-radii.z);
        }
        float dist=min(outer,min(oval(d,radii.x,b0),oval(d.yx,radii.y,b1)));
        float mask=smoothstep(-aa,aa,wire-dist);
        float shoulder=clamp(dist/wire,0.,1.);
        float rim=1.-sqrt(max(0.,1.-shoulder*shoulder));
        float hue=.32+.235*sym.y+.025*abs(sym.x);
        vec3 lip=film(pow(spectrum(hue),vec3(1.35)),hue,shoulder,0.);
        vec3 edgeColor=mix(c,lip,nacre*2.6);
        float gleam=exp(-sq((shoulder-.74)/.19));
        vec3 enamel=glassTint.rgb+edgeColor*(.13+.68*gleam+.24*rim);
        enamel+=highlight.rgb*(.025+.13*gleam+.28*pow(shoulder,12.)+.12*exp(-sq((shoulder-.24)/.16)));
        float alpha=mix(coverage,mask,finishPose);
        ringColor=mix(coverage*ringColor,mask*enamel,finishPose)/max(alpha,.00001);
        coverage=alpha;
        approach=mix(approach,max(0.,dist-wire),finishPose);
        strength=mix(strength,bloom,finishPose);
    }
    if(checkSilhouette>.5){
        fragColor=vec4(vec3(coverage),1.);
        return;
    }
    // Resolve partial tube coverage''')
s=s.replace('    if(cutout && !paired){\n        uv=abs(uv);\n        // At 45 degrees each octant has the same silhouette. Sample\n        // one for the bands to keep even the subpixel coverage symmetric.\n        if(length(uv)>.30 && uv.y>uv.x)uv=uv.yx;\n    }','')
s=s.replace('    // Resolve one quadrant of the still so antialiasing, as well as the\n    // outline, mirrors pixel for pixel. Keep the vertical color gradient.\n','')
s=s.replace('    if(!cutout&&energy','    if(!cutout&&energy')
s=s.replace('    if(fixedLogo)key=', '    if(fixedLogo || cutout)key=').replace('        if(fixedLogo){\n            // Local surface','        if(fixedLogo || cutout){\n            // Local surface')
p.write_text(s)
p=Path('Orb.qml')
s=Path('../opal/Orb.qml').read_text().replace('    property real plasmaReturn: 0','    property real plasmaReturn: 0\n    property real checkSilhouette: silhouetteOnly ? 1 : 0')
p.write_text(s)
p=Path('Main.qml')
s=Path('../opal/Main.qml').read_text().replace('logoLayout === 2 ? .404 : .5','logoLayout === 2 ? Math.round(.404 * height * Screen.devicePixelRatio) / (height * Screen.devicePixelRatio) : .5')
s=s.replace('Qt.vector2d((width - nameplate.width - nameplate.gap) / (2 * width), .5)', 'Qt.vector2d(Math.round((width - nameplate.width - nameplate.gap) * Screen.devicePixelRatio / 2) / (width * Screen.devicePixelRatio), .5)')
p.write_text(s)
p=Path('main.cpp')
s=Path('../opal/main.cpp').read_text().replace('  engine.load(QUrl("qrc:/Main.qml"));','''  engine.rootContext()->setContextProperty("silhouetteOnly",qEnvironmentVariableIsSet("SILHOUETTE"));
  engine.load(QUrl("qrc:/Main.qml"));''')
p.write_text(s)
