"""Build the opt-in Qt preview from current sources and observe its navigation model."""
import json
import os
from pathlib import Path
import sys
import tempfile
from probes import run


def observe(work, ui):
    kit = work / 'kit'
    run('apps/home-desktop/source-kit', kit)
    if ui:
        source = kit / 'src/apps/home-desktop'
        with (source / 'CMakeLists.txt').open('a') as cmake:
            cmake.write("\nfind_package(Qt6 REQUIRED COMPONENTS Test)\n"
                        "target_link_libraries(crux-home PRIVATE Qt6::Test)\n")
        header = source / 'garden-view/View.h'
        probe = Path(__file__).parent / 'probes/garden.h'
        header.write_text(probe.read_text() + header.read_text().replace(
            '    QVariant observed;', '    return observeGarden(window);\n    QVariant observed;'))
    native = work / 'native'
    qt = Path(os.environ['QT_HOST'])
    run(qt / 'bin/qt-cmake', '-G', 'Ninja', '-S', kit / 'src/apps/home-desktop',
        '-B', native, f'-DKIT={kit}/src', '-DHOME_GARDEN_VIEW=ON', '-DCMAKE_BUILD_TYPE=Release')
    run('cmake', '--build', native, '--target', 'crux-home', '--parallel', '4')
    binary = native / 'Crux Garden Home.app/Contents/MacOS/Crux Garden Home'
    output = run(binary, '--view-check', '--view-probe', QT_QPA_PLATFORM='offscreen',
                 QT_QUICK_BACKEND='software', QML_IMPORT_PATH=str(native / 'plasma/qml'))
    observations = [json.loads(line) for line in output.splitlines() if line.startswith('{')]
    if len(observations) != 1:
        raise ValueError('Expected one Garden View report')
    result = observations[0]
    if ui:
        extra = run(binary, '--view-check', '--view-probe', '--files',
                    QT_QPA_PLATFORM='offscreen', QT_QUICK_BACKEND='software',
                    QML_IMPORT_PATH=str(native / 'plasma/qml'))
        result.update(json.loads(next(line for line in extra.splitlines() if line.startswith('{'))))
    return result


if __name__ == '__main__':
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as scratch:
        work = Path(scratch)
        if request['level'] == 'logic' and os.environ.get('GARDEN_BUILD_OUTPUT'):
            work = Path(os.environ['GARDEN_BUILD_OUTPUT']).resolve()
            work.mkdir(parents=True, exist_ok=False)
        data = observe(work, request['level'] == 'ui')
        print(json.dumps({name: data[name] for name in request['tests']}))
