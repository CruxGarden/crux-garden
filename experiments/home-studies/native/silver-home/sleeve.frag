#version 440
layout(location=0) in vec2 qt_TexCoord0;
layout(location=0) out vec4 fragColor;
layout(std140,binding=0) uniform buf {mat4 qt_Matrix;float qt_Opacity;};
layout(binding=1) uniform sampler2D source;
void main(){
    vec2 q=abs(qt_TexCoord0-.5)-vec2(.33);
    float sd=.17-length(max(q,vec2(0.)))-min(0.,max(q.x,q.y));
    float aa=fwidth(sd);
    fragColor=texture(source,qt_TexCoord0)*qt_Opacity*smoothstep(0.,aa,sd);
}
