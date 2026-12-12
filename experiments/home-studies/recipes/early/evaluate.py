exec(open('build/paths.py').read().split('p=np.random')[0])
T=np.arange(1920)*pi/960
v=curves(np.array([[0.,0.,pi/2,pi/2],[.12326,2.25712,.4544,1.09552]]))
for label,x in zip(['straight','canted'],v):
 print(label)
 ls=[]
 for i in range(3):
  j=(i+1)%3
  # Sample silhouette via radial support of an orthographic projection.
  dirs=np.stack([np.cos(T[::16]),np.sin(T[::16])])
  a=np.array([.925,.925,1.042])
  r=a[i]*np.sqrt(1.-(x[:,i,:2]@dirs)**2)
  q=a[j]*np.sqrt(1.-(x[:,j,:2]@dirs)**2)
  diff=np.abs(q-r)
  print('pair',i,j,'minimum rms separation', np.sqrt((diff**2).mean(axis=-1)).min().round(3),'fraction < wire width rms', ((diff**2).mean(axis=-1)<.08**2).mean().round(3))
  ls.append(np.sqrt((diff**2).mean(axis=-1)))
 print('min outer opening and frames blocking nucleus',abs(x[:,2,2]).min(),sum(1.042*abs(x[:,2,2])-.04<.21))
