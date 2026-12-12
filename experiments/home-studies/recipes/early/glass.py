p='gyro.frag'
s=open(p).read()
s=s[:s.index('// Paired leaves')]+open('build/room').read()+s[s.index('// Each orbit'):]
s=s.replace('    if(glow && material==4 && l>.12 && l<1.30)rgb=shoots(uv,rgb,front,cycle,outer);\n','').replace('if(glow && material>0){','if(glow && material>0 && material<12){').replace('        if(glow && gaze.w',open('build/optic').read()+'        if(glow && gaze.w')
s=s.replace('    }else if(place==6){','''    }else if(place==7){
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
    }else if(place==6){''').replace('if(core==1){','''if(core==9){
                vec3 dir=refract(vec3(0.,0.,-1.),normal,.677);
                vec3 exitPoint=normal-2.*dir*dot(dir,normal);
                vec3 transmit=refract(dir,-exitPoint,1.477);
                body=mix(room(exitPoint*radius,transmit,cycle)*.38,room(normal*radius,refl,cycle),.08+.74*pow(f,2.));
                body+=highlight.rgb*(.88*spec+.29*edge)+c*(.07*diffuse+.27*pow(f,3.));
            }else if(core==10){
                body=room(normal*radius,refl,cycle)*.91+.13*shell;
            }else if(core==1){''').replace('    if(glow&&core==2)strength*=.22;', '    if(glow&&(core==2||core>=9))strength*=.22;').replace('9.+cycle*.0','9.')
open(p,'w').write(s)
p='studio.json'
import json
d=json.load(open(p))
d["materials"]+=["Clear glass","Mirror"]
d["places"]+=["Atrium","Lagoon"]
d["nuclei"]+=["Lens","Chrome"]
d["editions"]+=[["Prism",12,9,7,1,"#c7f3ef","#f5ffff","#030d13 #19444f #5ddfca","#0c1b25",.18,.01],["Stillwater",13,10,8,2,"#ffd9c4","#fff5eb","#080d1a #30485f #f69b7e","#2a2534",.09,.01]]
open(p,'w').write(json.dumps(d))
p='../../../packages/garden-ui/src/lib/moods/garden-dark.ts'
s=open(p).read().replace('personaTrail: "0"','personaTrail: "1.15"')
open(p,'w').write(s)
