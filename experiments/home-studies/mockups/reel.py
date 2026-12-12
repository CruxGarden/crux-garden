from subprocess import run
frames='opening apps files photos media watch music player games library read lights events gardens mood phone device'.split()
args=['ffmpeg','-v','error','-y','-filter_complex_threads','4']
f=[]
for j,k in enumerate(frames):
    t=4.5 if j==0 else 2.5
    args+=['-loop','1','-framerate','30','-t',str(t),'-i','frames/'+k+'.jpg']
    f.append(f'[{j}:v]fps=30,settb=AVTB,format=yuv444p,setsar=1[p{j}]')
args+=['-t','4.5','-i','evidence/Plasma-Final-Gyro.mp4']
f+= [f"[{len(frames)}:v]fps=30,scale=464:464,format=yuva444p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='255*clip((229-hypot(X-232,Y-232))/45,0,1)',settb=AVTB[orb]","[p0][orb]overlay=698:105:format=yuv444,settb=AVTB[s0]"]
for j in range(1,len(frames)):
    f.append(f'[s{j-1}][p{j}]xfade=transition=fade:duration=0.5:offset={2+2*j}[s{j}]')
args+=['-filter_complex',';'.join(f),'-map',f'[s{len(frames)-1}]','-an','-pix_fmt','yuv420p','-c:v','libx264','-preset','fast','-crf','16','-maxrate','1740k','-bufsize','2450k','-movflags','+faststart','evidence/Plasma-Tour.mp4']
run(args,check=True)
