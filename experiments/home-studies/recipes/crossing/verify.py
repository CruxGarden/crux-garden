from pathlib import Path
import subprocess,os,numpy as np
for name,fps,region,limit in [('Gyro-Chrome-Lake',30,(674,674,202,90),32),('Gyro-Chrome-Forest',30,(674,674,202,90),32),('Plasma-Final-Gyro',60,(800,800,140,140),32),('Plasma-Final-Square',60,(540,540,270,162),32),('Silver-Home',30,(494,494,1148,280),8.8),('Sky-Garden-Home',30,(454,454,1288,332),16)]:
 f='../../evidence/'+name+'.mp4'
 p=subprocess.check_output([os.environ['FFMPEG'],'-v','error','-i',f,'-t',str(limit),'-vf','crop='+':'.join(map(str,region))+',scale=160:160','-fps_mode','passthrough','-f','rawvideo','-pix_fmt','gray','-'])
 v=np.frombuffer(p,'uint8').reshape(-1,160,160).astype('int16')
 change=np.abs(v[1:]-v[:-1]).mean((1,2))
 frame=round(fps*.2)
 avg=np.convolve(change,np.ones(frame)/frame,'valid')
 mins=sorted(range(len(avg)),key=lambda i:avg[i])
 selected=[]
 for i in mins:
  if i<frame or i>len(avg)-frame or any(abs(i-j)<fps*1.75 for j in selected):continue
  selected.append(i)
  if len(selected)==4:break
 print(name, len(v),'smallest single change',round(float(change.min()),3),'max indexes of near holds',np.flatnonzero(change<.18)[:8], 'slowest 200ms windows',[(round((i+frame*.5)/fps,2),round(float(avg[i]/np.median(avg)),2))for i in selected])
