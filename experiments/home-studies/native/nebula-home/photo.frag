#version 440
layout(location=0) in vec2 qt_TexCoord0;
layout(location=0) out vec4 fragColor;
layout(std140,binding=0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec2 emblem; // logo projection, transparent icon
    vec2 center; // normalized position of the pearl, independent of the field
    vec4 viewport; // size, time, zoom
    vec4 pose;     // joint phases and support orientation
    vec4 bearings; // signed Orbit directions and gesture bank
    vec4 gaze;     // camera, aperture, plasma discharge
    vec4 ringGeometry; // concentric radii and tube half-width
    vec4 optics;   // glow, spread, current, cycling
    vec4 heart;    // pulse, speech, grain, chromatic dispersion
    vec4 finish;   // ring values and material
    vec4 tint;
    vec4 ground;
    vec4 canopy;
    vec4 sprout;
    vec4 glassTint;
    vec4 accent;
    vec4 highlight;
    vec4 glass; // Plasma rim, rim width, tint opacity, edge line
    vec4 ink;
    vec4 design; // material, nucleus, environment, signature
    vec4 form; // core scale, ring count, relief, daylight
    vec4 trails;  // signed phase swept in each orbit and optical density
    vec4 setting;
    vec4 expression; // traveling light per hoop, convergence in the local frame
    vec4 activity; // gathered, measured, fraction complete, still
    vec4 axle; // rotor normal, linked mechanism enabled
    vec3 cage;
    vec3 carrier;
    vec3 marker; // material direction in the plane of the rotor
    vec3 oldAxle;
    vec3 oldCage;
    vec3 oldCarrier;
    vec4 eventPhase; // alignment, transition, sleep, touch
    float nacre;
    float plasma;
    vec4 lowerLip;
    vec4 middleLip;
    vec4 upperLip;
    float paletteStyle;
    float plasmaReturn;
    float checkSilhouette;
    float pixelsPerPoint;
    float quiet;
    float scene;
    float samples;
};
layout(binding=1) uniform sampler2D panorama;

mat2 rot(float a){
    float c=cos(a),s=sin(a);
    return mat2(c,s,-s,c);
}
float hash(vec2 p){
    vec3 h=fract(p.xyx*vec3(.1031,.1030,.0973));
    h+=dot(h,h.yzx+33.33);
    return fract((h.x+h.y)*h.z);
}
float sq(float x){return x*x;}
mat3 planes;
mat3 poles;
mat3 marks;
void shaft(int i, vec3 axis, float start, float travel){
    float a=start+travel;
    vec3 normal=vec3(axis.y*sin(a),-axis.x*sin(a),cos(a));
    planes[i]=normal;
    poles[i]=axis;
    marks[i]=cross(axis,normal);
}
vec3 radii;
float wire;
float nearDepth;
vec3 field(vec3 p){
    vec3 h=p*planes;
    vec3 r=sqrt(max(vec3(0.),vec3(dot(p,p))-h*h))-radii;
    vec3 d=sqrt(h*h+r*r)-wire;
    if(nearDepth<1.){
        // Shorten the first ring's projected depth so its over/under
        // crossings stay distinct even as the two silhouettes match.
        vec3 q=vec3(p.xy,p.z/nearDepth);
        float a=dot(q,planes[0]);
        float b=sqrt(max(0.,dot(q,q)-a*a))-radii.x;
        d.x=(length(vec2(a,b))-wire)*nearDepth;
    }
    return d;
}
float nearest(vec3 d){return min(d.x,min(d.y,d.z));}
const float PI=3.14159265359;

const float ball=.203;
float clockPhase;
// Thin stellar filament wrapped around the unseen hemisphere, plus a
// silver-blue counterlight. Use the same probe for the glass and the hoops.
vec3 env(vec3 ray,float mip){
    vec3 d=normalize(ray);
    vec2 st=vec2(.772,.466)+vec2(.784,-1.254)*d.xy/max(.08,-d.z);
    vec2 hemisphere=.5+vec2(.52,-.46)*vec2(.78*d.x+.626*d.z,d.y);
    float plane=dot(normalize(vec3(-.59,.93,-.18)),d);
    vec3 cloud=textureLod(panorama,clamp(hemisphere,.005,.995),max(.0,mip-1.45)).rgb;
    vec3 window=textureLod(panorama,clamp(st,.005,.995),max(.0,mip-1.45)).rgb;
    float inside=smoothstep(.0,.12,min(min(st.x,st.y),min(1.-st.x,1.-st.y)))*smoothstep(.13,.65,-d.z);
    cloud=mix(cloud,window,inside);
    vec3 color=vec3(.042,.071,.097)+cloud*vec3(1.29,1.43,1.5);
    color+=vec3(.42,.64,.73)*exp(-sq((plane-.38)/.138));
    color+=vec3(1.,.72,.43)*.86*exp(-sq((plane+.64)/.043));
    color+=vec3(.11,.19,.21)*pow(abs(d.y),4.);
    float key=max(0.,dot(d,normalize(vec3(-.7,.56,.34))));
    float ice=max(0.,dot(d,normalize(vec3(.52,-.15,-.48))));
    color+=vec3(1.,.69,.40)*(1.25*pow(key,14.)+4.1*pow(key,430.));
    color+=vec3(.52,.89,1.)*(.8*pow(ice,22.)+4.*pow(ice,440.));
    return color;
}
vec3 world(vec3 d,float rough){ return env(d,rough); }
// Find the nearest hit, accelerated by the sphere enclosing the assembly.
// Secondary rays are traced against the same geometry as the camera.
float intersect(vec3 ro,vec3 rd,int avoid,int steps,float eps,out int idx){
    float h=dot(ro,rd);
    float disc=h*h-dot(ro,ro)+1.108*1.108;
    idx=-1;
    if(disc<0.)return -1.;
    float dist=max(0.,-h-sqrt(disc)),end=-h+sqrt(disc);
    for(int k=0;k<78;++k){
        if(dist>end || k>=steps)break;
        vec3 p=ro+dist*rd;
        vec3 f=field(p);
        if(avoid>=0 && avoid<3 && dist<.145)f[avoid]=1.;
        float shell=avoid==3?4.:length(p)-ball;
        float stepSize=min(nearest(f),shell);
        if(stepSize<eps){
            idx=shell<=stepSize?3:f.x<f.y?(f.x<f.z?0:2):(f.y<f.z?1:2);
            return dist;
        }
        dist+=stepSize;
    }
    return -1.;
}
vec3 surface(vec3 p,int id){
    if(id==3)return normalize(p);
    vec3 n=planes[id];
    if(id==0)p.z/=nearDepth;
    vec3 radial=normalize(p-n*dot(p,n));
    vec3 norm=p-radii[id]*radial;
    if(id==0)norm.z/=nearDepth;
    return normalize(norm);
}
vec3 bounce(vec3 p,vec3 d,int ignore,float rough){
    int other;
    float t=intersect(p,d,ignore,29,.001,other);
    if(other<0)return world(d,rough);
    vec3 n=surface(p+d*t,other);
    return world(reflect(d,n),rough+.85)*vec3(.75,.79,.81);
}
// Solve both interfaces of the quartz center, with small dispersion.
vec3 lens(vec3 ro,vec3 d,vec3 n,float ior){
    vec3 into=refract(d,n,1./ior);
    vec3 outP=ro-2.*into*dot(into,ro);
    vec3 away=refract(into,-normalize(outP),ior);
    return bounce(outP,away,3,1.45);
}
vec3 crystal(vec3 p,vec3 d,vec3 n){
    vec3 a=lens(p,d,n,1.491);
    vec3 b=lens(p,d,n,1.499);
    vec3 c=lens(p,d,n,1.512);
    vec3 through=vec3(a.r,b.g,c.b);
    float f=pow(clamp(1.+dot(d,n),0.,1.),3.);
    vec3 mir=bounce(p,reflect(d,n),3,1.55);
    vec3 local=n;
    local.xz=rot(pose.z)*n.xz;
    float fold=.82*local.x+.38*local.z+.42*local.y+.14*sin(4.6*local.y+1.8*local.z);
    vec3 vein=vec3(.51,.95,.87)*(.085*exp(-sq(fold/.11))+.045*exp(-sq(fold/.32)));
    vec3 result=mix(through*vec3(.89,.985,1.),mir,.12+.84*f);
    result+=vein+vec3(.036,.114,.131)+vec3(.105,.255,.263)*pow(max(0.,dot(n,-d)),3.);
    result+=vec3(.72,1.,.95)*.38*exp(-sq((dot(-d,n)-.26)*19.));
    return result;
}
// Silvered torus with a clear optical jacket. Refract through the
// curved cross-section using its local tangent as the cylinder axis.
vec3 alloy(vec3 p,vec3 d,vec3 n,int id){
    vec3 r=reflect(d,n);
    float edge=clamp(1.+dot(n,d),0.,1.);
    vec3 chrom=bounce(p+n*.0009,r,id,4.24+edge*.91);
    vec3 tangent=normalize(cross(planes[id],p));
    vec3 t=refract(d,n,1./1.47);
    vec3 across=t-tangent*dot(t,tangent);
    vec3 exitN=normalize(n-2.*across*dot(n,across)/max(.001,dot(across,across)));
    vec3 exitDir=refract(t,-exitN,1.47);
    if(dot(exitDir,exitDir)<.1)exitDir=r;
    vec3 glassRay=world(exitDir,3.85);
    float fres=pow(edge,4.);
    float coat=smoothstep(.26,.52,edge)*(1.-smoothstep(.68,.95,edge));
    vec3 result=mix(chrom*vec3(.965,.987,1.02),glassRay*vec3(.81,.964,.974),.46*coat*(1.-fres));
    vec3 tintBand=.58+.42*cos(6.283*(edge*.67+.16*r.y+vec3(.0,.33,.67)));
    result+=tintBand*.065*coat;
    // Fine sky line at a grazing angle, modulated by the real canopy.
    vec3 skyline=env(normalize(r+vec3(.04,.25,0.)),4.3);
    result+=.30*skyline*exp(-sq((edge-.55)/.082));
    float lustre=exp(-sq((dot(n,normalize(vec3(-.57,.8,.29)))-.89)/.055));
    result+=vec3(.24,.22,.19)*lustre*max(0.,r.y);
    result+=vec3(.11,.19,.22)*(.27+.73*pow(edge,2.));
    float rimlight=exp(-sq((edge-.52)/.126));
    result+=vec3(.27,.43,.48)*rimlight;
    float ao=nearest(field(p+.046*n));
    result*=.59+.41*smoothstep(.0,.032,ao);
    return result;
}
// The camera travels a closed path through three sparse depth ranges.
// Intersect the view ray with each star plane in world space. Positions,
// colours and intensities are constant for the lifetime of the scene.
vec3 fieldLayer(vec3 ray,vec3 origin,float z,float spacing,float size,float seed){
    vec2 p=(origin.xy+ray.xy*((-z-origin.z)/ray.z))/spacing+seed;
    vec2 cell=floor(p);
    float pick=hash(cell+seed);
    vec2 center=.1+.8*vec2(hash(cell+12.7),hash(cell-39.1));
    vec2 dp=(fract(p)-center)*spacing*1520./(z+origin.z);
    float rr=dot(dp,dp);
    if(rr>100.)return vec3(0.);
    float lum=.138+.86*pow(pick,5.);
    float core=size*(.51+.68*pick);
    float flux=exp(-rr/(core*core))+.08*pick*exp(-rr/(core*core*10.));
    vec3 tint=mix(vec3(.58,.80,1.),vec3(1.,.82,.59),hash(cell-11.4));
    return tint*lum*flux;
}
vec3 cosmos(vec2 st){
    vec3 ray=normalize(vec3((st-.5)*vec2(1.6,-1.),-1.26));
    vec3 eye=vec3(.71*sin(clockPhase),.37*cos(clockPhase),.17*sin(2.*clockPhase));
    vec3 lights=fieldLayer(ray,eye,118.,3.14,.94,17.76)
        +fieldLayer(ray,eye,46.,2.66,1.07,62.12)
        +fieldLayer(ray,eye,22.,2.53,1.38,94.1);
    vec3 sky=textureLod(panorama,st,0.).rgb;
    return sky*vec3(.94,.98,1.02)+lights;
}
vec2 focus;
vec2 planeSize;
vec3 look(vec2 uv){
    vec3 eye=vec3(0.,.0,6.6);
    vec3 view=normalize(vec3(uv.x,uv.y-eye.y,-eye.z));
    int id;
    float distanceHit=0.; id=-1; if(quiet<1.5)distanceHit=intersect(eye,view,-1,72,.00018,id);
    if(id>=0 && quiet<1.5){
        vec3 hit=eye+view*distanceHit;
        vec3 norm=surface(hit,id);
        if(id==3)return crystal(hit,view,norm);
        return alloy(hit,view,norm,id);
    }
    vec2 st=uv/planeSize+focus;
    vec3 sky=cosmos(st);
    if(quiet<1.5){
        float halo=exp(-dot(uv,uv)*8.);
        sky+=vec3(.09,.21,.27)*halo+vec3(.038,.083,.115)*exp(-sq(length(uv)-.94)*3.4);
    }
    return sky;
}
void main(){
    clockPhase=viewport.z*(PI/16.);
    focus=quiet>.5 ? vec2(.773,.494)+vec2(.014*sin(clockPhase),.023*cos(clockPhase)):vec2(.773,.468);
    planeSize=vec2(8.55,-5.34375);
    vec3 right=normalize(vec3(1.,1.,0.));
    shaft(0,right,-1.104,-pose.x);
    shaft(1,vec3(-right.x,right.y,0.),-1.104,-pose.y);
    shaft(2,vec3(0.,1.,0.),0.,-pose.z);
    float balance=1.-smoothstep(0.,.64,abs(sin(pose.x)));
    nearDepth=1.-.23*balance;
    radii=vec3(mix(vec2(.850,.946),vec2(.898),balance),1.042);
    wire=.041;
    vec2 screen=qt_TexCoord0; vec2 uv=(screen-focus)*planeSize;
    int count=samples>=4.?4:1;
    if(quiet>1.5 || dot(uv,uv)>1.32)count=1;
    else if(samples>4.){
        vec3 start=vec3(0.,.0,6.6);
        vec3 dir=normalize(vec3(uv.x,uv.y-start.y,-start.z));
        int probe;
        intersect(start,dir,-1,56,.004,probe);
        if(probe>=0)count=int(samples);
        else if(uv.y>-.75)count=1;
    }
    vec3 rgb=vec3(0.);
    for(int j=0;j<count;++j){
        vec2 sub=rot(PI*.5*float(j))*vec2(.375,.125);
        if(count>4){
            float side=sqrt(float(count));
            vec2 grid=vec2(mod(float(j),side),floor(float(j)/side));
            sub=(grid+vec2(.5)+.235*sin(vec2(2.7,3.81)*float(j)))/side-.5;
        }
        if(count==1)sub=vec2(0.);
        rgb+=look(uv+sub*(8.55/(pixelsPerPoint*viewport.x)));
    }
    rgb/=float(count);
    rgb=max(rgb,vec3(.001));
    rgb=rgb*vec3(.99,1.,1.015)+vec3(.006,.011,.022);
    rgb=mix(rgb,vec3(.85)+.15*(1.-exp(-max(vec3(0.),rgb-.85)/.15)),step(vec3(.85),rgb));
    float shade=(1.-smoothstep(.23,.42,screen.x))*.44;
    shade=max(shade,.76*smoothstep(.76,.865,screen.x)*(1.-smoothstep(.069,.21,screen.y)));
    shade=max(shade,.38*smoothstep(.69,1.,screen.y));
    if(quiet<.5)rgb=mix(rgb,ground.rgb,shade);
    fragColor=vec4(rgb,1.);
}
