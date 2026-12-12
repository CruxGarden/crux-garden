import json,statistics as stat,math
from pathlib import Path
hosts=['metal','qt','electron']
labels={'1080p':'1080p · 4 surfaces','1080p-16-frost':'1080p · 16 + effects','720p-16-frost':'720p · 16 + effects'}
def load(mode):
 p=Path('build/three-'+mode+'.jsonl')
 if not p.is_file():return []
 return [json.loads(l) for l in p.read_text().splitlines()]
def summarize(mode,rows):
 print(mode,len(rows))
 for scene,label in labels.items():
  runs=[r for r in rows if r['scene']==scene]
  if not runs:continue
  print(label,len(runs),'maxdelta',max(r['maxProbeDelta'] for r in runs))
  for host in hosts:
   agg=[r[host] for r in runs]
   ms=stat.mean(r['meanMs'] for r in agg)
   ct=stat.mean(r['cpuMs'] for r in agg)
   gpu=stat.median(t for r in agg for t in r['gpuDuring'])
   ts=sorted(t for r in agg for t in r['batchMs'])
   p95=ts[math.ceil(len(ts)*.95)-1]/runs[0]['spec']['batch']
   field=stat.mean(r.get('fieldGpuMs',0) for r in agg)
   print(f'{host} {ms:.3f} ms cpu {ct:.3f} GPU {gpu} field {field:.3f} p95 {p95:.3f}  [{min(r["meanMs"] for r in agg):.3f}-{max(r["meanMs"] for r in agg):.3f}]')
if __name__=='__main__':
 for mode in ['batch','paced','single']:summarize(mode,load(mode))
