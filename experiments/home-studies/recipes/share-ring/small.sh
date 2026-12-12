#!/bin/zsh
set -e
l=$1
size=$2
fmt=$3
f="evidence/Crux-Garden-$l-Three-Crossings.mp4"
if [ "$l" = Comparison ]; then f=evidence/Crux-Garden-Outer-Ring-Comparison.mp4; fi
o=build/share-ring/$l-$size.$fmt
if [ "$fmt" = gif ]; then
 build/ff -loglevel error -i "$f" -filter_complex "fps=20,scale=$size:-2:flags=lanczos,split[p][v];[p]palettegen=stats_mode=full[pal];[v][pal]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" -loop 0 -y "$o"
else
 build/ff -loglevel error -i "$f" -vf "framestep=2,scale=$size:-2:flags=lanczos" -r 30 -an -c:v libwebp_anim -quality 82 -compression_level 4 -loop 0 -y "$o"
fi
stat -f '%N %z' "$o"
