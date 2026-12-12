set -e
pics=("$ROOT"/backgrounds/*.png)
for i in 0 1 2 3 4 5 8 14 17 18 19 20 21 22 23 24 25 26 29 34 35 36;do
 magick "${pics[$i+1]}" -thumbnail '1600x1200>' -strip -quality 91 assets/$i.jpg
done
