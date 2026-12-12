set -e
cmake --build out --parallel 6 >compile.log 2>&1 || { tail -15 compile.log;exit 1; }
CHECK_ANGLES=1 GUIDES=1 out/gyro --logo-stacked --large-wordmark --speed=1 --stills >test.log 2>&1
head -4 test.log
"$FFMPEG" -v error -i angle-%d.png -vf "scale=364:-2,tile=3x3" -frames:v 1 -y sheet.png
CHECK_ANGLES=1 out/gyro --logo-stacked --large-wordmark --speed=1 --stills >test2.log 2>&1
"$FFMPEG" -v error -i angle-%d.png -vf "crop=130:130:475:371,scale=184:-2,tile=3x3" -frames:v 1 -y detail.png
