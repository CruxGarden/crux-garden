#version 440
layout(location=0) in vec2 qt_TexCoord0;
layout(location=0) out vec4 fragColor;
layout(std140,binding=0) uniform buf {
   mat4 qt_Matrix;
   float qt_Opacity;
   float corner;
   float gauge;
   vec4 region;
   vec4 camera;
   vec4 pearl;
   vec4 dark;
};
layout(binding=1) uniform sampler2D panorama;
const float PI=3.14159265359;
float sq(float x){return x*x;}
// A planet subtends a cone in the sky. Its cool rim and a distant sun
// form the two brightest sources in the polished metal.
vec3 planet(){return normalize(vec3(.285,-.855,-.44));}
const float radius=.769;
vec3 solar(){return normalize(vec3(-.665,.04,-.83));}
vec3 env(vec3 ray,float mip){
    vec3 d=normalize(ray);
    float incidence=dot(planet(),d);
    float edge=incidence-sqrt(1.-radius*radius);
    float disk=dot(solar(),d);
    float grazing=dot(normalize(vec3(-.52,.66,.33)),d);
    float side=dot(normalize(vec3(-.18,.45,-.99)),d);
    vec3 color=vec3(.029,.048,.069);
    color+=vec3(.09,.178,.266)*smoothstep(-.12,.01,edge);
    color+=vec3(.46,.78,1.)*exp(-sq(edge/.060))*(.57+.39*disk);
    color+=vec3(1.,.914,.793)*(3.7*pow(max(0.,disk),240.)+.61*pow(max(0.,disk),9.));
    color+=vec3(.85,.945,1.)*exp(-sq((grazing-.145)/.076))*.76;
    color+=vec3(.54,.70,.92)*exp(-sq((side+.58)/.042))*.66;
    color+=vec3(.25,.36,.48)*pow(max(0.,-grazing),4.);
    return color;
}
vec3 surround(vec3 ray,vec2 xy){
    return env(ray,3.9);
}
// Circular metal core in a clear sleeve, seen in the same projection as the three hoops.
vec3 metal(vec3 d,vec2 outwards,vec2 xy,float x){
    float a=clamp(x,-.999,.999);
    vec3 tangent=vec3(-outwards.y,outwards.x,0.);
    vec3 face=normalize(tangent*dot(d,tangent)-d);
    vec3 axis=normalize(cross(tangent,face));
    vec3 n=face*sqrt(1.-a*a)+axis*a;
    vec3 r=reflect(d,n);
    vec3 tin=refract(d,n,1./1.47);
    vec3 k=tin-tangent*dot(tin,tangent);
    vec3 exitN=normalize(n-2.*k*dot(n,k)/max(.001,dot(k,k)));
    vec3 tout=refract(tin,-exitN,1.47);
    float edge=clamp(1.+dot(n,d),0.,1.);
    float coat=smoothstep(.26,.52,edge)*(1.-smoothstep(.68,.95,edge));
    vec3 color=mix(surround(r,xy)*vec3(.965,.987,1.02),surround(tout,xy)*vec3(.81,.964,.974),.46*coat);
    vec3 t=.58+.42*cos(6.283*(edge*.67+.16*r.y+vec3(.0,.33,.67)));
    color+=t*.065*coat;
    color+=.30*env(r+vec3(.04,.25,0.),4.3)*exp(-sq((edge-.55)/.082));
    float key=dot(n,normalize(vec3(-.57,.8,.29)));
    color+=vec3(.24,.22,.19)*exp(-sq((key-.89)/.055))*max(0.,r.y);
    return color*.91+vec3(.044,.068,.075)+pearl.rgb*.16*pow(abs(a),6.);
}
void main(){
    vec2 sz=region.zw;
    vec2 p=(qt_TexCoord0-.5)*sz;
    vec2 q=abs(p)-(.5*sz-corner);
    vec2 u=max(q,vec2(0.));
    float sd=corner-length(u)-min(0.,max(q.x,q.y));
    vec2 normal=length(u)>.0001?normalize(u)*sign(p):vec2(0.,sign(p.y));
    vec2 xy=(region.xy+qt_TexCoord0*sz)/camera.xy;
    vec2 uv=(xy-vec2(.736,.413))*vec2(11.75,-7.344);
    vec3 view=normalize(vec3(uv.x,uv.y,-6.6));
    float aa=max(length(vec2(dFdx(sd),dFdy(sd))),.15);
    float w=gauge;
    float cover=smoothstep(-aa*.45,aa*.55,sd);
    float inset=max(0.,sd-w);
    float gl=exp(-sq((inset-1.)/1.8));
    vec3 front=env(reflect(view,normalize(vec3(.07*(qt_TexCoord0.x-.5),.14*(.5-qt_TexCoord0.y),1.))),5.25);
    float top=1.-qt_TexCoord0.y;
    float light=.28+.72*top;
    float alpha=.14+.09*top+.22*gl;
    vec3 c=mix(dark.rgb,front*vec3(.74,.91,1.),light*.74);
    c+=pearl.rgb*.23*pow(top,7.);
    c+=pearl.rgb*(.28*exp(-sq((inset-1.8)/.64))*light+.12*pow(top,4.));
    float lip=1.-smoothstep(w-aa*.52,w+aa*.52,sd);
    if(lip>0.){
        vec3 alloy=vec3(0.);
        for(int i=0;i<12;i++){
            float x=1.-2.*(sd+(float(i)-5.5)*aa/12.)/w;
            vec2 dir=normal*vec2(1.,-1.);
            // A small crown in the long edge turns the reflected sky around the pane.
            vec2 tangent=vec2(-dir.y,dir.x);
            float slope=dot(p*vec2(1.,-1.),tangent)/(sz.x*.5);
            vec3 ray=normalize(view+vec3(tangent*(.18*slope),0.));
            alloy+=metal(ray,dir,xy,x)/12.;
        }
        float facing=.5+.5*dot(normal,vec2(-.6,-.8));
        float glint=pow(max(0.,dot(normal,vec2(.707,-.707))),22.)+pow(max(0.,dot(normal,vec2(-.8,.6))),26.);
        float line=exp(-sq((sd-.60)/.49));
        alloy+=vec3(.84,.94,.99)*(.15*facing*line+.31*glint*line);
        c=mix(c*alpha,alloy,lip);
        alpha=mix(alpha,1.,lip);
    }else c*=alpha;
    fragColor=vec4(c,alpha)*cover*qt_Opacity;
}
