set -e
PALETTES=1 out/gyro --logo-stacked --large-wordmark --speed=1 --movie >movie.log 2>&1 || { tail -10 movie.log; exit 1; }
head movie.log
f=evidence/Crux-Garden-Square-Large-Type.mp4
stat -f '%N %z' "$f"
if [ $(stat -f '%z' "$f") -gt 9900000 ]; then
  for pass in 1 2; do
    dest=/dev/null
    if [ "$pass" = 2 ]; then dest=evidence/Gyro-Palettes.mp4;fi
    "$FFMPEG" -v error -y -i "$f" -an -c:v libx264 -preset fast -pass "$pass" -b:v 2280k -pix_fmt yuv420p -movflags +faststart -f mp4 "$dest"
  done
else cp "$f" evidence/Gyro-Palettes.mp4; fi
"$FFMPEG" -hide_banner -xerror -nostats -i evidence/Gyro-Palettes.mp4 -map 0 -f null - 2>decode.log
grep -E 'Duration:|Video: h264|Audio:|frame=' decode.log
stat -f '%N %z' evidence/Gyro-Palettes.mp4
"$FFMPEG" -v error -i evidence/Gyro-Palettes.mp4 -vf "select='not(mod(n,225))',scale=250:-2,tile=3x3" -frames:v 1 -y verify.png
