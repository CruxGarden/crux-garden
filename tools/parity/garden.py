"""Exercise Garden navigation with fresh Qt, Swift or Kotlin builds."""
import json
import os
from pathlib import Path
import sys
import tempfile
from probes import PROBES, ROOT, run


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


def mobile(work, target):
    # Keep fixture indices at the probe boundary. Both clients receive opaque
    # identifiers and the hierarchy, independently of the expected answers.
    rows = json.loads((ROOT / 'apps/home-desktop/garden-view/sample.json').read_text())
    fixture = work / 'garden.tsv'
    with fixture.open('w', encoding='utf-8') as stream:
        for index, row in enumerate(rows):
            title = row['title']
            if not title.isprintable():
                raise ValueError('Use printable titles in the Garden sample')
            parent = row['parent']
            links = ','.join(f"item-{link}" for link in row.get('uses', []))
            print(f'item-{index}', '' if parent == -1 else f'item-{parent}',
                  int(row.get('garden', False)), links, title, sep='\t', file=stream)
    if target == 'ios':
        model = 'apps/home-ios/GardenNavigation.swift'
        run('xcrun', '--sdk', 'iphoneos', 'swiftc', '-target', 'arm64-apple-ios17.0', '-typecheck', model)
        run('swiftc', model, PROBES / 'garden/main.swift', '-o', work / 'navigation')
        return json.loads(run(work / 'navigation', fixture))
    if target == 'android':
        compiler = ['bash', os.environ['KOTLINC']] if 'KOTLINC' in os.environ else ['kotlinc']
        run(*compiler, 'apps/home-android/GardenNavigation.kt', PROBES / 'garden/Garden.kt',
            '-include-runtime', '-d', work / 'navigation.jar')
        return json.loads(run('java', '-jar', work / 'navigation.jar', fixture))
    raise ValueError('Unsupported navigation target')


if __name__ == '__main__':
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as scratch:
        work = Path(scratch)
        if request['target'] != 'desktop':
            if request['level'] != 'logic':
                raise ValueError('Mobile screen evidence is still pending')
            data = mobile(work, request['target'])
        else:
            if request['level'] == 'logic' and os.environ.get('GARDEN_BUILD_OUTPUT'):
                work = Path(os.environ['GARDEN_BUILD_OUTPUT']).resolve()
                work.mkdir(parents=True, exist_ok=False)
            data = observe(work, request['level'] == 'ui')
        print(json.dumps({name: data[name] for name in request['tests']}))
