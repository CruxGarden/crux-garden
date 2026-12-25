"""Offscreen simulated TVs. Run check_pair.py [--group|--group-relay [--ring] [--trio] [--retry]] /path/to/check-tv-pair /path/to/tv-call."""
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time


class TV:
    def __init__(self, binary, assets, *, group=None):
        self.state = {}
        self.review = False
        self.approvals = 0
        self.proc = subprocess.Popen(
            [binary, assets], stdin=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            env=dict(os.environ, **(group or {}), QT_QPA_PLATFORM='offscreen', QT_QUICK_BACKEND='software',
                     QT_FORCE_STDERR_LOGGING='1', QT_LOGGING_RULES='*.info=true'))
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        for line in self.proc.stderr:
            if 'PAIR-STATE ' in line:
                self.state = json.loads(line.split('PAIR-STATE ', 1)[1])
            elif line.strip() == 'Review':
                self.review = True
            elif 'Visit decision allow' in line:
                self.approvals += 1
                self.review = False

    def close(self):
        self.proc.stdin.close()
        if self.proc.poll() is None:
            self.proc.terminate()
            self.proc.wait(timeout=5)

    def key(self, key):
        self.proc.stdin.write(key)
        self.proc.stdin.flush()

    def wait(self, condition, operation):
        deadline = time.monotonic() + 35
        while not condition(self.state):
            if self.proc.poll() is not None or time.monotonic() >= deadline:
                raise RuntimeError(f'TV stopped or timed out during {operation}')
            time.sleep(0.035)

    def press(self, label):
        self.wait(lambda d: label in d.get('buttons', []), 'waiting for a button')
        for _ in range(22):
            focused = self.state.get('focus')
            if focused == label:
                self.key('o')
                return
            self.key('r')
            self.wait(lambda d: d.get('focus') != focused, 'remote navigation')
        raise RuntimeError('Could not focus a TV control')

    def approve(self):
        self.wait(lambda d: self.review, 'native permission prompt')
        approvals = self.approvals
        self.key('y')
        self.wait(lambda d: self.approvals == approvals + 1, 'fresh media approval')

    def back(self):
        self.key('x')
        if self.proc.wait(timeout=5) != 0:
            raise RuntimeError('Back did not exit the call window cleanly')


def run(a, b):
    for tv in (a, b):
        tv.wait(lambda d: d.get('ticket'), 'single-use synthetic relay ticket before any remote input')
        if tv.state['captures'] or tv.review or tv.approvals:
            raise RuntimeError('Unexpected capture during relay startup')
    b.press('Set up another home')
    b.wait(lambda d: 'tvfamily' in d['text'], 'owner setup instructions')
    if b.state['captures'] or b.review or b.approvals:
        raise RuntimeError('Unexpected media request in owner setup')
    b.press('Back to calls')
    a.press('Host a visit')
    a.wait(lambda d: re.fullmatch(r'[0-9]{7}', d.get('code', '')), 'join code')
    b.press('Join a visit')
    code = a.state['code']
    for i, digit in enumerate(code):
        b.press(digit)
        # Wait until the keypad has processed this digit, including repeats.
        b.wait(lambda d: d.get('entered') == code[:i + 1], 'processing keypad input')
    b.press('Connect')
    for tv in (a, b):
        tv.wait(lambda d: re.fullmatch(r'[0-9]{4} [0-9]{4}', d.get('numbers', '')), 'comparison')
    if a.state['numbers'] != b.state['numbers']:
        raise RuntimeError('Comparison failed')
    for tv in (a, b):
        tv.press('Numbers match')
    a.press('Video call')
    b.press('Decline')
    for tv in (a, b):
        tv.wait(lambda d: 'Call declined.' in d['text'], 'decline')
        if tv.state['captures'] or tv.approvals:
            raise RuntimeError('Unexpected capture before answer')
    b.press('Video call')
    a.press('Answer with video')
    for tv in (a, b):
        tv.approve()
    for tv in (a, b):
        tv.wait(lambda d: 'Video call connected' in d['text'] and d['live'] == 2 and d['video'],
                'two-way video')
    a.press('Mute')
    a.wait(lambda d: 'Muted' in d['text'], 'mute')
    b.press('End call')
    for tv in (a, b):
        tv.wait(lambda d: d['live'] == 0, 'capture stop')
    a.press('Audio call')
    b.press('Accept')
    for tv in (a, b):
        tv.approve()
    for tv in (a, b):
        tv.wait(lambda d: 'Audio call connected' in d['text'] and d['live'] == 1, 'audio')
    a.back()
    b.wait(lambda d: d['live'] == 0, 'capture stop on remote exit')
    b.back()


def group_passes(cleanup):
    # Private fixtures only. Give each TV a separate short-lived grant
    # from the same generator used by the family relay CLI.
    folder = Path(cleanup.enter_context(tempfile.TemporaryDirectory())).resolve()
    grants = folder / 'grants'
    grants.mkdir(mode=0o700)
    server = cleanup.enter_context(subprocess.Popen([
        os.environ['CG_TV_RELAY_BIN'], '--listen', '127.0.0.1:0', '--grants', str(grants)
    ], stdout=subprocess.PIPE, text=True))
    cleanup.callback(server.terminate)
    address = server.stdout.readline().strip()
    if not re.fullmatch(r'ready 127\.0\.0\.1:[0-9]+', address):
        raise RuntimeError('Expected a disposable loopback relay')
    relay = 'turn:' + address.split()[1] + '?transport=tcp'
    command = Path(__file__).resolve().parents[3] / 'tools/home-runtime/family-pass.cjs'
    result = []
    for index in range(3):
        path = folder / f'grant-{index}.json'
        subprocess.run(['node', command, 'issue-short', grants, relay, path],
                       stdout=subprocess.DEVNULL, check=True, timeout=8)
        result.append(dict(CG_TV_TEST_RELAY_ADDRESS=relay, CG_TV_TEST_GROUP_PASS=path.read_text()))
    return result


def review_group(tv, trio, use_relay):
    if trio:
        tv.wait(lambda d: 'Start together' in d.get('buttons', []), 'selected three-TV review')
        if (tv.state['focus'] != 'Return Home' or tv.review or tv.approvals or tv.state['captures']
                or tv.state['peerCount'] or tv.state['groupRings']
                or 'Calls go directly between the TVs' not in tv.state['text']
                or any(label in tv.state['buttons'] for label in ('Host a visit', 'Join a visit', 'Another home'))):
            raise RuntimeError('Expected a fresh, inactive three-TV review with no private shortcuts')
    else:
        tv.press('Family call')
    if use_relay:
        tv.press('Family relay')
        tv.wait(lambda d: 'Encrypted calls go through' in d['text'], 'family relay review')


def run_group(binary, assets, cleanup, use_relay, ring, trio, retry):
    # Supply the real introduction server with an ephemeral token. Only
    # synthetic TVs ever receive these in-memory test keys.
    server = cleanup.enter_context(subprocess.Popen(['node', '-e', """
        const { meetingServer } = require('./tools/home-runtime/visit-meeting.cjs');
        const { randomBytes, generateKeyPairSync } = require('node:crypto');
        const token = randomBytes(32).toString('base64url');
        const keys = Array.from({ length: 3 }, () => generateKeyPairSync('ed25519')
          .privateKey.export({format:'jwk'}));
        const hex = k => Buffer.from(k, 'base64url').toString('hex');
        const service = meetingServer(token);
        // Count requests and successful responses without recording messages or rooms.
        if (process.argv[1] === 'retry') {
          service.on('request', (_, response) => {
            console.log('request');
            response.once('finish', () => {
              if (response.statusCode === 200) console.log('matched');
            });
          });
        }
        service.listen(0, '127.0.0.1', () => console.log(JSON.stringify({
          token, port: String(service.address().port),
          roster: keys.map(k => hex(k.x)).join(','),
          seats: keys.map(k => hex(k.d))
        })));
        setTimeout(() => process.exit(1), 135000).unref();
    """, 'retry' if retry else 'normal'], cwd=Path(__file__).resolve().parents[3],
        stdout=subprocess.PIPE, text=True))
    cleanup.callback(server.terminate)
    config = json.loads(server.stdout.readline())
    passes = group_passes(cleanup) if use_relay else None
    profiles = []
    for i, seat in enumerate(config['seats']):
        group = dict(CG_TV_TEST_GROUP_PORT=config['port'], CG_TV_TEST_SIGNING_KEY=seat,
                     CG_TV_TEST_GROUP_KEYS=config['roster'], CG_TV_TEST_MEETING_TOKEN=config['token'])
        if passes:
            group.update(passes[i])
        if ring and i:
            group['CG_TV_TEST_GROUP_ANSWER'] = '1'
        if trio:
            roster = bytes.fromhex(config['roster'].replace(',', ''))
            group['CG_TV_TEST_TRIO_TAG'] = f'group:{i + 1}:{hashlib.sha256(roster).hexdigest()}'
        profiles.append(group)

    def listen(profile, **settings):
        if trio:
            settings['CG_TV_TEST_GROUP_TAG'] = profile['CG_TV_TEST_TRIO_TAG']
        mode = '--listen-group-relay' if use_relay else '--listen-group'
        listener = cleanup.enter_context(subprocess.Popen([
            binary.with_name('check-exchange'), mode, config['port']
        ], env={**os.environ, **profile, **settings}, stdout=subprocess.PIPE, text=True))
        cleanup.callback(listener.terminate)
        return listener

    if retry:
        events = []
        threading.Thread(target=lambda: events.extend(line.strip() for line in server.stdout), daemon=True).start()
        # Only TV 2 waits. Shorten the synthetic deadlines, leaving the real
        # introduction service and both signed challenge exchanges untouched.
        host = dict(profiles[0], CG_TV_TEST_RING_MS='2000')
        with contextlib.closing(TV(binary, assets, group=host)) as first:
            review_group(first, trio, use_relay)
            guest = listen(profiles[1], CG_TV_TEST_RING_MS='4000')
            first.wait(lambda _: 'request' in events, 'TV 2 waiting before the incomplete ring')
            first.press('Ring both TVs')
            first.wait(lambda d: 'Review group again' in d['buttons'], 'missed group invitation')
            output, _ = guest.communicate(timeout=6)
            # Two matched request pairs prove TV 2 actually participated in
            # ready and confirm. Neither invite nor display may have matched.
            if guest.returncode or output.strip() != 'FAILED' or events.count('matched') != 4:
                raise RuntimeError('One waiting guest must verify the host without receiving a prompt')
            if (first.review or first.approvals or first.state['captures'] or first.state['peerCount']
                    or first.state['groupRings'] != 1 or first.state['focus'] != 'Return Home'):
                raise RuntimeError('An incomplete group retried automatically, connected or requested media')
            first.press('Review group again')
            if first.proc.wait(timeout=5) != 42:
                raise RuntimeError('Remote review did not request a fresh TV helper')

    listeners = [listen(profile) for profile in profiles[1:]] if ring else []
    tvs = []
    for i, group in enumerate(profiles):
        if ring and i == 1:
            tvs[0].press('Ring both TVs')
            for listener in listeners:
                output, _ = listener.communicate(timeout=48)
                if output.strip() != 'RING' or listener.returncode:
                    raise RuntimeError('A group listener did not receive the invitation')
            tvs[0].wait(lambda d: 'Both invitations delivered' in d['text'], 'invitation receipts')
        tv = cleanup.enter_context(contextlib.closing(TV(binary, assets, group=group)))
        tvs.append(tv)
        if ring and i:
            tv.wait(lambda d: 'TV 1 invited TVs 2 and 3' in d.get('text', ''), 'guest review')
            if tv.state['focus'] != 'Return Home' or 'Direct' in tv.state['buttons'] or tv.review:
                raise RuntimeError('Guest review must start on Return Home with a fixed route')
        else:
            review_group(tv, trio, use_relay)
            if retry and i == 0:
                # Four paired requests and two unmatched requests (TV 2's
                # invite and TV 3's absent listener) precede the two new waits.
                tv.wait(lambda _: events.count('request') >= 8, 'fresh guest listeners')
                if events.count('request') != 8 or events.count('matched') != 4:
                    raise RuntimeError('The new helper contacted a guest before a new remote selection')
        tv.wait(lambda d: f'Family call · TV {i + 1}' in d['text'], 'numbered TV review')
        if use_relay and ring and i:
            tv.wait(lambda d: 'Encrypted calls go through' in d['text'], 'guest family relay review')
    for tv in reversed(tvs[1:] if ring else tvs):
        tv.press('Start together')
    for tv in tvs:
        tv.wait(lambda d: 'Audio only' in d['buttons'], 'group verification')
        if tv.state['relayOnly'] != use_relay:
            raise RuntimeError('Unexpected group connection policy')
        if tv.review or tv.approvals or tv.state['captures']:
            raise RuntimeError('Premature capture')
    a, b, c = tvs
    a.press('Share video')
    b.press('Audio only')
    b.wait(lambda d: 'Waiting for everyone' in d['text'], 'waiting for last choice')
    if any(tv.review or tv.state['captures'] for tv in tvs):
        raise RuntimeError('Requested devices before final choice')
    c.press('Share video')
    for tv in tvs:
        tv.approve()
    for tv in tvs:
        tv.wait(lambda d: 'End for everyone' in d['buttons'] and d['playing'] == 2
                and d['videos'] == (2 if tv is b else 1)
                and d['live'] == (1 if tv is b else 2), 'three TVs playing')
        if tv.approvals != 1:
            raise RuntimeError('Expected one fresh approval per TV')
    b.press('Mute')
    b.wait(lambda d: 'Muted' in d['text'], 'group mute')
    a.press('Stop video')
    b.wait(lambda d: d['videos'] == 1 and 'TV 1 · Audio only' in d['text'], 'camera stopped')
    c.back()
    for tv in (a, b):
        tv.wait(lambda d: d['live'] == 0 and 'Group visit ended' in d['text'], 'group exit')
        if 'Review group again' in tv.state['buttons']:
            raise RuntimeError('A completed call was treated as a missed invitation')
        tv.back()


if __name__ == '__main__':
    use_relay = sys.argv[1:2] == ['--group-relay']
    group_test = use_relay or sys.argv[1:2] == ['--group']
    if group_test:
        sys.argv.pop(1)
    ring = group_test and sys.argv[1:2] == ['--ring']
    if ring:
        sys.argv.pop(1)
    trio = group_test and sys.argv[1:2] == ['--trio']
    if trio:
        sys.argv.pop(1)
    retry = ring and trio and sys.argv[1:2] == ['--retry']
    if retry:
        sys.argv.pop(1)
    binary, original = [Path(arg).resolve() for arg in sys.argv[1:]]
    if binary.name != 'check-tv-pair' or 'CRUX_OS_SESSION' in os.environ:
        sys.exit('Requires the synthetic pair driver outside the Home session')
    with tempfile.TemporaryDirectory() as scratch, contextlib.ExitStack() as cleanup:
        assets = Path(scratch)
        for name in ('visit.html', 'visit.css', 'face.ttf'):
            shutil.copyfile(original / name, assets / name)
        probe = Path(__file__).with_name('pair-probe.js').read_bytes()
        (assets / 'visit.js').write_bytes(probe + b'\n' + (original / 'visit.js').read_bytes())
        if group_test:
            run_group(binary, assets, cleanup, use_relay, ring, trio, retry)
            if retry:
                print('PASS: no partial invitation, remote review, fresh helper and deliberate second ring')
            print('PASS: three TV windows,', 'incoming' if ring else 'planned', 'relay' if use_relay else 'direct',
                  'verification, separate approvals, playback, mute, camera and Back')
            sys.exit(0)
        a = cleanup.enter_context(contextlib.closing(TV(binary, assets)))
        a.wait(lambda d: bool(d.get('buttons')), 'first TV startup')
        b = cleanup.enter_context(contextlib.closing(TV(binary, assets)))
        run(a, b)
    print('PASS: two TV windows, code, comparison, decline, video, mute, audio, fresh approvals and Back')
