#version 440
layout(location=0) in vec2 qt_TexCoord0;
layout(location=0) out vec4 fragColor;
layout(std140,binding=0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    float phase;
    float emphasis;
    vec4 tint;
};
float sq(float x){return x*x;}
void main() {
    vec2 xy = (qt_TexCoord0-.5)*7.;
    float r=length(xy), aa=max(.002,fwidth(r)*.64);
    float nz=sqrt(max(0.,1.-r*r));
    vec3 c=tint.rgb;
    vec3 normal=vec3(xy,nz);
    float f=1.-nz;
    float diffuse=clamp(dot(normal,normalize(vec3(-.39,-.56,.81))),0.,1.);
    // Gyro's broad key and rotating silk fold, scaled down for point-sized pearls.
    vec3 body=c*c*(.26+.29*diffuse)+mix(c,vec3(1.),.19)*(.13+.52*nz+.24*diffuse);
    body+=mix(c,vec3(1.),.75)*.32*pow(diffuse,4.);
    body+=c*(.85*f*f+.11*exp(-sq((r-.94)*15.)));
    vec3 local=normal;
    local.xz=mat2(cos(phase),sin(phase),-sin(phase),cos(phase))*normal.xz;
    float fold=.82*local.x+.38*local.z+.42*local.y+.14*sin(4.6*local.y+1.8*local.z);
    vec3 silk=mix(c.brg,c,.46+.25*local.z);
    body=mix(body,silk*.76,.56*exp(-sq((fold-.20)/.38))*smoothstep(0.,.52,nz));
    body+=vec3(.26,.19,.12)*exp(-sq((fold+.10)/.093))*nz;
    body+=mix(c.gbr,vec3(1.),.34)*(.19*f+.055);
    float cover=1.-smoothstep(1.-aa,1.+aa,r);
    float scatter=.26*exp(-sq(r*.76))+.42*exp(-sq((r-1.)*4.));
    // Let the pearl cast a soft pool of light as focus arrives.
    scatter+=emphasis*.2*exp(-sq((r-1.)*.95));
    float iris=emphasis*(1.-smoothstep(.018,.018+aa,abs(r-1.41)));
    float halo=(1.-cover)*clamp(scatter+iris*.91,0.,1.);
    fragColor=vec4(clamp(body,0.,1.)*cover+c*halo,cover+halo)*qt_Opacity;
}
