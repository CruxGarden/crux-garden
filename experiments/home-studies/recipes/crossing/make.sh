set -e
zsh build.sh
PHOTO=arboretum SAMPLES=16 out/gyro --logo-stacked --large-wordmark --speed=1 --movie > marker.log 2>&1 || { head -14 marker.log;exit 1; }
head -6 marker.log
f=../../evidence/Gyro-Crossing.mp4
"$FFMPEG" -v error -ss 4 -t 8 -i ../chrome-study/evidence/Lake-master.mp4 -i evidence/Crux-Garden-Square-Large-Type.mp4 -filter_complex "[0:v]crop=924:806:78:24,setpts=PTS-STARTPTS[a];[1:v]crop=924:806:78:24,setpts=PTS-STARTPTS[b];[a][b]vstack=inputs=2:shortest=1,format=yuv420p[v]" -map "[v]" -c:v libx264 -movflags +faststart -preset medium -crf 17 -an -y "$f"
"$FFMPEG" -v error -xerror -i "$f" -f null -
"$FFMPEG" -v error -i "$f" -vf "select='eq(n,0)+eq(n,120)+eq(n,240)+eq(n,360)+eq(n,479)',scale=234:-2,tile=5x1" -frames:v 1 -y test.png
ls -lh "$f"
