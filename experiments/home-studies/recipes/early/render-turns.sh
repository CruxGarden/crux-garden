set -e
cmake --build build -j 6 >build/turn-build.log 2>&1 || { tail -16 build/turn-build.log; exit 1; }
mkdir -p build/turns/evidence
cd build/turns
for kind in "$@"; do
 case $kind in
   Orbit) opts="--movie --orbit --speed=2"; file=orb;;
   Gimbal) opts="--movie --vertical --speed=2"; file=orb-vertical;;
   Living) opts="--living-movie --orbit"; file=Living;;
   Calm) opts="--movie --orbit"; file=orb;;
 esac
 ../gyro $opts >../$kind-turns.log 2>&1 || { head -8 ../$kind-turns.log; exit 1; }
 head -4 ../$kind-turns.log
 mv evidence/$file.mp4 $kind.mp4
 "$FFMPEG" -v error -i $kind.mp4 -vf 'fps=1,scale=198:198,tile=4x4' -frames:v 1 -q:v 1 -y ../$kind-turns.jpg
 "$FFMPEG" -v error -i $kind.mp4 -vf scale=720:720:flags=lanczos -an -c:v libx264 -crf 17 -preset medium -movflags +faststart -y ../../evidence/Turns-$kind.mp4
done
