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
};

mat2 rot(float a){
    float c=cos(a),s=sin(a);
    return mat2(c,s,-s,c);
}
float hash(vec2 p){
    vec3 h=fract(p.xyx*vec3(.1031,.1030,.0973));
    h+=dot(h,h.yzx+33.33);
    return fract((h.x+h.y)*h.z);
}
// Plasma UI's cosine spectrum, sampled along the turned glass lip.
vec3 spectrum(float phase){
    if(paletteStyle<.5)return .5+.5*cos(6.283185*(phase+vec3(0.,.33,.67)));
    if(paletteStyle>1.1 && paletteStyle<1.4){
        // Light through jade, grading to straw on the crown.
        vec3 jade=middleLip.rgb*vec3(.58,1.04,.90);
        vec3 lagoon=middleLip.rgb*vec3(.31,.83,1.32);
        vec3 hue=mix(lagoon,jade,smoothstep(.125,.325,phase));
        hue=mix(hue,mix(jade,upperLip.rgb,.25),smoothstep(.32,.46,phase));
        hue=mix(hue,upperLip.rgb*vec3(1.08,.98,.76),smoothstep(.425,.556,phase));
        // A thin returning reflection at the lower lip.
        float fire=(phase-.114)/.059;
        return mix(hue,lowerLip.rgb*vec3(1.03,.64,1.14),.98*exp(-fire*fire));
    }
    vec3 mid=mix(lowerLip.rgb,middleLip.rgb,smoothstep(.055,.36,phase));
    return mix(mid,upperLip.rgb,smoothstep(.32,.56,phase));
}
// Mix Plasma into the reflective bevel only. The pearl, transmitted
// light, glass base and wake keep the botanical colors.
vec3 film(vec3 base, float phase, float shoulder, float travel) {
    if(plasmaReturn<=0.)return base;
    vec3 plasmaLip=pow(max(vec3(.0001),.5+.5*cos(6.283185*(phase+vec3(0.,.33,.67)))),vec3(1.35));
    float crown=1.-.82*smoothstep(.405,.54,phase);
    float amount=plasmaReturn*crown*(.55+.45*smoothstep(.25,.84,shoulder)+.78*travel);
    return mix(base,plasmaLip,amount);
}
// A pointed leaf with a gently bowed midrib. Only the margins of the
// composition pick up the silhouettes, fading into the surrounding water.
float leaf(vec2 p,float bend){
    float h=clamp(p.y,0.,1.);
    float w=.32*h*(1.-h)*(1.+1.7*h);
    float x=p.x-bend*h*(1.-h);
    float d=abs(x)-w;
    float mask=(1.-smoothstep(-.006,.012,d))*smoothstep(0.,.24,h)*(1.-smoothstep(.97,1.,h));
    return mask*(.35+.32*smoothstep(-.008,.012,x)+.33*exp(-abs(x)*90.));
}
vec3 garden(vec2 p,float cycle){
    float drift=.018*sin(cycle);
    float pool=exp(-dot(p-vec2(1.22,-1.67),p-vec2(1.22,-1.67))*.92);
    float canopyLight=exp(-dot(p+vec2(1.39,-1.57),p+vec2(1.39,-1.57))*.96);
    vec3 base=ground.rgb+canopy.rgb*(.36*pool+.20*canopyLight);
    float leaves=leaf(rot(-.68+drift)*(p+vec2(-1.96,2.16))*.55,-.62)
                +leaf(rot(-1.19-drift)*(p+vec2(-1.78,2.14))*.59,.39)
                +leaf(rot(2.38+drift)*(p+vec2(1.84,-2.22))*.61,-.47)
                +leaf(rot(1.92-drift)*(p+vec2(1.84,-2.04))*.68,.37);
    if(paletteStyle>1.5) return mix(ground.rgb,canopy.rgb,.27*pool+.23*canopyLight+.05*leaves);
    return base+sprout.rgb*(.044*leaves*smoothstep(1.09,1.65,length(p)));
}
float sq(float x){return x*x;}
vec3 viewFrame(vec3 n){
    n.xy=rot(pose.w)*n.xy;
    n.xz=rot(gaze.x)*n.xz;
    n.yz=rot(gaze.y)*n.yz;
    return n;
}
vec3 spindle(float tilt,float az){
    return vec3(sin(tilt)*cos(az),sin(tilt)*sin(az),cos(tilt));
}
mat3 planes;
mat3 poles;
mat3 marks;
// The starting normals straddle the pearl. Tip their rotation axes out
// of the screen so each ring carries its front arc across the pearl in
// turn. At full depth the local phase starts at -135 degrees, giving
// crossings at 1/8 and 5/8 of the positive turn, 3/8 and 7/8 in reverse.
// Carry the inlay and the swept surface in that same frame.
void orbitFrame(int i, float tilt, float depth) {
    const float offset=2.35619449; // 3 pi / 4
    float bearing=depth>0.?pose[i]-offset:bearings[i];
    vec3 n=spindle(tilt,bearing);
    vec3 tangent=vec3(-sin(bearing),cos(bearing),0.);
    vec3 pole=vec3(0.,0.,1.);
    if(depth>0.){
        // Choose a mount that preserves the open silhouette at phase zero:
        // sin(mount) / sqrt(2) = cos(1.104). Compensate the projected roll.
        float mount=.68986783*depth;
        mat2 pitch=rot(-mount);
        mat2 yaw=rot(bearings[i]-pose[i]+offset-.12838494*depth);
        n.xz=pitch*n.xz;
        tangent.xz=pitch*tangent.xz;
        pole.xz=pitch*pole.xz;
        n.xy=yaw*n.xy;
        tangent.xy=yaw*tangent.xy;
        pole.xy=yaw*pole.xy;
    }
    planes[i]=viewFrame(n);
    poles[i]=viewFrame(pole);
    marks[i]=viewFrame(tangent);
}
// Fixed diameters. The same one-parameter rotation carries the
// ring plane and its inlay. No parenting or camera transforms.
void shaft(int i, vec3 axis, float start, float travel){
    float a=start+travel;
    vec3 normal=vec3(axis.y*sin(a),-axis.x*sin(a),cos(a));
    planes[i]=normal;
    poles[i]=axis;
    marks[i]=cross(axis,normal);
}
vec3 tracerColor(int i){
    return i==0?vec3(.38,1.,.85):i==1?vec3(.85,.65,1.):vec3(1.,.83,.53);
}
vec3 radii;
float wire;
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
}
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
vec3 colorAt(int id,float t){
    vec3 phase=vec3(.0,.33,.67)+float(id)*.333+t*.085;
    return mix(tint.rgb,.64+.35*cos(6.283*phase),optics.w);
}
float gleam(vec3 r,vec3 light,float power){
    return pow(max(dot(r,normalize(light)),0.),power);
}
// Isolated motes, lit by the same field as the rings.
float dust(vec2 p,float time,float density,float size){
    vec2 cell=floor(p);
    float a=hash(cell+design.w);
    vec2 v=fract(p)-.5-.35*sin(57.*a+vec2(1.6,3.2)+vec2(.45,.7)*sin(time+16.*a));
    return step(1.-density,a)*(.55+.44*sin(time+73.*a))*exp(-dot(v,v)/(size*size));
}
// Optional layers move independently of the setting and participate in
// reflections. Wrap the cells in the direction of travel every 32 s.
vec3 atmosphere(vec2 p,float cycle){
    int layer=int(setting.y);
    if(layer==0)return vec3(0.);
    float scale=setting.z;
    float gate=.48+.52*smoothstep(.53,1.52,length(p));
    if(layer==1){
        float glow=0.;
        for(int i=1;i<=3;i++){
            float k=float(i);
            vec2 coord=rot(.17*k)*p*(2.+k);
            coord+=vec2(.22*sin(cycle+k),-cycle*2.546479);
            vec2 id=mod(floor(coord),16.);
            float a=hash(id+k+design.w);
            vec2 q=fract(coord)-.5-.26*cos(vec2(2.4,1.)*a*66.+sin(cycle+a*7.));
            float r=length(q)*k*12.;
            glow+=(.59+.4*sin(cycle*2.+a*77.))*step(.76,a)*(.6*exp(-r*r*7.)+.21*exp(-r*r));
        }
        return glow*sprout.rgb*gate*scale;
    }
    if(layer==2){
        vec2 coord=rot(-.21)*p*vec2(14.,3.);
        coord.y+=cycle*7.639437;
        float a=hash(mod(floor(coord),16.)+design.w);
        vec2 q=fract(coord)-.5-.29*sin(vec2(37.,96.)*a);
        float d=exp(-sq(q.x*33.)-sq(q.y*11.));
        return highlight.rgb*(d*.27*a*gate*scale);
    }
    if(layer==3){
        vec2 q=p+.1*vec2(sin(cycle),cos(cycle));
        for(int j=0;j<4;j++)
            q+=.13*sin(q.yx*3.4+vec2(float(j),cycle));
        float band=length(q)+.17*sin(q.y*2.-cycle);
        return sprout.rgb*(.028+.094*pow(.5+.5*cos(23.*band),21.))*gate*scale;
    }
    float glow=0.;
    for(int i=0;i<4;i++){
        float k=float(i);
        vec2 q=p+vec2(.41*k-1.3,.81+.23*k);
        float distance=length(q)-.58-.06*sin(2.*cycle+k);
        glow+=exp(-sq(distance*16.))+.38*exp(-sq(distance*5.));
    }
    return accent.rgb*(.075*glow*scale*gate);
}
vec3 environment(vec2 p,float cycle){
    int place=int(design.z);
    float q=length(p);
    vec3 base=ground.rgb;
    if(place==0||place==4){
        base=garden(p,cycle);
        if(place==4){
            float leafage=leaf(rot(2.5+.03*sin(cycle))*(p+vec2(1.65,-1.72))*.64,-.53)
                +leaf(rot(-.51)*(p-vec2(1.46,-1.73))*.56,.26);
            base+=canopy.rgb*(.29*leafage+.18*exp(-sq(q-1.49)*3.));
            base+=sprout.rgb*(.49*dust(5.*p,cycle,.31,.029)+.12*dust(2.9*p,cycle,.36,.089));
        }
    }else if(place==1){
        base+=canopy.rgb*(.34*exp(-sq(p.y-1.58))+.16*exp(-sq(q-.6)*3.));
        base+=sprout.rgb*(.6*dust(8.*p,cycle,.32,.029)+.13*dust(3.*p,cycle,.39,.044));
    }else if(place==2){
        base+=canopy.rgb*.24*exp(-sq(p.y+.28*p.x)*3.);
        base+=highlight.rgb*(.69*dust(p*14.,cycle,.15,.032)+.34*dust(p*32.,cycle,.13,.054));
    }else if(place==3){
        base+=canopy.rgb*(.43*exp(-dot(p-vec2(-1.,1.3),p-vec2(-1.,1.3))*.82)+.21*exp(-sq(q-1.14)*3.));
        base+=sprout.rgb*.3*dust(6.*p,cycle,.18,.022);
    }else if(place==7){
        float a=atan(p.x,p.y+2.7);
        float panes=pow(.5+.5*cos(40.*a),7.);
        float arc=length(vec2(p.x*.93,p.y+.84));
        float rib=exp(-sq((arc-2.04)*69.))+.42*exp(-sq((arc-2.08)*116.));
        float pool=exp(-sq(p.x+.91)-sq(p.y-1.47)*.81);
        base+=canopy.rgb*(.17+.42*panes*pool+.29*pool+.32*exp(-sq(q-1.51)*4.));
        base+=sprout.rgb*(.054*rib+.38*dust(p*7.,cycle,.16,.021));
        base+=highlight.rgb*(.09*pool+.047*exp(-sq(p.y+1.4)*4.));
    }else if(place==8){
        float pool=exp(-sq(p.y-.36)*1.2);
        float h=p.y+.27+.045*sin(3.*p.x+cycle);
        base+=canopy.rgb*(.71*pool+.21*exp(-sq(q-1.6)));
        base+=sprout.rgb*(.18*exp(-sq(h*3.))+.19*exp(-sq(p.x+.82)-sq(p.y-.32)*1.8));
        base+=highlight.rgb*(.036*exp(-abs(h)*21.)+.48*dust(8.*p,cycle,.17,.019));
    }else if(place==6){
        base+=vec3(.043*(hash(floor(p*431.))-.5)-.048*q*q);
    }
    return base+atmosphere(p,cycle)+sprout.rgb*(form.w*.12*exp(-.63*sq(p.y-1.4)));
}
// Project a thin glowing equatorial sheet and its bent, secondary image.
vec3 horizon(vec2 uv, float cycle){
    vec2 q=rot(-.29)*uv;
    float r=length(q);
    float bend=sqrt(max(0.,1.-sq(q.x/1.46)));
    float dist=abs(q.y+.07*q.x);
    float back=abs(q.y-bend*(q.y>0.?1.04:.86));
    float disk=min(dist,back+.055*abs(q.x));
    float a=atan(q.y,q.x);
    float filament=.75+.21*sin(49.*disk+3.*a-cycle*5.+.8*sin(14.*a+cycle*2.));
    float brightness=.78-.26*q.x;
    float level=(1.43*exp(-disk*21.)+.27*exp(-disk*4.))*filament*exp(-sq(q.x*.45));
    level+=exp(-abs(r-.91)*47.)+.28*exp(-abs(r-.93)*6.);
    return mix(sprout.rgb,highlight.rgb,.57*exp(-disk*8.))*level*brightness*smoothstep(.76,.94,r);
}
// A procedural environment shared by the visible field, refracted rays
// and the polished finish. The high windows double as large area lights.
vec3 room(vec3 p,vec3 dir,float cycle){
    float h=dot(p,dir);
    vec3 v=normalize(p+dir*(sqrt(max(.001,h*h+16.-dot(p,p)))-h));
    vec3 env=environment(1.53*v.xy,cycle);
    vec3 sky=mix(canopy.rgb,highlight.rgb,.46);
    float windows=pow(max(0.,cos(atan(v.x,v.z)*9.)),8.);
    float gap=smoothstep(.22,.26,v.y)*(1.-smoothstep(.77,.85,v.y));
    float overhead=exp(-sq((v.y-.91)*28.));
    float floorlight=exp(-sq((v.y+.28)*22.));
    float sun=gleam(v,vec3(-.57,.56,.79),27.);
    float bank=gleam(v,vec3(.87,.23,-.37),16.);
    float haze=.5+.5*cos(v.y*8.+.4*sin(v.x*6.+cycle));
    vec3 reflection=sky*(.43*haze+.52*windows*gap+.18*overhead);
    reflection+=highlight.rgb*(.69*overhead+1.45*windows*gap+1.94*sun+.97*bank);
    reflection+=sprout.rgb*(.23+.81*floorlight)*(.6+.4*v.x);
    return mix(ground.rgb,env*1.5+reflection,setting.x);
}
vec3 throughGlass(vec3 p,vec3 dir,int id,float cycle,float radius){
    vec3 result=room(p,dir,cycle)*.40;
    // Trace the other two rings behind the transparent tube. The exit
    // ray follows the local circular cross-section of this torus.
    for(int i=0;i<23;i++){
        vec3 d=field(p);
        d[id]=4.;
        float m=nearest(d);
        if(m<.0015){
            int other=d.x<d.y?(d.x<d.z?0:2):(d.y<d.z?1:2);
            vec3 n=planes[other];
            vec3 nr=normalize(p-radii[other]*normalize(p-n*dot(n,p)));
            return result*.47+room(p,reflect(dir,nr),cycle)*.54;
        }
        if(dot(p,p)>1.44)break;
        p+=dir*m;
    }
    float l=length(p-dir*dot(p,dir));
    if(dot(p,dir)>0. && l<radius)result+=tint.rgb*(1.-smoothstep(.4,1.,l/radius));
    return result;
}
// Each orbit sweeps a ruled surface on a sphere. Intersect the viewing ray
// with both hemispheres, then solve A cos(t)+B sin(t)+C=0 for the age of
// the trail at that point. No frame buffer feedback or stacked ghost rings.
vec3 wake(vec2 uv,float front,float cycle) {
    vec3 light=vec3(0.);
    float l2=dot(uv,uv);
    for(int i=0;i<3;i++){
        float sweep=abs(trails[i]);
        float r=radii[i];
        if((axle.w<.5 && sweep<.001) || r>2. || l2>=r*r)continue;
        float height=sqrt(r*r-l2);
        vec3 axis;
        vec3 n=planes[i];
        float direction=sign(trails[i]);
        if(axle.w>.5){
            // Approximate the path between the actual past and present
            // planes by the short arc. In-plane spin sweeps no surface.
            vec3 before=viewFrame(i==0?oldAxle:(i==1?oldCage:oldCarrier));
            vec3 a=cross(before,n);
            float len=length(a);
            if(len<.001)continue;
            axis=a/len;
            sweep=atan(len,dot(before,n));
            direction=1.;
        }else {axis=poles[i]; if(emblem.x>.5)direction*=-1.;}
        vec3 axial=axis*dot(n,axis);
        vec3 radial=n-axial;
        vec3 turn=cross(axis,n)*(-direction);
        for(int side=-1;side<=1;side+=2){
            vec3 hit=vec3(uv,height*float(side))/r;
            if(hit.z*r<front)continue;
            float a=dot(hit,radial), b=dot(hit,turn), c=dot(hit,axial);
            float span=length(vec2(a,b));
            if(span<=abs(c))continue;
            float root=acos(clamp(-c/span,-1.,1.));
            float peak=atan(b,a);
            float rate=sqrt(max(0.,span*span-c*c));
            for(int k=-1;k<=1;k+=2){
                float dt=mod(peak+float(k)*root+6.2831853,6.2831853);
                float age=dt/sweep;
                if(age>=1.)continue;
                float grazing=pow(1.-abs(hit.z),2.);
                float fade=pow(1.-age,1.28)*smoothstep(.0,.23,rate*sweep);
                float gleam=exp(-sq((age-.28)*69.))+.68*exp(-sq((age-.55)*76.))+.46*exp(-sq((age-.79)*83.));
                float fold=.5+.5*cos(12.56637*age+.78*sin(3.*hit.y+cycle));
                vec3 prism=spectrum(.28+.24*hit.y+.091*age+.05*float(i)+.04*sin(cycle));
                vec3 color=mix(tint.rgb,prism,min(.81,nacre*1.98));
                float density=(.19+.091*fold+.38*grazing+.27*gleam)*fade;
                light+=color*density*(side>0?1.:.56)*smoothstep(.0,.08,height);
            }
        }
    }
    return light*trails.w;
}
// The outer hoop itself carries the indication. The tail is periodic so
// passing twelve o'clock leaves no seam. A measured arc starts there.
vec3 progressLight(vec3 surface, vec2 uv, float pixel) {
    float turns=fract(atan(uv.x,uv.y)/6.2831853+1.);
    float head=activity.w>.5?.25:fract(pose.z/6.2831853);
    float age=fract(head-turns);
    float tail=exp(-5.6*age)+exp(-sq((1.-age)/.014));
    float edge=max(.001,pixel*.19);
    float fill=1.-smoothstep(activity.z-edge,activity.z+edge,turns);
    if(activity.z>=.998)fill=1.;
    if(activity.z<=.001)fill=0.;
    float beam=mix(tail,fill,activity.y);
    float end=abs(fract(turns-activity.z+.5)-.5);
    float glint=mix(pow(tail,5.),exp(-sq(end/max(.009,edge))),activity.y);
    vec3 lit=surface*(.26+.69*beam)+accent.rgb*(.28*beam)+highlight.rgb*(.52*glint);
    return mix(surface,lit,activity.x);
}
void main(){
    int material=int(design.x);
    int core=int(design.y);
    float t=viewport.z;
    float cycle=t*0.19634954085+mod(design.w*.713,6.283185);
    float unit=min(abs(viewport.x),viewport.y)*viewport.w;
    vec2 uv=(qt_TexCoord0-center)*abs(viewport.xy)/unit;
    uv.y=-uv.y;
    // Twice a turn both orbit projections naturally form the same X.
    // Only around those instants match their projected spans and present
    // the outer circle face-on. Bearing phases and velocity never reset.
    float alignment=emblem.x*(1.-smoothstep(0.,.64,abs(sin(pose.x))));
    bool cutout=emblem.y>.5;
    int diagram=int(-emblem.y+.5);
    int solo=diagram-2;
    bool guide=diagram>0;
    bool fixedLogo=emblem.x>.5 && !cutout;
    bool paired=(fixedLogo && !guide) || cutout;
    float balance=cutout?1.:(paired?alignment:0.);
    float finishPose=smoothstep(.83,.99998,balance);
    nearDepth=1.-.23*balance;
    float signedY=uv.y;

    float l=length(uv);
    bool compact=viewport.x<0.;
    float aa=min(.023,.73/unit);
    float style=finish.w;
    bool glow=style<.5, flatLook=style>1.5&&style<2.5, toon=style>2.5;
    float bloom=(glow?.56:(style<1.5?.32:0.))*optics.x;
    vec3 c=tint.rgb;
    float pulse=heart.x, voice=heart.y;
    float radius=.210*form.x*(1.+pulse+.27*voice);
    if(solo==3)radius=.87;
    float energy=flatLook||toon||compact||fixedLogo?0.:plasma;
    if(!cutout&&energy>0.&&l<.61){
        float az=atan(uv.y,uv.x);
        float ripple=.035*sin(3.*az-2.*cycle)+.03*cos(5.*az+3.*cycle)
                    +.015*sin(7.*az-3.*cycle)+.005*sin(17.*az+cycle);
        radius*=1.+energy*ripple*(1.-smoothstep(.4,.61,l));
    }
    vec3 bg=ground.rgb;
    if(!flatLook&&!toon&&!compact&&!cutout){
        vec2 frame=(qt_TexCoord0-.5)*vec2(3.06,-3.06);
        bg=mix(ground.rgb,environment(frame,cycle),setting.x);
        bg+=c*.028*exp(-1.8*l*l);
        if(paletteStyle>1.5)bg-=vec3(.13,.093,.052)*exp(-2.8*l*l);
    }
    if(solo>=0)bg=ground.rgb;
    vec3 rgb=bg;
    if(!compact&&glow&&core==2)rgb+=horizon(uv/radius,cycle);
    float front=-4.;
    float rimAngle=-pose.z;
    if(fixedLogo || cutout){
        // Equal horizontal and vertical components give exact 45-degree
        // diagonals about the vertical. These are stationary diameters.
        vec3 right=normalize(vec3(1.,1.,0.));
        shaft(0,right,-1.104,-pose.x);
        shaft(1,vec3(-right.x,right.y,0.),-1.104,-pose.y);
        shaft(2,vec3(0.,1.,0.),0.,rimAngle);
    }else if(axle.w>.5){
        planes=mat3(viewFrame(axle.xyz),viewFrame(cage),viewFrame(carrier));
    }else{
        // Carry each plane around the center by its own signed angle.
        // Change the aperture independently so a nod cannot reverse a turn.
        float close=max(eventPhase.x,eventPhase.z)*.96;
        float opening=(1.-expression.w)*(1.-close);
        float depth=setting.w*opening;
        float tilt=mix(1.104+gaze.z,compact?.53:.69,activity.x)+(1.57079633-1.104)*depth;
        float bank=.23*bearings.w;
        float rimTilt=(compact?.32:.56)*(1.-activity.x)*(1.-alignment);
        orbitFrame(0,opening*(tilt+bank),depth);
        orbitFrame(1,opening*(tilt-bank),depth);
        orbitFrame(2,opening*rimTilt,0.);
    }
    radii=ringGeometry.xyz;
    if(fixedLogo || cutout){
        // Preserve the mean span and the outer diameter. The separation
        // moves into depth at the two brand poses.
        radii=vec3(mix(vec2(.850,.946),vec2(.898),balance),1.042);
        if(solo>=0)for(int i=0;i<3;++i)if(i!=solo)radii[i]=4.;
    }else radii.xy=mix(radii.xy,vec2(radii.z-.114),alignment);
    if(form.y<2.5)radii.x=4.;
    if(form.y<1.5)radii.y=4.;
    wire=compact?clamp(1.05/unit,.042,.092):ringGeometry.w;
    if(fixedLogo || cutout)wire=solo>=0?.049:.037;
    else wire*=1.-.14*alignment;
    if(compact)wire=mix(wire,clamp(.73/unit,.036,.067),activity.x);
    float strength=bloom*(1.+.32*voice+eventPhase.w*.52);
    if(glow&&(core==2||core>=9))strength*=.22;
    rgb+=c*strength*(.105+voice*.08)*exp(-4.*abs(l-radius));

    // Trace the three circular tubes together. Keep the closest approach
    // along the ray for the atmospheric glow even when the ray misses.
    float z=sqrt(max(0.,sq(1.14)-l*l))+.06;
    vec3 best=vec3(1.);
    vec3 p=vec3(uv,z);
    vec3 closest=p;
    float limit=radius>l?sqrt(max(0.,radius*radius-l*l)):-z;
    if(compact){
        // At icon scale project the centerlines analytically. No sphere tracing
        // or volumetric noise. Give each orbit a minimum stroke in screen units.
        float alpha=0.;
        rgb=vec3(0.);
        for(int i=0;i<3;i++){
            if(radii[i]>2.)continue;
            vec3 n=planes[i];
            float k=max(.001,length(n.xy));
            vec2 ax=k>.001?n.xy/k:vec2(0.,1.);
            vec2 q=vec2(dot(uv,vec2(-ax.y,ax.x)),dot(uv,ax));
            float b=max(abs(n.z),.065);
            vec2 v=q/vec2(1.,b);
            float d=abs(length(v)-radii[i])*max(.001,length(v))/max(.001,length(v/vec2(1.,b)));
            float mask=smoothstep(-aa,aa,wire-d);
            if(mask>alpha){
                vec3 tone=colorAt(i,t);
                if(glow)tone=mix(tone,spectrum(.13+.16*uv.y+.05*uv.x),nacre*.95);
                rgb=tone*mix(.75,1.1,finish[i]*.74)*(.99-.16*v.y)+highlight.rgb*.22*expression[i];
                if(i==2 && activity.x>.0001)rgb=progressLight(rgb,uv,1./unit);
            }
            alpha=max(alpha,mask);
        }
        float orb=smoothstep(-aa,aa,radius-l);
        if(orb>alpha) rgb=c*(1.2-.36*l/radius);
        fragColor=vec4(rgb,1.)*(qt_Opacity*max(orb,alpha));
        return;
    }
    if(l<1.42){
        for(int stepIndex=0;stepIndex<58;stepIndex++){
            vec3 d=field(p);
            float m=nearest(d);
            if(m<nearest(best)) closest=p;
            best=min(best,d);
            if(m<.00042||p.z<limit) break;
            p.z-=m;
        }
    }
    p=closest;
    float approach=max(0.,nearest(best));
    int id=best.x<best.y?(best.x<best.z?0:2):(best.y<best.z?1:2);
    vec3 dye=colorAt(id,t);
    vec3 ringColor=vec3(0.);
    float coverage=0.;
    if(approach<aa&&p.z>=limit){
        vec3 n=planes[id];
        vec3 q=id==0 ? vec3(p.xy,p.z/nearDepth) : p;
        vec3 outwards=normalize(q-n*dot(q,n));
        vec3 normal=normalize(q-radii[id]*outwards);
        float unscaledZ=normal.z;
        if(id==0)normal=normalize(vec3(normal.xy,normal.z/nearDepth));
        vec3 refl=reflect(vec3(0,0,-1),normal);
        float rim=1.-max(0.,normal.z);
        float depth=clamp(.56+.42*p.z,.15,1.);
        vec3 tangent;
        if(axle.w>.5)
            tangent=id==0?viewFrame(marker):cross(planes[0],planes[1]);
        else tangent=marks[id];
        vec3 side=normalize(cross(n,tangent));
        float phase=atan(dot(outwards,cross(n,side)),dot(outwards,side));
        float spot=.5+.5*cos(phase+2.1*float(id));
        float current=optics.z*pow(spot,12.);
        // The darker shoulder and the bright inlay follow the cross section.
        float face=dot(normal,n);
        float fiber=exp(-sq((face-.16)/.18));
        float light=dot(normal,normalize(vec3(-.55,.82,.33)));
        float edge=gleam(refl,vec3(-.64,.87,.4),14.)+.8*gleam(refl,vec3(1.,-.32,.1),24.);
        float strip=exp(-sq((refl.y-.67)*12.))+.48*exp(-sq((refl.x-.72)*19.));
        vec3 lamp=normalize(vec3(-.54,.8,.35));
        float shadow=clamp(nearest(field(p+normal*.039+lamp*.071))/.078,.22,1.);
        shadow*=.66+.34*smoothstep(.0,.15,nearest(field(p+normal*.04+lamp*.18)));

        float u=dot(normal,normalize(cross(cross(n,outwards),vec3(0.,0.,1.))));
        float incidence=abs(u);
        float sheen=.5+.5*cos(phase*3.+1.1*float(id)+.38*sin(2.*cycle));
        float shade=mix(.42,1.08,depth)*mix(.72,1.06,finish[id]/1.35)*(.5+.5*shadow);
        vec3 mat;
        if(glow){
            // Dark teal glass carries state color in its transmitted light.
            // The narrow spectral reflection stays on its rounded shoulders.
            float wave=.05*sin(cycle+phase*2.)+.038*float(id);
            float hue=.287+.266*outwards.y+.045*outwards.x+wave+.038*u;
            vec3 prismatic=pow(spectrum(hue),vec3(1.35));
            if(paletteStyle>1.1 && paletteStyle<1.4){
                // Thin-film color comes and goes with the turned shoulder.
                float flash=exp(-sq((u-.81)/.15))*pow(.5+.5*cos(3.*phase+2.*cycle+.84*float(id)),4.);
                vec3 opal=.5+.5*cos(6.283185*(hue+.11*refl.x+vec3(0.,.33,.67)));
                prismatic=mix(prismatic,opal,.7*flash);
                float arc=pow(.5+.5*cos(2.*phase+cycle+float(id)*2.0944),4.);
                prismatic=film(prismatic,hue,incidence,arc*smoothstep(.5,.82,incidence));
            }
            float response=smoothstep(.08,.69,length(dye-accent.rgb));
            vec3 lip=mix(dye,prismatic,clamp(nacre*2.95,0.,1.)*(1.-.49*response));
            float bevel=smoothstep(.26,.98,incidence);
            float fresnel=pow(max(.00001,bevel),1.9/max(.1,glass.y));
            float line=exp(-sq((incidence-.84)*12.));
            float specular=gleam(refl,vec3(-.26,.94,.65),32.)+.72*gleam(refl,vec3(.84,-.45,.68),44.);
            vec3 body=mix(bg,glassTint.rgb,glass.z);
            body+=dye*(.065+.11*sheen+.095*light+.11*current+.23*response);
            body+=accent.rgb*(.06*fiber+.05*strip);
            mat=body+lip*glass.x*(.68*fresnel+.40*line);
            mat+=highlight.rgb*glass.w*(.14*line+.21*strip+.94*specular+.16*edge);
            mat+=dye*(.14*current+.08*edge+.10*rim);
            mat*=shade;
            float glint=exp(-sq((outwards.x+.13*sin(cycle))/.1))*smoothstep(.8,1.,outwards.y);
            mat+=highlight.rgb*glass.w*(.49*specular+.8*glint*bevel);
            // The pearl is an area light behind the near arc. Its glow
            // transmits through the glass and catches the curved shoulder.
            if(core==0 && material==0 && p.z>0. && l<radius+.15){
                float backlight=1.-smoothstep(radius-.045,radius+.10,l);
                float reflected=length(cross(refl,p));
                float catchLight=step(dot(refl,p),0.)*(1.-smoothstep(.72*radius,1.3*radius,reflected));
                mat+=mix(c,highlight.rgb,.55)*backlight*((1.-glass.z)*.31*(1.-bevel)+glass.w*.38*catchLight);
            }
        } else {
            float reflection=.16+.65*pow(.5+.5*light,3.)+.45*strip+edge;
            reflection+=.34*pow(rim,3.)+.22*pow(sheen,5.);
            mat=(dye*reflection+highlight.rgb*(.56*edge+.27*strip))*shade;
        }
        if(flatLook) mat=dye*finish[id];
        if(toon) mat=rim>.45?ink.rgb:dye*(light>.6?1.2:(light>0.?.89:.55));
        if(glow && material>0 && material<12){
            float groove=atan(face,dot(normal,outwards));
            float seed=design.w*.217;
            float s=phase+seed;
            float curl=groove+3.*sin(s*2.+cycle)*.28;
            float detail=form.z;
            float shine=.76*edge+.28*strip+.29*rim*rim;
            float bright=clamp(.58+.42*light,0.,1.);
            float border=exp(-sq((incidence-.83)*14.));
            vec3 gold=mix(sprout.rgb,accent.rgb,.42);
            float lip=exp(-sq((abs(face)-.69)*21.));
            float pulseLine=pow(max(0.,.5+.5*cos(phase*2.-4.*cycle)),17.);
            if(material==1 || material==9){
                // Luminous cilia beneath a translucent sheath. Moving
                // wavefronts run along its surface, fixed to each orbit.
                float swirl=3.*curl+2.*sin(6.*s+cycle*2.)+s*8.;
                float braid=pow(.5+.5*cos(swirl),12.);
                float pores=pow(.5+.5*cos(58.*s+2.*sin(curl)),7.)*exp(-sq((face-.28)*4.));
                vec3 caustic=mix(sprout.rgb,dye,.46+.43*sin(curl+s+cycle));
                if(material==9)caustic=mix(caustic,spectrum(.73+.17*sin(s*3.-cycle)+.08*u),.5);
                float pulses=.22+current*.5+.5*pulseLine;
                mat=glassTint.rgb*(.4+.66*bright)+caustic*(.09+.23*bright+detail*(braid*.41+pores*.83)*pulses);
                mat+=dye*(.29*border+.36*pow(incidence,4.)+.12*pulses);
                mat+=highlight.rgb*(shine*.68+detail*pores*braid*.53+.18*border);
            }else if(material==2){
                vec3 lacquer=glassTint.rgb*(.46+.7*bright)+canopy.rgb*(.31*sheen+.63*rim);
                float edgeBand=exp(-sq((incidence-.89)*18.));
                mat=lacquer+gold*(.87*edgeBand+.61*detail*lip+.16*current+.38*pow(incidence,5.));
                mat+=highlight.rgb*(shine+.11*exp(-sq((refl.y+.27)*32.)));
                mat+=dye*(.05+.14*current)*pow(.5+.5*dot(normal,-outwards),3.);
            }else if(material==3 || material==7){
                float line=sin(groove*2.+s*7.+.49*sin(s*19.+cycle)+.3*cos(3.*groove));
                float seam=material==7?exp(-sq(line*11.)):exp(-sq((abs(face)-.52+.05*line)*14.));
                vec3 china=highlight.rgb*(.36+.56*bright)+glassTint.rgb*(.32-.3*bright);
                china+=nacre*(spectrum(.25*curl+.35*sin(s*4.+cycle)+.57)-.5)*.53;
                vec3 foil=gold*gold*(.35+.45*bright)+highlight.rgb*(.2*sheen+2.3*shine);
                mat=mix(china,foil,clamp(detail*seam,0.,1.))+.27*shine*highlight.rgb+.11*current*dye;
            }else if(material==4){
                float strand=.5+.5*cos(groove*4.+s*18.+.65*sin(s*8.));
                float sap=pow(strand,11.);
                mat=mix(glassTint.rgb,canopy.rgb,bright)*(.37+.95*strand);
                mat+=accent.rgb*(.27*bright+.23*shine+.09*rim);
                mat+=mix(dye,highlight.rgb,.39)*(.18*border+detail*sap*(.21+.58*pulseLine+.26*current));
                mat+=highlight.rgb*shine*.53;
            }else if(material==5){
                float env=.5+.47*sin(refl.y*4.+.7*sin(refl.x*4.+cycle));
                mat=mix(ground.rgb,highlight.rgb,env*env)+dye*(.25*rim+.13*current)+highlight.rgb*shine;
            }else if(material==6){
                float mist=.5+.5*sin(2.*curl+s*9.+2.*sin(s*4.+cycle));
                mat=glassTint.rgb+dye*(.10+.36*mist*mist+.36*border)+highlight.rgb*(.49*shine+detail*dust(vec2(s*15.,groove*2.),cycle,.47,.097));
            }else if(material==8){
                float flares=pow(.5+.5*cos(3.*curl+9.*s+sin(s*29.+cycle*3.)),4.);
                mat=sprout.rgb*(.47+.24*bright)+highlight.rgb*(.27*detail*flares+.48*shine+.31*pulseLine)+dye*.21;
            }else if(material==10){
                mat=mix(dye,spectrum(.32*curl+.15*s+.1*sin(cycle)),.68)*(.32+.64*incidence)+highlight.rgb*(.58*shine+.38*border);
            }else{
                float inkLine=hash(floor(vec2(phase*9.,face*60.)));
                mat=highlight.rgb*(.58+.59*bright)+ground.rgb*detail*(.28*pow(inkLine,6.)+.52*pow(rim,3.));
            }
            mat+=glass.w*highlight.rgb*(.61*gleam(refl,vec3(-.26,.94,.65),32.)+.53*gleam(refl,vec3(.84,-.45,.68),44.));
            mat+=glass.x*nacre*.64*spectrum(.28+.25*outwards.y+.04*u+.025*sin(cycle))*border;
            mat*=shade;
        }
        if(glow && material>=12){
            vec3 env=room(p,refl,cycle);
            float facing=clamp(normal.z,0.,1.);
            float fresnel=.047+.953*pow(1.-facing,4.);
            float rimLine=exp(-sq((incidence-.85)*17.));
            if(material==12){
                vec3 entering=refract(vec3(0.,0.,-1.),normal,1./1.48);
                vec3 along=normalize(cross(n,outwards));
                vec3 local=entering-along*dot(entering,along);
                float lengthInGlass=-2.*wire*dot(normal,local)/max(.001,dot(local,local));
                vec3 exitNormal=normalize(normal*wire+local*lengthInGlass);
                vec3 exitDir=refract(entering,-exitNormal,1.48);
                if(dot(exitDir,exitDir)<.01) exitDir=refl;
                vec3 transmitted=throughGlass(p+lengthInGlass*entering,exitDir,id,cycle,radius);
                mat=mix(transmitted,env,clamp(fresnel+.15+.36*rimLine,0.,1.));
                mat+=highlight.rgb*(.29*strip+.28*edge+.45*rimLine+.14*pow(incidence,3.));
            }else{
                mat=env*(.68+.33*fresnel)+highlight.rgb*(.16*strip+.31*edge);
            }
            mat+=nacre*spectrum(.26+.33*refl.y+.055*sin(cycle))*pow(incidence,3.);
            mat+=dye*(.055+.12*current);
            mat*=.66*shade+.32;
        }
        if(glow && gaze.w>.00001){
            float travel=-log(gaze.w)*.54;
            float crest=pow(.5+.5*cos(phase-travel+float(id)*2.094),24.);
            mat+=mix(dye,highlight.rgb,.53)*crest*.7*exp(-travel*.71)*smoothstep(0.,.3,travel);
        }
        if(glow){
            mat+=highlight.rgb*(.17*eventPhase.w+.16*voice)*pow(spot,5.);
            mat=mix(mat,accent.rgb,eventPhase.y*.46);
        }
        if(expression[id]>0.){
            float path=phase-2.*cycle-pose[id]+float(id)*2.094;
            float bead=pow(.5+.5*cos(path*2.),9.);
            mat+=mix(dye,highlight.rgb,.56)*expression[id]*(.078+.47*bead+.074*rim);
            strength+=expression[id]*(.39+.69*bead);
        }
        if(!fixedLogo && !toon && !flatLook){
            // Matched pairs of inlays at both ends of the shared hinge.
            // The wheel's pair turns with the metal, independent of the cage.
            float d=abs(dot(outwards,tangent));
            float inlay=pow(min(d,1.),id==0?78.:510.);
            // A brighter leading reflection makes a complete revolution
            // readable even at the two identical silhouettes half a turn apart.
            float gleamScale=dot(outwards,tangent)>0.?1.:.38;
            mat+=mix(accent.rgb,highlight.rgb,.72)*inlay*(.23+.32*fiber+.19*rim)*form.z*gleamScale;
        }
        if(alignment>0.){
            // A paired reflection replaces directional highlights only at
            // alignment, so light follows the symmetry of the printed mark.
            float hue=.32+.235*signedY+.025*abs(uv.x);
            float shoulder=sqrt(max(0.,1.-unscaledZ*unscaledZ));
            vec3 returnColor=film(pow(spectrum(hue),vec3(1.35)),hue,shoulder,0.);
            vec3 edgeColor=mix(c,returnColor,nacre*2.6);
            float gleam=exp(-sq((shoulder-.74)/.19));
            vec3 enamel=glassTint.rgb+edgeColor*(.13+.68*gleam+.24*rim);
            enamel+=highlight.rgb*(.025+.13*gleam+.28*pow(shoulder,12.)+.12*exp(-sq((shoulder-.24)/.16)));
            mat=mix(mat,enamel,alignment);
        }
        if(fixedLogo){
            // A single inlay, mounted away from either axle end, shows
            // where a physical point on the ring goes during the turn.
            vec3 inlay=normalize(.39*poles[id]+.92*marks[id]);
            float d=length(outwards-inlay);
            vec3 color=guide?tracerColor(id):mix(accent.rgb,highlight.rgb,.67);
            float inFront=mix(.34,1.,smoothstep(-.75,.65,p.z))*(1.-balance);
            float width=guide?.115:.063;
            mat+=color*inFront*(.24*exp(-sq(d/.22))+.57*exp(-sq(d/width)));
            mat=mix(mat,color*(.44+.56*inFront),(guide?.95:.7)*(1.-balance)*(1.-smoothstep(.015,width,d)));
            if(guide)mat=mix(mat,tracerColor(id),.16);
        }
        if(id==2 && activity.x>.0001)mat=progressLight(mat,uv,1./unit);
        front=p.z;
        // At a grazing hit infer edge coverage from the local curvature.
        float penetration=wire*(1.-sqrt(max(0.,1.-normal.z*normal.z)));
        coverage=smoothstep(-aa,aa,penetration-approach);
        ringColor=mat;
        strength*=1.+current;
    }
    // Give both diagonals identical subpixel coverage when viewed as
    // the logo. Keep the same continuously turning projected axes.
    if(finishPose>0.){
        float grid=unit*pixelsPerPoint;
        vec2 sym=(floor(uv*grid)+.5)/grid;
        vec2 octant=vec2(max(abs(sym.x),abs(sym.y)),min(abs(sym.x),abs(sym.y)));
        vec2 d=abs(vec2(sym.x+sym.y,sym.x-sym.y))*.70710678118;
        float b0=radii.x*abs(planes[0].z), b1=radii.y*abs(planes[1].z);
        float outer=abs(length(vec2(sym.x*abs(planes[2].z),sym.y))-radii.z*abs(planes[2].z));
        if(balance>.999999){
            d=vec2(max(d.x,d.y),min(d.x,d.y));
            b0=radii.x*cos(1.104);
            b1=b0;
            outer=abs(length(octant)-radii.z);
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
        // Preserve the woven front/back lighting inside the exact outline.
        enamel=mix(enamel,ringColor,smoothstep(.18,.92,coverage));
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
    // Resolve partial tube coverage against the pearl underneath, so
    // crossing the bright disc never introduces a dark background fringe.
    if(l<radius && coverage<1.){
        vec2 xy=uv/radius;
        float r=length(xy);
        float nz=sqrt(max(0.,1.-r*r));
        vec3 normal=vec3(xy,nz);
        vec3 refl=reflect(vec3(0,0,-1),normal);
        float f=1.-nz;
        // A single broad light under a pearl surface. Keep the nucleus
        // legible even when the orbit crosses it or the view is small.
        vec3 key=normalize(vec3(-.39+.22*sin(cycle),.42+.18*cos(cycle),.81));
        if(fixedLogo || cutout)key=normalize(vec3(-.39,.56,.81));
        float diffuse=max(0.,dot(normal,key));
        float warmth=.5+.5*sin(2.*cycle);
        vec3 pearl=mix(c,highlight.rgb,.18+.09*warmth);
        vec3 body=c*c*(.26+.29*diffuse)+pearl*(.13+.52*nz+.24*diffuse);
        body+=mix(c,vec3(1.),.75)*(.32*pow(diffuse,4.)+.35*voice);
        body+=c*(.85*pow(f,2.)+.11*exp(-sq((r-.94)*15.)));
        body+=nacre*spectrum(.105+.26*xy.y+.03*sin(cycle))*f;
        if(energy>0.){
            // Pin the currents to a rotating sphere. Warped bands in three
            // dimensions wrap behind the limb instead of sliding over a disc.
            vec3 p0=normal;
            p0.xz=rot(cycle)*p0.xz;
            p0.xy=rot(.56*sin(2.*cycle)+.95*p0.y)*p0.xy;
            vec3 drift=vec3(sin(2.*cycle),cos(cycle),sin(cycle));
            vec3 v=p0*3.35;
            for(int pass=0;pass<5;pass++){
                float k=float(pass);
                v+=.54*sin(v.yzx*1.24+drift+k)+.23*cos(v.zxy*1.68-drift.yzx);
                v.xz=rot(.36)*v.xz;
            }
            float stream=v.x+v.z+sin(v.y*1.3)+.32*sin(v.x*3.+v.y+cycle);
            float currents=.5+.5*sin(stream);
            float threads=.5+.5*cos(6.*stream+v.z+sin(v.x*4.));
            float ribbon=exp(-sq((currents-.48)*9.));
            float thread=exp(-sq((currents-.62)*29.));
            vec3 honey=mix(c,vec3(1.,.69,.27),.73);
            vec3 sea=mix(c*c,vec3(.06,.72,.59),.43);
            vec3 fire=mix(sea,honey,currents)*(.32+.52*currents);
            fire+=honey*(.43*ribbon+.34*thread+.25*pow(threads,5.));
            fire+=mix(c,vec3(1.),.42)*(.72*pow(nz,4.)+.37*voice);
            fire+=c*(.29+.6*currents)*pow(f,1.14);
            fire+=nacre*vec3(.35,.14,.48)*cos(v.y*1.4);
            body=mix(body,fire,energy);
        }
        if(glow && core>0){
            float edge=exp(-sq((r-.927)*18.));
            float spec=gleam(refl,vec3(-.62,.73,.24),14.);
            float angle=atan(xy.y,xy.x);
            vec3 shell=highlight.rgb*(.17*edge+.8*spec)+c*(.64*f+.18*diffuse);
            vec3 turn=normal;
            turn.xz=rot(cycle)*turn.xz;
            float flow=sin(6.*turn.x+sin(7.*turn.z))+cos(7.*turn.y+sin(turn.x*9.));
            flow+=.21*sin(17.*turn.z+2.*sin(22.*turn.x))+.08*sin(51.*turn.y);
            if(core==9){
                vec3 dir=refract(vec3(0.,0.,-1.),normal,.677);
                vec3 exitPoint=normal-2.*dir*dot(dir,normal);
                vec3 transmit=refract(dir,-exitPoint,1.477);
                body=mix(room(exitPoint*radius,transmit,cycle)*.38,room(normal*radius,refl,cycle),.08+.74*pow(f,2.));
                body+=highlight.rgb*(.88*spec+.29*edge)+c*(.07*diffuse+.27*pow(f,3.));
            }else if(core==10){
                body=room(normal*radius,refl,cycle)*.91+.13*shell;
            }else if(core==1){
                float caustic=exp(-sq((r-.69+.19*xy.y+.03*flow)*11.));
                body=glassTint.rgb*.72+shell+c*(.47*caustic+.35*max(0.,-xy.y)+.12*nz)+sprout.rgb*.045*flow*flow;
            }else if(core==2){
                body=ground.rgb*.41+horizon(xy,cycle);
            }else if(core==3){
                vec3 opal=mix(c,spectrum(.61+.15*flow+.23*turn.y),.35);
                body=opal*(.6+.47*nz)+shell*.76+highlight.rgb*(.28*diffuse+.15*exp(-sq(flow*3.)));
            }else if(core==4 || core==8){
                vec2 v=rot(.21*sin(cycle))*xy;
                float stem=exp(-sq((v.x+.087*sin(v.y*5.))*37.))*smoothstep(-.92,-.52,v.y)*(1.-smoothstep(-.04,.04,v.y));
                float sprig=leaf(rot(.81)*(v+vec2(.02,.056))*1.42,.13)+leaf(rot(-.84)*(v+vec2(.025,.16))*1.26,-.12);
                body=glassTint.rgb+.78*shell+accent.rgb*(.18*nz+.24*exp(-3.*r*r));
                body+=highlight.rgb*(.73*stem+1.36*sprig+.37*exp(-14.*sq(r-.71))*max(0.,-v.y));
                if(core==8)body=mix(ground.rgb,highlight.rgb,clamp(stem+1.58*sprig+.71*f,0.,1.));
            }else if(core==5){
                body=mix(canopy.rgb,sprout.rgb,smoothstep(.67,.74,flow))*(.22+.8*diffuse)+.76*shell;
            }else if(core==6){
                body=glassTint.rgb+shell*.64+sprout.rgb*(.46*exp(-sq(flow*1.4)))+highlight.rgb*dust(turn.xy*9.,cycle,.46,.072);
            }else{
                body=highlight.rgb*.74+sprout.rgb*(.39+.3*flow+.24*sin(13.*angle+cycle)*f);
            }
            body+=c*.15*voice;
        }
        if(fixedLogo || cutout){
            // Local surface coordinates. In XZ, rot(a) is the inverse
            // of a right-handed turn about +Y. Keep the key light still.
            float pearlAngle=-rimAngle;
            vec3 local=normal;
            local.xz=rot(pearlAngle)*normal.xz;
            float fold=.82*local.x+.38*local.z+.42*local.y
                       +.14*sin(4.6*local.y+1.8*local.z);
            float shade=exp(-sq((fold-.20)/.38));
            float edge=exp(-sq((fold+.10)/.093));
            vec3 silk=mix(vec3(.23,.62,.68),vec3(.55,.56,.84),.5-.5*local.z);
            if(paletteStyle>.5)silk=mix(lowerLip.rgb,middleLip.rgb,.5+.5*local.z)*.72+.09*c;
            if(paletteStyle>1.1 && paletteStyle<1.4)
                silk=mix(middleLip.rgb*.74,mix(lowerLip.rgb,accent.rgb,.49)*.83,.5-.5*local.z);
            if(paletteStyle>1.5)body*=.81;
            body=mix(body,silk,.52*shade*smoothstep(.0,.52,nz));
            body+=vec3(.26,.19,.12)*edge*nz;
            if(guide && (solo<0 || solo==3 || solo==2)){
                // Surface inlay travels from left to right across the front.
                float d=length(local-normalize(vec3(-.92,.39,0.)));
                float sz=solo==3?.126:.199;
                body=mix(body,vec3(.025,.14,.20),1.-smoothstep(.80*sz,sz,d));
                body=mix(body,tracerColor(2),1.-smoothstep(.40*sz,.62*sz,d));
            }
        }
        front=max(front,nz*radius);
        if(toon) body=r>.86?ink.rgb:c*(normal.y>.42?1.3:.86);
        if(flatLook) body=c;
        rgb=mix(rgb,body,smoothstep(0.,aa+.016*energy,radius-l));
    }
    float joy=clamp((plasmaReturn-.21)/.32,0.,1.);
    float luma=dot(ringColor,vec3(.22,.68,.10));
    ringColor=max(vec3(0.),mix(vec3(luma),ringColor,1.+joy*.92))*(1.+joy*.08);
    if(paletteStyle>1.5)ringColor=ringColor*.70+vec3(.04,.035,.02)*clamp(p.z,0.,1.);
    rgb=mix(rgb,ringColor,coverage);
    if(trails.w>0. && l<1.05 && glow)
        rgb+=wake(uv,front,cycle)*(1.-alignment)*(guide?.34:1.)*(paletteStyle>1.5?vec3(-1.25,-.68,-.22):vec3(1.));
    float width=.034+.12*optics.y;
    float haze=.054*exp(-approach/width)+.052*exp(-approach/.014);
    if(paletteStyle>1.5)strength*=-.23;
    rgb+=dye*strength*haze;
    rgb+=strength*c*(.27+.1*energy)*exp(-abs(l-radius)/.049);
    rgb+=strength*c*.18*exp(-4.8*l);
    rgb+=heart.w*vec3(1.,0.,-1.)*sin(uv.x*22.)*haze;
    rgb+=accent.rgb*.15*gaze.w*exp(-sq(l*2.5));
    rgb+=accent.rgb*.16*eventPhase.w*exp(-sq((l-(1.-eventPhase.w)*1.29)*6.));
    rgb=mix(rgb,ground.rgb,.76*eventPhase.z);
    rgb=mix(rgb,ground.rgb,smoothstep(.14,.99,eventPhase.y)*(.92+.08*cos(l*7.)));
    rgb=max(vec3(0.),rgb);
    if(paletteStyle<1.5)rgb=rgb-min(vec3(.68),max(vec3(0.),rgb-.76))*.48;
    if(guide){
        for(int i=0;i<3;++i){
            if(solo>=0 && i!=min(solo,2)) continue;
            vec2 d=poles[i].xy;
            float across=abs(dot(uv,vec2(-d.y,d.x)));
            float along=abs(dot(uv,d));
            float len=solo>=0?1.30:1.242;
            float pixel=1./unit;
            vec3 col=tracerColor(i);
            float axisLine=1.-smoothstep(.0001,pixel*(solo>=0?1.24:.96),across);
            float dotted=smoothstep(.32,.52,fract(along/(solo>=0?.098:.064)));
            rgb=mix(rgb,col,axisLine*(1.-smoothstep(len-pixel,len,along))*mix(.16,.82,dotted)*smoothstep(radius,radius+.05,l)*(solo>=0?.96:.7));
            float tip=length(vec2(across,along-len));
            rgb=mix(rgb,col,1.-smoothstep(.018,.021+pixel,tip));
            if(solo==3)continue;
            vec3 point=normalize(.39*poles[i]+.92*marks[i])*radii[i];
            float dist=length(uv-point.xy);
            float depth=mix(.44,1.,smoothstep(-.55,.72,point.z));
            float r=(solo>=0?.089:.063)*(.68+.32*depth);
            // Respect occlusion by the pearl and by other nearer arcs.
            float exposed=1.-smoothstep(.08,.17,front-point.z);
            rgb+=col*.28*exp(-sq(dist/(r*1.9)))*exposed;
            rgb=mix(rgb,col*depth,(1.-smoothstep(r-pixel,r+pixel,dist))*exposed);
            rgb+=vec3(.48)*depth*exposed*exp(-sq(dist/(r*.53)));
        }
    }
    if(cutout){
        vec2 cp=abs((floor(uv*unit*pixelsPerPoint)+.5)/(unit*pixelsPerPoint));
        float alpha=max(coverage,1.-smoothstep(radius-aa,radius+aa,length(vec2(max(cp.x,cp.y),min(cp.x,cp.y)))));
        fragColor=vec4(clamp(rgb,0.,1.)*alpha,alpha)*qt_Opacity;
        return;
    }
    rgb+=(hash(floor(qt_TexCoord0*viewport.xy))-.5)*(.006+heart.z*.16);
    float cut=solo>=0?1.-smoothstep(1.325,1.45,l):1.;
    fragColor=vec4(rgb,1.)*(qt_Opacity*cut);
}
