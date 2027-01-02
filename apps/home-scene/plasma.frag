#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec4 frame; // pixels, active seconds, Gyro radius in pixels
uniform vec4 anchor; // normalized top-left origin, light and warmth
uniform vec4 sky; // canopy tint, night phase (0 green, 1 blue, 2 silver)
uniform vec4 character; // Gyro seconds and pearl finish, independent of the forest
uniform vec4 climate; // manual rain, storm and snow weights, reserved
// Single-pass portrait composition. The membrane, calyx and stalk below
// are adapted from the Qt Home Understory shader (night and daylight).
const float turn=6.28318530718;
const float stillness=1.;
const float bloom=.24;
float phase, day, dawn, gold, sift, incident;
vec3 canopy, jade, blush, toLamp, emitter;
float wet;
vec4 air;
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
    // Blue-violet through glacial cyan, rose and warm pollen gold.
    vec3 film=.51+.49*cos(vec3(2.57,1.07,-.42)+t*1.07);
    vec3 night=.545+.455*cos(vec3(2.53,.91,-.065)+t);
    night=mix(night,night*vec3(.56,.92,.7),.57);
    return mix(night,film*vec3(1.02,.98,1.11)+vec3(.084,.102,.13),smoothstep(.11,.84,dawn));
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
    vec3 shadow=mix(vec3(.008,.020,.019),vec3(.010,.091,.058),day)*(.8+.42*side);
    vec3 rim=vec3(.105,.237,.22)*strength;
    float grain=noise(vec2(67.*side,2.1*t+seed))*.09;
    float tendril=gauss((side-.24-.08*sin(seed+t*3.))*24.);
    vec3 lit=shadow+rim*(.8*edge+.18*side+.58*gauss(t*6.)+.19*tendril+grain)*exp(-.88*t);
    // A defocused stem narrower than the aperture transmits light from
    // both edges. Integrate the strip instead of broadening a black line.
    float mask=(inside(x-r,blur)-inside(x+r,blur))*inside(p.y,blur);
    float facing=max(0.,(side*2.-1.)*toLamp.x-.21*toLamp.z);
    lit=lit*.55+jade*incident*(.17*edge+.06+.054*tendril)*facing;
    lit+=canopy*strength*(.18+.68*edge*side);
    lit+=day*vec3(.32,.56,.14)*(.12+.65*sift)*(.09+.26*side+.52*edge)*(.35+.65*side);
    lit+=day*vec3(.012,.034,.021)*smoothstep(.06,.29,strength)*sin(side*26.+.4*sin(seed+t));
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
    vec3 glimmer=opal(path+.81*front-.8);
    float transmitted=smoothstep(.45-.24*y,.97-.20*y,dawn);
    body+=gold*blush*a*(.32*rim+.18*gill+.07*side)*smoothstep(.21,.87,y);
    body+=transmitted*a*(.41+.29*sift)*(.24+.76*y)*(glimmer*(.36+.38*gill+.32*rim)+vec3(.92,.96,.68)*(.52*rim+.11*side));
    body+=canopy*a*(.13+.28*rim+.17*gill)*(.32+.68*y);
    body+=jade*incident*wet*a*glint*(.22+.58*gill);
    vec3 lamina=base*mix(.68,mix(.82,.43,smoothstep(.04,.43,a)),day)+body;
    // Roll the specular shoulder off while retaining the pigment in the lip.
    vec3 surplus=max(lamina-.76,vec3(0.));
    lamina-=day*surplus*surplus/(surplus+.30);
    return mix(base,lamina,coverage);
}

vec3 spire(vec3 base,vec2 p,float seed,float size,float strength,float blur,float lean){
    p/=size; blur/=abs(size);
    // With content visible, keep roots planted and let the tips move.
    float sway=.14*mix(sin(seed+phase),sin(seed),stillness);
    // Keep roots anchored. Tips turn ahead of the socket and recover sooner.
    // Hanging flowers use inverted local coordinates.
    float flex=sign(size)*(.84+.16*sin(seed*5.))*(1.-.32*stillness);
    float bend=flex*mix(air.z,air.w,.18+.14*cos(seed*3.));
    p.x+=sway-.17*bend*smoothstep(-1.45,.26,p.y);
    base=stalk(base,p-vec2(-.009*lean,.009),seed,.056,lean,blur,strength);
    base+=vec3(.017,.049,.045)*gauss(length(p)*14.)*strength;
    float outer=length(p-vec2(.34*lean,.57));
    if(outer>2.12)return base;
    base+=vec3(.065,.157,.127)*gauss(outer*1.31)*strength*(.58+bloom);
    float arc=.12*sin(seed*.36)+.086*mix(sin(phase+seed*.34),sin(seed*.34),.81*stillness);
    arc-=flex*(.074*air.y+.041*air.z);
    float spread=.043+.13*bloom*(1.-.72*stillness);
    base=veil(base,p,seed,.33,1.22,lean-.12+arc,blur,strength*.68);
    base=veil(base,p,seed+1.,.43,.935,lean+.36+arc+spread,blur,strength*.83);
    base=veil(base,p,seed+1.65,.36,.88,lean-.38+arc-spread,blur,strength*.68);
    base=veil(base,p,seed+2.53,.44,.73,lean+.04+arc,blur,strength*.91);
    float socket=length(vec2(p.x+lean*p.y,.52*p.y));
    base+=vec3(.034,.112,.094)*gauss(socket/.02)*strength;
    return base;
}

// Orthographic view of three concentric tubes around independent fixed
// shafts. Stop at the pearl's front surface when an orbit passes behind.
vec3 gyro(vec3 bg,vec2 p,float unit,float time){
    float l=length(p);
    if(l>1.65)return bg;
    float aa=.68/unit;
    float rim=turn*time/32.;
    vec3 mint=vec3(.57,1.,.91);
    bg+=mint*(.19*gauss(3.8*l)+.034*gauss(1.43*l));
    float pearl=.199;
    float stopZ=-1.1;
    if(l<pearl+aa){
        vec2 q=p/pearl;
        float z=sqrt(max(0.,1.-dot(q,q)));
        stopZ=z*pearl;
        vec3 n=vec3(q,z);
        n.xz=rotate(n.xz,-rim);
        float fold=.82*n.x+.38*n.z+.42*n.y+.14*sin(4.6*n.y+1.8*n.z);
        vec3 silk=mix(mint,vec3(.22,.72,.76),.65*gauss((fold-.2)/.38));
        silk+=vec3(.27,.19,.12)*gauss((fold+.1)/.093)*z;
        silk+=vec3(.37,.18,.22)*(1.-z+.37*max(0.,q.y-q.x));
        bg=mix(bg,silk,inside(l-pearl,aa));
    }
    float wire=max(.030,1.22/unit);
    if(l>1.+wire+aa*2.)return bg;
    vec3 theta=vec3(-1.104+rim*2.,-1.104-rim*2.,rim);
    vec3 sn=sin(theta), cs=cos(theta);
    mat3 normals=mat3(vec3(.707107*sn.x,-.707107*sn.x,cs.x),
                      vec3(.707107*sn.y,.707107*sn.y,cs.y),
                      vec3(sn.z,0.,cs.z));
    vec3 planar=vec3(dot(p,normals[0].xy),dot(p,normals[1].xy),dot(p,normals[2].xy));
    vec3 radii=vec3(.802,.901,1.);
    float z=sqrt(max(0.,square(1.+wire+aa)-l*l));
    float best=.15;
    float depth=z;
    int id=0;
    for(int i=0;i<32;i++){
        vec3 h=planar+cs*z;
        vec3 delta=sqrt(max(vec3(0.),vec3(l*l+z*z)-h*h))-radii;
        vec3 dist=sqrt(delta*delta+h*h)-wire;
        float nearest=min(min(dist.x,dist.y),dist.z);
        if(nearest<best){
            best=nearest;
            depth=z;
            id=nearest==dist.x?0:nearest==dist.y?1:2;
        }
        if(best<-.8*aa||z<stopZ)break;
        z-=max(nearest,.68*aa);
    }
    bg+=mint*.076*gauss(best/.056);
    if(best>aa)return bg;
    vec3 pos=vec3(p,depth);
    vec3 axis=normals[id];
    vec3 dir=normalize(pos-axis*dot(pos,axis));
    vec3 surface=normalize(pos-radii[id]*dir);
    float u=dot(surface,axis);
    float angle=atan(dir.y,dir.x);
    float fold=angle*2.+float(id)*1.37+.48*sin(rim);
    float path=-.43+1.63*dir.y+1.26*dir.x+.93*sin(fold)+.59*u;
    vec3 film=.56+.44*cos(vec3(2.57,1.07,-.42)+path);
    film=mix(film,vec3(dot(film,vec3(.2126,.7152,.0722))),character.y);
    float lip=gauss((abs(u)-.76)*5.);
    float ribs=pow(.5+.5*cos(angle*143.+u*2.),5.)*smoothstep(65.,160.,unit);
    float shine=gauss((u-.24*cos(fold))*4.);
    vec3 band=bg*.27+film*(.46+.19*cos(fold)+.18*ribs+.34*shine);
    band+=mint*(.38*lip+.28*(1.-abs(surface.z))+.19*shine);
    return mix(bg,band*(.88+.24*depth),inside(best,aa));
}

// Adapted from the desktop garden. Sample three focal distances along
// the same vertical lanes. Wind moves the flowers, never the rain.
float shower(vec2 ray,float depth,float spacing,float aperture){
    vec2 point=ray*depth;
    vec2 grid=point/vec2(spacing,.82);
    float lane=floor(grid.x);
    float count=floor(38.+19.*hash(vec2(lane,depth)));
    // Randomize the start of each lane and close the loop after 32 seconds.
    grid.y+=hash(vec2(depth,lane+2.7))+phase/turn*count;
    vec2 cell=vec2(lane,mod(floor(grid.y),count))+depth;
    float size=hash(cell);
    float strength=smoothstep(.46,.96,hash(cell+17.3));
    float jitter=mix(.56,.28,smoothstep(.006,.03,aperture));
    float x=fract(grid.x)-.5-jitter*(hash(cell+5.4)-.5);
    float y=fract(grid.y)-.5;
    float blur=aperture*(.58+.51*size);
    float pixel=depth/min(frame.x,frame.y);
    float width=length(vec3(.0024+.002*size,.68*pixel,blur));
    float trail=count*(.00108+.00061*size);
    float d=x*spacing/width;
    float bead=gauss((y+.5*trail)/(.49*trail+blur/.82));
    float tail=gauss(y/(trail+blur/.82));
    return strength*gauss(d)*(.63*tail+.34*bead)*(.54+.46*size);
}

// Loop each layer after a whole number of cells. Flakes rock slowly
// within their lanes, catching Gyro's light as they drift past.
float flurry(vec2 q,float scale,float turns,float radius){
    vec2 grid=q*scale;
    grid.x-=scale*.083*mix(air.x,air.z,.3);
    grid.x+=.33*sin(phase+q.y*3.)+.13*cos(phase*2.+q.y*6.);
    float lane=floor(grid.x);
    float count=turns+floor(hash(vec2(lane,scale))*4.);
    grid.y+=phase/turn*count;
    vec2 cell=vec2(lane,mod(floor(grid.y),count));
    float r=hash(cell+scale);
    vec2 offset=fract(grid)-vec2(.5+.15*sin(phase*2.+r*47.),.26+.48*hash(cell+2.3));
    float d=length(offset)/max(radius*(.45+.6*r),scale*.78/min(frame.x,frame.y));
    return smoothstep(.55,.94,r)*(.58*gauss(d)+.11*gauss(d*.42));
}

void main(){
    vec2 uv=gl_FragCoord.xy/frame.xy;
#ifndef METAL_TARGET
    uv.y=1.-uv.y;
#endif
    float unit=min(frame.x,frame.y);
    vec2 view=(uv-anchor.xy)*frame.xy*vec2(1.,-1.)/unit;
    float t=frame.z;
    phase=turn*t/32.;
    dawn=anchor.z;
    gold=abs(anchor.w);
    day=dawn*(1.-gold);
    jade=vec3(.42,.96,.84);
    blush=sky.rgb;
    wet=climate.x+climate.y;
    float breeze=dot(climate.xyz,vec3(.38,.92,.16));
    float gust=.58*sin(2.*phase)+.27*sin(5.*phase+.8)+.15*sin(9.*phase);
    air=vec4(.0,.04,.04,.05)*sin(phase)+breeze*gust*vec4(.68,.56,.43,.32);
    canopy=sky.rgb*(day+.58*gold);
    vec2 q=uv*vec2(6.,2.);
    q.x+=.25*sin(3.*q.y+q.x)+.07*sin(phase);
    float fog=haze(q);
    sift=smoothstep(.14,.88,fog);
    float sun=gauss((uv.y-.25)*2.72)*(.34+.95*sift);
    vec3 c=mix(vec3(.013,.044,.043),vec3(.004,.012,.026),min(sky.w,1.));
    c+=sky.rgb*(sun+.28*fog)*(.42+.54*dawn);
    c+=jade*.042*gauss(length(view)*3.);
    vec2 bed=vec2(uv.x,1.-uv.y)*frame.xy/unit;
    vec2 size=frame.xy/unit;
    emitter=vec3(anchor.x,1.-anchor.y,0.)*vec3(size,1.);
    vec3 delta=emitter-vec3(bed,-.46);
    toLamp=normalize(delta);
    incident=.59/(.68+2.*dot(delta,delta));
    float wide=smoothstep(.72,1.3,frame.x/frame.y);
    // Lift the crown into the opening above a portrait sheet. Let the
    // stalks disappear into the haze before they reach the lower bezel.
    vec2 rainRay=bed-size*.5;
    vec3 reflected=vec3(.36,.47,.55)*(.55+.38*sift+.17*dawn)+jade*.13*incident;
    if(wet>0.) c+=reflected*wet*.22*shower(rainRay,5.4,.106,.006);
    if(climate.z>0.) c+=reflected*climate.z*.42*flurry(bed,17.,6.,.035);
    // Neutral sky behind the petals. Preserve their color and Gyro's glass.
    float silver=max(0.,sky.w-1.);
    c=mix(c,vec3(dot(c,vec3(.2126,.7152,.0722))*.66),silver);
    reflected=mix(reflected,vec3(dot(reflected,vec3(.2126,.7152,.0722))),silver);
    vec3 forest=c;
    float portrait=1.-wide;
    c=spire(c,bed-vec2(size.x-.064-.10*wide,size.y*(.61-.43*wide)),.27,.40,.33,.009,-.35);
    c=spire(c,bed-vec2(.047,size.y*(.69-.43*wide)),.91,.38,.43,.006,.14);
    c=spire(c,bed-vec2(.196,size.y*(.62-.46*wide)),2.75,.19,.31,.005,.11);
    c=mix(forest,c,1.-smoothstep(.65,.94,uv.y)*portrait);
    if(wet>0.){
        float drops=.53*shower(rainRay,3.6,.119,.002)+.22*shower(rainRay,2.2,.195,.018);
        c+=reflected*wet*(.81+.36*climate.y)*drops;
    }
    if(climate.z>0.){
        float flakes=.61*flurry(bed+2.,9.,9.,.028)+.17*flurry(bed-1.,5.,7.,.052);
        vec3 ice=vec3(.70,.80,.88)+.2*jade*incident;
        c+=climate.z*flakes*mix(ice,vec3(dot(ice,vec3(.2126,.7152,.0722))),silver);
    }
    c*=.64+.36*gauss(length(uv-.5)*2.);
    c+=(hash(gl_FragCoord.xy)-.5)/255.;
    if(frame.w>0.)c=gyro(c,view*unit/frame.w,frame.w,character.x);
    // Grade Gyro and its surroundings together. Keep the day's light
    // beneath cool rain, darker slate storms and diffuse silver snow.
    float grey=dot(c,vec3(.2126,.7152,.0722));
    vec3 cloud=vec3(grey*.87,grey,grey*1.12)+vec3(.012,.023,.042);
    vec3 storm=vec3(.74,.78,.84)*grey+vec3(.006,.009,.015);
    vec3 snow=vec3(grey+.058,grey+.065,grey+.078);
    vec3 tint=climate.x*.46*(cloud-c)+climate.y*.71*(storm-c)+climate.z*.62*(snow-c);
    c+=mix(tint,vec3(dot(tint,vec3(.2126,.7152,.0722))),silver);
    c=mix(c,vec3(dot(c,vec3(.2126,.7152,.0722))),.42*silver);
    fragColor=vec4(c,1.);
}
