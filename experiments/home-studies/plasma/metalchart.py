from metalreport import *
from PIL import Image,ImageDraw,ImageFont
bg='#0b1923';white='#f5f6f2';muted='#afc6ce';line='#2c404a'
colors=['#73e1ca','#ffb787','#bdaeff']
img=Image.new('RGB',(1080,1740),bg)
d=ImageDraw.Draw(img)
def label(x,y,s,size=31,color=white,bold=False,anchor='lt'):
    f=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial'+(' Bold' if bold else '')+'.ttf',size)
    d.text((x,y),s,font=f,anchor=anchor,fill=color)
def measure(mode,key,scene):
    rows=[r for r in load(mode) if r['scene']==scene]
    assert len(rows)==3 and max(r['maxProbeDelta'] for r in rows)==0
    return [stat.mean(r[host][key] for r in rows) for host in hosts]
def group(y,mode,key,scene,heading):
    label(59,y,heading,38,white,True)
    for j,v in enumerate(measure(mode,key,scene)):
        y0=y+58+45*j
        d.rounded_rectangle((60,y0,60+int(v*165),y0+26),7,colors[j])
        label(1014,y0+14,f'{v:.2f} ms',32,colors[j],True,'rm')
label(60,53,'PLASMA UI     /     APPLE M3 PRO     /     3 TRIALS',29,muted,True)
label(57,117,'Three ways to draw Plasma',64,white,True)
for c,x,s in zip(colors,[60,373,701],['Qt Metal','Qt OpenGL','Electron']):
    d.ellipse((x,230,x+26,256),fill=c)
    label(x+42,224,s,37,c,True)
d.line((60,300,1020,300),line,2)
label(58,348,'Render time per frame',49,white,True)
label(60,418,'16 frames per batch. Shorter bars are faster.',36,muted)
group(505,'batch','meanMs','1080p','1080p     /     4 moving surfaces')
group(715,'batch','meanMs','1080p-16-frost','1080p     /     16 with frost, tint and blur')
group(925,'batch','meanMs','720p-16-frost','720p       /     16 with frost, tint and blur')
d.line((60,1137,1020,1137),line,2)
label(58,1183,'CPU time per update',49,white,True)
label(60,1252,'At 60 updates per second, across host processes.',36,muted)
group(1330,'paced','cpuMs','1080p-16-frost','1080p     /     16 with frost, tint and blur')
d.line((60,1542,1020,1542),line,2)
label(60,1591,'Offscreen tests with the same shader equations.',34,muted)
label(60,1648,'Results exclude display presentation and app content.',34,muted)
img.save('evidence/metal.png')
