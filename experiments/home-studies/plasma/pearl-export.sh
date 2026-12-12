set -e
export PLASMA_DEMO_ICON="${PLASMA_DEMO_ICON:?Set PLASMA_DEMO_ICON to the mark PNG}"
export FFMPEG="${FFMPEG:-$(command -v ffmpeg)}"
sh "$(dirname "$0")/pearl.sh" "$FFMPEG"
"$FFMPEG" -v error -i build/pearl/classic.png -i build/pearl/pearl.png -filter_complex '[0:v][1:v]hstack' -frames:v 1 -y evidence/pearl-comparison.png
cp build/pearl/pearl.png evidence/pearl.png
"$FFMPEG" -v error -i build/pearl/pearl.mp4 -an -c:v copy -movflags +faststart -y evidence/pearl.mp4
"$FFMPEG" -hide_banner -nostats -xerror -i evidence/pearl.mp4 -map 0 -f null - 2>&1|grep -E 'frame=|Video: h264|Duration'
