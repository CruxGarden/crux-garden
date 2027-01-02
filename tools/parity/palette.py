"""Export the actual Qt Home colors without maintaining a second tint algorithm."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
TABLE = ROOT / 'apps/home-scene/lighting.json'
CLOCK = ROOT / 'apps/home-scene/solar.json'
ORDER = ('dawn', 'day', 'twilight', 'evening', 'night', 'midnight')


def read_qt(source):
    with tempfile.TemporaryDirectory() as temp:
        view = Path(temp) / 'PanelColors.qml'
        shutil.copyfile(source / 'tv/Palettes.js', view.with_name('Palettes.js'))
        shutil.copyfile(Path(__file__).parent / 'probes' / view.name, view)
        probe = subprocess.run(
            [Path(os.environ['QT_HOST']) / 'bin/qml', view],
            env={**os.environ, 'QT_QPA_PLATFORM': 'offscreen', 'QT_QUICK_BACKEND': 'software'},
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=30)
        output = probe.stdout
        if probe.returncode:
            raise ValueError(f'Qt color probe failed: {output[-500:]}')
    record, = [line.split('PALETTE ', 1)[1] for line in output.splitlines() if 'PALETTE ' in line]
    data = json.loads(record)
    mixes = json.loads((ROOT / 'tools/ambience/garden_mixes.json').read_text())
    for key, levels in zip(ORDER, data['levels'], strict=True):
        preset = mixes['daylight' if key == 'day' else key]
        if levels != [preset[channel] for channel in ('air','water','leaves','rain','wildlife')]:
            raise ValueError(f'Qt forest mix differs for {key}')
    if any(i < 0 for _, i in data['stops']):
        raise ValueError('Qt uses a solar material with no matching preset')
    return (dict(zip(ORDER, data['results'], strict=True)),
            [[hour, ORDER[i]] for hour, i in data['stops']],
            [[ORDER[a], ORDER[b], mix] for a, b, mix in data['samples']])


def sync(source, *, write=False):
    current = json.loads(TABLE.read_text())
    # Keep the independent WebGL/Metal scene inputs. Only Qt owns the UI colors.
    surfaces, stops, samples = read_qt(source)
    mixes = json.loads((ROOT / 'tools/ambience/garden_mixes.json').read_text())
    def mix(key):
        preset = mixes['daylight' if key == 'day' else key]
        return [preset[channel] for channel in ('air', 'water', 'leaves', 'rain', 'wildlife')]
    expected = {
        key: dict(name=current[key]['name'], light=current[key]['light'], forest=mix(key), **colors)
        for key, colors in surfaces.items()
    }
    if write:
        TABLE.write_text(json.dumps(expected, indent=2) + '\n')
        CLOCK.write_text(json.dumps(stops, indent=2) + '\n')
        return
    schedule_changed = json.loads(CLOCK.read_text()) != stops
    if current != expected or schedule_changed:
        changed = [key for key in ORDER if current.get(key) != expected[key]]
        if schedule_changed:
            changed.append('solar schedule')
        raise ValueError(f'Home colors differ from Qt in {changed}. '
                         'Run python3 tools/parity/palette.py KIT/src --write')
    return samples


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Prepared Home source kit src directory')
    parser.add_argument('--write', action='store_true', help='Replace the shared UI colors')
    args = parser.parse_args()
    sync(args.source, write=args.write)
