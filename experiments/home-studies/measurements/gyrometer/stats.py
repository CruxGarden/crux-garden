import glob,csv,statistics as stat
def p(x,k):return sorted(x)[round(k*(len(x)-1))]
for file in sorted(glob.glob('*.csv')):
 rows=[list(map(float,r)) for r in csv.reader(open(file)) if len(r)==5]
 if not rows: continue
 data=[r for r in rows if 2000<=r[0]-rows[0][0]<10500 and r[2]>0]
 if len(data)<4:continue
 gpu=[r[2] for r in data]
 times=[b[0]-a[0] for a,b in zip(data,data[1:])]
 cpu=[b[1]-a[1] for a,b in zip(data,data[1:])]
 print(file,len(data),set(r[3] for r in data),'s %.1f fps %.1f cpu%% %.1f avgcpu %.3f gpums %.3f gpu95 %.3f gpu99 %.3f gpuDuty%% %.2f frame95 %.2f frame99 %.2f >18ms %d' % (sum(times)/1e3,1000/stat.mean(times),100*sum(cpu)/sum(times),stat.mean(cpu),stat.mean(gpu),p(gpu,.95),p(gpu,.99),100*stat.mean(gpu)/stat.mean(times),p(times,.95),p(times,.99),sum(t>18 for t in times)))
