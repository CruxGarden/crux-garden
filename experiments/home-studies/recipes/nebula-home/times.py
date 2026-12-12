import os,numpy as np,subprocess
for name in ['Home','Gyro','Stars']:
 v=np.frombuffer(subprocess.check_output([os.environ['FFMPEG'],'-v','error','-i','evidence/'+name+'.mp4','-vf','scale=352:220','-fps_mode','passthrough','-pix_fmt','gray','-f','rawvideo','-']),dtype='uint8').reshape(-1,220,352).astype('int16')
 for label,b in [('main',v[:,40:174,221:320]),('sky',v[:,:,:195])]:
  print(label,name)
  for j in [0,60,120,480,960]:
   d=abs(b-b[j]).mean((1,2));d[max(0,j-240):j+240]=999;print(j,int(d.argmin()),round(float(min(d)),3),end='   ')
  print()
