set -e
cmake --build out --parallel 6 >compile.log 2>&1 || { tail -18 compile.log;exit 1; }
SWATCH_STILLS=1 PALETTES=1 out/gyro --logo-stacked --large-wordmark --speed=1 --stills >test.log 2>&1 || { head -12 test.log; exit 1; }
head -5 test.log
"$FFMPEG" -v error -i study-0.png -vf scale=680:-2 -frames:v 1 -y small.png
"$FFMPEG" -v error -i study-3.png -vf scale=680:-2 -frames:v 1 -y turn.png
