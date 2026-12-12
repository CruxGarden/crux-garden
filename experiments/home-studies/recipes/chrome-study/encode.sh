set -e
for label in Lake Forest; do
 f="evidence/$label-master.mp4"
 for i in {1..480}; do test -s "$f" && break; sleep 1; done
 test -s "$f"
 dest="$GYRO_SRC/evidence/Gyro-Chrome-$label.mp4"
 for pass in 1 2; do
   target=/dev/null
   if [ "$pass" = 2 ]; then target="$dest";fi
   "$FFMPEG" -v error -y -i "$f" -an -vf "tmix=frames=2:weights='1 1',framestep=2" -r 30 -c:v libx264 -preset medium -pass "$pass" -b:v 2300k -pix_fmt yuv420p -movflags +faststart -f mp4 "$target"
 done
 "$FFMPEG" -hide_banner -xerror -nostats -i "$dest" -map 0 -f null - 2>"$label-decode.log"
 grep -E 'Duration:|Video: h264|Audio:|frame=' "$label-decode.log"
 grep -qE "frame= *960 " "$label-decode.log"
 stat -f '%N %z' "$dest"
 test $(stat -f '%z' "$dest") -lt 10000000
 "$FFMPEG" -v error -i "$dest" -vf "select='not(mod(n,120))',scale=252:-2,tile=4x2" -frames:v 1 -y "$label-check.png"
 "$FFMPEG" -v error -ss 5.15 -i "$dest" -frames:v 1 -y "$label-review.png"
done
