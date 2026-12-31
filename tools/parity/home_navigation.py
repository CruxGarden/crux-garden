"""Collect observations from an installed Qt Home using a disposable API profile."""
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
from household_pair import build_kit
from probes import run


def check_navigation(binary, qt, *flags, **env):
    return check_installed(binary, qt, '--check-home-navigation', *flags, **env)


def check_installed(binary, qt, *flags, **env):
    output = run(binary, *flags, QT_QPA_PLATFORM='offscreen',
                 QT_QUICK_BACKEND='software', QT_FORCE_STDERR_LOGGING='1',
                 DYLD_FRAMEWORK_PATH=str(qt / 'lib'), **env)
    # Home can finish its report before a QML binding fails during teardown.
    # Retain the source location without publishing arbitrary runtime text.
    failure = re.search(r'([a-zA-Z0-9_-]+[.]qml:\d+(?::\d+)?): (TypeError|ReferenceError):', output)
    if failure:
        raise RuntimeError(f'{failure[1]}: {failure[2]}')
    return output


def observe(work):
    # Home CI runs the full service suite when making release archives.
    # Use the same fresh scene and runtime as Atlas for this timed UI probe.
    kit = build_kit(work)
    native, stage = work / 'native', work / 'installed'
    qt = Path(os.environ['QT_HOST'])
    run(qt / 'bin/qt-cmake', '-G', 'Ninja', '-S', kit / 'src/apps/home-desktop',
        '-B', native, f'-DKIT={kit}/src', '-DCMAKE_BUILD_TYPE=Release')
    run('cmake', '--build', native, '--target', 'crux-home', '--parallel', '4')
    run('cmake', '--install', native, '--prefix', stage)
    binary = stage / 'Crux Garden Home.app/Contents/MacOS/Crux Garden Home'
    output = check_navigation(binary, qt)
    report, = [json.loads(line) for line in output.splitlines() if line.startswith('{')]
    projects = check_navigation(binary, qt, '--check-builder', '--ai-off', '--silent')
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
    output = check_navigation(binary, qt, '--check-classic', '--ai-off', '--silent',
                              CRUX_MOOD_FOLDER=str(templates))
    if f'Local template count {len(layouts)}' not in output.splitlines():
        raise RuntimeError('Unexpected Mood template count')
    profiles = check_installed(binary, qt, '--check-profiles', '--ai-off', '--silent')
    conversation, = [json.loads(line) for line in profiles.splitlines() if line.startswith('{')]
    return {**report, **created, **conversation}


if __name__ == '__main__':
    request = json.load(sys.stdin)
    with tempfile.TemporaryDirectory() as scratch:
        data = observe(Path(scratch))
        print(json.dumps({name: data[name] for name in request['tests']}))
