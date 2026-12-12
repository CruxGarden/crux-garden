from PIL import Image,ImageDraw,ImageFont
from pathlib import Path
import json,statistics
data=[json.loads(s) for s in Path('build/batch.jsonl').read_text().splitlines()]
def mean(name,host):
 return statistics.mean(r[host]['meanMs'] for r in data if r['scene']==name)
img=Image.new('RGB',(1056,1336),'#101d25')
d=ImageDraw.Draw(img)
teal='#65ded1'
lilac='#b6abff'
ink='#f4f4ef'
soft='#b4c8ce'
def label(x,y,t,size=32,color=ink,bold=False,anchor='lt'):
 f=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial'+(' Bold' if bold else '')+'.ttf',size)
 d.text((x,y),t,fill=color,font=f,anchor=anchor)
label(62,53,'PLASMA UI    /    M3 PRO    /    18 GPU CORES',29,teal,True)
label(59,115,'Time to render a frame',67,ink,True)
label(62,207,'Mean milliseconds under load. Shorter bars are faster.',36,soft)
for x,c,v in [(64,teal,'Qt OpenGL'),(466,lilac,'Electron WebGL2')]:
 d.rounded_rectangle((x,290,x+44,315),8,c)
 label(x+65,286,v,36,ink,True)
for i,(scene,title) in enumerate([('1080p','1080p    /    4 surfaces'),('1080p-16','1080p    /    16 surfaces'),('1080p-16-frost','1080p    /    16 with frost, tint and blur'),('720p-16-frost','720p    /    16 with frost, tint and blur')]):
 y=381+i*199
 label(62,y,title,38,ink,True)
 for j,(host,c) in enumerate([('qt',teal),('electron',lilac)]):
  v=mean(scene,host)
  cy=y+64+52*j
  d.rounded_rectangle((64,cy,64+round(v*159),cy+31),7,c)
  label(988,cy+16,f'{v:.2f} ms',35,c,True,'rm')
d.line((62,1174,991,1174),'#51656d',2)
label(62,1214,'Two 512-frame runs per engine and scene.',32,soft)
label(62,1265,'16 frames per batch. Display presentation excluded.',32,soft)
img.save('evidence/stress.png')
