set -e
cd pace
for i in {1..140};do
  if grep -q 'stage 2' widepaced-4.log 2>/dev/null;then break;fi
  sleep 1
done
grep -q 'stage 2' widepaced-4.log
sleep 1
QUERY=1 zsh bench.sh standard-4
WIDE=1 QUERY=1 zsh bench.sh standardwide-4
for i in {1..30}; do ioreg -r -c IOAccelerator -l |grep 'PerformanceStatistics' |grep -Eo 'Device Utilization %"=[0-9]+'|cut -d= -f2; sleep 0.2;done > idle.txt
