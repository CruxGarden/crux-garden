set -e
sourceFile=evidence/Conversation-Travel.mp4
target=../../evidence/Gyro-Panels.mp4
"$FFMPEG" -v error -i "$sourceFile" -filter_complex "[0:v]split=2[e][r];[e]trim=start_frame=78:end_frame=288,setpts=(PTS-STARTPTS)*2,fps=30,scale=1280:800:flags=lanczos,pad=1280:804:0:0:black[a];[r]trim=start_frame=996:end_frame=1206,setpts=(PTS-STARTPTS)*2,fps=30,scale=1280:800:flags=lanczos[b];[a][b]vstack=inputs=2:shortest=1,format=yuv420p[v]" -map "[v]" -c:v libx264 -preset medium -crf 15 -movflags +faststart -an -y "$target"
"$FFMPEG" -v error -xerror -i "$target" -f null -
"$FFMPEG" -v error -i "$target" -vf "select='eq(n,12)+eq(n,59)+eq(n,108)+eq(n,143)+eq(n,199)',scale=298:-2,tile=5x1" -frames:v 1 -y replay.jpg
"$FFMPEG" -v error -i "$sourceFile" -vf "select='eq(n,788)'" -frames:v 1 -y ../../evidence/Gyro-Flight-Close.png
ls -lh ../../evidence/Gyro-{Flight*,Panels*}
