set -e
PHOTO=mark SAMPLES=9 out/gyro --logo-stacked --large-wordmark --movie > conversation.log 2>&1 || { head -18 conversation.log;exit 1; }
head -10 conversation.log
mv evidence/Crux-Garden-Square-Large-Type.mp4 evidence/Conversation-Travel.mp4
target=../../evidence/Gyro-Flight.mp4
for rate in 3440k 3070k; do
  "$FFMPEG" -v error -i evidence/Conversation-Travel.mp4 -vf 'scale=1600:1000:flags=lanczos' -c:v libx264 -preset medium -crf 15 -maxrate "$rate" -bufsize 4150k -g 300 -pix_fmt yuv420p -movflags +faststart -an -y "$target"
  if [ "$(stat -f '%z' "$target")" -lt 9900000 ];then break;fi
done
"$FFMPEG" -v error -xerror -i "$target" -f null -
"$FFMPEG" -v error -i "$target" -vf "select='eq(n,0)+eq(n,147)+eq(n,192)+eq(n,304)+eq(n,498)+eq(n,626)+eq(n,754)+eq(n,1112)+eq(n,1249)',scale=420:-2,tile=3x3" -frames:v 1 -y final.jpg
ls -lh "$target"
