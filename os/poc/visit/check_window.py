"""Diagnose the installed x86 call window before booting the offline VM."""
import subprocess
import sys

# Run the same unprivileged binary from the completed OS image. Cage supplies
# the private Wayland socket. No devices, owner directory, input or network.
# Keep the outer shell alive so Cage's child never has PID 1 as its parent.
SESSION = r"""
umask 077
echo "TV session started"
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
    for reason, indicators in (
        ('browser sandbox', (b'no usable sandbox', b'failed to move to new namespace', b'zygote_host_impl_linux')),
        ('browser resources', (b'could not find qtwebengineprocess', b'icudtl.dat', b'qtwebengine_resources')),
        ('Qt imports', (b'failed to load component', b'is not installed', b'cannot load library')),
        ('Wayland display', (b'failed to create wl_display', b'could not connect to display', b'could not load the qt platform')),
        ('graphics context', (b'failed to create opengl', b'failed to initialize graphics', b'gpu process isn')),
        ('shared memory', (b'shared_memory_region_posix', b'failed to create shared memory')),
        ('browser startup', (b'fatal:', b'check failed:')),
        ('illegal instruction', (b'tv helper exited 132',)),
        ('trace trap', (b'tv helper exited 133',)),
        ('abort', (b'tv helper exited 134',)),
        ('killed', (b'tv helper exited 137',)),
        ('segmentation fault', (b'tv helper exited 139',)),
        ('process crash', (b'core dumped', b'segmentation fault', b'aborted')),
    ):
        if any(marker in log for marker in indicators):
            return reason
    return 'timeout before load' if result.returncode == 124 else 'window startup'


def check():
    command = [
        # Match the profile check in check-image. Feed only this script
        # to the shell, never a terminal or the calling user's stdin.
        'podman', 'run', '--rm', '--arch', 'amd64', '--pull=never', '--network=none',
        '--cap-drop=ALL', '--user', 'greetd', '-i', '-w', '/usr/libexec/crux-home',
        '--entrypoint', '/bin/bash', 'localhost/crux-garden/home:poc', '-seu',
    ]
    try:
        completed = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   input=SESSION.encode(), timeout=45)
    except (OSError, subprocess.TimeoutExpired):
        print('Offline TV window probe: runner unavailable')
        return False
    verdict = diagnosis(completed)
    print('Offline TV window probe:', verdict, 'exit', completed.returncode, flush=True)
    return verdict == 'loaded'


if __name__ == '__main__':
    sys.exit(0 if check() else 1)
