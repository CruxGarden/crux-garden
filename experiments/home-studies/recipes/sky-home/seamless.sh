set -e
target=../../evidence/Sky-Garden-Loop.mp4
"$FFMPEG" -v error -i evidence/Sky-Garden.mp4 -filter_complex "[0:v]scale=1584:990:flags=lanczos,split=2[a][b];[a]trim=start_frame=60,setpts=PTS-STARTPTS[late];[b]trim=end_frame=60,setpts=PTS-STARTPTS[early];[late][early]xfade=transition=fade:duration=2:offset=28,format=yuv420p,trim=end_frame=900,setpts=PTS*16/15,fps=30,tpad=stop_mode=clone:stop=1,trim=end_frame=960[fin]" -map "[fin]" -c:v libx264 -b:v 2200k -preset medium -an -movflags faststart -y "$target"
"$FFMPEG" -v error -xerror -i "$target" -f null -
ls -lh "$target"
sed 's/Sky-Garden.mp4/Sky-Garden-Loop.mp4/' checkloop.py > verify.py
python3 verify.py
