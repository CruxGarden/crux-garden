import numpy as np,subprocess,os
# Expected x coordinates for the two visible tracer marks.
path='../../evidence/Gyro-Counter-Guide.mp4'
for t in [2,4,6]:
 data=subprocess.check_output([os.environ['FFMPEG'],'-v','error','-ss',str(t),'-i',path,'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'])
 frame=np.frombuffer(data,np.uint8).reshape(1080,1080,3).astype(float)
 pos=[]
 for cx,cy,radius in [(669,829,74),(927,830,69)]:
  x=round(cx+radius*.92*np.cos(t*np.pi/8)*(1 if cx==669 else -1))
  box=frame[cy-10:cy+10,x-10:x+10]
  R,G,B=box.transpose(2,0,1)
  mark=(R>239)&(G>200)&(B<205) if cx==669 else (R<125)&(G<158)&(B<170)
  dy,dx=np.where(mark)
  assert dx.size>=4
  pos.append(round(float(dx.mean()+x-10-cx),2))
 print(t,pos)
 assert abs(pos[0]/74+pos[1]/69)<.10
