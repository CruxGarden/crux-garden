from PIL import Image
import numpy as np
def inspect(m,name):
 print(name,m.shape,'range',m.min(),m.max())
 for x in [m[:,::-1],m[::-1],m.T]:
  print('mismatch',np.count_nonzero(x!=m), np.abs(x.astype(float)-m).max(), end='  ')
 print()
for i in [0,4,8]:
 m=np.asarray(Image.open('angle-%s.png'%i).convert('L'))
 inspect(m[176:696,280:800],str(i))
icon=Image.open('evidence/Gyro-Icon.png')
inspect(np.asarray(icon.getchannel("A")),'alpha')
