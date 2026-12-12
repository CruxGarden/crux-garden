set -e
cmake --build build --parallel 6 >build/pearl-compile.log 2>&1 || { tail -14 build/pearl-compile.log; exit 1; }
build/plasma-reel "$PWD/qml" "$PWD/build/pearl" "$1" --pearl >build/pearl-reel.log 2>&1 || { head -12 build/pearl-reel.log;exit 1; }
head -10 build/pearl-reel.log
for f in pearl classic; do "$1" -loglevel error -i build/pearl/$f.png -vf scale=540:540 -y build/$f.png; done
