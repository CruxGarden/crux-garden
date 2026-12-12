set -e
cmake --build out --parallel 6 >compile.log 2>&1 || { tail -18 compile.log;exit 1; }
CHECK_ANGLES=1 out/gyro --logo-stacked --large-wordmark --speed=1 --stills >test.log 2>&1
head -3 test.log
cp angle-0.png evidence/Square.png
cp angle-4.png evidence/Half.png
"$FFMPEG" -v error -i angle-%d.png -vf "scale=325:-2,tile=3x3" -frames:v 1 -y sheet.png
SILHOUETTE=1 CHECK_ANGLES=1 out/gyro --logo-stacked --large-wordmark --speed=1 --stills >mask.log 2>&1
out/gyro --icon >icon.log 2>&1
