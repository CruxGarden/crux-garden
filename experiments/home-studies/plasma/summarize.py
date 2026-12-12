import statistics as st,json,math
from pathlib import Path
for mode in ['batch','single','paced']:
 p=Path('build/'+mode+'.jsonl')
 if not p.exists(): continue
 rows=[json.loads(s) for s in p.read_text().splitlines()]
 print(mode,len(rows),'pairs',max((r['maxProbeDelta'] for r in rows),default=None))
 for name in dict.fromkeys(r['scene'] for r in rows):
  pair=[r for r in rows if r['scene']==name]
  a=[]
  for host in ['qt','electron']:
   d=[r[host] for r in pair]
   vals=sorted(t/pair[0]['spec']['batch'] for s in d for t in s['batchMs'])
   cpu=st.mean(x['cpuMs'] for x in d)
   pre=[i for x in d for i in x['gpuBefore']]
   gpu=[i for x in d for i in x['gpuDuring']]
   a.append([st.mean(vals),vals[math.ceil(.95*len(vals))-1],cpu,st.median(pre),st.median(gpu),st.mean(gpu),sum(t>8.333 for t in vals),sum(t>16.667 for t in vals)])
  print('|',name,'|',' | '.join('%.2f / %.2f'%(x,y) for x,y in zip(*a)),'| %.1f%%'%((a[0][0]/a[1][0]-1)*100))
