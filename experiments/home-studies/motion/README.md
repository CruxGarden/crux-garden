# Gyro motion proofs

Use this study for the [canonical Botanical mark](../../../docs/projects/home/design/gyro-mark.png). The still is the opening pose of Orbital. The original experiments remain available to compare finishes.

## What changes

All four silent previews use the same lens, materials, pearl and lighting clock. The shader traces circular tubes with centerline radii 0.850, 0.946 and 1.042 and tube radius 0.037. This leaves at least 0.022 units between adjacent surfaces at any orientation. Front and back arcs can overlap on screen. The difference in inner spans is intentional.

| MOTION | Study | Watch for |
| --- | --- | --- |
| 0 | Orbital | Three independent fixed diameters. The two inner axes are ±45° from vertical. The pearl turns opposite the vertical outer ring. |
| 1 | Gimbal | The outer support carries the hinge and the hinge carries the rotor axle. Look for the inlay spinning in the plane of the wheel. |
| 2 | Precession | The rings move as one assembly. A tilted spin axis follows a cone about vertical. Two spins oppose one sweep. |
| 3 | Resonance | Orbital with three, two and one turns per cycle from inside out. Faster alignments emerge without easing or pauses. |

The Gimbal study uses prescribed joint angles. Precession and Resonance are visual experiments. The names describe the motion and do not imply a torque or vibration simulation. See [the rotation math](poses.glsl). The 24-second review cycle is faster than the 32-second Glide reference.

## Reproduce

Follow the [native prerequisites](../README.md#run-a-native-study), then run these commands from `experiments/home-studies`. The host borrows the archived Botanical scene and the Opal shader. The build script writes only into ignored `.work/motion`. Run on a graphical desktop with FFmpeg including libx264, drawtext and xstack. Set FFMPEG to the executable if needed.

```sh
python3 motion/build.py
cd .work/motion
MOTION=0 out/gyro --icon
i=0
for name in Orbital Gimbal Precession Resonance; do
  MOTION=$i out/gyro --logo-stacked --movie --speed=1
  mv evidence/Crux-Garden-Square.mp4 "Gyro-$name.mp4"
  i=$((i+1))
done
sh ../../motion/compare.sh out/fonts/CormorantGaramond-Latin.ttf
```

The transparent still is in `evidence/Gyro-Icon.png`. The four individual MP4s and the labeled Gyro-Motion.mp4 remain local. On the original 2× display each movie contains 1,440 frames at 1080 × 1080 and 60 fps. Check the seam at repeat and watch edge-on crossings at full resolution.
