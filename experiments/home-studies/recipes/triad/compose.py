from pathlib import Path
import os
def read(p): return (Path(os.environ['GYRO_SRC'])/p).read_text()
s=read("gyro.frag")
s=s.replace('vec3 radii;', '''// Rodrigues rotation around one fixed diameter per hoop. The inlays
// rotate with the glass and the analytic wake uses the same signed axis.
vec3 about(vec3 v,vec3 axis,float a){
    return v*cos(a)+cross(axis,v)*sin(a)+axis*dot(v,axis)*(1.-cos(a));
}
void hinge(int i,vec3 normal,vec3 axis){
    vec3 marker=normalize(cross(axis,normal));
    planes[i]=viewFrame(about(normal,axis,pose[i]));
    marks[i]=viewFrame(about(marker,axis,pose[i]));
    poles[i]=viewFrame(axis);
}
void triad(){
    const vec3 n=vec3(-.64853709,.61390124,.45002767);
    const vec3 m=vec3(-.64853709,-.61390124,.45002767);
    vec3 z=vec3(0.,0.,1.);
    int config=int(emblem.y+.5);
    float k=(config&1)==0?1.:-1.;
    float p=(config&2)==0?1.:-1.;
    float q=(config&4)==0?1.:-1.;
    if(config>=16){
        vec3 a=vec3(k,0.,0.);
        hinge(0,n,config>=24?a:z*p);
        hinge(1,m,config>=24?z*p:a);
        hinge(2,z,vec3(0.,q,0.));
        return;
    }
    vec3 b=config>=8?vec3(-m.xy,m.z):m;
    float alpha=config>=8?1.02050974:.48654654;
    vec3 rim=vec3(cos(alpha),sin(alpha),0.);
    hinge(0,n,normalize(cross(n,rim))*k);
    hinge(1,b,normalize(cross(b,rim))*p);
    hinge(2,z,rim*q);
}
vec3 radii;''').replace('bool cutout=emblem.y>.5;', 'bool cutout=emblem.y>50.;').replace('    if(axle.w>.5){\n        planes=mat3','    if(emblem.x>.5 && !cutout){\n        triad();\n    }else if(axle.w>.5){\n        planes=mat3')
from math import radians
s=s.replace('1.02050974',str(radians(58.470901347781876))).replace('.48654654',str(radians(27.877063476307583)))
Path('gyro.frag').write_text(s)
Path('Main.qml').write_text(read("Main.qml").replace('iconExport ? 1 : 0)','iconExport ? 60 : trialAxis)'))
s=read("main.cpp").replace('  engine.load(QUrl("qrc:/Main.qml"));','''  engine.rootContext()->setContextProperty("trialAxis",qEnvironmentVariable("AXIS", "0").toInt());
  engine.load(QUrl("qrc:/Main.qml"));''').replace('      if (test) {','''      if (qEnvironmentVariableIsSet("PLATES")) {
        for (int i=0; i<=8; ++i) {
          if(i) for(int h=0;h<120;h++) QMetaObject::invokeMethod(window,"tick",Q_ARG(QVariant,1.0/60.0));
          window->grabWindow().copy(250,146,580,580).scaled(155,155,Qt::IgnoreAspectRatio,Qt::SmoothTransformation).save(QString("plate-%1.png").arg(i,2,10,QChar('0')));
        }
        app.exit(0); return;
      }
      if (test) {''')
Path('main.cpp').write_text(s)
