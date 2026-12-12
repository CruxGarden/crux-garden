set -e
cd "$GYRO_SRC/evidence"
logs="$GYRO_SRC/build/triad"
for l in Square Horizontal; do
 f="Crux-Garden-$l-Fixed-Diagonals.mp4"
 for j in {1..100}; do test -s "$f" && break; sleep 1; done
 test -s "$f"
 size=540
 if [ "$l" = Horizontal ]; then size=1000; fi
 "$FFMPEG" -v error -i "$f" -vf "framestep=2,scale=$size:-2:flags=lanczos" -r 30 -an -c:v libwebp_anim -quality 82 -compression_level 4 -loop 0 -y "${f%.mp4}.webp" >"$logs/$l-webp.log" 2>&1 &
 if [ "$l" = Square ]; then
 "$FFMPEG" -v error -i "$f" -vf "select='not(mod(n,120))',crop=580:580:250:146,scale=198:198,tile=4x4" -frames:v 1 -y "$logs/final.png"
 "$FFMPEG" -v error -i Crux-Garden-Square-Three-Crossings.mp4 -i "$f" -filter_complex "[0:v]scale=720:720:flags=lanczos[a];[1:v]scale=720:720:flags=lanczos[b];[a][b]hstack=inputs=2:shortest=1[v]" -map '[v]' -an -c:v libx264 -preset fast -crf 16 -pix_fmt yuv420p -movflags +faststart -y Crux-Garden-Diagonals-Comparison.mp4
 fi
done
wait
for f in Crux-Garden-*-Fixed-Diagonals.mp4 Crux-Garden-Diagonals-Comparison.mp4; do
 "$FFMPEG" -hide_banner -xerror -nostats -i "$f" -map 0 -f null - 2> "$logs/$f.log"
 grep -E 'Duration:|Video: h264|Audio:|frame=' "$logs/$f.log"
 grep -qE 'frame= *1920' "$logs/$f.log"
done
stat -f "%N %z" Crux-Garden-*-Fixed-Diagonals.* Crux-Garden-Diagonals-Comparison.mp4
python3 ../build/share-ring/check.py Crux-Garden-*-Fixed-Diagonals.webp
