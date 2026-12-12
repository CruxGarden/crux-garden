from PIL import Image
import numpy as np
import sys,os
for f in sys.argv[1:]:
 im=Image.open(f)
 assert im.info.get("loop")==0
 dur=0
 for i in range(im.n_frames):
  im.seek(i)
  im.load()
  dur+=im.info['duration']
  if i in (0,1,im.n_frames-2,im.n_frames-1):
   a=np.array(im.convert('RGB'),dtype='float32')
   if i==0:first=a
   elif i==1:one=a
   elif i==im.n_frames-2:pre=a
 assert os.stat(f).st_size<10000000
 print(f,im.size,im.n_frames,'duration',dur,'loop',im.info['loop'],'adjacent frame deltas, then seam',*[round(float(np.abs(x-y).mean()),4) for x,y in [(first,one),(a,pre),(first,a)]],flush=True)
