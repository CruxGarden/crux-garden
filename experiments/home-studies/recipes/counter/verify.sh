set -e
cd "$GYRO_SRC/evidence"
d=../build/counter
for view in Guide Square Horizontal; do
 f=Gyro-Counter-$view.mp4
 for t in {1..160}; do test -s "$f" && break; sleep 1; done
 test -s "$f"
 frames=1920; size=520; quality=81
 if [ "$view" = Guide ]; then frames=960; size=600; quality=79; fi
 if [ "$view" = Horizontal ]; then size=1000;fi
 "$FFMPEG" -hide_banner -xerror -nostats -i "$f" -map 0 -f null - 2>"$d/$view-decode.log"
 grep -E 'Duration:|Video: h264|Audio:|frame=' "$d/$view-decode.log"
 grep -qE "frame= *$frames " "$d/$view-decode.log"
 if [ "$view" = Guide ]; then
  "$FFMPEG" -v error -ss 1.19 -i "$f" -vf scale=660:-2 -frames:v 1 -y "$d/guide.png"
  "$FFMPEG" -v error -i "$f" -vf "select='not(mod(n,120))',scale=280:-2,tile=4x2" -frames:v 1 -y "$d/guide-strip.png"
 else
  "$FFMPEG" -v error -ss 2.38 -i "$f" -vf scale=640:-2 -frames:v 1 -y "$d/$view.png"
 fi
 "$FFMPEG" -loglevel error -i "$f" -vf "framestep=2,scale=$size:-2:flags=lanczos" -r 30 -an -c:v libwebp_anim -quality "$quality" -compression_level 4 -loop 0 -y "Gyro-Counter-$view.webp" &
done
wait
stat -f '%N %z' Gyro-Counter-*
python3 ../build/share-ring/check.py Gyro-Counter-*.webp
