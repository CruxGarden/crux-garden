set -e
for name in "$@";do
 unset QUIET
 if [ "$name" = mossy_forest ];then export QUIET=1;fi
 PHOTO=$name SAMPLES=4 out/gyro --logo-stacked --large-wordmark --movie > "$name-movie.log" 2>&1 || { head -10 "$name-movie.log"; exit 1; }
 head -6 "$name-movie.log"
 mv evidence/Crux-Garden-Square-Large-Type.mp4 "evidence/$name.mp4"
done
