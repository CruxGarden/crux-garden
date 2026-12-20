"""Time Home, Apps and Library during a private Atlas rebuild on macOS or Linux."""
import argparse
import asyncio
from contextlib import closing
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
                         'atlas_links', 'atlas_tags', 'atlas_calendar', 'atlas_nodes'):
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


async def launch(kit, home):
    return await asyncio.create_subprocess_exec(
        'node', '--jitless', '--max-old-space-size=128', kit / 'runtime/home.cjs', home, 'off', 'home',
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, limit=1024 * 1024)

async def interrupt(kit, home):
    # Only called with the disposable copy created by prepare(). Terminate
    # the whole owner while its worker has a partial projection on disk.
    proc = await launch(kit, home)
    try:
        if not json.loads(await asyncio.wait_for(proc.stdout.readline(), timeout=30)).get('web'):
            raise RuntimeError('Home did not start')
        proc.stdin.write(b'{"navigation":{"v":1,"id":1,"op":"map","windowed":true}}\n')
        if not json.loads(await asyncio.wait_for(proc.stdout.readline(), timeout=30)).get('atlasBuilding'):
            raise RuntimeError('Missing preparation signal')
        deadline = time.monotonic() + 300
        with closing(sqlite3.connect((home / 'files.db').as_uri() + '?mode=ro', uri=True)) as reader:
            while time.monotonic() < deadline and proc.returncode is None:
                if (reader.execute('SELECT 1 FROM home_atlas_cache WHERE id=2').fetchone() and
                        reader.execute("SELECT 1 FROM sqlite_schema WHERE name='atlas_nodes'").fetchone()):
                    item = reader.execute('SELECT id FROM atlas_nodes WHERE original=1 LIMIT 1').fetchone()
                    if item:
                        break
                await asyncio.sleep(0.01)
            else:
                raise RuntimeError('Missed the interrupted build')
    finally:
        if proc.returncode is None:
            proc.kill()
        await proc.wait()

    with closing(sqlite3.connect(home / 'files.db')) as db, db:
        if db.execute('SELECT id FROM home_atlas_cache').fetchall() != [(2,)]:
            raise RuntimeError('Expected only a partial projection')
        revoked = db.execute("""UPDATE dimensions SET deleted=CURRENT_TIMESTAMP
            WHERE target_id=? AND type='garden' AND kind='membership' AND deleted IS NULL""", item)
        if revoked.rowcount != 1 or db.execute('SELECT 1 FROM home_atlas_cache').fetchone():
            raise RuntimeError('Expected membership loss to invalidate preparation')
    return item


async def run(kit, home, count):
    start = time.monotonic()
    proc = await launch(kit, home)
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
    parser.add_argument('--interrupt', action='store_true', help='Kill a partial build and revoke one file on the copy')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='atlas-build-') as work:
        home = Path(work) / 'Home-v1'
        home.mkdir()
        count = prepare(args.trial.resolve(), home, args.empty)
        if args.interrupt:
            revoked = asyncio.run(interrupt(args.kit.resolve(), home))
            count -= 1
        before = resource.getrusage(resource.RUSAGE_CHILDREN)
        result = asyncio.run(run(args.kit.resolve(), home, count))
        after = resource.getrusage(resource.RUSAGE_CHILDREN)
        if args.interrupt:
            with closing(sqlite3.connect(home / 'files.db')) as db:
                if (db.execute('SELECT nodes FROM home_atlas_cache WHERE id=1').fetchone() != (count,) or
                        db.execute('SELECT 1 FROM atlas_nodes WHERE id=?', revoked).fetchone()):
                    raise RuntimeError('Revoked item survived recovery')
            print('Recovered the interrupted build and excluded the revoked identity')
        result['cpu_s'] = after.ru_utime + after.ru_stime - before.ru_utime - before.ru_stime
        result['peak_mib'] = after.ru_maxrss / (1048576 if sys.platform == 'darwin' else 1024)
        print(json.dumps({k: round(v, 2) for k, v in result.items()}))
