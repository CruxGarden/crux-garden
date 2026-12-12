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
// Thin stellar filament wrapped around the unseen hemisphere, plus a
// silver-blue counterlight. Use the same probe for the glass and the hoops.
vec3 env(vec3 ray,float mip){
    vec3 d=normalize(ray);
    vec2 st=vec2(.772,.466)+vec2(.784,-1.254)*d.xy/max(.08,-d.z);
    vec2 hemisphere=.5+vec2(.52,-.46)*vec2(.78*d.x+.626*d.z,d.y);
    float plane=dot(normalize(vec3(-.59,.93,-.18)),d);
    vec3 cloud=textureLod(panorama,clamp(hemisphere,.005,.995),max(.0,mip-1.45)).rgb;
    vec3 window=textureLod(panorama,clamp(st,.005,.995),max(.0,mip-1.45)).rgb;
    float inside=smoothstep(.0,.12,min(min(st.x,st.y),min(1.-st.x,1.-st.y)))*smoothstep(.13,.65,-d.z);
    cloud=mix(cloud,window,inside);
    vec3 color=vec3(.042,.071,.097)+cloud*vec3(1.29,1.43,1.5);
    color+=vec3(.42,.64,.73)*exp(-sq((plane-.38)/.138));
    color+=vec3(1.,.72,.43)*.86*exp(-sq((plane+.64)/.043));
    color+=vec3(.11,.19,.21)*pow(abs(d.y),4.);
    float key=max(0.,dot(d,normalize(vec3(-.7,.56,.34))));
    float ice=max(0.,dot(d,normalize(vec3(.52,-.15,-.48))));
    color+=vec3(1.,.69,.40)*(1.25*pow(key,14.)+4.1*pow(key,430.));
    color+=vec3(.52,.89,1.)*(.8*pow(ice,22.)+4.*pow(ice,440.));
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
    vec2 uv=(xy-vec2(.773,.468))*vec2(8.55,-5.34375);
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
