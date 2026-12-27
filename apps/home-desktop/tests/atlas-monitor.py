"""Run an isolated Qt Atlas check, sampling CPU seconds and concurrent RSS on macOS."""
import argparse
import csv
import os
from pathlib import Path
import subprocess
import sys
import time


def measure(build, trial, count, after_startup, *, mode=None, trace_frames=False, search_delay=False):
    prefix = Path(build)
    cache = (prefix / 'CMakeCache.txt').read_text().splitlines()
    pinned = next(line.split('=', 1)[1] for line in cache if line.startswith('HOME_GARDEN_TRIAL:PATH='))
    photos = mode in ('--atlas-preview-frames', '--atlas-excerpts')
    marker = trial / ('.atlas-photos' if photos else '.scale-atlas')
    if not pinned or Path(pinned).resolve() != trial or not marker.is_file():
        raise ValueError('The Qt build must be pinned to this scratch database')
    exe = prefix / 'installed/Crux Garden Home.app/Contents/MacOS/Crux Garden Home'
    if photos and (count != 2000 or marker.read_text() != 'Camera 2000\n' or after_startup):
        raise ValueError('Expected the 2,000-photo Camera trial')
    if (trial / 'Home-v1/owner.lock').exists():
        raise ValueError('Close the trial first')
    check = ['--check-atlas-photos'] if photos else [
        '--check-atlas-import', f'--atlas-files={count}', '--atlas-tags']
    command = [str(exe), *check, '--ai-off', '--midnight', '--calm', '--silent']
    if after_startup:
        command.append('--atlas-after-startup')
    if trace_frames:
        command.append('--atlas-trace-frames')
    if search_delay:
        command.append('--atlas-search-delay')
    if mode:
        command.append(mode)
    # A restricted host can deny ps. Check before opening a window or
    # truncating the previous sample files.
    inspect = ['ps', '-axo', 'pid=,ppid=,time=,rss=']
    subprocess.run(inspect, check=True, stdout=subprocess.DEVNULL)
    with open(f'{count}-qt.log', 'wb') as log, open(f'{count}-stats.csv', 'w') as stats:
        rows = csv.writer(stats)
        rows.writerow(['seconds', 'qt_cpu_s', 'children_cpu_s', 'qt_rss', 'children_rss', 'log_bytes'])
        start = time.monotonic()
        proc = subprocess.Popen(command, stdout=log, stderr=log)
        times = {}
        while proc.poll() is None:
            rss = [0, 0]
            # ps reports cumulative CPU seconds on macOS. The API is a direct
            # child. Store log byte offsets to locate the frame test intervals.
            sample = subprocess.check_output(inspect, text=True)
            for line in sample.splitlines():
                pid, parent, elapsed, kib = line.split()
                if proc.pid not in (int(pid), int(parent)):
                    continue
                seconds = 0
                for component in elapsed.split(':'):
                    seconds = seconds * 60 + float(component)
                # A child exiting between samples can appear as zero CPU
                # and zero RSS in ps. Keep its already consumed CPU time.
                times[int(pid)] = max(times.get(int(pid), 0), seconds)
                rss[int(int(pid) != proc.pid)] += int(kib) * 1024
            if not rss[0]:
                time.sleep(0.2)
                continue
            main = times.get(proc.pid, 0)
            children = sum(seconds for pid, seconds in times.items() if pid != proc.pid)
            rows.writerow([time.monotonic() - start, main, children,
                           *rss, os.fstat(log.fileno()).st_size])
            stats.flush()
            time.sleep(0.2)
        return proc.wait()


def report(count):
    log = Path(f'{count}-qt.log').read_bytes()
    with open(f'{count}-stats.csv') as stats:
        rows = csv.reader(stats)
        next(rows)
        data = [list(map(float, r)) for r in rows]
    if not data:
        return

    def sample(marker):
        offset = log.find(marker)
        if offset >= 0:
            return next((r for r in data if r[-1] > offset), None)

    def mib(peak):
        return round(peak / 2**20)

    print('Peak RSS MiB (Qt, children, simultaneous total)',
          mib(max(r[3] for r in data)), mib(max(r[4] for r in data)),
          mib(max(r[3] + r[4] for r in data)))
    first = sample(b'Atlas open ms')
    if first:
        print('Approximate launch to Atlas seconds', round(first[0], 2))
    # Qt can quit before the next ps sample. In that case use the last
    # sample inside the measured interval, never a later run or a zero.
    def last_sample(marker):
        return (sample(marker) or data[-1]) if marker in log else None

    for phase, start, end in [
        ('Launch', [0, 0, 0], first),
        ('Search', sample(b'Search start active'), last_sample(b'Search end active')),
        ('Meta', sample(b'Meta preview start active'), last_sample(b'Meta preview end')),
        ('Split', sample(b'Split Atlas pixels'), sample(b'Split 3D and 2D FPS')),
        ('Branches', sample(b'"Expeditions"'), sample(b'Branch changes FPS')),
        ('Motion', sample(b'Branch changes FPS'), sample(b'2D FPS')),
    ]:
        if start and end and end[0] > start[0]:
            elapsed = end[0] - start[0]
            print(phase, 'CPU % of one core (Qt, children)',
                  *(round(100 * (end[i] - start[i]) / elapsed, 1) for i in (1, 2)))
    if b'Atlas missed initial open deadline' in log:
        print('Missed initial deadline. Later measurements describe recovery only.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('build', type=Path)
    parser.add_argument('trial', type=Path)
    parser.add_argument('count', type=int)
    parser.add_argument('--atlas-after-startup', action='store_true')
    parser.add_argument('--atlas-trace-frames', action='store_true')
    parser.add_argument('--atlas-search-delay', action='store_true')
    tests = parser.add_mutually_exclusive_group()
    for option in ('--files-date-frames', '--files-compound-frames', '--atlas-preview-frames', '--atlas-excerpts', '--atlas-date-frames', '--atlas-sparse-frames', '--atlas-compound-frames', '--atlas-filter-frames', '--atlas-search-frames', '--atlas-panes'):
        tests.add_argument(option, action='store_const', const=option, dest='mode')
    args = parser.parse_args()
    if args.atlas_search_delay and args.mode not in ('--atlas-date-frames', '--atlas-sparse-frames', '--atlas-compound-frames', '--atlas-filter-frames', '--atlas-search-frames'):
        parser.error('--atlas-search-delay needs a frame test')
    status = measure(args.build.resolve(), args.trial.resolve(), args.count,
                     args.atlas_after_startup, mode=args.mode,
                     trace_frames=args.atlas_trace_frames, search_delay=args.atlas_search_delay)
    report(args.count)
    sys.exit(status)
