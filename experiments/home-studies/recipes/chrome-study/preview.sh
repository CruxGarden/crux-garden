set -e
cmake --build out --parallel 6 >compile.log 2>&1 || { tail -14 compile.log;exit 1; }
for name in "$@";do
 PHOTO=$name SAMPLES=16 SWATCH_STILLS=1 out/gyro --logo-stacked --large-wordmark --speed=1 --stills >"$name.log" 2>&1 || { head -20 "$name.log";exit 1; }
 head -4 "$name.log"
 cp study-0.png "$name.png"; cp study-3.png "$name-turn.png"
 "$FFMPEG" -v error -i study-%d.png -vf "select='not(mod(n,3))',scale=540:-2,tile=2x1" -frames:v 1 -y "$name-strip.png"
done
