#version 440
layout(location=0) in vec2 qt_TexCoord0;
layout(location=0) out vec4 fragColor;
layout(std140,binding=0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    float clockTime;
    float bloom;
    float travel;
    vec2 resolution;
    vec4 weather; // daylight, gust, rain, distant sky illumination
    vec4 lamp; // screen position of Gyro, luminous flux, Home visibility
};

// A forest of chiral membranes, growing in a green-black void.
const float turn=6.28318530718;
float phase;
float stillness;
float sun;
float wind;
vec3 canopy;
vec3 toLamp;
vec3 emitter;
float incident;
const vec3 jade=vec3(.42,.96,.84);
void illuminate(vec2 position,float z){
    vec3 delta=emitter-vec3(position,z);
    float d2=dot(delta,delta);
    toLamp=delta*inversesqrt(d2+.0001);
    incident=lamp.z*1.47/(.65+1.9*d2);
}
float square(float a){ return a*a; }
float gauss(float a){return exp(-square(a));}
float hash(vec2 p) {
    vec3 x=fract(p.xyx*vec3(.1031,.1030,.0973));
    x+=dot(x,x.yzx+33.33);
    return fract((x.x+x.y)*x.z);
}
float noise(vec2 p){
    vec2 a=floor(p),b=fract(p); b=b*b*(3.-2.*b);
    return mix(mix(hash(a),hash(a+vec2(1,0)),b.x),
               mix(hash(a+vec2(0,1)),hash(a+1.),b.x),b.y);
}
float haze(vec2 p){
    mat2 m=mat2(1.63,1.25,-1.25,1.63);
    float n=.50*noise(p);
    p=m*p+19.; n+=.26*noise(p);
    p=m*p+5.; n+=.14*noise(p);
    p=m*p+3.; n+=.07*noise(p);
    p=m*p+3.; return n+.03*noise(p);
}
vec2 rotate(vec2 p,float a){
    float s=sin(a),c=cos(a);
    return vec2(c*p.x+s*p.y,c*p.y-s*p.x);
}

float inside(float x,float soft){return 1.-smoothstep(-soft,soft,x);}

vec3 opal(float t){
    vec3 color=.545+.455*cos(vec3(2.53,.91,-.065)+t);
    return mix(color,color*vec3(.56,.92,.7),.57);
}

// The rachis curls into the base of the blossom.
vec3 stalk(vec3 base,vec2 p,float seed,float radius,float lean,float blur,float strength){
    if(p.y>blur)return base;
    float t=-p.y;
    float k=1.+.52*sin(seed*3.);
    float r=radius*(.29+k*.67*sqrt(max(.0,t))+.09*cos(2.1*t));
    float x=p.x+(.81-1.6*gauss(6.*t))*lean*t+(.145*k*sin(t*1.8)+.043*mix(sin(phase+seed),sin(seed),.87*stillness)*t)*smoothstep(0.,.62,t);
    float h=abs(x)-r;
    float edge=gauss(h/(blur+.18*r));
    float side=smoothstep(-r,r,x);
    vec3 shadow=vec3(.008,.020,.019)*(.8+.42*side);
    vec3 rim=vec3(.105,.237,.22)*strength;
    float grain=noise(vec2(67.*side,2.1*t+seed))*.09;
    float tendril=gauss((side-.24-.08*sin(seed+t*3.))*24.);
    vec3 lit=shadow+rim*(.8*edge+.18*side+.58*gauss(t*6.)+.19*tendril+grain)*exp(-.88*t);
    float mask=inside(h,blur)*inside(p.y,blur);
    float facing=max(0.,(side*2.-1.)*toLamp.x-.21*toLamp.z);
    lit=lit*.55+jade*incident*(.17*edge+.06+.054*tendril)*facing;
    lit+=canopy*strength*(.13+.68*edge*side);
    return mix(base,lit,mask);
}

// Unequal lips of an unfurling calyx. Fine striations run along each fold.
// A continuous optical path drives the iridescence instead of colored stripes.
vec3 veil(vec3 base,vec2 p,float seed,float opening,float height,float tilt,float blur,float a){
    vec2 q=rotate(p,tilt);
    float t=q.y/height;
    if(t<-.24||t>1.52)return base;
    float y=clamp(t,0.,1.32);
    float curl=.34*mix(sin(seed+phase),sin(seed),.80*stillness)+.16*sin(seed*.42);
    float x=q.x-curl*y*y-.079*y*sin(y*4.3+seed);
    float span=opening*(.031+.21*y+.85*y*y);
    if(abs(x)>span+.29)return base;
    float s=x/max(.01,span);
    float fold=3.5*s+2.2*y+seed+.32*sin(phase);
    float folded=sin(fold);
    float u=s+.115*folded+.12*sin(3.7*y+seed);
    float lip=1.-.25*u*u+.12*folded+.137*u+.027*sin(8.*u+seed);
    float upper=(t-lip)*height;
    float border=(abs(u)-1.)*span;
    // Approximate the screen-space width of a crease on a steeply curved rim.
    float grad=1.+.40*cos(fold);
    float lipSlope=abs((.137-.50*u+.216*cos(8.*u+seed))*grad+.42*cos(fold));
    float smoothWidth=blur*(1.+min(3.,.47*lipSlope*height/max(.04,span)));
    float edgeWidth=mix(blur*1.25,smoothWidth,smoothstep(-.04,.04,upper-border));
    float r=.061;
    float d=max(-t*height,max(upper,border)+square(max(0.,r-abs(upper-border)))*.25/r);
    float coverage=inside(d,edgeWidth);
    if(coverage<.0001)return base;
    float path=.67*y+1.13*u+.76*folded+seed*.46+.39*cos(phase+seed)-.27;
    float shell=.38+.28*folded+.22*sin(8.2*u-3.1*y+seed);
    vec3 film=opal(path);
    float stripe=.5+.5*cos(137.*u+6.*y+seed);
    float gill=pow(stripe,5.)*smoothstep(.28,.81,t)*smoothstep(.0,.13,span-11.*blur);
    float rim=gauss(d/(edgeWidth+.008))*smoothstep(.24,.67,y);
    float side=gauss(border/(blur+.017));
    float spread=gauss(upper/(blur+.112))+.58*gauss(border/(blur+.057));
    float highlight=gauss((u-.32*folded+.47)*7.);
    float gain=.91+.53*bloom;
    vec3 body=film*(.35*shell+.15*highlight+.085*gill+.17*spread);
    body+=mix(film,vec3(.84,1.,.87),.43)*(.84*rim+.26*side+.134*highlight);
    body*=a*gain*(.24+.85*y);
    body+=vec3(.064,.274,.233)*a*(.22+bloom)*gauss(6.*(t-.055))*inside(abs(u)-.64,.31);
    // A tilted folded membrane transmits light differently from its rim.
    vec2 slope=rotate(vec2(.83*u+.53*folded,-.27-.25*folded),-tilt);
    vec3 normal=normalize(vec3(slope,-.72));
    float front=dot(normal,toLamp);
    float scatter=.26+.74*abs(front);
    float glint=pow(max(0.,dot(normal,normalize(toLamp-vec3(0.,0.,1.)))),13.);
    vec3 oil=opal(path+1.07*front+.32*toLamp.x);
    body=mix(body,body*(oil+.57),.62)*(.57+.68*incident*scatter);
    body+=a*incident*(oil*.28*scatter+mix(oil,jade,.48)*(.71*rim+.18*gill+.33*glint))*smoothstep(.0,.6,y);
    // Folded petal tips transmit the skylight. Wet ridges catch the pearl.
    body+=canopy*a*(.27+.68*rim+.21*gill)*(.32+.68*y);
    body+=jade*incident*weather.z*a*glint*(.22+.58*gill);
    return mix(base,base*.68+body,coverage);
}

vec3 spire(vec3 base,vec2 p,float seed,float size,float strength,float blur,float lean){
    p/=size; blur/=size;
    // With content visible, keep roots planted and let the tips move.
    float sway=.14*mix(sin(seed+phase),sin(seed),stillness);
    float bending=wind*(.88+.12*cos(seed+clockTime*3.1));
    p.x+=sway-.14*bending*smoothstep(-1.45,.26,p.y);
    lean+=.18*bending;
    base=stalk(base,p-vec2(-.009*lean,.009),seed,.056,lean,blur,strength);
    base+=vec3(.017,.049,.045)*gauss(length(p)*14.)*strength;
    float outer=length(p-vec2(.34*lean,.57));
    if(outer>2.12)return base;
    base+=vec3(.065,.157,.127)*gauss(outer*1.31)*strength*(.58+bloom);
    float arc=.12*sin(seed*.36)+.086*mix(sin(phase+seed*.34),sin(seed*.34),.81*stillness);
    float spread=.043+.13*bloom*(1.-.72*stillness);
    base=veil(base,p,seed,.33,1.22,lean-.12+arc,blur,strength*.68);
    base=veil(base,p,seed+1.,.43,.935,lean+.36+arc+spread,blur,strength*.83);
    base=veil(base,p,seed+1.65,.36,.88,lean-.38+arc-spread,blur,strength*.68);
    base=veil(base,p,seed+2.53,.44,.73,lean+.04+arc,blur,strength*.91);
    float socket=length(vec2(p.x+lean*p.y,.52*p.y));
    base+=vec3(.034,.112,.094)*gauss(socket/.02)*strength;
    return base;
}
// Individual shafts of rain, falling through two different focal planes.
// Shearing the whole layer along gravity keeps each streak on its path.
float shower(vec2 q,float scale,float speed,float blur){
    vec2 p=vec2(q.x+.22*q.y,q.y)*scale;
    float lane=floor(p.x);
    p.y=p.y*.055+clockTime*speed*(.82+.31*hash(vec2(lane,scale)));
    float key=hash(vec2(lane,floor(p.y)));
    float x=fract(p.x)-.2-.6*key;
    float y=fract(p.y)-.5;
    float width=blur+scale*.54/resolution.y;
    return smoothstep(.42,.96,key)*gauss(x/width)*gauss(y*(9.+4.*key))*.067/width;
}

void main(){
    phase=turn*clockTime/24.;
    // Keep the opening steady behind controls. Ease back into full
    // parallax as the UI recedes for idle exploration.
    stillness=smoothstep(.0,1.,lamp.w);
    vec2 q=(qt_TexCoord0-.5)*vec2(resolution.x/resolution.y,-1.);
    sun=weather.x*(1.-.87*weather.z);
    wind=weather.y*(.84+.16*sin(clockTime*2.7));
    canopy=vec3(.44,.55,.29)*sun+vec3(.45,.59,.75)*weather.w;
    vec2 orbit=mix(vec2(sin(phase),cos(phase)),vec2(0.,1.),stillness);
    vec3 eye=vec3(.24*orbit.x,.035*orbit.y,.221*orbit.y+.37*travel);
    vec2 ray=q-vec2(.023*orbit.x,-.011*travel);
    vec2 drift=mix(vec2(cos(phase),sin(phase)),vec2(1.,0.),.65*stillness);
    drift.x-=.92*wind;
    float mist=haze(q*vec2(2.2,2.8)+.17*drift+vec2(11.4,7.3));
    float veilFog=haze(q*vec2(4.9,1.67)+.23*drift+mist);
    float hazeTop=gauss(length((q-vec2(.23,.30))*vec2(1.6,1.87)));
    float hazeLow=gauss(length((q-vec2(-.51,-.04))*vec2(2.56,3.29)));
    vec3 fog=vec3(.015,.12,.098)*(.34+.52*mist);
    fog+=vec3(.056,.251,.215)*(.61+.54*veilFog)*hazeTop;
    fog+=vec3(.076,.15,.175)*(.37+.71*mist)*hazeLow;
    fog*=mix(.79,1.24,haze(q*vec2(15.,9.)+1.6*mist+.24*drift));
    vec2 lightQ=(lamp.xy-.5)*vec2(resolution.x/resolution.y,-1.);
    vec2 lightRay=ray+(lightQ-q);
    float zLight=2.92+.24*sin(phase)-.36*travel;
    emitter=vec3(eye.xy+lightRay*(zLight-eye.z),zLight);
    fog*=.39;
    // A broken canopy, no visible sky. Keep the brightest patch above
    // the flowers and let the backlit silhouettes cut into the mist.
    float high=gauss(length((q-vec2(.08,.54))*vec2(1.52,1.72)));
    float gap=haze(q*vec2(4.1,3.2)+drift*.33+mist*.72);
    float clearing=smoothstep(.28,.83,gap)*(.28+.72*mist);
    fog+=sun*vec3(.028,.105,.082)*(.24+veilFog);
    fog+=canopy*high*(.17+.87*clearing);
    fog+=vec3(.064,.132,.18)*weather.z*(.28+high)*veilFog;
    fog+=vec3(.26,.39,.52)*weather.w*hazeTop*(.33+.57*mist);
    vec3 c=fog;
    // Far stems at the back of the space.
    for(int i=0;i<7;++i){
        float layer=float(i);
        float z=26.-2.72*layer;
        vec2 p=eye.xy+ray*(z-eye.z);
        float x=p.x/(2.12+.16*layer)+layer*.4;
        float id=floor(x);
        float r=hash(vec2(id,layer+28.));
        float a=hash(vec2(22.-layer,id+32.));
        p.x=(fract(x)-.5)*2.12-.55*sin(.5*p.y+a*18.+.08*cos(phase));
        p.x+=.16*cos(.76*p.y+a*17.);
        p.y+=(r-.5)*1.12*z;
        float radius=.07+.36*pow(a,2.);
        float flare=gauss((p.y-.42)*1.7);
        float d=abs(p.x)-radius-.32*flare;
        float silhouette=inside(d,z*.019)*inside(p.y-.63,z*.018)*inside(abs(fract(x)-.5)-.38,.12);
        c=mix(c,vec3(.005,.024,.023),silhouette*(.16+.10*layer));
    }
    c=mix(c,fog,veilFog*.52);
    // Mature, taller specimens interlace far above the focal plane.
    for(int i=0;i<3;++i){
        float k=float(i);
        float z=11.7-1.37*k;
        vec2 stemPlane=eye.xy+ray*(z-eye.z);
        for(int j=0;j<7;++j){
            float n=float(j);
            float id=hash(vec2(n+3.,k+3.2));
            float seed=id*31.+k;
            float waist=.04+.38*id*id;
            float x0=(n-3.)*2.71+2.6*id;
            float lean=.23*sin(9.*seed);
            float signY=mod(n+k,3.)==0.?-1.:1.;
            vec2 loc=vec2(stemPlane.x-x0,signY*stemPlane.y-8.);
            float center=loc.x+.21*sin(.85*loc.y+seed+.11*sin(phase+seed))
                +.82*cos(.39*loc.y+seed)+lean*loc.y;
            float r=waist*(1.+.38*sin(1.5*loc.y+seed)+.2*cos(3.*loc.y+seed));
            float dist=abs(center)-r;
            float soft=.085+.18*id;
            float rim=gauss((dist-.23*soft)/soft);
            vec3 trunk=vec3(.004,.018,.018)+vec3(.025,.068,.063)*rim*(.33+id);
            trunk+=canopy*rim*.11*high;
            c=mix(c,trunk,(.34+.34*id)*inside(dist,soft));
        }
        c=mix(c,fog,.09+.12*veilFog);
    }
    vec2 back=eye.xy+ray*(8.4-eye.z);
    illuminate(back,8.4);
    c=spire(c,back-vec2(-3.46,-1.34),.7,1.21,.11,.14,-.22);
    c=spire(c,back-vec2(2.65,-1.09),1.,1.4,.11,.16,.18);
    c=spire(c,back-vec2(-5.43,1.49),2.,1.11,.12,.16,-.13);
    c=spire(c,back-vec2(5.53,1.45),.16,1.21,.18,.13,-.18);
    c=spire(c,back-vec2(1.18,1.36),5.17,1.7,.052,.18,.16);
    c=spire(c,back-vec2(-1.35,-2.48),8.62,1.44,.063,.16,.29);
    c=spire(c,back-vec2(4.41,-2.55),13.4,1.51,.081,.15,-.21);
    c=mix(c,fog,veilFog*.25);
    vec2 mid=eye.xy+ray*(5.-eye.z);
    illuminate(mid,5.);
    c=spire(c,mid-vec2(2.18,-1.38),.27,1.41,.31,.035,-.35);
    c=spire(c,mid-vec2(-3.23,-1.49),.66,.93,.20,.057,.21);
    c=stalk(c,mid-vec2(-3.37,3.6),5.,.48,.06,.064,.22);
    c=stalk(c,mid-vec2(1.12,3.6),6.,.096,.29,.128,.18);
    c=stalk(c,mid-vec2(-.21,3.4),1.,.067,.168,.108,.31);
    c=stalk(c,mid-vec2(-2.05,3.7),1.72,.073,-.11,.044,.21);
    c=mix(c,fog,veilFog*.18);
    c*=1.-.53*gauss(length((q-vec2(.23,.04))*vec2(2.4,2.19)));
    if(weather.z>0.){
        float fall=shower(q,101.,5.4,.09)+shower(q+12.7,68.,4.7,.05);
        c+=weather.z*fall*(vec3(.24,.38,.41)+canopy*.36);
    }
    vec2 nearPoint=eye.xy+ray*(3.3-eye.z);
    float aa=(3.3-eye.z)/resolution.y;
    // Integrate the pearl's scattered light along the eye ray. Backlit
    // stems interrupt the volume behind them. Near surfaces occlude it.
    float mistLight=0.;
    for(int j=0;j<10;j++){
        float z=1.4+.41*float(j);
        vec2 point=eye.xy+ray*(z-eye.z);
        vec3 delta=vec3(point,z)-emitter;
        float density=.23+.77*noise(point*2.31+z*1.9+.31*drift);
        float light=1./(.18+dot(delta,delta));
        float opacity=1.;
        if(z>3.3){
            vec2 intersection=mix(emitter.xy,point,(3.3-zLight)/(z-zLight));
            float branch=intersection.x+1.51+.18*sin(2.1*intersection.y);
            opacity*=1.-.82*gauss(branch*8.)*smoothstep(.0,.24,-intersection.y-.47);
        }
        mistLight+=density*light*opacity;
    }
    float scatter=mistLight*.017*lamp.z;
    c+=jade*scatter*(.69+.36*mist+.32*veilFog);
    illuminate(nearPoint,3.3);
    c=spire(c,nearPoint-vec2(-1.53,-.60),.91,1.105,.92,aa*1.48,.14);
    c=spire(c,nearPoint-vec2(-.86,-1.08),2.75,.56,.56,aa*1.68,.11);
    if(weather.z>0.){
        float drops=shower(q-3.12,38.,4.25,.056);
        float radiance=lamp.z*gauss(length(q-lightQ)*3.4);
        c+=weather.z*drops*(1.-.39*lamp.w)*(vec3(.14,.25,.29)+jade*radiance*.38+canopy*.25);
    }
    vec2 foreground=eye.xy+ray*(1.91-eye.z);
    illuminate(foreground,1.91);
    c=stalk(c,foreground-vec2(-1.95,2.23),7.,.14,-.11,.066,.06);
    float humidity=mist*.37+.43*veilFog;
    c+=vec3(.012,.058,.048)*humidity*(.11+.72*hazeTop);
    c*=1.-.64*smoothstep(.31,1.15,length(q*vec2(.91,1.45)));
    c+=(hash(gl_FragCoord.xy)-.5)*.010;
    fragColor=vec4(c,1.)*qt_Opacity;
}
