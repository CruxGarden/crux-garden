import subprocess as sp, numpy as np
a=np.frombuffer(sp.check_output(['build/ff','-v','error','-xerror','-i','evidence/states.mp4','-vn','-f','f32le','-']),dtype='<f4')
print('seconds',len(a)/48000,'peak dB',20*np.log10(abs(a).max()))
assert abs(len(a)/48000-32)<.03 and abs(a).max()<.99
for t in (0,3,7,11,15,19,24,28):
 def rms(start):
  s=a[start:start+24000]
  return 10*np.log10((s*s).mean())
 attack=rms(t*48000); tail=rms((t+2)*48000)
 print(t, 'attack dB',round(attack,1),'bed dB',round(tail,1),'difference',round(attack-tail,1))
 assert attack>tail+2
