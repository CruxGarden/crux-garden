import numpy as np
np.random.seed(42)
pi=np.pi
T=np.arange(120)*pi/60
def axes(tilt,az):
 return np.stack([np.sin(tilt)*np.cos(az),np.sin(tilt)*np.sin(az),np.cos(tilt)],-1)
def spin(n,a,t):
 t=t[None,:,None]
 a=a[:,None]
 return n*np.cos(t)+np.cross(a,n)*np.sin(t)+(a*n).sum(axis=-1,keepdims=True)*a*(1-np.cos(t))
def curves(params):
 u,b,g,h=params.T
 a=axes(u,b)
 return np.stack([spin(axes(1.104,pi/2+.935),a,T),spin(axes(1.104,-pi/2-.935),a,-T),spin(np.array([0,0,1]),axes(g,h),T)],axis=2)
def score(pts):
 v=pts[...,:2]+0
 z=pts[...,2]
 # projected distance to the nucleus
 err=np.maximum(0,.339-z[...,:2]).max(axis=(1,2))*3+np.maximum(0,z[...,:2]-.736).max(axis=(1,2))*1.4
 # ellipse descriptor at same inclination and axis has zero distance
 vec=np.stack([v[...,0]**2-v[...,1]**2,2*v[...,0]*v[...,1],2*z],-1)
 diff=np.linalg.norm(vec-np.roll(vec,1,axis=2),axis=-1)
 err+=np.maximum(0,.46-diff).max(axis=(1,2))+np.maximum(0,.92-diff).mean(axis=(1,2))
 # projected area and breadth shouldn't contract abruptly
 spread=np.sqrt(np.maximum(0,1-(v**2).mean(axis=2)))
 err+=np.std(spread,axis=(1,2))*.7
 return err
p=np.random.uniform([.03,0,.39,0],[.235,2*pi,.61,2*pi],(4000,4))
e=score(curves(p))
for i in np.argsort(e)[:4]:
 x=curves(p[[i]])[0]
 print(p[i],e[i], x[:,:,2].min(axis=0),x[:,:,2].max(axis=0))
