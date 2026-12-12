set -e
zsh render-home.sh arboretum mossy_forest
"$FFMPEG" -v error -i evidence/arboretum.mp4 -i evidence/mossy_forest.mp4 -filter_complex "[0:v]fps=30,settb=AVTB,setpts=PTS-STARTPTS[a];[1:v]fps=30,settb=AVTB,setpts=PTS-STARTPTS[b];[a][b]xfade=transition=fade:duration=1.2:offset=8.8,format=yuv420p[out]" -map "[out]" -c:v libx264 -b:v 3540k -preset medium -movflags +faststart -an -y ../../evidence/Silver-Home.mp4
"$FFMPEG" -v error -xerror -i ../../evidence/Silver-Home.mp4 -f null -
"$FFMPEG" -v error -i ../../evidence/Silver-Home.mp4 -vf "select='not(mod(n,100))',scale=408:-2,tile=2x3" -frames:v 1 -y montage.png
ls -lh ../../evidence/Silver-Home.mp4
