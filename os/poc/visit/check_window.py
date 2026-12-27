"""Diagnose the installed x86 call window before booting the offline VM."""
import re
import subprocess
import sys
import time

IMAGE = 'localhost/crux-garden/home:poc'

# Run the same unprivileged binary from the completed OS image. Cage supplies
# the private Wayland socket. No devices, owner directory, input or network.
# Keep the outer shell alive so Cage's child never has PID 1 as its parent.
SESSION = r"""
umask 077
echo "TV session started"
if test "$(rpm -q --qf '%{VERSION}' qt6-qtwebengine 2>/dev/null)" = 6.11.3; then
  echo "TV WebEngine 6.11.3"
fi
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
        # LD_DEBUG also describes optional lookups caught by the caller
        # as "(fatal)". Keep actual linker errors, which lack its PID prefix.
        log = b'\n'.join(line for line in log.splitlines() if not re.match(rb'\s*\d+:\s+', line))
        # Fedora release builds can omit the failed assertion's expression.
        # Qt WebEngine 6.11.3 pins qtwebengine-chromium bcc09a68.
        # Its two ReceiveFixedMessage checks differ from stock Chromium.
        site = re.search(rb'zygote_host_impl_linux\.cc[:(](210|224)\b', b'\n'.join(fatal))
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
        for source, reason in (
            (b'zygote_main_linux.cc', 'browser child initialization'),
            (b'credentials.cc', 'process credentials'),
            (b'namespace_sandbox.cc', 'browser namespace'),
            (b'sandbox_linux.cc', 'browser sandbox'),
        ):
            if any(source in line for line in fatal):
                return reason
        if site and b'tv webengine 6.11.3' in log.splitlines():
            return 'zygote boot handshake' if site[1] == b'210' else 'zygote hello handshake'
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


def loader_stage(log):
    # Only recognize the two packaged executables. No path, PID, raw log
    # or user-supplied text is returned. Absence of a line isn't proof
    # that exec failed, since a child can also suppress loader logging.
    stage = 'loader trace unavailable'
    for line in log.splitlines():
        pid, _, message = line.partition(b':')
        if not pid.strip().isdigit():
            continue
        message = message.strip()
        if message == b'transferring control: /usr/lib64/qt6/libexec/QtWebEngineProcess':
            return 'browser entered'
        if message == b'initialize program: /usr/lib64/qt6/libexec/QtWebEngineProcess':
            stage = 'browser initializing'
        elif message == b'transferring control: /usr/libexec/crux-home/crux-tv-call':
            stage = 'no browser entry observed'
    return stage


def run_window(name, command, *, trace=False, script=SESSION):
    if trace:
        script = script.replace('env -i HOME=', 'env -i LD_DEBUG=libs HOME=')
    try:
        completed = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   input=script.encode(), timeout=45)
    except (OSError, subprocess.TimeoutExpired):
        print(name, 'runner unavailable')
        return 'unavailable'
    if command[0] == 'systemd-run' and b'TV session started' not in completed.stdout:
        verdict = 'service setup'
    else:
        verdict = diagnosis(completed)
    if trace:
        print(name, loader_stage(completed.stdout), flush=True)
    print(name, verdict, 'exit', completed.returncode, flush=True)
    return verdict


def runtime_symbol(line):
    # Newer Linux kernels include the file offset before the mapping.
    # Resolve it against the matching Fedora builder RPM, never a path
    # from the journal. Fedora's libc includes local functions in .symtab
    # that are missing from .dynsym. Still require an exact function range.
    match = re.search(rb' in libc\.so\.6\[([0-9a-f]{1,16}),[0-9a-f]+\+[0-9a-f]+\]', line)
    if not match:
        return None
    offset = int(match[1], 16)
    try:
        table = subprocess.run(['readelf', '--wide', '--program-headers', '--symbols',
                                '/usr/lib64/libc.so.6'], capture_output=True, check=True, timeout=5)
    except (OSError, subprocess.SubprocessError):
        return None
    pc = None
    for row in table.stdout.splitlines():
        fields = row.split()
        if len(fields) >= 8 and fields[0] == b'LOAD' and b'E' in fields:
            try:
                start, address, _, size = (int(value, 16) for value in fields[1:5])
            except ValueError:
                continue
            if start <= offset < start + size:
                pc = address + offset - start
        elif pc is not None and len(fields) >= 8 and fields[3] == b'FUNC':
            try:
                start, size = int(fields[1], 16), int(fields[2], 0)
            except ValueError:
                continue
            name = fields[7].split(b'@')[0]
            if start <= pc < start + size and re.fullmatch(rb'[a-zA-Z_]\w{0,63}', name):
                return name.decode('ascii')
    return None


def guest_browser_event(start):
    # Inside build-guest's disposable Fedora VM only. Look for an event
    # during the failed handshake, without exposing the journal to CI.
    try:
        result = subprocess.run([
            'journalctl', '--boot', '--since', '@' + str(start), '--no-pager',
            '--grep=QtWebEngineProc', '--lines=32', '--output=cat',
            '_TRANSPORT=kernel', '_TRANSPORT=audit',
        ], capture_output=True, timeout=5)
    except (OSError, subprocess.TimeoutExpired):
        return 'guest journal unavailable'
    if result.returncode not in (0, 1) or (result.returncode and result.stderr):
        return 'guest journal unavailable'
    for line in result.stdout.splitlines():
        if b'comm="QtWebEngineProc"' in line:
            if re.search(rb'avc:\s+denied\b', line) and b'permissive=0' in line:
                return 'policy denied chroot' if b' sys_chroot ' in line else 'policy denial'
            if b'type=1326 ' in line and b'sig=31' in line.split():
                return 'system call blocked'
        if b'QtWebEngineProc[' in line and (b'segfault' in line or b'general protection' in line):
            # Compare the implicated runtime with the working Fedora control.
            # Never print a kernel address, offset or arbitrary module name.
            for library, label in (
                (b'libQt6WebEngineCore', 'Qt WebEngine'),
                (b'ld-linux-x86-64', 'loader'),
                (b'libc', 'C runtime'),
                (b'libcap', 'capabilities library'),
            ):
                if re.search(rb' in ' + re.escape(library) + rb'\.so(?:\.\d+)*\[', line):
                    if library == b'libc':
                        symbol = runtime_symbol(line)
                        if symbol:
                            return 'browser fault in C runtime: ' + symbol
                    return 'browser fault in ' + label
            return 'browser fault'
    return 'no matching kernel event'


def compare_runtime():
    # Disposable x86 builder only. Cross the two library trees under the
    # same unprivileged systemd control. The image mount is read-only.
    # No app profile or builder home is shared. These trials never pass
    # the actual image check or change the contents of the installer.
    try:
        mount = subprocess.run(['podman', 'image', 'mount', IMAGE],
                               capture_output=True, timeout=15, check=True)
        try:
            match = re.fullmatch(rb'(/var/lib/containers/storage/overlay/[0-9a-f]{64}/merged)\n?', mount.stdout)
            if not match:
                print('Offline TV window probe: unexpected image mount', flush=True)
                return
            path = match[1].decode('ascii')
            control = command_for(True)
            root = '--property=RootDirectory=' + path
            for label, additions in (
                    ('image under systemd', [root]),
                    ('builder with image libraries', [
                        '--property=BindReadOnlyPaths=' + path + '/usr/lib64:/usr/lib64']),
                    ('image with builder libraries', [
                        root, '--property=BindReadOnlyPaths=/usr/lib64:/usr/lib64'])):
                run_window('Offline TV window probe: ' + label + ':',
                           control[:1] + additions + control[1:])
        finally:
            subprocess.run(['podman', 'image', 'unmount', IMAGE],
                           capture_output=True, timeout=15, check=True)
    except (OSError, subprocess.SubprocessError):
        print('Offline TV window probe: image comparison unavailable', flush=True)


def check(native=False, *, guest=False):
    start = int(time.time())
    name = 'Offline Fedora TV window probe:' if native else 'Offline TV window probe:'
    verdict = run_window(name, command_for(native))
    if not native and verdict == 'zygote hello handshake':
        # The child has already sent the boot message. Repeating the loader
        # trace cannot explain why it stopped before the ready message.
        if guest:
            event = guest_browser_event(start)
            print(name, event, flush=True)
            if event.startswith('browser fault in C runtime'):
                compare_runtime()
    elif not native and verdict.startswith(('zygote ', 'browser exec', 'browser launch')):
        # Repeat in the identical unprivileged container. A zygote error
        # can carry stale errno, so check whether glibc reached the browser
        # executable. The original launch remains the only pass criterion.
        run_window('Offline TV window probe: loader:', command_for(False), trace=True)
    return verdict == 'loaded'


if __name__ == '__main__':
    if sys.argv[1:] not in ([], ['--builder'], ['--guest-image']):
        sys.exit(2)
    sys.exit(0 if check(native=sys.argv[1:] == ['--builder'], guest=sys.argv[1:] == ['--guest-image']) else 1)
