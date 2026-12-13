"""Stage only tested, matching Fedora RPMs from trusted main runs."""
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

REPO = 'CruxGarden/crux-garden'
WORKFLOWS = {'home': 'home-desktop.yml', 'installer': 'os-installer.yml'}


def validate_run(metadata, product, sha):
    expected = dict(path='.github/workflows/' + WORKFLOWS[product], head_sha=sha,
                    head_branch='main', event='push', conclusion='success', status='completed')
    if metadata['head_repository']['full_name'] != REPO or any(
            metadata.get(k) != v for k, v in expected.items()):
        raise ValueError(f'Expected a successful {product} main push at {sha}')
    number = metadata['run_number']
    if type(number) != int or number <= 0:
        raise ValueError('Invalid run number')
    return f'0.1.{number}'


def digest(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def stage(folder, product, version, arch, sha, output):
    name = f'crux-garden-{product}-preview-{version}-{arch}.rpm'
    package, = folder.glob('*.rpm')
    if package.name != name or package.is_symlink() or not package.stat().st_size:
        raise ValueError('Unexpected RPM')
    if (folder / 'SOURCE').read_text().strip() != sha:
        raise ValueError('Different package source')
    checksum, filename = (folder / 'SHA256SUMS').read_text().split()
    if filename not in (name, './' + name) or checksum != digest(package):
        raise ValueError('RPM checksum mismatch')
    shutil.copyfile(package, output / name)


def assemble(root, sha, runs):
    if not re.fullmatch('[0-9a-f]{40}', sha):
        raise ValueError('Invalid main SHA')
    out = root / 'release'
    out.mkdir()
    for product, run in zip(WORKFLOWS, runs, strict=True):
        if not re.fullmatch('[1-9][0-9]*', run):
            raise ValueError('Invalid Actions run ID')
        metadata = json.loads(subprocess.check_output(['gh', 'api', f'repos/{REPO}/actions/runs/{run}']))
        version = validate_run(metadata, product, sha)
        for arch, runner in [('x86_64', 'ubuntu-24.04'), ('aarch64', 'ubuntu-24.04-arm')]:
            folder = root / product / arch
            artifact = (f'Home-preview-{runner}' if product == 'home'
                        else f'Installer-preview-fedora-44-{arch}')
            subprocess.run(['gh', 'run', 'download', run, '-R', REPO,
                            '-n', artifact, '-D', folder], check=True)
            stage(folder, product, version, arch, sha, out)

        kit = 'source-kit' if product == 'home' else 'installer-input'
        folder = root / product / 'src'
        subprocess.run(['gh', 'run', 'download', run, '-R', REPO, '-n', kit, '-D', folder], check=True)
        shutil.copyfile(folder / 'Home-sources.tar.gz', out / f'{product}-scene-sources.tar.gz')
    (out / 'SOURCE').write_text(sha + '\n')
    manifest = ''.join(f'{digest(p)}  {p.name}\n' for p in sorted(out.iterdir()))
    (out / 'SHA256SUMS').write_text(manifest)


if __name__ == '__main__':
    assemble(Path(sys.argv[1]), sys.argv[2], sys.argv[3:])
