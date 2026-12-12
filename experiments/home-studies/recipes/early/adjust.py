s=open('build/original.frag').read().replace('float radius=.239','float radius=.210')
s=s[:s.index('vec3 axis(')] + '''// Rodrigues rotation around fixed, slightly inclined axes. Applying the
// same rotation to both normal and tangent keeps reflections in the ring frame.
vec3 orbit(vec3 p,vec3 a,float angle){
    vec3 n=p*cos(angle)+cross(a,p)*sin(angle)+a*dot(a,p)*(1.-cos(angle));
    n.xy=rot(pose.w)*n.xy;
    n.xz=rot(gaze.x)*n.xz;
    n.yz=rot(gaze.y)*n.yz;
    return n;
}
vec3 spindle(float tilt,float az){
    return vec3(sin(tilt)*cos(az),sin(tilt)*sin(az),cos(tilt));
}
''' + s[s.index('mat3 planes;'):]
s=s[:s.index('    // Equal and opposite')] + '''    // Both axes point partly toward the viewer, so the outer hoop stays
    // open and the counter-rotating pair passes without a full eclipse.
    vec3 inner=spindle(.12326,2.25712);
    vec3 outer=spindle(compact?.28:.4544,1.09552);
    float tilt=1.104+gaze.z;
    planes=mat3(orbit(spindle(tilt,2.50579633),inner,pose.x),
                orbit(spindle(tilt,-2.50579633),inner,pose.y),
                orbit(vec3(0,0,1),outer,pose.z));
''' +s[s.index('    radii='):]
s=s[:s.index('        float basis=')] + '''        float basis=id==2?1.57079633:(id==0?.935:-.935);
        vec3 tangent=orbit(vec3(rot(basis)*vec2(1,0),0.),id==2?outer:inner,pose[id]);
''' +s[s.index('        vec3 side='):]
s=s.replace('float spot=.5+.5*cos(phase-2.*pose[id]+2.1*float(id));','float spot=.5+.5*cos(phase-pose[id]+2.1*float(id));')
open('gyro.frag','w').write(s)
