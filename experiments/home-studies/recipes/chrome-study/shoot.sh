set -e
for pair in arboretum:Lake mossy_forest:Forest;do
 name=${pair%:*}; label=${pair#*:}
 PHOTO=$name SAMPLES=16 out/gyro --logo-stacked --large-wordmark --speed=1 --movie > "$label.log" 2>&1 || { head -10 "$label.log";exit 1; }
 head -4 "$label.log"
 mv evidence/Crux-Garden-Square-Large-Type.mp4 "evidence/$label-master.mp4"
 stat -f '%N %z' "evidence/$label-master.mp4"
done
