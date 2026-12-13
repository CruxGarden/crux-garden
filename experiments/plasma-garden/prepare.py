"""Generate an isolated native Home experiment from an existing prepared source kit."""
from pathlib import Path
import shutil
import subprocess
import sys

here = Path(__file__).resolve().parent
root = here.parents[1]
kit, out = [Path(p).resolve() for p in sys.argv[1:]]
if not (kit / "tv/Home.qml").is_file() or root in out.parents or out == root:
    raise SystemExit("Pass a prepared kit and a scratch output folder outside the repository")
if out in kit.parents or out == kit or (out.exists() and not (out/".understory").exists() and any(out.iterdir())):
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
    link = out / name
    if not link.exists():
        link.symlink_to(kit/name)
    if link.resolve() != (kit/name).resolve():
        raise ValueError("Build folder already references a different source kit")
for name in ("Garden.qml","garden.frag","garden.h","idle.h"):
    shutil.copy(here/name,desktop)

def edit(path, pairs):
    text = path.read_text()
    for before,after in pairs:
        if before not in text:
            raise ValueError(f"{path.name} needs review at {before}")
        text = text.replace(before,after)
    path.write_text(text)

edit(desktop/"package-mac",[
    ('Crux Garden Home', 'Crux Garden Understory'),
    ('Crux-Garden-Home.dmg','Crux-Garden-Understory.dmg')
])
edit(desktop/"CMakeLists.txt",[
    ('Crux Garden Home','Crux Garden Understory'),
    ('QuickControls2)', 'QuickControls2 Qt6::Multimedia)'),
    ('garden.crux.Home','garden.crux.PlasmaGarden'),
    ('file(GLOB assets', '''configure_file(Garden.qml "${scene}/Garden.qml" COPYONLY)
configure_file(garden.frag "${scene}/garden.frag" COPYONLY)
foreach(weather IN ITEMS understory.wav storm.wav weather.json)
  configure_file("${KIT}/${weather}" "${scene}/${weather}" COPYONLY)
endforeach()
file(GLOB assets'''),
    ('"${scene}/*.png"', '"${scene}/*.png" "${scene}/*.wav"'),
    ('FILES "${scene}/gyro.frag"','FILES "${scene}/garden.frag" "${scene}/gyro.frag"')
])
edit(desktop/"main.cpp",[
    ('app.setApplicationName("Crux Garden Home")','app.setApplicationName("Crux Garden Understory")'),
    ('#include <QTimer>', '#include <QTimer>\n#include "garden.h"\n#include "idle.h"'),
    ('engine.load(QUrl', '''const auto args = app.arguments();
    const bool capture = args.contains("--film") || args.contains("--still") || args.contains("--benchmark");
    const bool idleTour = args.contains("--idle-tour");
    const int option = args.indexOf("--idle-seconds");
    bool valid = true;
    const int timeout = option < 0 ? (idleTour ? 3 : 0) : args.value(option+1).toInt(&valid);
    if (!valid || timeout < 0) {
        qWarning() << "Expected a nonnegative whole number for --idle-seconds";
        return 15;
    }
    context->setContextProperty("idleSeconds",timeout);
    context->setContextProperty("idleTour",idleTour);
    context->setContextProperty("capture",capture);
    context->setContextProperty("noLamp",args.contains("--unlit"));
    context->setContextProperty("noGyro",args.contains("--forest"));
    QFile profile(":/weather.json");
    if (!profile.open(QFile::ReadOnly)) return 14;
    const auto samples = QJsonDocument::fromJson(profile.readAll()).toVariant().toList();
    if (samples.size()!=24*30) return 14;
    context->setContextProperty("weatherProfile",samples);
    context->setContextProperty("weatherTour",args.contains("--weather-tour"));
    context->setContextProperty("noWeather",args.contains("--calm"));
    context->setContextProperty("tour",args.contains("--tour"));
    context->setContextProperty("startHome",timeout>0 || args.contains("--home") || args.contains("--smoke-test"));
    context->setContextProperty("silent",args.contains("--silent") || args.contains("--smoke-test"));
    context->setContextProperty("maxGardenWidth",args.contains("--eco")?800:args.contains("--hd")?1920:1280);
    engine.load(QUrl'''),
    ('    return app.exec();','''    if (capture) return gardenCapture(window,args);
    if (timeout>0 && !idleTour) new GardenActivity(window);
    if (!args.contains("--smoke-test")) {
        auto sounds = soundscape(window);
        if (args.contains("--audio-check")) {
            QTimer::singleShot(2500, window, [window,sounds] {
                const bool ok = sounds.first->isPlaying() && sounds.second->status()==QSoundEffect::Ready
                    && (!window->property("weatherActive").toBool() || sounds.second->isPlaying());
                qInfo() << "Forest audio and storm ready" << ok;
                QCoreApplication::exit(ok ? 0 : 13);
            });
        }
    }
    return app.exec();''')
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
edit(tv/"Home.qml",entrance+[
    (icon,(here/"icons.qml.inc").read_text()),
    ('opacity: win.phrase(modelData[0],modelData[1])','opacity: tour ? 0 : win.phrase(modelData[0],modelData[1])'),
    ('parent.width*.34','parent.width*win.cycle/24'),
    ('"M7 4 L20 12 L7 20 Z"', 'win.muted ? "M7 4 L20 12 L7 20 Z" : "M7 5 H10 V19 H7 Z M14 5 H17 V19 H14 Z"'),
    ('title: "Crux Garden Home"', 'title: "Crux Garden · Understory"'),
    ('property bool muted: true',(here/"garden-controls.qml.inc").read_text()),
    ('    Orb {',(here/"garden-view.qml.inc").read_text()+'    Orb {'),
    ('center: Qt.vector2d(.726-.226*win.shot,.411-.025*win.shot)','center: win.lampPosition'),
    ('iconScale: .733+.179*win.shot','iconScale: (.233+.043*Math.cos(win.angle))*(1-win.showUI) + (.733+.179*win.shot)*win.showUI'),
    ('iconScale: (.233+.043','iconScale: (.267+.033'),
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
    ('sequence: "Escape"; onActivated: win.leave()', 'sequence: "Escape"; onActivated: win.engaged ? win.leave() : win.toggleHome()'),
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
