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
vec3 env(vec3 d,float mip){
    float heading=camera.z<.5?.527:camera.z<1.5?.198:.553;
    d=normalize(d);
    // Project the known field of view exactly. Approximate unseen azimuths
    // with a continuous return through the shaded side of the valley.
    float yaw=atan(d.x,-d.z);
    float pitch=atan(d.y,length(d.xz));
    float l=-.85, h=.30;
    float t=yaw<l?yaw+2.*PI:yaw;
    float a=t<h?t:mix(h,l,smoothstep(h,2.*PI+l,t));
    vec2 st=vec2(.79,.594)+vec2(tan(a)*.706,-tan(clamp(pitch,-1.22,1.22))*1.129/max(.55,cos(a)));
    st=clamp(st,vec2(.003),vec2(.997));
    vec3 s=textureLod(panorama,st,max(.0,mip-1.6)).rgb;
    float occlusion=smoothstep(.6,2.35,abs(yaw));
    s=mix(s,s*vec3(.44,.56,.60)+vec3(.06,.078,.084),occlusion*.72);
    s=mix(s,vec3(.78,.90,.93),smoothstep(.14,.86,pitch));
    s+=vec3(.21,.17,.12)*exp(-pow(abs(pitch-.22+.085*sin(yaw*4.))/.067,2.));
    s=mix(s,vec3(.087,.148,.159),smoothstep(.20,1.15,-pitch));
    vec3 c=s;
    c=max(vec3(.005),(c-.40)*1.49+.34);
    return mix(c,vec3(dot(c,vec3(.21,.72,.07))),.26);
}
vec3 surround(vec3 ray,vec2 xy){
    vec3 c=env(ray,3.9);
    if(ray.y<0.){
        float wave=.021*sin(33.*xy.x+2.6*camera.w+xy.y*23.)+.017*sin(63.*xy.x-1.8*camera.w);
        vec3 pool=env(reflect(ray,normalize(vec3(wave,1.,wave*.75))),4.6);
        c=mix(c,vec3(.066,.105,.119)+pool*mix(.57,.13,smoothstep(.08,.85,-ray.y)),smoothstep(0.,.38,-ray.y));
    }
    return c;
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
    vec2 uv=(xy-vec2(.79,.594))*vec2(9.36,-5.85);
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
