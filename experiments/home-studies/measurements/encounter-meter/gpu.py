import csv,statistics as st,sys
for f in sys.argv[1:]:
 rows=[list(map(float,r)) for r in list(csv.reader(open(f)))[1:] if len(r)==7 and r[-1]]
 pairs=[(pre,a,b) for pre,a,b in zip(rows,rows[1:],rows[17:]) if 1<a[0]<24]
 print(f,' mismatch',sum((pre[4]==a[4])!=(b[2]==0) for pre,a,b in pairs), 'of',len(pairs))
 for name,ph in [('Home',[0]),('Enter',[1]),('Exit',[3]),('Move',[1,3]),('Talk',[2]),('All',[0,1,2,3])]:
  data=[b[2]/1e6 for pre,a,b in pairs if a[3] in ph and pre[4]!=a[4]]
  if not data: continue
  print('%-6s %4d mean %5.2f median %5.2f p95 %5.2f p99 %5.2f max %5.2f >16.67 %5.2f%%'%(name,len(data),st.mean(data),st.median(data),sorted(data)[int(.95*len(data))],sorted(data)[int(.99*len(data))],max(data),100*sum(d>16.667 for d in data)/len(data)))
