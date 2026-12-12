set -e
for a in "$@"; do
 AXIS=$a PLATES=1 out/gyro --logo-stacked --stills --large-wordmark --speed=1
 "$FFMPEG" -v error -i plate-%02d.png -vf "tile=9x1" -frames:v 1 -y axis-$a.png
done
