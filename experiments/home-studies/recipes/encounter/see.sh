set -e
PHOTO=mark SAMPLES=9 SWATCH_STILLS=1 out/gyro --logo-stacked --large-wordmark --stills > study.log 2>&1 || { head -20 study.log;exit 1; }
head -10 study.log
n=0
for k in 0 70 76 81 87 91 96 107 132 139 152 185 245 310 395 480 540 550 558 566 576 586 595 601 607 613 620 630;do ln -sf "shot-$k.png" "frame-$n.png";n=$((n+1));done
"$FFMPEG" -v error -i "frame-%d.png" -vf 'scale=344:-2,tile=4x7' -frames:v 1 -y contact.jpg
