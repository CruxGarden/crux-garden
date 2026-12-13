# FXC cannot assign to a dynamically indexed vector component in the generated
# HLSL. Use the same three ring masks with constant components for D3D11.
function(prepare_direct3d_orb filename)
  file(READ "${filename}" shader)
  string(REPLACE "d[id]=4.;" [=[
        if(id==0)d.x=4.;
        if(id==1)d.y=4.;
        if(id==2)d.z=4.;]=] shader "${shader}")
  string(REPLACE "if(solo>=0)for(int i=0;i<3;++i)if(i!=solo)radii[i]=4.;" [=[if(solo>=0){
            if(solo!=0)radii.x=4.;
            if(solo!=1)radii.y=4.;
            if(solo!=2)radii.z=4.;
        }]=] shader "${shader}")
  # The panorama is a single-level ShaderEffectSource. Its reflection is
  # sampled inside a ray march where FXC cannot infer texture derivatives.
  string(REPLACE "texture(panorama,lookup)" "textureLod(panorama,lookup,0.)" shader "${shader}")
  file(WRITE "${filename}" "${shader}")
endfunction()
