set -e
cmake --build build -j 6 >build/work-build.log 2>&1 || { tail -16 build/work-build.log; exit 1; }
cd build/turns
for target in "$@"; do
 case $target in
   Progress-open) opts=--orbit;;
   Progress-avatars) opts="--orbit --avatars";;
   Gimbal-progress) opts=--gimbal;;
 esac
 ../gyro --progress-movie $opts >../$target.log 2>&1 || { head -8 ../$target.log; exit 1; }
 head -8 ../$target.log
 mv evidence/$target.mp4 $target.mp4
 "$FFMPEG" -v error -i $target.mp4 -vf 'fps=1,scale=204:204,tile=3x6' -frames:v 1 -q:v 1 -y ../$target.jpg
 "$FFMPEG" -v error -i $target.mp4 -vf scale=720:720:flags=lanczos -an -c:v libx264 -crf 17 -preset medium -movflags +faststart -y ../../evidence/$target-mobile.mp4
done
