p="gyro.frag"
s=open('build/steady.frag').read().replace('    float t=viewport.z;','    float t=viewport.z;\n    float cycle=t*0.19634954085;').replace('float radius=.224','float radius=.263').replace('vec2(.037*t,-.019*t)','vec2(.22*sin(cycle),.16*cos(cycle))').replace('t*.047','.34*sin(cycle)').replace('t*.19','cycle').replace('.28*t','2.*cycle').replace('float angle=.935+.7525*(pose.x-pose.y/.65);','float angle=.935+.5*(pose.x-pose.y);').replace('4.3*pose.z','pose.z').replace('2.7*pose[id]','2.*pose[id]').replace('sin(t*.68)','sin(2.*cycle)').replace('t*.47','2.*cycle').replace('.31*t','2.*cycle').replace('-.19*t','-cycle').replace('+.21*t','+cycle')
s=s.replace('        vec3 mat=mix(jade,metal,rails)+lip*brass*.53;', '''        float amber=.5+.5*sin(3.*phase+2.*cycle+sin(phase-cycle)+u*.28);
        jade+=vec3(.29,.155,.038)*smoothstep(.43,.96,amber)*optics.z;
        vec3 mat=mix(jade,metal,rails)+lip*brass*.53;''')
s=s[:s.index('        // Refracted')] + '''        // A smooth implicit liquid inside the glass. Independent closed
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
''' +s[s.index('        body*=1.'):]
open(p,'w').write(s)
p='Presence.qml'
s=open(p).read().replace('const delta=dt*tempo*next.speed*1.45/(1+1.94*Math.max(0,next.speed-.18))','const delta=dt*tempo*(Math.PI/16)*(next.speed/.18)/(1+1.94*Math.max(0,next.speed-.18))').replace('delta*next.middle,phases.z+delta*next.outer','delta*next.middle/.65,phases.z+delta*next.outer/.35')
open(p,'w').write(s)
p='Orb.qml'
s=open(p).read().replace('Math.sin(t*1.04)+.26*Math.sin(t*.57)','Math.sin(t*Math.PI/4)+.26*Math.sin(t*Math.PI/8)')
open(p,'w').write(s)
