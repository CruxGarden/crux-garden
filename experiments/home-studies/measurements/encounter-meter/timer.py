import csv,sys,statistics as st
for path in sys.argv[1:]:
    raw=list(csv.reader(open(path)))[1:]
    rows=[list(map(float,x)) for x in raw if len(x)==7 and x[-1]]
    print(path)
    for name,ph in [('Home',[0]),('Move',[1,3]),('Talk',[2]),('All',[0,1,2,3])]:
        d=[b[2]/1e6 for a,b in zip(rows,rows[16:]) if a[0]>1 and a[3] in ph]
        if not d:continue
        print(name,len(d),'mean %.3f median %.3f p95 %.3f max %.3f zero %d'%(st.mean(d),st.median(d),sorted(d)[int(.95*len(d))],max(d),d.count(0)))
