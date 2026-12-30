"""Prepare the same native Plasma scene for Home installers and isolated studies."""
from pathlib import Path
import argparse
import shutil
import subprocess
import sys

here = Path(__file__).resolve().parent
root = here.parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("kit", type=Path)
parser.add_argument("out", type=Path)
parser.add_argument("--desktop", action="store_true", help="Assemble a portable Home kit")
args = parser.parse_args()
kit, out = args.kit.resolve(), args.out.resolve()
if not (kit / "tv/Home.qml").is_file() or root in out.parents or out == root:
    raise SystemExit("Pass a prepared kit and a scratch output folder outside the repository")
if out in kit.parents or kit in out.parents or out == kit or (
    out.exists() and any(out.iterdir()) and (args.desktop or not (out/".understory").exists())
):
    raise SystemExit("Choose an empty scratch folder for the experiment")
out.mkdir(exist_ok=True, parents=True)
(out/".understory").touch()
subprocess.run([sys.executable, str(here/"soundscape.py"), str(out/"understory.wav")], check=True)
desktop = out / "apps/home-desktop"
tv = out / "tv"
shutil.copytree(root / "apps/home-desktop",desktop,dirs_exist_ok=True)
shutil.copytree(kit / "tv",tv,dirs_exist_ok=True)
native = out / "apps/gyro/native"
native.mkdir(exist_ok=True,parents=True)
shutil.copy(root / "apps/gyro/native/motion.mm",native)
# A symlinked LICENSE would become an external reference in the signed bundle.
license_file = out / "LICENSE"
if license_file.is_symlink():
    license_file.unlink()
shutil.copyfile(kit/"LICENSE", license_file)
for name in ["plasma-src","fonts"]:
    if args.desktop:
        shutil.copytree(kit/name, out/name, dirs_exist_ok=True)
        continue
    link = out / name
    if not link.exists():
        link.symlink_to(kit/name)
    if link.resolve() != (kit/name).resolve():
        raise ValueError("Build folder already references a different source kit")
for name in ("Garden.qml","garden.frag"):
    shutil.copy(here/name,desktop)

def edit(path, pairs):
    text = path.read_text()
    for before,after in pairs:
        if before not in text:
            raise ValueError(f"{path.name} needs review at {before}")
        text = text.replace(before,after)
    path.write_text(text)

# Installer identity and launch behavior belong to the real desktop app.
# Only the standalone design study uses a separate name and bundle ID.
if not args.desktop:
    edit(desktop/"package-mac",[
        ('Crux Garden Home', 'Crux Garden Understory'),
        ('Crux-Garden-Home.dmg','Crux-Garden-Understory.dmg')
    ])
    edit(desktop/"CMakeLists.txt",[
        ('Crux Garden Home','Crux Garden Understory'),
        ('garden.crux.Home','garden.crux.PlasmaGarden'),
        ('PRIVATE HOME_VERSION=', 'PRIVATE HOME_STUDY=1 HOME_VERSION=')
    ])
    edit(desktop/"main.cpp",[
        ('app.setApplicationName("Crux Garden Home")','app.setApplicationName("Crux Garden Understory")')
    ])

home = (tv/"Home.qml").read_text()
icon = home[home.index("        Shape {"):home.index("    }\n    component Silver:")]
# Keep the original entrance into conversation. The outer Home reveal
# and its reverse use the same panel coordinates and collision geometry.
entrance = []
for item, start, span in [
    ("clock", .19, .45), ("date", .18, .47), ("greeting", .23, .49),
    ("search", .34, .46), ("nav", .395, .46), ("player", .415, .50),
    ("place", .47, .49)
]:
    key = f"readonly property real {item}Travel: "
    line, = [line.strip() for line in home.splitlines() if key in line]
    entrance.append((line, key + f"Math.max({line[len(key):]}, arriving({start},{span}))"))
# Keep the shared artwork in the serializable Mood. Also used by standalone
# readers of Palettes.js that do not load QML resources or a filesystem.
figures = (root / "apps/home-scene/plasma-icons.json").read_text().strip()
compact = (root / "apps/home-scene/plasma-compact.json").read_text().strip()
edit(tv/"Palettes.js", [("var swatches =",
    "var plasmaFigures = "+figures+"\nvar plasmaCompact = "+compact+"\nvar swatches =")])
edit(tv/"Home.qml",entrance+[
    ("readonly property string issue: board.renderError", """readonly property string issue: board.renderError
        || (understory.status === ShaderEffect.Error ? understory.log || "Forest shader failed" : "")
        || (vista.status === ShaderEffect.Error ? vista.log || "Gyro shader failed" : "")"""),
    (icon,(here/"icons.qml.inc").read_text()),
    ('opacity: win.phrase(modelData[0],modelData[1])','opacity: tour ? 0 : win.phrase(modelData[0],modelData[1])'),
    ('parent.width*.34','parent.width*win.cycle/24'),
    ('"M7 4 L20 12 L7 20 Z"', 'win.muted ? "M7 4 L20 12 L7 20 Z" : "M7 5 H10 V19 H7 Z M14 5 H17 V19 H14 Z"'),
    ('title: "Crux Garden Home"', 'title: "Crux Garden Home"' if args.desktop else 'title: "Crux Garden · Understory"'),
    ('property bool muted: true',(here/"garden-controls.qml.inc").read_text()),
    ('    Orb {',(here/"garden-view.qml.inc").read_text()+'    Orb {'),
    ('center: Qt.vector2d(.726-.226*win.shot,.411-.025*win.shot)','center: win.lampPosition'),
    ('iconScale: .733+.179*win.shot','iconScale: (.267+.033*Math.cos(win.angle))*(1-win.showUI) + (.733+.179*win.shot)*win.showUI'),
    ('soul.sync(elapsed)','soul.sync(elapsed*4/3)'),
    ('property variant panorama: mark','''property variant panorama: gardenBuffer
        property real showUI: win.showUI
        property real focusTravel: win.shot
        property real presenceMix: win.presenceMix'''),
    ('function tick(dt) {','function tick(dt) {\n        sceneTick(dt)'),
    ('if(engaged) return','quiet=false\n        if(engaged) return'),
    ('FrameAnimation { running: !controlled && win.visible; onTriggered: win.tick(Math.min(frameTime,.05)) }',
     'FrameAnimation { running: !controlled && !capture && win.visible; onTriggered: win.tick(frameTime) }'),
    ('opacity: win.homeLevel','opacity: win.homeLevel*win.panelReveal'),
    ('opacity: win.overlay','opacity: win.overlay*win.showUI'),
    ('enabled: !win.engaged','enabled: !win.engaged && !win.quiet'),
    ('// One gesture enters from Home. The same path reverses at any point.', (here/"garden-hit.qml.inc").read_text()),
    ('onActivated: win.engaged ? win.leave() : win.enter()', 'autoRepeat: false; onActivated: win.activateHome()'),
    ('sequence: "Escape"; onActivated: win.leave()', 'sequence: "Escape"; autoRepeat: false; onActivated: win.backHome()'),
    ('sequence: "Q"; onActivated: Qt.quit()', 'sequence: "Q"; autoRepeat: false; onActivated: win.quitOrMenu()'),
    ('"Afterglow"', '"Understory"'), ('"Mira Vale"', '"Garden sounds"'),
    ('"Gyro, what’s playing?"','"Gyro, where are we?"'),
    ('"Afterglow, by Mira Vale."','"Deep in the Understory."'),
    ('"Would you like to hear the rest of the album?"','"Watch how the petals catch the light."'),
])
shader=(here/"garden.frag").read_text()
material=shader[shader.index("vec3 opal("):shader.index("// The rachis")]
edit(tv/"gyro.frag",[
    ('        ringColor=mat;', (here/"opal.glsl").read_text()),
    ('vec3 silk=mix(vec3(.23,.62,.68),vec3(.55,.56,.84),.5-.5*local.z);','vec3 silk=opal(2.1*local.x+1.3*local.y);'),
    ('body+=vec3(.26,.19,.12)*edge*nz;', 'body+=vec3(.26,.19,.12)*edge*nz; body=mix(body,opal(1.74*local.y+.86*local.x)*.97,.26)+vec3(.045);'),
    ('float plasmaReturn;\n};', '''float plasmaReturn;
    float showUI;
    float focusTravel;
    float presenceMix;
};
layout(binding=1) uniform sampler2D panorama;'''),
    ('void main(){', material+'''void main(){
    vec3 sceneColor=texture(panorama,qt_TexCoord0).rgb;
    if(presenceMix<=0.0001){fragColor=vec4(sceneColor,1.)*qt_Opacity;return;}'''),
    ('return mix(ground.rgb,env*1.5+reflection,setting.x);','''vec2 lookup=clamp(vec2(.50,.49)+v.xy*vec2(.46,-.46),.01,.99);
    vec3 sceneLight=texture(panorama,lookup).rgb;
    return sceneLight*1.27+reflection*.76+env*.25;'''),
    ('bg=mix(ground.rgb,environment(frame,cycle),setting.x);','''float shade=1.-smoothstep(.1,.72,qt_TexCoord0.x);
        bg=sceneColor*mix(1.,mix(.92,.41,shade),showUI)*mix(1.,.57,focusTravel);
        bg*=mix(.81,1.,smoothstep(.32,1.43,l));'''),
    ('fragColor=vec4(rgb,1.)*(qt_Opacity*cut);','fragColor=vec4(mix(sceneColor,rgb,presenceMix),1.)*(qt_Opacity*cut);')
])
edit(tv/"silver.frag",[('return env(ray,3.9);','return .40*env(ray,3.9)+1.25*texture(panorama,clamp(xy+ray.xy*.29,.01,.99)).rgb;')])
