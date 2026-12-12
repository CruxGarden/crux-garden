import json
from pathlib import Path
from reportlab import rl_config
rl_config.useA85=0
from reportlab.pdfgen import canvas
from pypdf import PdfReader
s=json.loads(Path('meta.json').read_text())
out='evidence/Plasma-Home.pdf'
c=canvas.Canvas(out,pagesize=(1280,800),pageCompression=1)
c.setTitle('Plasma   /   Crux Garden Home   /   MVP concepts')
c.setAuthor('Crux Garden')
prev=None
for p in s:
    key=p['id']
    c.bookmarkPage(key)
    if prev!=p['chapter']:
        prev=p['chapter']
        c.addOutlineEntry(prev,key,0,closed=True)
    if key!='contents':c.addOutlineEntry(p['name'],key,1)
    c.drawImage('frames/'+key+'.jpg',0,0,1280,800)
    for target,x,y,w,h in reversed(p['links']):
        if key!='contents' and target=='home' and x>1100 and y<70:target='contents'
        if target==key:continue
        extra=max(0,(42-min(w,h))/2)
        rect=(x-extra,800-y-h-extra,x+w+extra,800-y+extra)
        assert min(rect)>=0 and rect[2]<=1280 and rect[3]<=800,(key,target,rect)
        c.linkAbsolute(target,target,rect,thickness=0)
    c.showPage()
c.save()
r=PdfReader(out)
refs={p.indirect_reference.idnum:j for j,p in enumerate(r.pages)}
assert len(refs)==len(s)
links=0
for p in r.pages:
    for a in p.get('/Annots',[]):
        assert a.get_object()['/Dest'][0].idnum in refs
        links+=1
print(len(refs),'pages',links,'verified links',Path(out).stat().st_size)
