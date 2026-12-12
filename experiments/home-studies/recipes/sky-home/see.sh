set -e
for name in "$@";do
 unset QUIET
 if [ "$name" = mossy_forest ]; then export QUIET=1;fi
 PHOTO=$name SAMPLES=4 SWATCH_STILLS=1 out/gyro --logo-stacked --large-wordmark --stills >"$name.log" 2>&1 || { head -18 "$name.log";exit 1; }
 head -10 "$name.log"
 cp study-0.png "$name-still.png"; cp study-3.png "$name-turn.png"
 "$FFMPEG" -v error -i study-0.png -vf scale=960:-2 -frames:v 1 -y "$name-preview.png"
done
