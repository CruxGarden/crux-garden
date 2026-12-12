// One turn of t is a complete cycle. A basis travels with each tube, so the
// inlay follows the glass even when the projected ellipse looks stationary.
mat3 previousPlanes;
vec3 turnAround(vec3 v, vec3 axis, float a) {
    return v*cos(a) + cross(axis,v)*sin(a) + axis*dot(axis,v)*(1.-cos(a));
}

void placeRings(float t) {
    vec3 up=vec3(0.,1.,0.);
    vec3 right=normalize(vec3(1.,1.,0.));
    if (motionIndex==1.) {
        // Vertical pivot from Gimbal.js. A carried hinge and wheel axle.
        up=vec3(0.,cos(.8),sin(.8));
        vec3 pivot=turnAround(vec3(1.,0.,0.),up,t-.61);
        vec3 support=cross(pivot,up);
        vec3 axle=turnAround(up,pivot,-t+.61+.7853981634);
        vec3 hinge=cross(axle,pivot);
        vec3 inlay=turnAround(pivot,axle,t);
        planes=mat3(axle,hinge,support);
        poles=mat3(inlay,pivot,pivot);
        for(int i=0;i<3;i++) marks[i]=cross(poles[i],planes[i]);
        return;
    }
    bool resonant=motionIndex==3.;
    shaft(0,right,-1.104,-t*(resonant?3.:1.));
    shaft(1,vec3(-right.x,right.y,0.),-1.104,t*(resonant?2.:1.));
    shaft(2,up,0.,-t);
    if(motionIndex==2.) {
        // The three rings keep their angles to each other. Spin the assembly
        // on a leaning axis while that axis describes a cone about vertical.
        vec3 lean=normalize(vec3(.46,1.,.27));
        for(int i=0;i<3;i++) {
            shaft(i,poles[i],i==2?0.:-1.104,0.);
            planes[i]=turnAround(turnAround(planes[i],lean,-2.*t),up,t);
            poles[i]=turnAround(turnAround(poles[i],lean,-2.*t),up,t);
            marks[i]=cross(poles[i],planes[i]);
        }
    }
}
