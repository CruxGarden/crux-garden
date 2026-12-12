import numpy as np
from PIL import Image
for f in ['Comparison.png','Comparison-turn.png','Square.png','Square-turn.png']:
 a=np.array(Image.open('evidence/'+f).convert('RGB'),int)
 if f.startswith('Comparison'): b,a=np.split(a,2);a,b=a[50:650],b[50:650]
 else:b=np.array(Image.open('../botanical/evidence/'+f).convert('RGB'),int)
 d=abs(a-b)
 print(f,d.mean(),d.max(),(d.max(2)>60).sum(),(d.max(2)>95).sum(),a[d.max(2)>95][:6])
