set -e
cmake --build out --parallel 6 >compile.log 2>&1 || { tail -18 compile.log;exit 1; }
for view in Comparison Square; do
 unset PALETTES
 if [ "$view" = Comparison ];then export PALETTES=1;fi
 SWATCH_STILLS=1 out/gyro --logo-stacked --large-wordmark --speed=1 --stills >"$view-test.log" 2>&1 || { head -12 "$view-test.log";exit 1; }
 head -4 "$view-test.log"
 cp study-0.png "evidence/$view.png"
 cp study-3.png "evidence/$view-turn.png"
 "$FFMPEG" -v error -i study-0.png -vf scale=606:-2 -frames:v 1 -y "$view.png"
 "$FFMPEG" -v error -i study-3.png -vf scale=606:-2 -frames:v 1 -y "$view-turn.png"
done
