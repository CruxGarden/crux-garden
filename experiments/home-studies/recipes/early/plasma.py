p='gyro.frag'
s=open('build/glass.frag').read().replace('    float nacre;','    float nacre;\n    float plasma;')
s=s.replace('    float radius=.263*(1.+pulse+.27*voice);','''    float radius=.263*(1.+pulse+.27*voice);
    float energy=flatLook||toon||compact?0.:plasma;
    if(energy>0.&&l<.61){
        float az=atan(uv.y,uv.x);
        float ripple=.047*sin(3.*az-2.*cycle)+.03*cos(5.*az+3.*cycle)
                    +.015*sin(7.*az-3.*cycle)+.005*sin(17.*az+cycle);
        radius*=1.+energy*ripple*(1.-smoothstep(.4,.61,l));
    }''')
s=s.replace('        if(toon) body=', '''        if(energy>0.){
            // Pin the currents to a rotating sphere. Warped bands in three
            // dimensions wrap behind the limb instead of sliding over a disc.
            vec3 p0=normal;
            p0.xz=rot(cycle)*p0.xz;
            p0.xy=rot(.56*sin(2.*cycle)+.95*p0.y)*p0.xy;
            vec3 drift=vec3(sin(2.*cycle),cos(cycle),sin(cycle));
            vec3 v=p0*2.54;
            for(int pass=0;pass<5;pass++){
                float k=float(pass);
                v+=.54*sin(v.yzx*1.24+drift+k)+.23*cos(v.zxy*1.68-drift.yzx);
                v.xz=rot(.36)*v.xz;
            }
            float currents=.5+.5*sin(v.x+v.z+sin(v.y*1.3));
            float ribbon=exp(-sq((currents-.48)*9.));
            float thread=exp(-sq((currents-.62)*29.));
            vec3 honey=mix(c,vec3(1.,.69,.27),.73);
            vec3 sea=mix(c*c,vec3(.06,.72,.59),.43);
            vec3 fire=mix(sea,honey,currents)*(.46+.46*currents);
            fire+=honey*(.56*ribbon+.32*thread);
            fire+=mix(c,vec3(1.),.42)*(.63*pow(nz,3.)+.37*voice);
            fire+=c*(.29+.6*currents)*pow(f,1.14);
            fire+=nacre*vec3(.35,.14,.48)*cos(v.y*1.4);
            body=mix(body,fire,energy);
        }
        if(toon) body=''').replace('rgb=mix(bg,body,smoothstep(0.,aa,radius-l));','rgb=mix(rgb,body,smoothstep(0.,aa+.016*energy,radius-l));').replace('    rgb+=strength*c*.12*exp(-abs(l-radius)/.049);','''    rgb+=strength*c*(.12+.25*energy)*exp(-abs(l-radius)/.049);
    rgb+=energy*strength*vec3(.31,.205,.09)*exp(-4.8*l);''')
open(p,'w').write(s)
