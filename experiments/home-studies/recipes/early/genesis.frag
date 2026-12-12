#version 440
layout(location=0) in vec2 qt_TexCoord0;
layout(location=0) out vec4 fragColor;
layout(std140,binding=0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec4 viewport; // size, time, zoom
    vec4 pose;     // orbital phases and overall roll
    vec4 gaze;     // camera, aperture, reserved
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
// Plasma UI's cosine spectrum, sampled along the turned glass lip.
vec3 spectrum(float phase){
    return .5+.5*cos(6.283185*(phase+vec3(0.,.33,.67)));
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
    return base+sprout.rgb*(.044*leaves*smoothstep(1.09,1.65,length(p)));
}
float sq(float x){return x*x;}
// Rodrigues rotation around fixed, slightly inclined axes. Applying the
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
mat3 planes;
vec3 radii;
float wire;
vec3 field(vec3 p){
    vec3 h=p*planes;
    vec3 r=sqrt(max(vec3(0.),vec3(dot(p,p))-h*h))-radii;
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
    float radius=.210*(1.+pulse+.27*voice);
    float energy=flatLook||toon||compact?0.:plasma;
    if(energy>0.&&l<.61){
        float az=atan(uv.y,uv.x);
        float ripple=.035*sin(3.*az-2.*cycle)+.03*cos(5.*az+3.*cycle)
                    +.015*sin(7.*az-3.*cycle)+.005*sin(17.*az+cycle);
        radius*=1.+energy*ripple*(1.-smoothstep(.4,.61,l));
    }
    vec3 bg=ground.rgb;
    if(!flatLook&&!toon&&!compact){
        vec2 frame=(qt_TexCoord0-.5)*vec2(3.06,-3.06);
        bg=garden(frame,cycle);
        bg+=c*.028*exp(-1.8*l*l);
    }
    vec3 rgb=bg;
    // Both axes point partly toward the viewer, so the outer hoop stays
    // open and the counter-rotating pair passes without a full eclipse.
    vec3 inner=spindle(.12326,2.25712);
    vec3 outer=spindle(compact?.28:.4544,1.09552);
    float tilt=1.104+gaze.z;
    planes=mat3(orbit(spindle(tilt,2.50579633),inner,pose.x),
                orbit(spindle(tilt,-2.50579633),inner,pose.y),
                orbit(vec3(0,0,1),outer,pose.z));
    radii=ringGeometry.xyz;
    wire=compact?clamp(1.05/unit,.042,.092):ringGeometry.w;
    float strength=bloom*(1.+.32*voice);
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
                rgb=tone*mix(.75,1.1,finish[i]*.74)*(.99-.16*v.y);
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
    if(approach<aa&&p.z>=limit){
        vec3 n=planes[id];
        vec3 outwards=normalize(p-n*dot(p,n));
        vec3 normal=normalize(p-radii[id]*outwards);
        vec3 refl=reflect(vec3(0,0,-1),normal);
        float rim=1.-max(0.,normal.z);
        float depth=clamp(.56+.42*p.z,.15,1.);
        float basis=id==2?1.57079633:(id==0?.935:-.935);
        vec3 tangent=orbit(vec3(rot(basis)*vec2(1,0),0.),id==2?outer:inner,pose[id]);
        vec3 side=normalize(cross(n,tangent));
        float phase=atan(dot(outwards,cross(n,side)),dot(outwards,side));
        float spot=.5+.5*cos(phase-pose[id]+2.1*float(id));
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
        } else {
            float reflection=.16+.65*pow(.5+.5*light,3.)+.45*strip+edge;
            reflection+=.34*pow(rim,3.)+.22*pow(sheen,5.);
            mat=(dye*reflection+highlight.rgb*(.56*edge+.27*strip))*shade;
        }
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
        // A single broad light under a pearl surface. Keep the nucleus
        // legible even when the orbit crosses it or the view is small.
        vec3 key=normalize(vec3(-.39+.22*sin(cycle),.42+.18*cos(cycle),.81));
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
        if(toon) body=r>.86?ink.rgb:c*(normal.y>.42?1.3:.86);
        if(flatLook) body=c;
        rgb=mix(rgb,body,smoothstep(0.,aa+.016*energy,radius-l));
    }
    float width=.034+.12*optics.y;
    float haze=.054*exp(-approach/width)+.052*exp(-approach/.014);
    rgb+=dye*strength*haze;
    rgb+=strength*c*(.27+.1*energy)*exp(-abs(l-radius)/.049);
    rgb+=strength*c*.18*exp(-4.8*l);
    rgb+=heart.w*vec3(1.,0.,-1.)*sin(uv.x*22.)*haze;
    rgb=max(vec3(0.),rgb);
    rgb=rgb-min(vec3(.68),max(vec3(0.),rgb-.76))*.48;
    rgb+=(hash(floor(qt_TexCoord0*viewport.xy))-.5)*(.006+heart.z*.16);
    fragColor=vec4(rgb,1.)*qt_Opacity;
}
