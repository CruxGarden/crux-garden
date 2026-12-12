import numpy as np,sys,os,subprocess
for f in sys.argv[1:]:
 w=456
 x,y=(1288,332) if 'Sky-' in f else (1164,294)
 if 'Silver' in f:w=536
 if 'Plasma-' in f:w,x,y=448,944,214
 if 'Chrome' in f:w,x,y=660,210,100
 p=subprocess.check_output([os.environ['FFMPEG'],'-v','error','-i',f,'-vf',f'crop={w}:{w}:{x}:{y},scale=240:240','-fps_mode','passthrough','-f','rawvideo','-pix_fmt','gray','-'])
 a=np.frombuffer(p,np.uint8).reshape(-1,240,240).astype('int16')
 print(f,a.shape)
 d=np.abs(a[1:]-a[:-1])
 change=d.mean(axis=(1,2))
 print("differences",np.percentile(change,[0,1,5,50,95,100]),"tiny",np.where(change<.25)[0][:35],"count",sum(change<.25))
 print('mean per half second',np.round([np.mean(r) for r in np.array_split(change,len(a)//15)],2))
 print('change over 6 frames',np.round([np.mean(r) for r in np.array_split(np.abs(a[6:]-a[:-6]).mean((1,2)),len(a)//15)],1))
 print('20 slowest',[(round(i/30,2),round(float(change[i]),2))for i in np.argsort(change)[:20]])
