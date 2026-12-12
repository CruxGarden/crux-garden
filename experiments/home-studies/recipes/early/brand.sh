set -e
cmake --build build -j 6 >build/logo-build.log 2>&1 || { tail -14 build/logo-build.log; exit 1; }
for style in logo logo-stacked; do
 build/gyro --$style --speed=2 "$@" > build/$style.log 2>&1 || { head -10 build/$style.log;exit 1; }
 head -8 build/$style.log
done
