"""Exercise lost edit acknowledgements and a different Home during Qt Retry.

Use only the closed 100K Expeditions seed. All writes, including the profile
substitution, are confined to private temporary copies.
"""
import argparse
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import time


def exchange(first, second, spare):
    # Qt retains the lock. Move each closed owner's entire state together,
    # including any uncheckpointed SQLite sidecars after the forced exit.
    if not (first / 'owner.lock').is_file() or (second / 'owner.lock').exists():
        raise RuntimeError('Unexpected trial lock state')
    spare.mkdir()
    for source, target in ((first, spare), (second, first), (spare, second)):
        for item in list(source.iterdir()):
            if item.name != 'owner.lock':
                item.rename(target / item.name)
    spare.rmdir()


def check(exe, kit, trial, work, still):
    active = trial / 'Home-v1'
    work = work / ('still' if still else 'motion')
    work.mkdir()
    other = work / 'other'
    other.mkdir()
    subprocess.run(['node', kit / 'runtime/home.cjs', other, 'off', 'home'],
                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, check=True, timeout=30)
    command = [exe, '--check-atlas-import', '--atlas-folder-cold', '--atlas-owner-exit',
               '--atlas-profile-change', '--atlas-interrupted-edit', '--ai-off', '--silent']
    if still:
        command.append('--reduce-motion')
    env = dict(os.environ, QT_QPA_PLATFORM='offscreen', QT_QUICK_BACKEND='software')
    log = work / 'trial.log'
    with log.open('wb') as output, subprocess.Popen(
        command, cwd=work, env=env, stdout=output, stderr=subprocess.STDOUT
    ) as app:
        try:
            for signal, marker in ((b'Ready for replacement profile', 'replacement-ready'),
                                   (b'Changed profile refused', 'original-ready')):
                end = time.monotonic() + 60
                while signal not in log.read_bytes():
                    if app.poll() is not None or time.monotonic() > end:
                        raise RuntimeError(f'Trial stopped before {marker}, status {app.poll()}')
                    time.sleep(0.05)
                exchange(active, other, work / 'swap')
                (work / marker).touch(exist_ok=False)
            if app.wait(timeout=60) or b'Recovered committed rename' not in log.read_bytes():
                raise RuntimeError(f'Failed recovery, status {app.returncode}')
        finally:
            if app.poll() is None:
                app.kill()
                app.wait()
            print(log.read_text(errors='replace'))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('trial', type=Path)
    parser.add_argument('kit', type=Path)
    args = parser.parse_args()
    kit = args.kit.resolve()
    source = Path(__file__).resolve().parent
    clone = runpy.run_path(str(source / 'scale-atlas.py'))['create']
    with tempfile.TemporaryDirectory(prefix='atlas-retry-') as directory:
        base = Path(directory).resolve()
        pinned = clone(args.trial.resolve(), base)
        build, dest = base / 'build', base / 'installed'
        subprocess.run(['cmake', '-S', source.parent, '-B', build, '-G', 'Ninja',
                        '-DCMAKE_BUILD_TYPE=Release', f'-DKIT={kit}',
                        f'-DHOME_GARDEN_TRIAL={pinned}'], check=True)
        subprocess.run(['cmake', '--build', build, '--target', 'crux-home', '--parallel', '4'], check=True)
        subprocess.run(['cmake', '--install', build, '--prefix', dest], check=True)
        exe = dest / ('Crux Garden Home.app/Contents/MacOS/Crux Garden Home'
                      if sys.platform == 'darwin' else 'bin/crux-home')
        check(exe, kit, pinned, base, False)
        pinned.rename(base / 'used')
        clone(args.trial.resolve(), base).rename(pinned)
        check(exe, kit, pinned, base, True)


if __name__ == '__main__':
    main()
