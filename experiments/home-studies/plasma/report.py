from pathlib import Path
import json,statistics as st,math,subprocess,shutil
inputs={}
for name,n in [('batch',14),('single',14),('paced',6)]:
    p=Path(f'build/{name}.jsonl')
    values=[json.loads(s) for s in p.read_text().splitlines()]
    assert len(values)==n and all(d['maxProbeDelta']==0 for d in values)
    for r in values:
        assert r['qt']['info']['passes']==r['electron']['info']['passes']==r['spec']['passes']
        for x in ['width','height']:
            assert r['qt']['info'][x]==r['electron']['info'][x]==r['spec'][x]*2
    inputs[name]=values
    shutil.copy(p,Path('evidence')/p.name)
def stats(mode,scene,key):
    rows=[r for r in inputs[mode] if r['scene']==scene]
    assert len(rows)==2
    out=[]
    for host in ['qt','electron']:
        if key=='p95':
            times=sorted(t for r in rows for t in r[host]['batchMs'])
            v=times[math.ceil(len(times)*.95)-1]
        elif key=='gpu':
            v=st.median(t for r in rows for t in r[host]['gpuDuring'])
        else:
            v=st.mean(r[host][key] for r in rows)
        out.append(v)
    return out
def pair(mode,scene,key):
    return ' / '.join(f'{x:.2f}' for x in stats(mode,scene,key))
def desc(scene):
    d=next(r['spec'] for r in inputs['batch'] if r['scene']==scene)
    return f"| {d['width']*2} × {d['height']*2} | {d['count']}"+(' + frost, tint, blur' if d['frost'] else '')+' | '
table=[]
for scene in ['720p','1080p','cap','540p-16','1080p-16','720p-16-frost','1080p-16-frost']:
    table.append(desc(scene)+' | '.join(pair(m,scene,k) for m,k in [('batch','meanMs'),('batch','cpuMs'),('single','meanMs'),('single','p95')])+' |')
paced=['Both engines submitted 60 updates per second on average in all three scenes. Qt used less process-tree CPU time at this rate. The renderer work was scheduled by a native timer in Qt and a JavaScript timer in Electron. Both flushed after each update and read back one pixel every second. Scheduling, driver and browser overhead are part of the result. This is a synthetic rate test, with no measurement of vsync or presentation deadlines.','', '| Effect resolution | Moving surfaces | CPU ms/frame, Qt / Electron | Qt CPU saving | Median device GPU load, Qt / Electron |','| --- | --- | ---: | ---: | ---: |']
for scene in ['1080p','1080p-16-frost','720p-16-frost']:
    x,y=stats('paced',scene,'cpuMs')
    a,b=stats('paced',scene,'gpu')
    paced.append(desc(scene)+f'{x:.2f} / {y:.2f} | {100*(1-x/y):.0f}% | {a:g}% / {b:g}% |')
paced+=['','The GPU percentages are whole-device readings and varied with background work. In the unrestricted 1080p tests the median was 97–99% for both engines. The evidence does not support a large reduction in GPU requirements. The clearest CPU benefit appeared when pacing submissions, while the unrestricted batched tests used more CPU per frame in Qt.']
s=Path('build/perf.md').read_text().replace('TABLE','\n'.join(table)).replace('PACED','\n'.join(paced)).replace("the installed module's build-tree equivalent","the compiled plugin")
Path('opengl.md').write_text(s)
print(*table,*paced,sep='\n')
