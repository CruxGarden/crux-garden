set -e
for name in "$@"; do
 if [ ! -s "$name.json" ]; then curl -fsSL --max-time 18 -A 'Crux Garden local art preview' "https://api.polyhaven.com/files/$name" -o "$name.json"; fi
 url=$(python3 -c "import json;print(json.load(open('$name.json'))['tonemapped']['url'])")
 curl -fsSL --max-time 65 --retry 1 "$url" -o "$name.jpg"
 test "$(md5 -q "$name.jpg")" = "$(python3 -c "import json;print(json.load(open('$name.json'))['tonemapped']['md5'])")"
 "$FFMPEG" -v error -i "$name.jpg" -vf scale=880:-2 -frames:v 1 -y "$name-sm.jpg"
done
