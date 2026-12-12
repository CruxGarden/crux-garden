s=open('build/genesis.frag').read().replace('    float nacre;', '''    vec4 design; // material, nucleus, environment, signature
    vec4 form; // core scale, ring count, relief, daylight
    vec4 eventPhase; // alignment, transition, sleep, touch
    float nacre;''').replace('void main(){',open('build/light').read()+open('build/sprigs').read()+'''void main(){
    int material=int(design.x);
    int core=int(design.y);''').replace('float cycle=t*0.19634954085;', 'float cycle=t*0.19634954085+mod(design.w*.713,6.283185);').replace('float radius=.210*','float radius=.210*form.x*').replace('bg=garden(frame,cycle);','bg=environment(frame,cycle);').replace('    vec3 rgb=bg;', '''    vec3 rgb=bg;
    if(!compact&&glow&&core==2)rgb+=horizon(uv/radius,cycle);
    float front=-4.;''').replace('    radii=ringGeometry.xyz;', '''    float align=max(eventPhase.x,eventPhase.z);
    for(int i=0;i<3;i++) planes[i]=normalize(mix(planes[i],vec3(0.,0.,1.),align*.96));
    radii=ringGeometry.xyz;
    if(form.y<2.5)radii.x=4.;
    if(form.y<1.5)radii.y=4.;''').replace('            vec3 n=planes[i];','            if(radii[i]>2.)continue;\n            vec3 n=planes[i];').replace('    float strength=bloom*(1.+.32*voice);', '''    float strength=bloom*(1.+.32*voice+eventPhase.w*.52);
    if(glow&&core==2)strength*=.22;''').replace('        // At a grazing',open('build/material').read()+'''        front=p.z;
        // At a grazing''').replace('        if(toon) body',open('build/nucleus').read()+'''        front=nz*radius;
        if(toon) body''').replace('    float width=.034', '''    if(glow && material==4 && l>.12 && l<1.30)rgb=shoots(uv,rgb,front,cycle,outer);
    float width=.034''').replace('    rgb=max(vec3(0.),rgb);','''    rgb+=accent.rgb*.16*eventPhase.w*exp(-sq((l-(1.-eventPhase.w)*1.29)*6.));
    rgb=mix(rgb,ground.rgb,.76*eventPhase.z);
    rgb=mix(rgb,ground.rgb,smoothstep(.14,.99,eventPhase.y)*(.92+.08*cos(l*7.)));
    rgb=max(vec3(0.),rgb);''')
open('gyro.frag','w').write(s)
