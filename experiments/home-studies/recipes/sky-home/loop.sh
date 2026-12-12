set -e
mode=$1
unset SCENERY QUIET
if [ "$mode" = "Sky-Garden" ];then
  export SCENERY=1 QUIET=1 SAMPLES=1
  bitrate=2210k
  scale=1584:990
else
  export SAMPLES=4
  bitrate=4370k
  scale=1920:1200
fi
if [ ! -s "evidence/$mode.mp4" ]; then
PHOTO=dawn out/gyro --logo-stacked --large-wordmark --movie > "$mode-log.txt" 2>&1 || { head -12 "$mode-log.txt"; exit 1; }
head -8 "$mode-log.txt"
mv evidence/Crux-Garden-Square-Large-Type.mp4 evidence/$mode.mp4
fi
target="../../evidence/$mode.mp4"
"$FFMPEG" -v error -i evidence/$mode.mp4 -vf "scale=${scale}:flags=lanczos" -c:v libx264 -preset medium -b:v "$bitrate" -pix_fmt yuv420p -movflags +faststart -an -y "$target"
"$FFMPEG" -v error -xerror -i "$target" -f null -
"$FFMPEG" -v error -i "$target" -vf "select='not(mod(n,110))',scale=448:-2,tile=2x2" -frames:v 1 -y "$mode.jpg"
ls -lh "$target"
