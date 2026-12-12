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
const float waterY=-1.238;
const float ball=.203;
float clockPhase;
float heading;
vec3 sun;
vec3 env(vec3 ray,float mip){
    vec3 d=normalize(ray);
    // Project the known field of view exactly. Approximate unseen azimuths
    // with a continuous return through the shaded side of the valley.
    float yaw=atan(d.x,-d.z);
    float pitch=atan(d.y,length(d.xz));
    float l=-.85, h=.30;
    float t=yaw<l?yaw+2.*PI:yaw;
    float a=t<h?t:mix(h,l,smoothstep(h,2.*PI+l,t));
    vec2 st=vec2(.79,.594)+vec2(tan(a)*.706,-tan(clamp(pitch,-1.22,1.22))*1.129/max(.55,cos(a)));
    st=clamp(st,vec2(.003),vec2(.997));
    vec3 s=textureLod(panorama,st,max(.0,mip-1.6)).rgb;
    float occlusion=smoothstep(.6,2.35,abs(yaw));
    s=mix(s,s*vec3(.44,.56,.60)+vec3(.06,.078,.084),occlusion*.72);
    s=mix(s,vec3(.78,.90,.93),smoothstep(.14,.86,pitch));
    s+=vec3(.21,.17,.12)*exp(-pow(abs(pitch-.22+.085*sin(yaw*4.))/.067,2.));
    s=mix(s,vec3(.087,.148,.159),smoothstep(.20,1.15,-pitch));
    return s;
}
vec3 world(vec3 d, float rough){
    vec3 e=env(d,rough);
    vec3 tone=max(vec3(.023,.043,.061),(e-.4)*1.22+.39);
    tone=mix(tone,vec3(dot(tone,vec3(.21,.72,.07))),.26);
    float disk=max(0.,dot(sun,d));
    tone+=vec3(1.,.89,.68)*(.55*pow(disk,120.)+4.*pow(disk,1400.));
    return tone;
}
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
vec3 shore(vec3 p,vec3 d,float rough){
    vec3 color=world(d,rough);
    if(d.y<-.03){
        vec2 q=p.xz+d.xz*((waterY-p.y)/d.y);
        float wet=1.-smoothstep(3.,10.,length(q));
        vec3 sky=world(reflect(d,vec3(0.,1.,0.)),rough+.92);
        vec3 blue=vec3(.066,.105,.119)+sky*mix(.69,.17,smoothstep(.08,.75,-d.y));
        color=mix(color,blue,.93*wet);
    }
    return color;
}
vec3 bounce(vec3 p,vec3 d,int ignore,float rough){
    int other;
    float t=intersect(p,d,ignore,29,.001,other);
    if(other<0)return shore(p,d,rough);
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
    result+=vein+vec3(.035,.072,.066);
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
    vec3 glassRay=shore(p,exitDir,3.85);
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
    float ao=nearest(field(p+.046*n));
    result*=.59+.41*smoothstep(.0,.032,ao);
    return result;
}
vec2 waves(vec2 q){
    float r=length(q);
    vec2 radial=q/(.025+r);
    vec2 g=.024*radial*sin(23.*r-5.*clockPhase+.56*sin(5.*q.x))*exp(-.92*r);
    vec2 k=vec2(.96,.33);
    float freq=5.2,amp=.009;
    for(int i=0;i<9;i++){
        float a=dot(q,k)*freq+float(3+i*2)*clockPhase;
        g+=k*amp*sin(a+.73*cos(dot(k.yx,q)*freq*.38+clockPhase*3.));
        k=rot(2.19)*k;
        freq*=1.52; amp*=.84;
    }
    return g;
}
// Density along a ballistic curtain of mist, modulated by interleaved
// slender falling streams. Positions are expressed in art source pixels.
float cascade(vec2 xy,float x,float top,float width){
    float y=xy.y-top;
    float p=sqrt(max(0.,y)+5.);
    float t=clockPhase;
    float dx=xy.x-x+.54*sin(.016*y+2.*t);
    float q=dx/(width*(1.+y*.001));
    float envelope=(1.-smoothstep(.36,1.,abs(q)))*smoothstep(0.,12.,y)*(1.-smoothstep(545.,596.,xy.y));
    float streak=sin(p*6.5-25.*t+2.1*dx)+.55*sin(11.*p-43.*t+.38*dx)+.38*sin(4.*p-15.*t+sin(dx*3.));
    return envelope*(.32+streak*.49);
}
vec3 paintedSky(vec2 st){
    vec3 col=textureLod(panorama,st,0.).rgb;
    vec2 xy=st*vec2(1586.,992.);
    if(st.y<.61){
        float plume=cascade(xy,871.,238.,11.)+cascade(xy,893.,247.,6.)
            +cascade(xy,696.,265.,8.)+cascade(xy,985.,244.,7.)
            +cascade(xy,805.,318.,2.)+cascade(xy,621.,276.,4.);
        col+=vec3(1.,.979,.91)*plume*.115;
        float pool=exp(-sq((xy.y-585.)/9.)-sq((xy.x-880.)/42.));
        col+=vec3(1.,.84,.63)*pool*(.075+.045*sin(8.*clockPhase+xy.x*.19));
    }
    return col;
}
vec3 water(vec3 ro,vec3 d,vec3 back,vec2 st){
    float depth=(waterY-ro.y)/min(-.0001,d.y);
    vec3 p=ro+depth*d;
    if(p.z< -32.)return back;
    vec2 g=waves(p.xz)*.80;
    vec3 n=normalize(vec3(g.x,1.,g.y));
    vec3 ray=reflect(d,n);
    vec3 refl=textureLod(panorama,st+vec2(.12*g.x,.47*g.y),.55).rgb;
    refl+=vec3(.6,.72,.77)*.6*g.y;
    float shine=pow(max(0.,dot(ray,sun)),1500.);
    refl+=vec3(1.,.8,.45)*.85*shine;
    int id;
    float t=0.; id=-1; if(quiet<.5)t=intersect(p,ray,-1,43,.0012,id);
    if(quiet>.5)id=-1;
    if(id>=0){
        vec3 nr=surface(p+t*ray,id);
        refl=mix(refl,shore(p+t*ray,reflect(ray,nr),4.1),.82);
    }
    float dist=length(p.xz);
    vec3 under=vec3(.033,.108,.109)+env(d,3.1)*vec3(.26,.31,.32);
    float fall=.26+.73*pow(max(0.,1.+dot(d,n)),4.);
    vec3 pool=mix(under,refl,.93);
    // Local shadow cones follow the arcs closest to the water.
    float ao=0.;
    for(int j=0;j<3;++j){
        vec3 axis=planes[j];
        vec3 foot=-normalize(vec3(.0,1.,.0)-axis*axis.y)*radii[j];
        float gap=foot.y-waterY;
        vec2 df=p.xz-foot.xz-vec2(.09,.0)*gap;
        float amp=.17*exp(-2.*gap);
        ao+=amp*exp(-dot(df,df)/(.07+.36*gap));
    }
    if(quiet<.5)pool*=1.-ao-.11*exp(-1.42*dist*dist);
    // The slope catches the sky under the hovering ring.
    pool+=vec3(.81,.94,.96)*g.y*1.56*(1.-smoothstep(0.,4.,dist));
    pool+=vec3(.042,.051,.054)*pow(max(0.,dot(n,normalize(vec3(-.06,1.,.09)))),380.)*exp(-.71*dist);
    return mix(back,pool,smoothstep(-32.,-3.2,p.z)*smoothstep(.599,.66,st.y)*smoothstep(.179,.24,st.x));
}
vec3 look(vec2 uv){
    vec3 eye=vec3(0.,-.75,6.6);
    vec3 view=normalize(vec3(uv.x,uv.y-eye.y,-eye.z));
    int id;
    float distanceHit=0.; id=-1; if(quiet<.5)distanceHit=intersect(eye,view,-1,72,.00018,id);
    if(id>=0 && quiet<.5){
        vec3 hit=eye+view*distanceHit;
        vec3 norm=surface(hit,id);
        if(id==3)return crystal(hit,view,norm);
        return alloy(hit,view,norm,id);
    }
    vec2 st=uv/vec2(9.36,-5.85)+vec2(.79,.466);
    vec3 photo=paintedSky(st);
    photo=photo*vec3(1.);
    if(st.y>.599)photo=water(eye,view,photo,st);
    return photo;
}
void main(){
    clockPhase=viewport.z*(PI/16.);
    heading=scene<.5?.527:scene<1.5?.198:.553;
    sun=normalize(scene<.5?vec3(.54,.43,-1.):scene<1.5?vec3(-.47,.68,-.58):vec3(-.58,.31,-1.));
    vec3 right=normalize(vec3(1.,1.,0.));
    shaft(0,right,-1.104,-pose.x);
    shaft(1,vec3(-right.x,right.y,0.),-1.104,-pose.y);
    shaft(2,vec3(0.,1.,0.),0.,-pose.z);
    float balance=1.-smoothstep(0.,.64,abs(sin(pose.x)));
    nearDepth=1.-.23*balance;
    radii=vec3(mix(vec2(.850,.946),vec2(.898),balance),1.042);
    wire=.041;
    vec2 screen=vec2(qt_TexCoord0.x,1.-qt_TexCoord0.y); vec2 uv=(screen-vec2(.79,.466))*vec2(9.36,-5.85);
    int count=samples>=4.?4:1;
    if(samples>4.){
        vec3 start=vec3(0.,-.75,6.6);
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
        rgb+=look(uv+sub*(9.36/(pixelsPerPoint*viewport.x)));
    }
    rgb/=float(count);
    rgb=max(rgb,vec3(.001));
    rgb=(rgb-.44)*1.07+.444;
    rgb=rgb*vec3(.98,1.,1.025)+vec3(.011,.017,.021)*(1.-smoothstep(.04,.42,rgb.g));
    rgb=mix(rgb,vec3(.85)+.15*(1.-exp(-max(vec3(0.),rgb-.85)/.15)),step(vec3(.85),rgb));
    rgb*=1.-.43*dot(qt_TexCoord0-.5,qt_TexCoord0-.5);
    vec2 q=screen;
    float fade=(1.-smoothstep(.268,.446,q.x))*.63;
    fade=max(fade,.55*(1.-smoothstep(.307,.385,q.x))*(1.-smoothstep(.075,.159,abs(q.y-.365))));
    fade*=1.-.48*smoothstep(.55,.86,q.y);
    fade=max(fade,smoothstep(.69,1.,q.y)*.26);
    rgb=mix(rgb*vec3(.974,.995,1.),ground.rgb,quiet>1.5?0.:fade);
    fragColor=vec4(rgb,1.);
}
