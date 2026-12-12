import numpy as np
a=np.linspace(0,np.pi*2,4096,endpoint=False)
s,c=np.sin(a),np.cos(a)
def axis(i,t):
 x,y=[(2**-.5,2**-.5),(-2**-.5,2**-.5),(0.,1.)][i]
 tilt=[-1.104-t,-1.104+t,-t][i]
 return np.array([x,y,0.]),np.array([y*np.sin(tilt),-x*np.sin(tilt),np.cos(tilt)])
def check(amount,span):
 worst=(1.,)
 for t in np.arange(1920)*np.pi*2/1920:
  u=min(1.,abs(np.sin(t))/span)
  w=1-u*u*(3-2*u)
  r=[.85+.048*w,.946-.048*w,1.042]
  depth=1-amount*w
  pole,n=axis(0,t)
  v=(pole[:,None]*c+np.cross(pole,n)[:,None]*s)*r[0]
  v[2]*=depth
  p=np.sum(v*v,axis=0)
  h=axis(1,t)[1]@v
  d=np.min(np.sqrt(h*h+(np.sqrt(np.maximum(0,p-h*h))-r[1])**2))
  worst=min(worst,(d,t))
 return worst
d,t=check(.23,.64)
print('min centerline, conservative tube gap', d, d-.074)
assert d>.074
