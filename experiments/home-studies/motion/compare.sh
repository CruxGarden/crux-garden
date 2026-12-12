#!/bin/sh
# Run from the directory containing the four MP4s. Pass the built font file.
set -eu
: "${1:?Pass the path to CormorantGaramond-Latin.ttf}"
f=${FFMPEG:-ffmpeg}
graph=""
i=0
for title in Orbital Gimbal Precession Resonance; do
  graph="$graph[${i}:v]scale=540:540:flags=lanczos,drawtext=fontfile='$1':text='$title':fontsize=46:fontcolor=0xe1f4e9:x=(w-text_w)/2:y=478:fix_bounds=1[t$i];"
  i=$((i+1))
done
"$f" -v error -y -i Gyro-Orbital.mp4 -i Gyro-Gimbal.mp4 -i Gyro-Precession.mp4 -i Gyro-Resonance.mp4 \
  -filter_complex "$graph[t0][t1][t2][t3]xstack=inputs=4:layout=0_0|540_0|0_540|540_540[out]" \
  -map '[out]' -an -c:v libx264 -pix_fmt yuv420p -preset fast -crf 17 -maxrate 2950k -bufsize 3500k -movflags +faststart Gyro-Motion.mp4
