set -e
cp arboretum.png ../../evidence/Silver-Lake.png
cp mossy_forest.png ../../evidence/Silver-Forest.png
"$FFMPEG" -v error -i ../home-scene/arboretum.png -i arboretum.png -i ../home-scene/mossy_forest.png -i mossy_forest.png -filter_complex "[0:v]crop=968:564:16:616[a];[1:v]crop=968:564:16:616[b];[2:v]crop=968:564:16:616[c];[3:v]crop=968:564:16:616[d];[a][b][c][d]xstack=inputs=4:layout=0_0|976_0|0_572|976_572:fill=0x030c0f[s]" -map "[s]" -frames:v 1 -y ../../evidence/Silver-Detail.png
"$FFMPEG" -v error -i ../../evidence/Silver-Detail.png -vf scale=972:-2 -frames:v 1 -y detail.png
