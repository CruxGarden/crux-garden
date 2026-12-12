set -e
export PHOTO=mark
for i in "$@";do
  echo "$i"
  SAMPLES=${i##*-} bench/gyro --measure > "$i.csv" 2>"$i.log"
  grep 'stage' "$i.log"
done
