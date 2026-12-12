from pathlib import Path
s=Path('build/jade.frag').read_text().replace('    vec4 ground;', '''    vec4 ground;
    vec4 canopy;
    vec4 sprout;
    vec4 glassTint;
    vec4 accent;
    vec4 highlight;
    vec4 glass; // Plasma rim, rim width, tint opacity, edge line''')
s=s[:s.index('float noise(')] + '''// Plasma UI's cosine spectrum, sampled along the turned glass lip.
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
    return base+sprout.rgb*(.052*leaves*smoothstep(1.08,1.6,length(p)));
}
''' +s[s.index('float sq('):]
s=s[:s.index('    float halo=')] + '''    vec3 bg=ground.rgb;
    if(!flatLook&&!toon&&!compact){
        vec2 frame=(qt_TexCoord0-.5)*vec2(3.06,-3.83);
        bg=garden(frame,cycle);
        bg+=c*.028*exp(-1.8*l*l);
    }
''' + s[s.index('    vec3 rgb=bg;'):]
s=s.replace('(.17+voice*.1)*exp(-3.1*abs(l-radius))','(.105+voice*.08)*exp(-4.*abs(l-radius))')
s=s.replace('if(mask>alpha) rgb=colorAt(i,t)*mix(.62,1.05,finish[i]*.74)*(.95-.16*v.y);','''if(mask>alpha){
                vec3 tone=colorAt(i,t);
                if(glow)tone=mix(tone,spectrum(.13+.16*uv.y+.05*uv.x),nacre*.95);
                rgb=tone*mix(.75,1.1,finish[i]*.74)*(.99-.16*v.y);
            }''')
s=s[:s.index('        // Satin champagne')] + '''        float u=dot(normal,normalize(cross(cross(n,outwards),vec3(0.,0.,1.))));
        float incidence=abs(u);
        float sheen=.5+.5*cos(phase*3.+1.1*float(id)+.38*sin(2.*cycle));
        float shade=mix(.50,1.08,depth)*mix(.72,1.06,finish[id]/1.35)*(.5+.5*shadow);
        vec3 mat;
        if(glow){
            // Dark teal glass carries state color in its transmitted light.
            // The narrow spectral reflection stays on its rounded shoulders.
            float wave=.05*sin(cycle+phase*2.)+.038*float(id);
            float hue=.135+.205*outwards.y+.037*outwards.x+wave+.075*u;
            vec3 prismatic=spectrum(hue);
            vec3 lip=mix(dye,prismatic,clamp(nacre*2.65,0.,1.));
            float bevel=smoothstep(.26,.98,incidence);
            float fresnel=pow(bevel,1.9/max(.1,glass.y));
            float line=exp(-sq((incidence-.84)*12.));
            float specular=gleam(refl,vec3(-.26,.94,.65),32.)+.72*gleam(refl,vec3(.84,-.45,.68),44.);
            vec3 body=mix(bg,glassTint.rgb,glass.z);
            body+=dye*(.065+.11*sheen+.095*light+.11*current);
            body+=accent.rgb*(.06*fiber+.05*strip);
            mat=body+lip*glass.x*(.54*fresnel+.31*line);
            mat+=highlight.rgb*glass.w*(.26*line+.16*strip+.66*specular+.13*edge);
            mat+=dye*(.18*current+.08*edge+.15*rim);
            mat*=shade;
            mat+=highlight.rgb*glass.w*.36*specular;
        } else {
            float reflection=.16+.65*pow(.5+.5*light,3.)+.45*strip+edge;
            reflection+=.34*pow(rim,3.)+.22*pow(sheen,5.);
            mat=(dye*reflection+highlight.rgb*(.56*edge+.27*strip))*shade;
        }
''' +s[s.index('        if(flatLook) mat='):]
s=s.replace('vec3 pearl=mix(c,vec3(1.,.82,.49),.34+.1*warmth);','vec3 pearl=mix(c,highlight.rgb,.18+.09*warmth);').replace('body+=nacre*vec3(.22,.08,.31)*sin(4.*refl.y+cycle)*f;', 'body+=nacre*spectrum(.105+.26*xy.y+.03*sin(cycle))*f;').replace('rgb+=strength*vec3(.31,.205,.09)*exp(-4.8*l);','rgb+=strength*c*.18*exp(-4.8*l);').replace('float haze=.065*exp(-approach/width)+.058*exp(-approach/.014);','float haze=.078*exp(-approach/width)+.068*exp(-approach/.014);')
Path('gyro.frag').write_text(s)
