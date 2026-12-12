set -eu
cat <<'TXT'
Deep Space • native Qt 6.9.3 release build, Apple M3 Pro 12 CPU / 18 GPU cores, 36 GB, AC, locked macOS session.
A 960 × 600 point window, or 1440 × 900 for wide. Both use 2× backing scale.
The study exercises entry after 3 s, 15.3 s with Gyro and 5.5 s to return. No live inference, audio, recording or movie export.
Each sample covers seconds 1–24. Use the real-time Qt animation driver unless named paced. Numbers following a hyphen select SAMPLES.
The 4 setting samples four times in the Gyro region. 1 reduces it to one. 9 uses an adaptive hit probe. These are spatial samples only.
nr counts distinct animation advances. p50 through max give the intervals between their first frameSwapped callbacks in milliseconds.
CPU is process CPU as a percent of a single core. GPU% samples the whole device via IOAccelerator. Different GPU clocks can change utilization.
Qt swaps include callbacks with no new animation time. The GPU query checks the repeats against a zero-duration OpenGL draw.
The mismatches count repeats with nonzero elapsed GPU time or advances with zero GPU time.
GL_TIME_ELAPSED brackets beforeRendering to afterRendering. The delayed read omits the last 16 submissions. GPU timings omit display presentation.
The timer tests request 60 Hz via QChronoTimer. The original renderer and the interactive animation path remain intact for standard runs.
TXT
python3 first.py pace/standard-4 pace/standardwide-4 pace/lightwide-1 pace/paced-4 pace/widepaced-4
echo 'GPU elapsed per new frame (ms)'
python3 gpu.py pace/{standard-4,standardwide-4,lightwide-1,paced-4,widepaced-4}.csv
echo 'Original window without GPU queries, seconds 1–24'
python3 first.py live-4 live-1 film-9 wide-4 wide-1
echo 'Longer locked-screen diagnostics, includes slowdown at ~30 seconds'
python3 analyze.py live-4 live-1 repeat-4
