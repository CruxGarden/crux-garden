set -e
for mode in Square Comparison Horizontal; do
 flag=--logo-stacked; layout=Square; unset PALETTES
 if [ "$mode" = Comparison ];then export PALETTES=1; fi
 if [ "$mode" = Horizontal ]; then flag=--logo; layout=Horizontal; fi
 out/gyro "$flag" --large-wordmark --speed=1 --movie > "$mode.log" 2>&1 || { tail -10 "$mode.log"; exit 1; }
 head -3 "$mode.log"
 f="evidence/Crux-Garden-$layout-Large-Type.mp4"
 dest="evidence/$mode.mp4"
 if [ $(stat -f '%z' "$f") -gt 9850000 ];then
  for pass in 1 2; do
    target=/dev/null
    if [ "$pass" = 2 ]; then target="$dest";fi
    "$FFMPEG" -v error -y -i "$f" -an -c:v libx264 -preset fast -pass "$pass" -b:v 2250k -pix_fmt yuv420p -movflags +faststart -f mp4 "$target"
  done
 else mv "$f" "$dest"; fi
 "$FFMPEG" -hide_banner -xerror -nostats -i "$dest" -map 0 -f null - 2>"$mode-decode.log"
 grep -E 'Duration:|Video: h264|Audio:|frame=' "$mode-decode.log"
 grep -qE "frame= *1920 " "$mode-decode.log"
 stat -f '%N %z' "$dest"
 test $(stat -f '%z' "$dest") -lt 10000000
 "$FFMPEG" -v error -i "$dest" -vf "select='not(mod(n,240))',scale=240:-2,tile=4x2" -frames:v 1 -y "$mode-check.png"
 cp "$dest" "$GYRO_SRC/evidence/Gyro-Botanical-$mode.mp4"
done
