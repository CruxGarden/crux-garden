import numpy as np,sys,os,subprocess
for f in sys.argv[1:]:
 p=subprocess.check_output([os.environ['FFMPEG'],'-v','error','-i',f,'-vf','scale=352:220','-fps_mode','passthrough','-f','rawvideo','-pix_fmt','gray','-'])
 a=np.frombuffer(p,np.uint8).reshape(-1,220,352)
 def change(u,v):return np.mean(abs(u.astype('int16')-v),axis=(1,2))
 for label,b in [('main',a[:,33:168,127:309]),('sky',a[:,:133,:112])]:
  d=change(b,np.roll(b,-1,axis=0))
  print(f,label,len(a),'p5 med p95 max',np.round(np.percentile(d,[5,50,95,100]),4),'boundary', np.round(d[[-3,-2,-1,0,1,2]],4),'first vs last',round(float(change(b[:1],b[-1:])[0]),4),'min and max positions',np.argmin(d),np.argmax(d))
