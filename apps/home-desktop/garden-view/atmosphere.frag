#version 440
layout(location=0) in vec2 qt_TexCoord0;
layout(location=0) out vec4 fragColor;
layout(std140,binding=0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec4 weatherLight;
};
layout(binding=1) uniform sampler2D panorama;
void main() {
    vec3 c=texture(panorama,qt_TexCoord0).rgb;
    // Palette.surfaces supplies the same premultiplied light as Home and Silver.
    c=c*(1.-weatherLight.a)+weatherLight.rgb*dot(c,vec3(.2126,.7152,.0722));
    fragColor=vec4(c,1.)*qt_Opacity;
}
