exec(open('build/paths.py').read().split('p=np.random')[0])
T=np.arange(1920)*pi/960
v=curves(np.array([[.12326,2.25712,.4544,1.09552]]))[0]
for radii,offset in [([.925,.925,1.042],[.069,-.069,0]),([.836,.939,1.042],[0,0,0])]:
 for i,j in [(0,1),(0,2),(1,2)]:
  n=v[:,i];m=v[:,j]
  a=np.cross(n,[1.,0.,0.]);a/=np.linalg.norm(a,axis=1)[:,None]
  b=np.cross(n,a)
  theta=2*pi*np.arange(720)/720
  pts=radii[i]*(np.cos(theta)[None,:,None]*a[:,None,:]+np.sin(theta)[None,:,None]*b[:,None,:])
  pts[:,:,2]+=offset[i]-offset[j]
  h=np.sum(pts*m[:,None,:],axis=-1)
  d=(np.sqrt((np.sqrt(np.sum(pts*pts,axis=-1)-h*h)-radii[j])**2+h*h)).min(axis=1)
  print(i,j,'min',d.min(),'time',d.argmin()/60,'overlapping frames',np.sum(d<.08),'of',len(T),'at t=0',d[0])
