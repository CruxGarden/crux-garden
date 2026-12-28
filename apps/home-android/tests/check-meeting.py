"""Check a packaged APK against the TV meeting helper with the standard disposable AVD.

Use the Android trial SDK, Node 22 and Python 3.12. Set CG_TV_CALL_EXCHANGE
to the synthetic check-exchange executable. Set CG_IOS_MEETING_CHECK to the
Swift meeting fixture to add a mixed three-way exchange. The final pair uses
muted Playwright Chromium with fake AV, and emits VISIT_PAIR_MEDIA after
both peers receive and release their tracks. No private inputs.
"""
import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[3]
TESTS = Path(__file__).resolve().parent
TV = Path(os.environ['CG_TV_CALL_EXCHANGE']).resolve(strict=True)
if 'QT_HOST' in os.environ:
    os.environ['QT_PLUGIN_PATH'] = str(Path(os.environ['QT_HOST']) / 'plugins')
if 'OPENSSL_ROOT_DIR' in os.environ:
    os.environ['DYLD_LIBRARY_PATH'] = str(Path(os.environ['OPENSSL_ROOT_DIR']) / 'lib')
spec = importlib.util.spec_from_file_location('avd', ROOT / 'tools/parity/android-trial.py')
avd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(avd)


def run(*args, timeout=240):
    subprocess.run(args, cwd=ROOT, timeout=timeout, check=True)


def check(out):
    avd.call('push', out / 'test.jar', '/data/local/tmp/fixture.jar')
    avd.call('push', out / 'app/GardenTrial.apk', '/data/local/tmp/trial.apk')
    avd.call('shell', 'chmod', '444', '/data/local/tmp/fixture.jar', '/data/local/tmp/trial.apk')
    run('node', TESTS / 'VisitMeetingCheck.mjs', TV, avd.ADB, '-s', avd.SERIAL, 'shell', '-T',
        'CLASSPATH=/data/local/tmp/fixture.jar:/data/local/tmp/trial.apk app_process / garden.crux.home.VisitMeetingDeviceKt')


with tempfile.TemporaryDirectory(prefix='garden-call-') as scratch:
    work = Path(scratch)
    # Check Qt's TLS provider before starting an emulator.
    run(TV)
    compiler = ['bash', os.environ['KOTLINC']] if 'KOTLINC' in os.environ else ['kotlinc']
    build = work / 'app'
    platform = avd.SDK / 'platforms/android-35/android.jar'
    run(TESTS.parent / 'trial/build', build)
    run(*compiler, TESTS / 'VisitMeetingDevice.kt', '-cp', f'{build}/trial.jar:{platform}',
        f'-Xfriend-paths={build}/trial.jar', '-d', work / 'driver.jar')
    run(avd.SDK / 'build-tools/36.0.0/d8', '--min-api', '30', '--lib', platform,
        '--classpath', build / 'trial.jar', '--output', work / 'test.jar', work / 'driver.jar')
    avd.check = check
    avd.trial(work, work)
