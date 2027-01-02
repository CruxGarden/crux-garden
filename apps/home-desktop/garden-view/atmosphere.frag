#version 440
layout(location=0) in vec2 qt_TexCoord0;
layout(location=0) out vec4 fragColor;
layout(std140,binding=0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec4 weatherLight;
    vec2 orbitAmount;
    float orbitBrightness;
    float monochrome;
};
layout(binding=1) uniform sampler2D panorama;
layout(binding=2) uniform sampler2D softened;
void main() {
    float amount=qt_TexCoord0.x<.5 ? orbitAmount.x : orbitAmount.y;
    vec3 c=texture(panorama,qt_TexCoord0).rgb;
    if (amount>0.)
        c=mix(c,texture(softened,qt_TexCoord0).rgb*orbitBrightness,amount);
    // Palette.surfaces supplies the same premultiplied light as Home and Silver.
    c=c*(1.-weatherLight.a)+weatherLight.rgb*dot(c,vec3(.2126,.7152,.0722));
    c=mix(c,vec3(dot(c,vec3(.2126,.7152,.0722))),.42*monochrome);
    fragColor=vec4(c,1.)*qt_Opacity;
}
