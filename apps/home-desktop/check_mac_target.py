"""Verify the deployment target of the embedded runtime and every Qt plugin."""
import plistlib
import re
import subprocess
import sys
from pathlib import Path


def version(value):
    major, minor, patch = (value.split('.') + ['0', '0'])[:3]
    return int(major), int(minor), int(patch)


def minimum(output):
    # Older native addons use LC_VERSION_MIN_MACOSX. Newer binaries also
    # report tool versions, which must not be mistaken for the target.
    match = re.search(r'\bLC_VERSION_MIN_MACOSX\s+cmdsize \d+\s+version ([\d.]+)|'
                      r'\bplatform MACOS\s+minos ([\d.]+)', output)
    if not match:
        raise ValueError('No macOS deployment target found')
    return match[1] or match[2]


def check(app, arch, target):
    contents = app / 'Contents'
    metadata = plistlib.loads((contents / 'Info.plist').read_bytes())
    if version(metadata['LSMinimumSystemVersion']) != version(target):
        raise ValueError(f'Expected a macOS {target} bundle')
    tool = subprocess.check_output(['xcrun', '--find', 'vtool'], text=True).strip()
    count = 0
    for binary in contents.rglob('*'):
        if binary.is_symlink() or not binary.is_file():
            continue
        # Universal binaries and little-endian Mach-O files, 32 or 64 bit.
        with binary.open('rb') as stream:
            if stream.read(4).hex() not in ('cafebabe', 'cafebabf', 'cffaedfe', 'cefaedfe'):
                continue
        report = subprocess.check_output([tool, '-arch', arch, '-show-build', binary], text=True)
        found = minimum(report)
        if version(found) > version(target):
            raise ValueError(f'{binary} needs macOS {found}, above {target}')
        count += 1
    if not count:
        raise ValueError('No native components in bundle')
    print(f'Checked {count} native files for {arch} and macOS {target}')


if __name__ == '__main__':
    check(Path(sys.argv[1]), sys.argv[2], sys.argv[3])
