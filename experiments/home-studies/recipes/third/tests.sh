set -e
for a in "$@"; do
 mkdir -p pass$a
 (cd pass$a
 AXIS=$a PLATES=1 ../out/gyro --logo-stacked --stills --large-wordmark --speed=1
 "$FFMPEG" -v error -i plate-%02d.png -vf "crop=576:576:252:148,scale=166:-2,tile=9x1" -frames:v 1 -y ../axis-$a.png)
done
