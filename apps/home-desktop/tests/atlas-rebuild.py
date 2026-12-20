"""Time Home, Apps and Library during a private Atlas rebuild on macOS or Linux."""
import argparse
import asyncio
import json
import math
from pathlib import Path
import resource
import shutil
import sqlite3
import statistics
import subprocess
import sys
import tempfile
import time


def prepare(trial, home, empty):
    source = trial / 'Home-v1'
    if (not trial.name.startswith('Garden-Trial-') or
            (trial / '.scale-atlas').read_text() != 'Expeditions 100K\n' or
            source.is_symlink() or (source / 'owner.lock').exists() or
            not (source / 'objects').is_dir() or any((source / 'objects').iterdir())):
        raise ValueError('Expected a closed, packed scale-atlas fixture')
    if shutil.disk_usage(home).free < 12 * 1024**3 + 2 * (source / 'files.db').stat().st_size:
        raise ValueError('Insufficient space to rebuild the trial')
    for name in ('files.version', 'files.db', 'objects.db'):
        path = source / name
        wal = source / (name + '-wal')
        if path.is_symlink() or not path.is_file() or (wal.exists() and wal.stat().st_size):
            raise ValueError('Expected closed local trial files')
        if sys.platform == 'darwin':
            subprocess.run(['cp', '-c', path, home / name], check=True)
        else:
            shutil.copyfile(path, home / name)
    (home / 'objects').mkdir()
    with sqlite3.connect(home / 'files.db') as db:
        sealed = db.execute('SELECT nodes FROM home_atlas_cache WHERE id=1').fetchone()
        if not sealed or sealed[0] < 100000:
            raise ValueError('Run the scale probe to completion first')
        db.execute('DELETE FROM home_atlas_cache')
        if empty:
            for name in ('home_atlas_progress', 'atlas_names', 'atlas_slots', 'atlas_summary',
                         'atlas_links', 'atlas_tags', 'atlas_nodes'):
                db.execute('DROP TABLE ' + name)
    db.close()
    return sealed[0]


async def measure(proc, count):
    async def read():
        return json.loads(await asyncio.wait_for(proc.stdout.readline(), timeout=300))

    def send(number, op, **args):
        request = dict(v=1, id=number, op=op, **args)
        proc.stdin.write((json.dumps({'navigation': request}) + '\n').encode())

    if not (await read()).get('web'):
        raise RuntimeError('Home did not start')
    send(1, 'hello')
    ids = (await read())['navigation']['ids']
    send(2, 'map', windowed=True)
    if (await read()).get('atlasBuilding') is not True:
        raise RuntimeError('Missing preparation signal')
    start = time.monotonic()
    samples = []
    number = 3
    while True:
        name = ('home', 'apps', 'library')[number % 3]
        sent = time.monotonic()
        send(number, 'open', gardenId=ids[name])
        reply = await read()
        if reply.get('atlasBuilding') is False:
            branch = (await read())['navigation']
            if branch['id'] != 2 or branch['result']['window']['count'] != count:
                raise RuntimeError('Projection changed during rebuild')
            elapsed = time.monotonic() - start
            reply = await read()
            complete = True
        else:
            complete = False
        nav = reply['navigation']
        if nav['id'] != number or nav['result']['role'] != name or nav['result']['status'] != 'ready':
            raise RuntimeError('Misdirected shell request')
        if complete:
            break
        samples.append(1000 * (time.monotonic() - sent))
        number += 1
        await asyncio.sleep(0.035)
    if len(samples) < 3:
        raise RuntimeError('Missing independent route replies')
    samples.sort()
    return dict(identities=count, branch_s=elapsed, requests=len(samples),
                median_ms=statistics.median(samples), p95_ms=samples[math.ceil(len(samples)*0.95)-1],
                worst_ms=samples[-1])


async def run(kit, home, count):
    start = time.monotonic()
    proc = await asyncio.create_subprocess_exec(
        'node', '--jitless', '--max-old-space-size=128', kit / 'runtime/home.cjs', home, 'off', 'home',
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, limit=1024 * 1024)
    try:
        result = await measure(proc, count)
        proc.stdin.close()
        if await asyncio.wait_for(proc.wait(), timeout=30):
            raise RuntimeError('Owner did not exit cleanly')
    finally:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()
    result['elapsed_s'] = time.monotonic() - start
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('trial', type=Path)
    parser.add_argument('kit', type=Path)
    parser.add_argument('--empty', action='store_true', help='Remove derived tables on the copy before timing')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='atlas-build-') as work:
        home = Path(work) / 'Home-v1'
        home.mkdir()
        count = prepare(args.trial.resolve(), home, args.empty)
        before = resource.getrusage(resource.RUSAGE_CHILDREN)
        result = asyncio.run(run(args.kit.resolve(), home, count))
        after = resource.getrusage(resource.RUSAGE_CHILDREN)
        result['cpu_s'] = after.ru_utime + after.ru_stime - before.ru_utime - before.ru_stime
        result['peak_mib'] = after.ru_maxrss / (1048576 if sys.platform == 'darwin' else 1024)
        print(json.dumps({k: round(v, 2) for k, v in result.items()}))
