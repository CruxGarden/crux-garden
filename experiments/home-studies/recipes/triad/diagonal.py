from pathlib import Path
import os
def read(p):return (Path(os.environ['GYRO_SRC'])/p).read_text()
s=read('gyro.frag').replace('vec3 radii;', '''// Logo study: only the aperture changes. The long axis of each
// projected ellipse stays fixed at the angle of the printed mark.
// Rotate around the diameter in the image plane. Positive phase
// brings the near edge across the pearl first, negative phase last.
void logoHoop(int i, vec2 direction, float start){
    vec3 axis=vec3(direction,0.);
    float angle=start+pose[i];
    vec3 normal=vec3(direction.y*sin(angle),-direction.x*sin(angle),cos(angle));
    planes[i]=viewFrame(normal);
    poles[i]=viewFrame(axis);
    marks[i]=viewFrame(i==2?-axis:cross(axis,normal));
}
vec3 radii;''')
s=s.replace('    if(axle.w>.5){\n        planes=mat3','''    if(emblem.x>.5 && !cutout){
        // Same seven-degree flattening and projection as the still.
        vec2 a=vec2(-sin(bearings.x-pose.x),cos(bearings.x-pose.x));
        logoHoop(0,a,1.104);
        logoHoop(1,vec2(-a.x,a.y),1.104);
        logoHoop(2,vec2(0.,-1.),0.);
    }else if(axle.w>.5){
        planes=mat3''')
Path('gyro.frag').write_text(s)
Path('Main.qml').write_text(read('Main.qml'))
