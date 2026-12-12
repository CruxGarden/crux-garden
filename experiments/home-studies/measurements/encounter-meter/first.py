import sys,csv,statistics as s,bisect
def quant(a,p):return sorted(a)[round(p*(len(a)-1))]
def parse(f):
    rows=[list(map(float,r)) for r in list(csv.reader(open(f+'.csv')))[1:] if len(r)==7 and r[-1] and float(r[0])<24]
    times=[r[0] for r in rows]
    gpu=[(float(x),int(y)) for a,x,y in [line.split() for line in open(f+'.gpu') if line.startswith('gpu ')]]
    seen=[];new=[]
    for r in rows:
        if not seen or seen[-1][4]!=r[4]:seen.append(r)
    print(f,'nr      s  swap/s unique   CPU%   GPU%  p50   p95   p99   max   ≥25ms  ≥33ms  avwait')
    for name,ph in [('Home',[0]),('Enter',[1]),('Talk',[2]),('Exit',[3]),('Both',[1,3]),('All',[0,1,2,3])]:
        def use(r):return r[3] in ph and r[0]>1
        pairs=[(a,b) for a,b in zip(rows,rows[1:]) if use(b)]
        if not pairs:continue
        wall=sum(b[0]-a[0] for a,b in pairs)
        cpu=sum(b[1]-a[1] for a,b in pairs)
        g=[v for t,v in gpu if 1<t<=times[-1] and use(rows[max(0,bisect.bisect(times,t-.1)-1)])]
        dt=[(b[0]-a[0])*1e3 for a,b in zip(seen,seen[1:]) if use(b)]
        if not dt or not g:continue
        print('%-5s %4d %4.1f %6.1f %6.1f %6.1f %6.1f %5.1f %5.1f %5.1f %5.1f %5.1f%% %5.1f%% %5.2f'%(name,len(dt),wall,len(pairs)/wall,1000/s.mean(dt),cpu/wall*100,s.mean(g),quant(dt,.5),quant(dt,.95),quant(dt,.99),max(dt),100*sum(t>=25 for t in dt)/len(dt),100*sum(t>=33.33333 for t in dt)/len(dt),1000*s.mean(b[6] for a,b in pairs)))
for f in sys.argv[1:]:parse(f.split('.')[0])
