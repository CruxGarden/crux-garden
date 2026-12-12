set -e
for mode in "$@";do
 unset SCENERY QUIET
 export SAMPLES=16
 if [ "$mode" != Home ];then export SCENERY=1;fi
 if [ "$mode" = Deep ];then export QUIET=1;fi
 PHOTO=mark out/gyro --logo-stacked --large-wordmark --movie > "$mode-movie.log" 2>&1 || { head -12 "$mode-movie.log"; exit 1; }
 head -8 "$mode-movie.log"
 mv evidence/Crux-Garden-Square-Large-Type.mp4 "evidence/$mode.mp4"
 ls -lh "evidence/$mode.mp4"
done
