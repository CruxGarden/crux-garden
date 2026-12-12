set -e
LOCKUPS=1 SWATCH_STILLS=1 PALETTES=1 out/gyro --logo-stacked --large-wordmark --speed=1 --stills >brand.log 2>&1
head -4 brand.log
cp study-0.png evidence/Gyro-Wordmarks.png
"$FFMPEG" -v error -i study-0.png -vf scale=640:-2 -frames:v 1 -y logos.png
