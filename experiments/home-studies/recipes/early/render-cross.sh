set -e
cmake --build build -j 6 >build/cross-build.log 2>&1 || { tail -28 build/cross-build.log; exit 1; }
cd build/cross
for kind in "$@"; do
 case $kind in
   Orbit) opts="--movie --orbit --speed=2"; file=orb;;
   Glide) opts="--movie --orbit"; file=orb;;
   Living) opts="--living-movie --orbit"; file=Living;;
   Progress) opts="--progress-movie --orbit"; file=Progress-open;;
   Avatars) opts="--progress-movie --orbit --avatars"; file=Progress-avatars;;
   Gimbal) opts="--progress-movie --gimbal"; file=Gimbal-progress;;
 esac
 ../gyro $opts >../$kind-cross.log 2>&1 || { head -8 ../$kind-cross.log; exit 1; }
 head -4 ../$kind-cross.log
 mv evidence/$file.mp4 $kind.mp4
 "$FFMPEG" -v error -i $kind.mp4 -vf 'select=not(mod(n\,60)),scale=207:207,tile=4x4' -frames:v 1 -q:v 1 -y ../$kind-cross.jpg
 "$FFMPEG" -v error -i $kind.mp4 -vf scale=720:720:flags=lanczos -an -c:v libx264 -crf 17 -preset medium -movflags +faststart -y ../../evidence/Crossing-$kind.mp4
done
