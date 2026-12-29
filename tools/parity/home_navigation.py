"""Collect observations from an installed Qt Home using a disposable API profile."""
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
from probes import run


def observe(work):
    kit, native, stage = work / 'kit', work / 'native', work / 'installed'
    run('apps/home-desktop/source-kit', kit, '--home-service')
    qt = Path(os.environ['QT_HOST'])
    run(qt / 'bin/qt-cmake', '-G', 'Ninja', '-S', kit / 'src/apps/home-desktop',
        '-B', native, f'-DKIT={kit}/src', '-DCMAKE_BUILD_TYPE=Release')
    run('cmake', '--build', native, '--target', 'crux-home', '--parallel', '4')
    run('cmake', '--install', native, '--prefix', stage)
    binary = stage / 'Crux Garden Home.app/Contents/MacOS/Crux Garden Home'
    output = run(binary, '--check-home-navigation', QT_QPA_PLATFORM='offscreen',
                 QT_QUICK_BACKEND='software', DYLD_FRAMEWORK_PATH=str(qt / 'lib'))
    report, = [json.loads(line) for line in output.splitlines() if line.startswith('{')]
    projects = run(binary, '--check-home-navigation', '--check-builder', '--ai-off', '--silent',
                   QT_QPA_PLATFORM='offscreen', QT_QUICK_BACKEND='software', DYLD_FRAMEWORK_PATH=str(qt / 'lib'))
    created, = [json.loads(line) for line in projects.splitlines() if line.startswith('{')]
    # Exercise every layout without requiring the owner's personal images.
    templates = work / 'Moods'
    templates.mkdir()
    recipes = json.loads((Path(__file__).parents[1] / 'home-moods/collection.json').read_text())
    work_styles = json.loads((Path(__file__).parents[1] / 'home-moods/professional.json').read_text())
    layouts = {entry['layout']: entry for entry in [*recipes.values(), *work_styles]}
    for key, entry in {**layouts, 'invalid': {'layout': 'https://example.invalid'}}.items():
        (templates / f'{key}.json').write_text(json.dumps({'version': 1, **entry}))
        if entry not in work_styles:
            shutil.copyfile(kit / 'src/apps/home-desktop/garden-view/classic/home.png', templates / f'{key}.png')
    output = run(binary, '--check-home-navigation', '--check-classic', '--ai-off', '--silent',
                 CRUX_MOOD_FOLDER=str(templates), QT_QPA_PLATFORM='offscreen',
                 QT_QUICK_BACKEND='software', DYLD_FRAMEWORK_PATH=str(qt / 'lib'))
    if f'Local template count {len(layouts)}' not in output.splitlines():
        raise RuntimeError('Unexpected Mood template count')
    return {**report, **created}


if __name__ == '__main__':
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as scratch:
        data = observe(Path(scratch))
        print(json.dumps({name: data[name] for name in request['tests']}))
