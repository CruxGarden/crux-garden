#version 440
layout(location=0) in vec2 qt_TexCoord0;
layout(location=0) out vec4 fragColor;
layout(std140,binding=0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec4 viewport; // size, time, zoom
    vec4 pose;     // orbital phases and overall roll
    vec4 gaze;     // camera, aperture, separation
    vec4 optics;   // glow, spread, current, cycling
    vec4 heart;    // pulse, speech, grain, chromatic dispersion
    vec4 finish;   // ring values and material
    vec4 tint;
    vec4 ground;
    vec4 ink;
    float nacre;
    float plasma;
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
float noise(vec2 p){
    vec2 i=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
float cloud(vec2 p){
    float v=0., w=.5;
    for(int i=0;i<5;i++){
        v+=w*noise(p);
        p=mat2(1.6,1.2,-1.2,1.6)*p+5.21;
        w*=.52;
    }
    return v;
}
float sq(float x){return x*x;}
vec3 axis(float a,float tilt){
    vec3 n=vec3(rot(a+pose.w)*vec2(0,sin(tilt)),cos(tilt));
    n.xz=rot(gaze.x)*n.xz;
    n.yz=rot(gaze.y)*n.yz;
    return n;
}
mat3 planes;
vec3 radii;
// Paired tracks have identical projections and clearance along the view axis.
const vec3 tracks=vec3(.069,-.069,0.);
float wire;
vec3 field(vec3 p){
    vec3 h=p*planes-tracks*vec3(planes[0].z,planes[1].z,planes[2].z);
    vec3 r=sqrt(max(vec3(0.),vec3(dot(p,p))+tracks*(tracks-2.*p.z)-h*h))-radii;
    return sqrt(h*h+r*r)-wire;
}
float nearest(vec3 d){return min(d.x,min(d.y,d.z));}
vec3 colorAt(int id,float t){
    vec3 phase=vec3(.0,.33,.67)+float(id)*.333+t*.085;
    return mix(tint.rgb,.64+.35*cos(6.283*phase),optics.w);
}
float gleam(vec3 r,vec3 light,float power){
    return pow(max(dot(r,normalize(light)),0.),power);
}
void main(){
    float t=viewport.z;
    float cycle=t*0.19634954085;
    float unit=min(abs(viewport.x),viewport.y)*viewport.w;
    vec2 uv=(qt_TexCoord0-.5)*abs(viewport.xy)/unit;
    uv.y=-uv.y;
    float l=length(uv);
    bool compact=viewport.x<0.;
    float aa=min(.023,.73/unit);
    float style=finish.w;
    bool glow=style<.5, flatLook=style>1.5&&style<2.5, toon=style>2.5;
    float bloom=(glow?.56:(style<1.5?.32:0.))*optics.x;
    vec3 c=tint.rgb;
    float pulse=heart.x, voice=heart.y;
    float radius=.263*(1.+pulse+.27*voice);
    float energy=flatLook||toon||compact?0.:plasma;
    if(energy>0.&&l<.61){
        float az=atan(uv.y,uv.x);
        float ripple=.035*sin(3.*az-2.*cycle)+.03*cos(5.*az+3.*cycle)
                    +.015*sin(7.*az-3.*cycle)+.005*sin(17.*az+cycle);
        radius*=1.+energy*ripple*(1.-smoothstep(.4,.61,l));
    }
    float halo=exp(-2.7*l*l);
    vec3 bg=ground.rgb;
    if(!flatLook&&!toon&&!compact){
        // Bounce light in a slowly shifting, low-contrast volume.
        float fog=cloud(uv*1.48+vec2(.22*sin(cycle),.16*cos(cycle)));
        bg+=c*(.016+.105*halo+.084*exp(-1.4*sq(l-.87)))*(.2+fog);
        bg+=c*(.04+.052*fog)*max(0.,uv.y+.4)*exp(-.63*l*l);
        vec2 sun=rot(-.52)*uv;
        float beams=cloud(vec2(sun.x*2.+.34*sin(cycle),sun.y*.32));
        vec3 sunColor=mix(c,vec3(1.,.82,.51),.52);
        bg+=sunColor*(.04+.56*beams*beams)*smoothstep(-.72,1.7,sun.y);
        float lightPool=exp(-sq(uv.x*.93)-sq((uv.y+1.18)*5.8));
        bg+=sunColor*(.08*lightPool+.12*exp(-sq(uv.x*1.37)-sq((uv.y+1.183)*22.)));
        bg*=1.-.63*exp(-sq(uv.x*2.66)-sq((uv.y+1.171)*20.));
        bg*=1.-.39*smoothstep(1.06,2.32,l);
        // Large, out-of-focus pools of filtered daylight at the periphery.
        vec2 leaves=rot(.12)*uv+vec2(.045*sin(cycle),.04*sin(2.*cycle));
        float dapple=cloud(3.42*leaves);
        bg+=sunColor*smoothstep(.4,.88,dapple)*.19*smoothstep(.57,1.81,sun.y+.15);
        bg+=c*.017*noise(uv*4.+fog);
    }
    vec3 rgb=bg;
    // Equal and opposite revolutions on a fixed cone. The outer hoop
    // turns about a fixed vertical axis. No nutation at the crossings.
    float first=.935+pose.x;
    float second=-.935+pose.y;
    float tilt=1.104+gaze.z;
    planes=mat3(axis(first,tilt),axis(second,-tilt),
                axis(-pose.w+1.57079633,compact?.48*sin(pose.z):pose.z));
    radii=vec3(.925,.925,1.042)+vec3(-gaze.w,-gaze.w,gaze.w);
    wire=compact?clamp(1.05/unit,.042,.092):toon?.048:(flatLook?.023:.040);
    float strength=bloom*(1.+.32*voice);
    rgb+=c*strength*(.17+voice*.1)*exp(-3.1*abs(l-radius));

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
            vec3 n=planes[i];
            float k=max(.001,length(n.xy));
            vec2 ax=k>.001?n.xy/k:vec2(0.,1.);
            vec2 q=vec2(dot(uv,vec2(-ax.y,ax.x)),dot(uv,ax));
            float b=max(abs(n.z),.065);
            vec2 v=q/vec2(1.,b);
            float d=abs(length(v)-radii[i])*max(.001,length(v))/max(.001,length(v/vec2(1.,b)));
            float mask=smoothstep(-aa,aa,wire-d);
            if(mask>alpha) rgb=colorAt(i,t)*mix(.62,1.05,finish[i]*.74)*(.95-.16*v.y);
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
    if(approach<aa&&p.z>=limit){
        vec3 n=planes[id];
        vec3 local=p-vec3(0,0,tracks[id]);
        vec3 outwards=normalize(local-n*dot(local,n));
        vec3 normal=normalize(local-radii[id]*outwards);
        vec3 refl=reflect(vec3(0,0,-1),normal);
        float rim=1.-max(0.,normal.z);
        float depth=clamp(.56+.42*p.z,.15,1.);
        float basis=id==2?1.57079633:pose.w+(id==0?first:second);
        vec3 tangent=vec3(rot(basis)*vec2(1,0),0.);
        tangent.xz=rot(gaze.x)*tangent.xz;
        tangent.yz=rot(gaze.y)*tangent.yz;
        vec3 side=normalize(cross(n,tangent));
        float phase=atan(dot(outwards,cross(n,side)),dot(outwards,side));
        float spot=.5+.5*cos(phase-2.*pose[id]+2.1*float(id));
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

        // Satin champagne rails either side of a translucent celadon inlay.
        vec3 brass=mix(dye,vec3(1.,.73,.36),.78);
        float u=dot(normal,normalize(cross(cross(n,outwards),vec3(0.,0.,1.))));
        u+=.12*face*(1.-abs(u));
        float rails=smoothstep(.51,.60,abs(u));
        float lip=exp(-sq((abs(u)-.58)*19.));
        float sheen=.5+.5*cos(phase*3.+1.1*float(id)+.38*sin(2.*cycle));
        float reflection=.16+.65*pow(.5+.5*light,3.)+.45*strip+edge;
        reflection+=.34*pow(rim,3.)+.22*pow(sheen,5.);
        vec3 metal=brass*reflection+vec3(1.,.88,.66)*(.56*edge+.27*strip);
        vec3 jade=dye*dye*(.26+.14*light+.22*sheen)+dye*(.1+.24*fiber+.19*strip);
        jade+=dye*(.25*max(0.,-dot(normal,outwards))+.27*pow(rim,3.));
        if(glow) jade+=dye*(.14+.12*sheen+.1*light+.22*edge);
        float vein=sin(phase*11.+2.*cycle+u*5.);
        jade+=dye*(.052*vein+.14*exp(-sq((u+.18*vein)*10.)));
        // Interference in a thin translucent coating. Vary optical thickness
        // with the refracted view angle and the slow movement of the inlay.
        float film=2.0*(663.+76.*sin(phase*2.+2.*cycle)+31.*sin(phase*3.-cycle))
            *sqrt(1.44*1.44-1.+normal.z*normal.z);
        vec3 pearl=cos(6.283185*film/vec3(625.,535.,452.));
        jade+=nacre*(.43*pearl+vec3(.13,.05,.19))*(.74+.4*sheen);
        metal+=nacre*pearl*(.08+.17*rim);
        float amber=.5+.5*sin(3.*phase+2.*cycle+sin(phase-cycle)+u*.28);
        jade+=vec3(.29,.155,.038)*smoothstep(.43,.96,amber)*optics.z;
        vec3 mat=mix(jade,metal,rails)+lip*brass*.53;
        mat+=dye*current*(.42+.34*strength);
        mat*=mix(.48,1.07,depth)*mix(.64,1.09,finish[id]/1.35)*(.46+.54*shadow);
        mat+=vec3(1.,.94,.8)*(.4*edge+.24*strip+.09*rim);
        if(flatLook) mat=dye*finish[id];
        if(toon) mat=rim>.45?ink.rgb:dye*(light>.6?1.2:(light>0.?.89:.55));
        // At a grazing hit infer edge coverage from the local curvature.
        float penetration=wire*(1.-sqrt(max(0.,1.-normal.z*normal.z)));
        rgb=mix(rgb,mat,smoothstep(-aa,aa,penetration-approach));
        strength*=1.+current;
    } else if(l<radius){
        vec2 xy=uv/radius;
        float r=length(xy);
        float nz=sqrt(max(0.,1.-r*r));
        vec3 normal=vec3(xy,nz);
        vec3 refl=reflect(vec3(0,0,-1),normal);
        float f=1.-nz;
        // A smooth implicit liquid inside the glass. Independent closed
        // paths let droplets join and pull apart without cuts at the loop.
        vec2 q=xy*(.85+.26*nz);
        float density=0.;
        vec2 slope=vec2(0.);
        for(int i=0;i<5;i++){
            float k=float(i);
            float phase=cycle*(i<2?1.:2.)+k*2.4;
            vec2 center=vec2(.41*sin(phase+1.6*k),.53*cos(phase+.53*sin(cycle+k)));
            float mass=.16+.081*(1.+sin(phase+1.38*k));
            vec2 delta=(q-center)*vec2(1.,.89);
            float d=dot(delta,delta)+.019;
            density+=mass*mass/d;
            slope+=delta*mass*mass/(d*d);
        }
        float pool=smoothstep(1.07,1.3,density);
        float edge=exp(-sq((density-1.18)*4.7));
        vec3 molten=mix(c,vec3(1.,.658,.223),.62);
        vec3 dropNormal=normalize(vec3(slope,6.));
        float inner=max(0.,dot(dropNormal,normalize(vec3(-.55,.82,.38))));
        vec3 body=c*c*(.15+.36*smoothstep(.08,1.16,density));
        body+=molten*(.37+.39*inner+.45*smoothstep(1.15,4.,density)+.31*voice)*pool;
        body+=molten*(.56*edge+.15*exp(-3.1*r*r));
        body+=vec3(.95,.97,.86)*(.41*pow(inner,9.)+.24*pow(.5+.5*refl.y,4.));
        body*=1.-.71*smoothstep(.67,.93,r);
        body+=c*(1.13*pow(f,2.)+.35*exp(-sq((r-.937)*52.)));
        body+=vec3(1.)*(gleam(refl,vec3(-.62,.8,.13),54.)+gleam(refl,vec3(.42,-.7,-.68),19.)*.8);
        body+=nacre*.31*cos(vec3(18.,22.,27.)*nz+cycle)*smoothstep(.6,.98,r);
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
        if(toon) body=r>.86?ink.rgb:c*(normal.y>.42?1.3:.86);
        if(flatLook) body=c;
        rgb=mix(rgb,body,smoothstep(0.,aa+.016*energy,radius-l));
    }
    float width=.034+.12*optics.y;
    float haze=.065*exp(-approach/width)+.058*exp(-approach/.014);
    rgb+=dye*strength*haze;
    rgb+=strength*c*(.12+.25*energy)*exp(-abs(l-radius)/.049);
    rgb+=energy*strength*vec3(.31,.205,.09)*exp(-4.8*l);
    rgb+=heart.w*vec3(1.,0.,-1.)*sin(uv.x*22.)*haze;
    rgb=max(vec3(0.),rgb);
    rgb=rgb-min(vec3(.68),max(vec3(0.),rgb-.76))*.48;
    rgb+=(hash(floor(qt_TexCoord0*viewport.xy))-.5)*(.006+heart.z*.16);
    fragColor=vec4(rgb,1.)*qt_Opacity;
}
