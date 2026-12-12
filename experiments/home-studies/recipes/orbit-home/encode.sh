set -e
for mode in "$@";do
 f="evidence/$mode.mp4"
 while [ ! -s "$f" ]; do sleep 2;done
 python3 check.py "$f"
 target="../../evidence/Orbit-$mode.mp4"
 for br in 2150k 1920k;do
  "$FFMPEG" -v error -i "$f" -vf "trim=start_frame=0:end_frame=960,setpts=PTS-STARTPTS" -c:v libx264 -preset medium -crf 15 -maxrate "$br" -bufsize 4200k -g 960 -keyint_min 960 -sc_threshold 0 -pix_fmt yuv420p -movflags +faststart -an -y "$target"
  if [ "$(stat -f '%z' "$target")" -lt 9900000 ];then break;fi
 done
 "$FFMPEG" -v error -xerror -i "$target" -f null -
 "$FFMPEG" -v error -i "$target" -vf "select='eq(n,0)+eq(n,140)+eq(n,240)+eq(n,389)+eq(n,686)+eq(n,959)',scale=448:-2,tile=2x3" -frames:v 1 -y "$mode-film.jpg"
 python3 check.py "$target"
 ls -lh "$target"
done
