import csv,statistics as st,sys
for f in sys.argv[1:]:
 rows=[list(map(float,r)) for r in list(csv.reader(open(f)))[1:] if len(r)==7 and r[-1]]
 pairs=list(zip(rows,rows[1:],rows[17:]))
 print(f)
 for same in [True,False]:
  data=[b[2]/1e6 for pre,a,b in pairs if a[0]>=1 and (pre[4]==a[4])==same]
  print('repeat' if same else 'new',len(data),data.count(0),st.mean(data))
 print('time, scene, gpu')
 for a,b in list(zip(rows[100:110],rows[116:126])):print(a[0],a[4],b[2]/1e6)
