from pathlib import Path
import subprocess,os
f='../../evidence/Sky-Garden-Loop.mp4'
stream=subprocess.check_output([os.environ['FFMPEG'],'-v','error','-i',f,'-vf',"select=lt(n\\,4)+gt(n\\,955),crop=1584:340:0:650,scale=528:114","-fps_mode","passthrough","-f","rawvideo","-pix_fmt","gray","-"])
size=528*114
assert len(stream)==8*size
frame=[stream[n:n+size] for n in range(0,len(stream),size)]
def diff(i,j):
 return round(sum(abs(a-b) for a,b in zip(frame[i],frame[j]))/size,3)
print("differences around wrap", [diff(i,i+1) for i in [4,5,6]],diff(7,0),[diff(i,i+1) for i in [0,1,2]])
