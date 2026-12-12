"""Build a disposable rendering host from the archived Botanical studies."""

from pathlib import Path
import os
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from study import BASE, NATIVE, prepare

work = prepare("finalgyro", output="motion")


def edit(name, old, new):
    path = work / name
    source = path.read_text()
    if source.count(old) != 1:
        raise ValueError(f"Expected exactly one {old!r} in {name}")
    path.write_text(source.replace(old, new))


# Start with Opal's true circular centerlines. Neither the transparent export
# nor the moving version should use the old mirrored or equal-radius poses.
shader = (NATIVE / "opal/gyro.frag").read_text()


def section(start, end, value):
    global shader
    a = shader.index(start)
    b = shader.index(end, a)
    shader = shader[:a] + value + shader[b:]


shader = shader.replace(
    "float paletteStyle;", "float paletteStyle;\n    float motionIndex;"
)
shader = shader.replace(
    "vec3 tracerColor", (HERE / "poses.glsl").read_text() + "\nvec3 tracerColor"
)
section(
    "    // Twice a turn",
    "    float l=length(uv);",
    """    bool cutout=emblem.y>.5;
    bool fixedLogo=true;
    bool guide=false;
    int solo=-1;
    float alignment=1.-smoothstep(0.,.64,abs(sin(cycle)));
    float signedY=uv.y;
""",
)
section(
    "    float rimAngle=-pose.z;",
    "    radii=ringGeometry.xyz;",
    """    float rimAngle=-cycle;
    placeRings(cycle-.26);
    previousPlanes=planes;
    placeRings(cycle);
""",
)
section(
    "        float sweep=abs(trails[i]);",
    "        vec3 axial=",
    """        float r=radii[i];
        if(r>2. || l2>=r*r)continue;
        vec3 n=planes[i], before=previousPlanes[i];
        vec3 a=cross(before,n);
        float len=length(a);
        if(len<.001)continue;
        float height=sqrt(r*r-l2);
        vec3 axis=a/len;
        float sweep=atan(len,dot(before,n));
        float direction=1.;
""",
)
(work / "gyro.frag").write_text(shader)
edit(
    "Orb.qml",
    "property real paletteStyle: 0",
    "property real paletteStyle: 0\n    property real motionIndex: studyMotion",
)
edit(
    "main.cpp",
    'engine.rootContext()->setContextProperty("wordmarkScale",',
    'engine.rootContext()->setContextProperty("studyMotion", qEnvironmentVariableIntValue("MOTION"));\n  engine.rootContext()->setContextProperty("wordmarkScale",',
)
edit(
    "capture.h",
    """  const bool guide=qEnvironmentVariableIsSet("GUIDES");
  const int duration = guide?16:
      demo && !ambient ? window->property("storyDuration").toInt() : 32;""",
    "  const int duration = 24;",
)
edit("capture.h", "(guide?2.0:1.0) / fps", "32.0 / (duration * fps)")
edit(
    "capture.h",
    '"16",           "-pix_fmt"',
    '"16", "-maxrate", "3000k", "-bufsize", "3500k", "-pix_fmt"',
)
env = dict(os.environ, GYRO_SRC=str(BASE))
subprocess.run(
    ["cmake", "-S", ".", "-B", "out", "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Release"],
    cwd=work,
    env=env,
    check=True,
)
subprocess.run(
    ["cmake", "--build", "out", "--parallel", "5"], cwd=work, env=env, check=True
)
