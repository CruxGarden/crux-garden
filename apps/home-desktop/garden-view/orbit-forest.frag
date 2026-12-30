#version 440
layout(location=0) in vec2 qt_TexCoord0;
layout(location=0) out vec4 fragColor;
layout(std140,binding=0) uniform buf {
    mat4 qt_Matrix;
    float qt_Opacity;
    vec2 stride;
};
layout(binding=1) uniform sampler2D panorama;

// Leave the shared forest texture and its sampler untouched. Approximate
// a Gaussian at half-radius intervals on a small, fixed-width target.
// The weights on each axis sum to 33. Bilinear upscaling softens the result.
float weight(int i) {
    int a=abs(i);
    return a==0 ? 7. : (a==1 ? 6. : (a==2 ? 4. : (a==3 ? 2. : 1.)));
}
void main() {
    vec3 sum=vec3(0.);
    for (int i=-4;i<=4;i++)
        for (int j=-4;j<=4;j++)
            sum+=texture(panorama,qt_TexCoord0+vec2(i,j)*stride*.5).rgb*weight(i)*weight(j);
    fragColor=vec4(sum/(33.*33.),1.)*qt_Opacity;
}
