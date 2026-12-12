from metalreport import *
import subprocess,shutil
doc=Path("build/metal-doc.md").read_text()
for mode,expected in [('batch',9),('paced',6),('single',6),('memory',3)]:
    rows=load(mode)
    if len(rows)!=expected:print(mode,'pending');continue
    lines=[]
    assert all(r['maxProbeDelta']==0 for r in rows)
    for scene,label in labels.items():
        runs=[r for r in rows if r['scene']==scene]
        if not runs:continue
        assert len(runs)==3
        assert sorted(r['trial'] for r in runs)==[0,1,2]
        for row in runs:
            assert row['metal']['fieldGpuMs']>0
            for h in hosts:
                assert row[h]['info']['passes']==row['spec']['passes']
                for k in ('width','height'):assert row[h]['info'][k]==row['spec'][k]*2
        def values(key):
            return [stat.mean(r[h][key] for r in runs) for h in hosts]
        def medians(key):
            return [stat.median(t for r in runs for t in r[h][key]) for h in hosts]
        def triplet(numbers):
            return ' / '.join(f'{x:.2f}' for x in numbers)
        if mode=='batch':
            cells=[triplet(values('meanMs')),triplet(values('cpuMs')),f'{stat.mean(r["metal"]["fieldGpuMs"] for r in runs):.2f}']
        elif mode=='paced':
            cells=[triplet(values('cpuMs')),' / '.join(f'{x:g}%' for x in medians('gpuDuring'))]
        elif mode=='memory':
            rss=medians('processTreeRssMiB')
            print('RSS',rss, 'reduction',1-rss[0]/rss[2])
            doc=doc.replace('MEMTABLE', ' / '.join(f'{x:.0f}' for x in rss))
            print('Additional checks CPU', values('cpuMs'))
            continue
        else:
            p95=[]
            for h in hosts:
                t=sorted(t for r in runs for t in r[h]['batchMs'])
                p95.append(t[math.ceil(len(t)*.95)-1])
            cells=[triplet(values('meanMs')),triplet(p95)]
        lines.append('| '+label+' | '+' | '.join(cells)+' |')
    doc=doc.replace(mode.upper()+'\n','\n'.join(lines)+'\n')
    shutil.copy('build/three-'+mode+'.jsonl','evidence')
doc=doc.replace('CPUSAVING','43–58%').replace('CORETIME','1.67').replace('COREPERCENT','10%')
Path('metal.md').write_text(doc)
