import subprocess,os
raw=subprocess.check_output([os.environ['FFMPEG'],'-v','error','-i','evidence/Sky-Garden.mp4','-vf','crop=1920:410:0:790,scale=128:28','-pix_fmt','gray','-f','rawvideo','-'])
n=128*28
fs=[raw[i:i+n] for i in range(0,len(raw),n)]
def d(a,b): return round(sum(abs(x-y) for x,y in zip(fs[a],fs[b]))/n,3)
print(len(fs),[(i,d(0,i),d(i-1,i))for i in range(0,960,60)])
print(sorted([(d(0,i),i)for i in range(35,960)])[:9])
