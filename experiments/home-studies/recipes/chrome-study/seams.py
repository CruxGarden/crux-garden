import glob,numpy as np,os,subprocess
for f in glob.glob('../../evidence/Plasma-Final-*.mp4')+glob.glob('../../evidence/Gyro-Chrome-*.mp4'):
 n=1920 if 'Final' in f else 960
 seq=subprocess.check_output([os.environ['FFMPEG'],'-v','error','-xerror','-i',f,'-vf',f"select='lt(n,2)+gte(n,{n-2})',scale=360:360",'-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','-'])
 a,b,c,d=np.frombuffer(seq,np.uint8).reshape(4,360,360,3).astype(float)
 print(f,'adjacent, seam, adjacent',*[round(abs(x-y).mean(),3) for x,y in [(a,b),(d,a),(c,d)]],flush=True)
