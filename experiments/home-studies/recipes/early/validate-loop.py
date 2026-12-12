import numpy as np,sys,subprocess as sp,os
from PIL import Image
from pathlib import Path
for filename in sys.argv[1:]:
 f = Path(filename)
 print(f, f.stat().st_size, flush=True)
 if f.suffix == '.mp4':
  def generate():
   with sp.Popen([os.environ['FFMPEG'],'-v','error','-xerror','-i',str(f),'-vf','scale=384:384:flags=area','-pix_fmt','rgb24','-f','rawvideo','-'],stdout=sp.PIPE) as child:
    while b:=child.stdout.read(384*384*3):
     assert len(b)==384*384*3
     yield np.frombuffer(b,np.uint8).astype(np.int16)
    assert child.wait()==0
  frames=generate()
 else:
  im=Image.open(filename)
  assert im.info.get("loop")==0
  print(im.format, im.size, 'repeats forever', flush=True)
  times=[]
  def generate():
   for frame in range(im.n_frames):
    im.seek(frame)
    im.load()
    times.append(im.info.get('duration',0))
    yield np.asarray(im.convert('RGB'),dtype=np.int16)
  frames=generate()
 change=[]
 prev=first=next(frames)
 for curr in frames:
  change.append(np.abs(curr-prev).mean())
  prev=curr
 seam=np.abs(first-prev).mean()
 edges=np.array(change[:10]+change[-10:])
 print('frames',len(change)+1, 'boundary MAE', round(seam,3),'nearby steps',np.round([edges.min(),edges.mean(),edges.max()],3), 'cycle mean',round(np.mean(change),3),flush=True)
 if f.suffix!='.mp4':
  print('total milliseconds',sum(times),'first last ms',times[:5],times[-5:],flush=True)
