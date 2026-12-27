"""Diagnose the installed x86 call window before booting the offline VM."""
import re
import subprocess
import sys

IMAGE = 'localhost/crux-garden/home:poc'

# Run the same unprivileged binary from the completed OS image. Cage supplies
# the private Wayland socket. No devices, owner directory, input or network.
# Keep the outer shell alive so Cage's child never has PID 1 as its parent.
SESSION = r"""
umask 077
echo "TV session started"
engine=/usr/lib64/qt6/libexec/QtWebEngineProcess
if ! test -x "$engine"; then
  echo "TV engine unavailable"
elif ! /lib64/ld-linux-x86-64.so.2 --list "$engine" >/dev/null 2>&1; then
  echo "TV engine library check failed"
fi
HOME=$(mktemp -d)
export HOME
export XDG_RUNTIME_DIR="$HOME"
export WLR_BACKENDS=headless WLR_HEADLESS_OUTPUTS=1 WLR_RENDERER=pixman
timeout -k 2 18 cage -m last -- /bin/bash -ceu '
  echo "TV display ready"
  env -i HOME="$HOME" XDG_RUNTIME_DIR="$XDG_RUNTIME_DIR" WAYLAND_DISPLAY="$WAYLAND_DISPLAY" \
    PATH=/usr/bin:/bin LANG=C.UTF-8 XDG_SESSION_TYPE=wayland CRUX_OS_SESSION=1 \
    QT_QPA_PLATFORM=wayland QT_WAYLAND_DISABLE_WINDOWDECORATION=1 \
    QT_FORCE_STDERR_LOGGING=1 QT_LOGGING_RULES="*.info=true" \
    /usr/libexec/crux-home/crux-tv-call || echo "TV helper exited $?"
' </dev/null
"""

# No raw process output, file paths, display addresses or page contents in CI.
def diagnosis(result):
    log = result.stdout.lower()
    if b'qml: tv call screen loaded' in log:
        return 'loaded' if result.returncode == 124 else 'closed after loading'
    # Podman can fail before a single guest command runs. Distinguish
    # that from a timeout tool error or a crash inside the call window.
    if result.returncode == 125 and b'tv session started' not in log:
        for reason, indicators in (
            ('storage', (b'no space left', b'quota exceeded', b'read-only file system')),
            ('permissions', (b'permission denied', b'operation not permitted')),
            ('shared memory', (b'shm-size', b'/dev/shm', b'ipc mode')),
            ('image', (b'image not known', b'no such image', b'image not found')),
            ('options', (b'unknown flag', b'invalid argument', b'invalid reference')),
        ):
            if any(marker in log for marker in indicators):
                return 'container ' + reason
        return 'container launch'
    if b'tv session started' in log and b'tv display ready' not in log:
        return 'display setup'
    # A failed zygote handshake may report stale errno. Keep a specific
    # child startup error even if Chromium later reports a generic failure.
    fatal = [line for line in log.splitlines() if b'fatal:' in line or b'check failed:' in line]
    if any(b'zygote_host_impl_linux' in line for line in fatal):
        # Fedora release builds can omit the failed assertion's expression.
        # Match only the two known call sites in Chromium 140, never echo
        # arbitrary line numbers, arguments or text from the browser.
        site = re.search(rb'zygote_host_impl_linux\.cc[:(](192|204)\b', b'\n'.join(fatal))
        for marker, reason in (
            (b'tv engine unavailable', 'missing browser executable'),
            (b'tv engine library check failed', 'browser dependency check failed'),
            (b'error while loading shared libraries', 'browser library loading'),
            (b'symbol lookup error', 'browser symbol lookup'),
            (b'failed to move to new namespace', 'browser namespace'),
            (b'failed to create a new namespace', 'browser namespace'),
            (b'failed to exec', 'browser exec'),
            (b'launch_posix.cc', 'browser launch'),
            (b'could not find qtwebengineprocess', 'browser path lookup'),
            (b'icudtl.dat', 'browser ICU data'),
            (b'failed to load locale', 'browser locale'),
            (b'zygote_linux.cc', 'browser child initialization'),
            (b'failed to load v8', 'browser snapshot'),
            (b'failed to initialize nss', 'browser certificates'),
        ):
            if marker in log:
                return reason
        if site:
            return 'zygote host site 192' if site[1] == b'192' else 'zygote host site 204'
    # Prefer the fatal line to any unrelated warnings. Only constant
    # labels leave the runner, never the line or an extracted path.
    if fatal:
        log = b'\n'.join(fatal)
    # The zygote host can also log nonfatal warnings (e.g. OOM score).
    # Only classify a sandbox failure when the message actually says so.
    for reason, indicators in (
        ('browser namespace', (b'failed to move to new namespace', b'failed to create a new namespace')),
        ('browser sandbox', (b'no usable sandbox', b'suid sandbox helper binary')),
        ('browser helper launch', (b'failed to launch zygote', b'could not launch child process')),
        ('browser resources', (b'could not find qtwebengineprocess', b'icudtl.dat', b'qtwebengine_resources')),
        ('Qt imports', (b'failed to load component', b'is not installed', b'cannot load library')),
        ('Wayland display', (b'failed to create wl_display', b'could not connect to display', b'could not load the qt platform')),
        ('graphics context', (b'failed to create opengl', b'failed to initialize graphics', b'gpu process isn')),
        ('shared memory', (b'shared_memory_region_posix', b'failed to create shared memory')),
        ('browser process limit', (b'resource temporarily unavailable', b'too many open files')),
        ('zygote boot handshake', (b'kzygotebootmessage',) if fatal else ()),
        ('zygote hello handshake', (b'kzygotehellomessage',) if fatal else ()),
        ('zygote host', (b'zygote_host_impl_linux',) if fatal else ()),
        ('zygote channel', (b'zygote_communication_linux',) if fatal else ()),
        ('graphics startup', (b'gpu_data_manager',) if fatal else ()),
        ('process credentials', (b'credentials.cc',) if fatal else ()),
        ('browser startup', (b'fatal:', b'check failed:')),
        ('illegal instruction', (b'tv helper exited 132',)),
        ('trace trap', (b'tv helper exited 133',)),
        ('abort', (b'tv helper exited 134',)),
        ('killed', (b'tv helper exited 137',)),
        ('segmentation fault', (b'tv helper exited 139',)),
        ('process crash', (b'core dumped', b'segmentation fault', b'aborted')),
    ):
        if any(marker in log for marker in indicators):
            if fatal and not reason.endswith('handshake'):
                for marker, detail in (
                    (b'operation not permitted', 'operation denied'),
                    (b'permission denied', 'permission denied'),
                    (b'no such file', 'missing file'),
                    (b'invalid argument', 'invalid argument'),
                    (b'function not implemented', 'unsupported operation'),
                ):
                    if marker in log:
                        return reason + ': ' + detail
            return reason
    return 'timeout before load' if result.returncode == 124 else 'window startup'


def command_for(native):
    if native:
        # Only in the disposable Fedora builder. Test the same binary outside
        # Podman's process policy, still without a real seat, bus or network.
        # Use only its executable and four static assets, never a Home profile.
        return [
            'systemd-run', '--quiet', '--wait', '--pipe', '--collect', '--uid=nobody',
            '--property=PrivateNetwork=yes', '--property=PrivateDevices=yes',
            '--property=PrivateTmp=yes', '--property=ProtectHome=yes',
            '--property=ProtectSystem=strict', '--property=ProtectProc=invisible',
            '--property=TemporaryFileSystem=/run', '--property=NoNewPrivileges=yes',
            '--property=CapabilityBoundingSet=', '--property=RuntimeMaxSec=32s',
            '--working-directory=/usr/libexec/crux-home', '/bin/bash', '-seu',
        ]
    return [
        # Match the profile check in check-image. Feed only this script
        # to the shell, never a terminal or the calling user's stdin.
        'podman', 'run', '--rm', '--arch', 'amd64', '--pull=never', '--network=none',
        '--cap-drop=ALL', '--user', 'greetd', '-i', '-w', '/usr/libexec/crux-home',
        '--entrypoint', '/bin/bash', IMAGE, '-seu',
    ]


def compare_image():
    # The disposable Fedora VM already built and ran this local image.
    # Change only the filesystem under the isolated systemd-run test.
    # Never use a directory supplied on the command line or a host device.
    try:
        mount = subprocess.run(['podman', 'image', 'mount', IMAGE], capture_output=True, timeout=15)
        if mount.returncode:
            print('Offline TV window probe: packaged root unavailable')
            return
        try:
            root = mount.stdout.strip()
            if not re.fullmatch(rb'/var/lib/containers/storage/overlay/[0-9a-f]{64}/merged', root):
                print('Offline TV window probe: unrecognized image mount')
                return
            command = command_for(True)
            command[1:1] = ['--property=RootDirectory=' + root.decode('ascii'), '--property=MountAPIVFS=yes']
            run_window('Offline TV window probe: packaged root:', command)
        finally:
            subprocess.run(['podman', 'image', 'unmount', IMAGE], capture_output=True, check=True, timeout=15)
    except (OSError, subprocess.SubprocessError):
        print('Offline TV window probe: packaged root comparison unavailable')


def run_window(name, command):
    try:
        completed = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   input=SESSION.encode(), timeout=45)
    except (OSError, subprocess.TimeoutExpired):
        print(name, 'runner unavailable')
        return 'unavailable'
    if command[0] == 'systemd-run' and b'TV session started' not in completed.stdout:
        verdict = 'service setup'
    else:
        verdict = diagnosis(completed)
    print(name, verdict, 'exit', completed.returncode, flush=True)
    return verdict


def check(native=False):
    name = 'Offline Fedora TV window probe:' if native else 'Offline TV window probe:'
    verdict = run_window(name, command_for(native))
    if not native and verdict.startswith(('zygote ', 'browser exec', 'browser launch')):
        # Change only the container account, then hold it fixed while
        # comparing the packaged filesystem with the Fedora builder.
        # Neither comparison can turn a failed default launch into a pass.
        command = command_for(False)
        command[command.index('--user') + 1] = 'nobody'
        run_window('Offline TV window probe: container as nobody:', command)
        compare_image()
    return verdict == 'loaded'


if __name__ == '__main__':
    if sys.argv[1:] not in ([], ['--builder']):
        sys.exit(2)
    sys.exit(0 if check(native=bool(sys.argv[1:])) else 1)
