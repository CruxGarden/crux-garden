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
    vec4 framing;
    vec4 voiceCue;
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
vec3 eyePosition;
mat3 basis;
float response;
vec3 castColor;
vec3 cameraRay(vec2 uv){return basis*normalize(vec3(uv,-length(eyePosition)));}
// A planet subtends a cone in the sky. Its cool rim and a distant sun
// form the two brightest sources in the polished metal.
vec3 planet(){return normalize(vec3(.285,-.855,-.44));}
const float radius=.769;
vec3 solar(){return normalize(vec3(-.665,.04,-.83));}
vec3 env(vec3 ray,float mip){
    vec3 d=normalize(ray);
    float incidence=dot(planet(),d);
    float edge=incidence-sqrt(1.-radius*radius);
    float disk=dot(solar(),d);
    float grazing=dot(normalize(vec3(-.52,.66,.33)),d);
    float side=dot(normalize(vec3(-.18,.45,-.99)),d);
    vec3 color=vec3(.029,.048,.069);
    color+=vec3(.09,.178,.266)*smoothstep(-.12,.01,edge);
    color+=vec3(.46,.78,1.)*exp(-sq(edge/.060))*(.57+.39*disk);
    color+=vec3(1.,.914,.793)*(3.7*pow(max(0.,disk),240.)+.61*pow(max(0.,disk),9.));
    color+=vec3(.85,.945,1.)*exp(-sq((grazing-.145)/.076))*.76;
    color+=vec3(.54,.70,.92)*exp(-sq((side+.58)/.042))*.66;
    color+=vec3(.25,.36,.48)*pow(max(0.,-grazing),4.);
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
    result+=vein+vec3(.034,.098,.115)+vec3(.105,.215,.211)*pow(max(0.,dot(n,-d)),3.);
    result+=vec3(.72,1.,.95)*.38*exp(-sq((dot(-d,n)-.26)*19.));
    float core=pow(clamp(dot(n,-d),0.,1.),1.72);
    result=mix(result,result*vec3(1.25,.85,.48),framing.w*.81);
    result+=castColor*(.11+.69*core)*response;
    result+=vec3(.75,.85,1.)*.17*core*voiceCue.x;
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
    result+=vec3(.19,.31,.36)*rimlight;
    // Light from the active nucleus catches the inward-facing silver.
    float facing=max(0.,dot(-normalize(p),n));
    float sweep=dot(normalize(p),vec3(cos(voiceCue.z*3.2),sin(voiceCue.z*3.2),0.));
    float glow=response*.34+framing.z*.70*pow(max(0.,sweep),7.);
    result+=castColor*glow*(.16+.84*facing);
    float ao=nearest(field(p+.046*n));
    result*=.59+.41*smoothstep(.0,.032,ao);
    return result;
}
// A quiet sky. The field is pinned in space, with a closed camera
// orbit and no changes to star positions or intrinsic brightness.
vec3 fieldLayer(vec3 ray,vec3 origin,float z,float spacing,float size,float seed){
    vec2 p=(origin.xy+ray.xy*((-z-origin.z)/ray.z))/spacing+seed;
    vec2 cell=floor(p);
    float pick=hash(cell+seed);
    vec2 center=.14+.72*vec2(hash(cell+12.7),hash(cell-39.1));
    vec2 dp=(fract(p)-center)*spacing*1520./(z+origin.z);
    float rr=dot(dp,dp);
    if(rr>196.)return vec3(0.);
    float lum=.082+.91*pow(pick,5.);
    float core=size*(.59+.61*pick);
    float flux=exp(-rr/(core*core))+.083*pick*exp(-rr/(core*core*11.));
    vec3 tint=mix(vec3(.64,.813,1.),vec3(1.,.83,.639),hash(cell-11.4));
    return tint*lum*flux;
}
vec3 pin(vec2 st,vec2 center,vec3 tint,float k){
    vec2 p=(st-center)*vec2(1920.,1200.);
    float r=length(p)/k;
    return tint*(1.7*exp(-sq(r/1.23))+.18*exp(-r*.22)+.055*exp(-r*.048));
}
// A tangent ray skirts a thin atmosphere. The surface is in darkness,
// with raking light catching high cloud banks near the terminator.
float noise3(vec3 p){
    vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    vec2 q=i.xy+vec2(31.,57.)*i.z;
    vec2 a=vec2(1.,0.),b=a.yx,c=vec2(31.,57.);
    return mix(mix(mix(hash(q),hash(q+a),f.x),mix(hash(q+b),hash(q+a+b),f.x),f.y),
        mix(mix(hash(q+c),hash(q+c+a),f.x),mix(hash(q+c+b),hash(q+c+a+b),f.x),f.y),f.z);
}
vec3 horizon(vec3 d, vec3 stars){
    vec3 ctr=planet();
    ctr.xz=rot(.023*sin(clockPhase))*ctr.xz;
    ctr.yz=rot(.019*cos(clockPhase))*ctr.yz;
    float axis=dot(d,ctr);
    float limb=sqrt(1.-radius*radius);
    float delta=axis-limb;
    if(delta<-.071)return stars;
    vec3 sun=solar();
    vec3 side=normalize(d*axis-ctr);
    float dawn=max(0.,dot(side,sun)+.475);
    float accent=pow(dawn,4.);
    vec3 air=vec3(.158,.422,.793)*(.15+.94*dawn);
    air+=vec3(1.,.69,.385)*accent*.68;
    vec3 radiance=air*(.33*exp(-abs(delta)*122.)+.80*exp(-abs(delta)*640.));
    radiance+=vec3(.21,.427,.80)*exp(-abs(delta)*57.)*dawn*.31;
    if(delta<0.)return stars+radiance;
    vec3 n=normalize(d*(axis-sqrt(max(0.,axis*axis+radius*radius-1.)))-ctr);
    float lighting=dot(n,sun);
    float day=smoothstep(-.19,.26,lighting);
    vec3 surface=vec3(.001,.003,.007);
    if(day>.0001){
        vec3 p=n;
        p.xz=rot(.031*sin(clockPhase))*p.xz;
        p.yz=rot(.024*cos(clockPhase))*p.yz;
        p=vec3(p.x,p.y*1.95,p.z)*23.;
        float low=noise3(p*.57);
        vec3 h=p+3.2*vec3(low,noise3(p*1.36),low);
        float clouds=0.;
        float a=.47;
        for(int i=0;i<6;++i){
            clouds+=noise3(h)*a;
            h=h.yzx*2.17+vec3(3.23,1.4,3.);
            a*=.62;
        }
        float cloud=smoothstep(.5,.92,clouds)*smoothstep(.12,.74,low);
        surface+=day*(vec3(.023,.058,.103)+cloud*vec3(.193,.228,.26));
        surface+=vec3(.54,.35,.21)*cloud*accent*day;
    }
    float top=exp(-delta*54.);
    surface=mix(surface,vec3(.154,.302,.514)*(.32+.72*dawn),top*.61);
    return surface+radiance;
}
vec3 cosmos(vec2 st){
    // Pan toward the speaker and let the nearby star layers cross the distant sky.
    st+=framing.x*vec2(.141,-.158);
    vec3 ray=normalize(vec3((st-.5)*vec2(1.6,-1.),-1.26));
    vec3 eye=vec3(.21*sin(clockPhase),.102*cos(clockPhase),.072*sin(2.*clockPhase));
    eye+=vec3(.60,.22,-2.12)*framing.x;
    vec3 stars=fieldLayer(ray,eye,154.,4.92,.88,17.76)
        +fieldLayer(ray,eye,57.,3.28,1.06,62.12)
        +fieldLayer(ray,eye,27.,4.03,1.34,94.1)
        +fieldLayer(ray,eye,218.,4.53,.69,22.76)*.42;
    vec2 angular=st+eye.xy*vec2(.005,-.008);
    stars+=pin(angular,vec2(.424,.204),vec3(.74,.87,1.),1.10);
    stars+=pin(angular,vec2(.159,.685),vec3(1.,.88,.704),.84);
    stars+=pin(angular,vec2(.90,.5),vec3(.79,.893,1.),.68);
    stars+=pin(angular,vec2(.605,.586),vec3(.58,.79,1.),.57);
    stars+=vec3(.003,.006,.012)+vec3(.008,.012,.02)*exp(-sq((st.x-.65)/.56)-sq((st.y-.83)/.36));
    vec3 back=horizon(ray,stars);
    float low=smoothstep(.55,.86,st.y+.158*framing.x);
    return back*(1.-framing.x*(.19+.56*low));
}
vec2 focus;
vec2 planeSize;
vec3 look(vec2 uv){
    vec3 eye=eyePosition;
    vec3 view=cameraRay(uv);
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
        sky+=castColor*(.24*response*halo+.027*response*exp(-dot(uv,uv)*1.4));
        sky+=vec3(.042,.125,.155)*halo+vec3(.008,.016,.032)*exp(-sq(length(uv)-.94)*3.4);
    }
    return sky;
}
void main(){
    clockPhase=viewport.z*(PI/16.);
    // Constant lens. Travel in on a shallow arc. Ease projected size
    // by interpolating inverse distance so the move settles gently.
    float f=framing.x;
    float dist=1./mix(1./6.60,1./3.54,f);
    float yaw=.127*f+.045*sin(PI*f);
    float pitch=.060*f;
    vec3 z=vec3(sin(yaw)*cos(pitch),sin(pitch),cos(yaw)*cos(pitch));
    vec3 x=normalize(cross(vec3(0.,1.,0.),z));
    basis=mat3(x,cross(z,x),z);
    eyePosition=z*dist;
    focus=mix(vec2(.736,.413),vec2(.50,.375),f)+vec2(0.,-.019*sin(f*PI));
    planeSize=vec2(1.,-.625)*(11.75*dist/6.60);
    castColor=mix(vec3(.31,.94,.86),vec3(.42,.68,1.),framing.z);
    castColor=mix(castColor,vec3(1.,.73,.31),framing.w);
    response=framing.y*1.16+f*(.34+.065*sin(voiceCue.z*2.85)+voiceCue.x*(.42+.60*framing.w));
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
    if(quiet>1.5 || dot(uv,uv)>1.45)count=1;
    else if(samples>4.){
        vec3 start=eyePosition;
        vec3 dir=cameraRay(uv);
        int probe;
        intersect(start,dir,-1,56,.004,probe);
        if(probe>=0)count=int(samples);
        else count=1;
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
        rgb+=look(uv+sub*(planeSize.x/(pixelsPerPoint*viewport.x)));
    }
    rgb/=float(count);
    rgb=max(rgb,vec3(.001));
    rgb=rgb*vec3(.99,1.,1.015)+vec3(.000,.001,.002);
    rgb=mix(rgb,vec3(.85)+.15*(1.-exp(-max(vec3(0.),rgb-.85)/.15)),step(vec3(.85),rgb));
    float shade=(1.-smoothstep(.23,.42,screen.x))*.44;
    shade=max(shade,.76*smoothstep(.76,.865,screen.x)*(1.-smoothstep(.069,.21,screen.y)));
    shade=max(shade,.38*smoothstep(.69,1.,screen.y));
    if(quiet<.5)rgb=mix(rgb,ground.rgb,shade*voiceCue.w);
    fragColor=vec4(rgb,1.);
}
