"""Build a logo-only scene in an isolated copy of the native study."""

from pathlib import Path
import shutil
import subprocess
import sys

r = Path(__file__).resolve().parent
kit, out = map(Path, sys.argv[1:])
if out.exists():
    raise SystemExit("Pick a new scratch directory for the logo build")
subprocess.run([sys.executable, str(r.parent / "prepare.py"), kit, out], check=True)
tv = out / "tv"
d = out / "apps/home-desktop"
shutil.copy(r / "Lockup.qml", tv / "Home.qml")
shutil.copy(r / "plate.h", d / "plate.h")
s = (
    (d / "main.cpp")
    .read_text()
    .replace('#include "idle.h"', '#include "idle.h"\n#include "plate.h"')
)
s = (
    s[: s.index("    engine.load(")]
    + """    context->setContextProperty("wide",args.contains("--wide"));
    context->setContextProperty("symbolOnly",args.contains("--icon"));
    context->setContextProperty("clearPlate",args.contains("--alpha"));
    engine.load(QUrl("qrc:/Home.qml"));
    if (engine.rootObjects().isEmpty())return 2;
    return exportLogo(qobject_cast<QQuickWindow*>(engine.rootObjects().first()),args);
}
"""
)
(d / "main.cpp").write_text(s)
# Reframe the same forest around the mark. Alpha uses the native tube
# coverage and luminous halo before dithering, preserving the clear margins.
shader = (tv / "gyro.frag").read_text()
s = (
    shader.replace(
        "vec3 sceneColor=texture(panorama,qt_TexCoord0).rgb;",
        """vec2 screen=qt_TexCoord0-center;
    vec2 camera=vec2(.726,.411)+screen*vec2(viewport.x/viewport.y>2.?-.68:.465,.79);
    vec3 sceneColor=texture(panorama,clamp(camera,.001,.999)).rgb;
    float poolWeight=exp(-dot(screen*vec2(viewport.x/viewport.y,1.),screen*vec2(viewport.x/viewport.y,1.))*7.);
    sceneColor=mix(vec3(.024,.060,.060),sceneColor,.14+.72*poolWeight);
    if(presenceMix>1.5)sceneColor=vec3(0.);""",
    )
    .replace(
        "    float shade=1.-smoothstep(.1,.72,qt_TexCoord0.x);", "    float shade=.18;"
    )
    .replace(
        "    float dither=fract",
        """    if(presenceMix>1.5){
        rgb*=1.-smoothstep(1.30,1.68,l);
        float solid=max(coverage,1.-smoothstep(radius-aa,radius+aa,l));
        float alpha=max(solid,max(rgb.r,max(rgb.g,rgb.b)));
        fragColor=vec4(clamp(rgb,0.,1.),clamp(alpha,0.,1.))*qt_Opacity;
        return;
    }
    float dither=fract""",
    )
)
if not all(key in s for key in ("poolWeight", "float shade=.18;", "float solid=max")):
    raise ValueError("Review the Understory shader before exporting")
(tv / "gyro.frag").write_text(s)
p = d / "CMakeLists.txt"
s = p.read_text()
if "# Apply scaling" in s:
    s = s[: s.index("# Apply scaling")] + s[s.index('configure_file("${KIT}/apps/home-desktop/Garden.qml"') :]
    p.write_text(s)
