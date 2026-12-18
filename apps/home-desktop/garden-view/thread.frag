#version 440
layout(location=0) in vec2 qt_TexCoord0;
layout(location=0) out vec4 fragColor;
layout(std140,binding=0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    float linked;
    float span;
    vec4 tint;
};
void main() {
    float d=abs(qt_TexCoord0.y-.5)*span;
    float aa=max(.1,fwidth(qt_TexCoord0.y)*span*.5);
    float width=.54+.23*linked;
    float cover=1.-smoothstep(width-aa,width+aa,d);
    fragColor=tint*(cover*qt_Opacity);
}
