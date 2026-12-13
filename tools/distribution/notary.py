"""Recovery for notarize-mac after local Developer ID preflight."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import uuid


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def request(action, target, profile, *options):
    reply = subprocess.check_output([
        'xcrun', 'notarytool', action, target, '--keychain-profile', profile,
        '--output-format', 'json', *options,
    ])
    return json.loads(reply)


def write_record(path, data):
    with path.open('x') as stream:
        json.dump(data, stream)
        stream.flush()
        os.fsync(stream.fileno())


def notarize(image, product, team, profile, requirement):
    folder = image.with_name(image.name + '.notary')
    receipt = folder / 'submission.json'
    result = folder / image.name
    identity = dict(product=product, team=team, sha256=digest(image))
    try:
        folder.mkdir(mode=0o700)
    except FileExistsError:
        if folder.is_symlink() or not receipt.is_file():
            raise ValueError('Submission outcome unknown. Check notarytool history before retrying.')
        record = json.loads(receipt.read_text())
        submission = str(uuid.UUID(record.pop('id')))
        if record != identity:
            raise ValueError('Candidate differs from the saved submission')
        if result.exists():
            raise ValueError('Completed disk image already exists. Verify the existing result.')
    else:
        # Reserve the directory before any network call. A lost reply must not
        # cause a second upload on the next run.
        write_record(folder / 'candidate.json', identity)
        reply = request('submit', image, profile, '--no-wait')
        submission = str(uuid.UUID(reply['id']))
        print('Submission', submission, flush=True)
        write_record(receipt, dict(identity, id=submission))

    print('Waiting for', submission, flush=True)
    reply = request('wait', submission, profile, '--timeout', '20m')
    if str(uuid.UUID(reply['id'])) != submission or reply.get('status') != 'Accepted':
        raise ValueError('No acceptance for this submission. Inspect the Apple notary log.')

    # Stage a copy so a failed staple, trust check or interrupt is recoverable.
    with tempfile.TemporaryDirectory(dir=folder) as work:
        candidate = Path(work) / image.name
        shutil.copyfile(image, candidate)
        if digest(candidate) != identity['sha256']:
            raise ValueError('Disk image changed while waiting for Apple')
        for action in ('staple', 'validate'):
            subprocess.run(['xcrun', 'stapler', action, candidate], check=True)
        subprocess.run(['codesign', '--verify', '--strict', '-R=' + requirement, candidate], check=True)
        metadata = subprocess.run(['codesign', '-dv', '--verbose=4', candidate], check=True,
                                  capture_output=True, text=True)
        if not any(line.startswith('Timestamp=') for line in metadata.stderr.splitlines()):
            raise ValueError('Missing timestamp after stapling')
        subprocess.run(['spctl', '--assess', '--type', 'open', '--context',
                        'context:primary-signature', candidate], check=True)
        # Atomic publication with no overwrite, even for parallel resumes.
        os.link(candidate, result)
    print(digest(result), result)
    return result
