"""Offscreen simulated TVs. Run check_pair.py [mode] /path/to/check-tv-pair /path/to/tv-call.
Modes: --direct or --direct-blocked or --group|--group-relay [--ring] [--trio] [--retry] or --contact remote|remote-relay|remote-group|remote-group-relay|no-route|saved|saved-relay|temporary|temporary-relay|direct|preferred|fallback|one-pass|blocked|both-blocked|wrong-key|recovery.
"""
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time


def progress(state):
    # Never log UI text, addresses, keys, session data or raw candidates.
    return {key: state[key] for key in ('peerCount', 'gathered', 'connected', 'forwards',
                                         'captures', 'offers', 'receipts')
            if type(state.get(key)) in (int, bool)}


class TV:
    def __init__(self, binary, assets, *, group=None, pipe=None, channel=None, prefix=()):
        self.intermediate = False
        self.state = {}
        self.review = False
        self.approvals = 0
        self.channel = channel
        self.on_exit = None
        self.proc = None if channel else subprocess.Popen(
            [*prefix, binary, assets], stdin=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            pass_fds=(pipe,) if pipe is not None else (),
            env=dict(os.environ, **(group or {}), QT_QPA_PLATFORM='offscreen', QT_QUICK_BACKEND='software',
                     QT_FORCE_STDERR_LOGGING='1', QT_LOGGING_RULES='*.info=true'))
        self.reader = threading.Thread(target=self.read, daemon=True)
        self.reader.start()

    def read(self):
        with self.channel.makefile('r') if self.channel else self.proc.stderr as stream:
            self.read_states(stream)

    def read_states(self, stream):
        for line in stream:
            if 'PAIR-STATE ' in line:
                self.state = json.loads(line.split('PAIR-STATE ', 1)[1])
                if self.state.get('numbers') or any(label in self.state['buttons'] for label in
                        ['Host a visit', 'Another home', 'Continue visit', 'Accept', 'Numbers match']):
                    self.intermediate = True
            elif line.strip() in ('Review', 'Review camera'):
                self.review = line.strip()
            elif 'Visit decision deny' in line:
                self.review = False
            elif 'Visit decision allow' in line:
                self.approvals += 1
                self.review = False

    def close(self):
        if self.channel:
            self.channel.close()
            return
        self.proc.stdin.close()
        if self.proc.poll() is None:
            self.proc.terminate()
            self.proc.wait(timeout=5)

    def key(self, key):
        if self.channel:
            self.channel.sendall(key.encode())
            return
        self.proc.stdin.write(key)
        self.proc.stdin.flush()

    def expect_exit(self):
        if self.channel:
            # The Qt parent checks the actual exit code and completion ID.
            self.reader.join(timeout=5)
            if self.reader.is_alive():
                raise RuntimeError('Native helper kept its test socket open')
        elif self.proc.wait(timeout=5):
            raise RuntimeError('Call window did not exit cleanly')

    def wait(self, condition, operation, timeout=35):
        deadline = time.monotonic() + timeout
        while not condition(self.state):
            if not self.reader.is_alive() or time.monotonic() >= deadline:
                counts = progress(self.state)
                raise RuntimeError(f'TV stopped or timed out during {operation} '
                                   f'(exit={self.proc.poll() if self.proc else None}, counts={counts})')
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

    def review_video(self):
        # WebEngine grants the combined request only after both decisions.
        # Stop on the camera prompt so callers can also exercise refusal.
        approvals = self.approvals
        self.wait(lambda _: self.review == 'Review', 'microphone review')
        self.key('y')
        self.wait(lambda _: self.review == 'Review camera', 'independent camera review')
        if self.approvals != approvals or self.state['live']:
            raise RuntimeError('Devices opened before both decisions')

    def approve(self):
        self.wait(lambda d: self.review, 'native permission prompt')
        approvals = self.approvals
        self.key('y')
        self.wait(lambda d: self.approvals == approvals + 1, 'fresh media approval')

    def back(self):
        self.key('x')
        self.expect_exit()
        if self.on_exit:
            self.on_exit()


def direct_home(parent, slot):
    home = (parent / slot).resolve()
    home.mkdir(mode=0o700)
    marker = home / '.crux-home-profile'
    marker.write_text(os.urandom(32).hex())
    marker.chmod(0o600)
    return home


def callback(a, b, refused=False):
    for tv, suggestion in ((a, 'Wait for saved TV'), (b, 'Connect to saved TV')):
        tv.wait(lambda d: d.get('focus') == 'Direct visit', 'direct visit after restart')
        tv.key('o')
        tv.wait(lambda d: d.get('focus') == suggestion and
                {'Wait for saved TV', 'Connect to saved TV'}.issubset(d['buttons']),
                'complementary saved TV choices')
        if tv.state['captures'] or tv.review or tv.state['peerCount'] or tv.approvals or tv.state['assisted']:
            raise RuntimeError('Unexpected automatic connection on restart')
    # Both people still have to press OK, with no directional keys or new code.
    a.key('o')
    a.wait(lambda d: 'Waiting for your saved TV' in d['text'], 'listening after restart')
    b.key('o')
    if refused:
        for tv in (a, b):
            tv.wait(lambda d: 'No connection service or relay was used.' in d['text'],
                    'unknown saved TV refused')
            if tv.state['captures'] or tv.state['assisted'] or tv.review or tv.approvals:
                raise RuntimeError('Unverified TV gained access')
            tv.back()
        return
    b.press('Video call')
    a.wait(lambda d: 'Answer with video' in d['buttons'], 'incoming return call')
    for tv in (a, b):
        if tv.state['captures'] or tv.review or tv.approvals or tv.state['assisted']:
            raise RuntimeError('Callback bypassed consent or used assistance')
    a.press('Answer with video')
    for tv in (a, b):
        tv.review_video()
        tv.approve()
    for tv in (a, b):
        tv.wait(lambda d: d['receiving'] and d['live'] == 2, 'received callback media')
        if tv.state['assisted'] or tv.state['forwards'] or tv.state['peerCount'] != 1:
            raise RuntimeError('Callback used another route')
    a.press('End call')
    for tv in (a, b):
        tv.wait(lambda d: not d['live'], 'callback capture stopped')
    for tv in (a, b):
        tv.back()


def run(a, b, direct=False, blocked=False, networks=None, homes=None):
    for tv in (a, b):
        tv.wait(lambda d: d.get('ticket'), 'single-use synthetic relay ticket before any remote input')
        if tv.state['captures'] or tv.review or tv.approvals:
            raise RuntimeError('Unexpected capture during relay startup')
    if direct:
        for tv in (a, b):
            tv.wait(lambda d: d.get('focus') == 'Direct visit', 'direct visit first')
            tv.key('o')
            tv.wait(lambda d: d.get('focus') == 'Host directly', 'direct hosting choice')
            if tv.state['assisted'] or tv.state['peerCount'] or tv.state['captures']:
                raise RuntimeError('Selecting direct visit contacted another party')
        a.key('o')
        pattern = r'4[0-9]{17}' if networks else r'6[0-9]{47}'
        a.wait(lambda d: re.fullmatch(pattern, d.get('code', '')), 'direct code')
        b.press('Enter direct code')
        b.wait(lambda d: d.get('focus') == '4', 'direct keypad starts on a valid prefix')
        b.key('r')
        b.wait(lambda d: d.get('focus') == '5', 'invalid prefix button')
        b.key('o')
        b.wait(lambda d: d.get('focus') == '4' and d.get('entered') == '' and
               'Start with 4 or 6' in d['text'], 'reject invalid prefix without manual deletion')
        if b.state['peerCount'] or b.state['assisted'] or b.state['captures'] or 'Connect' in b.state['buttons']:
            raise RuntimeError('Invalid prefix started a connection')
    else:
        b.press('Assisted setup')
        b.wait(lambda d: all(word in d['text'] for word in ('Connect TVs', 'Pair a TV', 'eight digits')),
               'remote pairing instructions')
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
    if direct:
        b.wait(lambda d: d.get('focus') == 'Connect', 'ready for explicit Connect')
        # A transcription error must not dial any endpoint.
        b.press('Delete')
        b.press(str((int(code[-1]) + 1) % 10))
        b.wait(lambda d: 'Check the code.' in d['text'] and 'Connect' not in d['buttons'],
               'refused mistyped code')
        b.wait(lambda d: d.get('focus') == 'Delete', 'correction ready')
        b.key('o')
        b.wait(lambda d: d.get('entered') == code[:-1], 'remove wrong digit')
        b.press(code[-1])
        b.wait(lambda d: d.get('focus') == 'Connect' and d.get('entered') == code,
               'corrected code ready for confirmation')
        if b.state['captures'] or b.state['peerCount'] or b.state['assisted'] or b.review:
            raise RuntimeError('Code entry bypassed explicit Connect')
        if blocked:
            if networks:
                # Keep the host listening while the router drops both directions.
                networks.forward(False)
            else:
                a.back()
    b.press('Connect')
    if blocked:
        b.wait(lambda d: 'No connection service or relay was used.' in d['text'], 'direct failure')
        if b.state['captures'] or b.approvals or b.review or b.state['forwards'] or b.state['assisted']:
            raise RuntimeError('Unexpected fallback or capture')
        if networks:
            if not a.state.get('code') or a.state['captures'] or a.review or a.state['assisted']:
                raise RuntimeError('Unexpected host activity during blocked route')
            a.back()
        b.back()
        return
    for tv in (a, b):
        tv.wait(lambda d: re.fullmatch(r'[0-9]{4} [0-9]{4}', d.get('numbers', '')), 'comparison')
    if a.state['numbers'] != b.state['numbers']:
        raise RuntimeError('Comparison failed')
    for tv in (a, b):
        tv.press('Numbers match')
    if homes:
        a.press('Save this TV')
        a.wait(lambda d: 'Waiting for the other person' in d['text'], 'one-sided save')
        if any((h / '.crux-tv-direct').exists() for h in homes):
            raise RuntimeError('Saved without both choices')
        b.press('Save this TV')
        for tv, home in zip((a, b), homes):
            tv.wait(lambda d: 'TV saved on this device.' in d['text'], 'mutual save')
            if (home / '.crux-tv-direct').stat().st_mode & 0o077:
                raise RuntimeError('Direct record is not private')
    a.press('Video call')
    b.press('Decline')
    for tv in (a, b):
        tv.wait(lambda d: 'Call declined.' in d['text'], 'decline')
        if tv.state['captures'] or tv.approvals:
            raise RuntimeError('Unexpected capture before answer')

    def review_video():
        b.press('Video call')
        a.press('Answer with video')
        for tv in (a, b):
            tv.review_video()

    if direct:
        review_video()
        a.key('n')
        for tv in (a, b):
            tv.wait(lambda d: not tv.review and 'Video call' in d['buttons'],
                    'camera refusal closes both pending prompts', timeout=8)
            if tv.approvals or tv.state['live']:
                raise RuntimeError('Refused video capture started')
    review_video()
    for tv in (a, b):
        tv.approve()
    for tv in (a, b):
        tv.wait(lambda d: 'Video call connected' in d['text'] and d['live'] == 2 and d['video'],
                'two-way video')
    if direct:
        for tv in (a, b):
            tv.wait(lambda d: d['receiving'], 'inbound audio packets and decoded video frames')
            if tv.state['forwards'] or tv.state['assisted'] or tv.state['peerCount'] != 1:
                raise RuntimeError('Unexpected service during direct visit')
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


def check_recovery(a, b):
    def interrupted(tv):
        tv.wait(lambda d: 'Connection interrupted' in d['text'] and not d['live']
                and d['buttons'] == ['End call'] and d['focus'] == 'End call'
                and not tv.review, 'capture release while disconnected')

    def recovered(tv):
        captures = tv.state['captures']
        tv.key('c')
        tv.wait(lambda d: 'Call connected · Direct' in d['text'] and 'Unmute' in d['buttons']
                and 'Start video' in d['buttons'], 'resuming muted')
        if (tv.review or tv.state['captures'] != captures or tv.state['live']
                or tv.state['forwards'] or tv.state['peerCount'] != 1):
            raise RuntimeError('Recovery reopened capture or attempted another route')

    for tv in (a, b):
        tv.key('i')
        interrupted(tv)
    for tv in (a, b):
        recovered(tv)
    b.press('Unmute')
    b.wait(lambda _: b.review, 'microphone approval before a second interruption')
    interrupted(b)
    if b.approvals != 1:
        raise RuntimeError('Pending device permission survived interruption')
    recovered(b)
    a.press('Unmute')
    a.approve()
    a.wait(lambda d: 'Mute' in d['buttons'], 'fresh mic after reconnect')
    b.wait(lambda d: 'Their microphone is on' in d['text'], 'microphone received after recovery')
    b.press('Start video')
    b.approve()
    a.wait(lambda d: d['video'], 'fresh video after reconnect')
    if a.approvals != 3 or b.approvals != 2:
        raise RuntimeError('Recovery bypassed fresh approvals')
    a.key('i')
    interrupted(a)
    a.key('f')
    for tv in (a, b):
        tv.wait(lambda d: d['buttons'] == ['Return Home'] and d['focus'] == 'Return Home'
                and not d['live'], 'safe return after lost call')
        if tv.state['forwards'] or tv.state['peerCount'] != 1:
            raise RuntimeError('Unexpected fallback during a live call')
    if 'connection was lost' not in a.state['text']:
        raise RuntimeError('Missing connection loss explanation')
    a.press('Return Home')
    if a.proc.wait(timeout=5):
        raise RuntimeError('Return Home did not exit cleanly')
    b.back()


def check_devices(a, b):
    for key, label, retry, stop in (('m', 'Microphone', 'Unmute', 'Mute'),
                                    ('v', 'Camera', 'Start video', 'Stop video')):
        captures = a.state['captures']
        a.key(key)
        a.wait(lambda d: d['live'] == 1 and f'{label} disconnected' in d['text']
               and retry in d['text'] and retry in d['buttons'], 'device loss instructions', timeout=6)
        if key == 'm':
            b.wait(lambda d: d['video'] and 'Their microphone is off' in d['text'], 'peer lost mic only')
        else:
            b.wait(lambda d: not d['video'] and 'Their microphone is on' in d['text'], 'peer lost camera only')
        if a.review or a.state['captures'] != captures or b.state['live'] != 1 or b.review:
            raise RuntimeError('Device loss requested capture without a remote action')
        a.press(retry)
        a.wait(lambda d: d['live'] == 1 and f'{label} unavailable' in d['text']
               and d['captures'] == captures + 1 and retry in d['buttons'], 'retry before device returns')
        a.press(retry)
        a.approve()
        a.wait(lambda d: d['live'] == 2 and stop in d['buttons'] and 'unavailable' not in d['text']
               and 'disconnected' not in d['text'] and d['captures'] == captures + 2,
               'retry after reconnecting the device')
        b.wait(lambda d: d['video'] and 'Their microphone is on' in d['text'], 'peer has both devices again')


def run_contact(binary, assets, cleanup, mode, networks=None):
    folder = Path(cleanup.enter_context(tempfile.TemporaryDirectory())).resolve()
    grants = folder / 'grants'
    grants.mkdir(mode=0o700)
    args = ['node', Path(__file__).with_name('contact-fixture.cjs'), folder, 'direct' if mode == 'no-route' else mode]
    group = mode in ('remote-group', 'remote-group-relay')
    remote = group or mode in ('remote', 'remote-relay')
    env = os.environ.copy()
    if remote:
        if networks:
            if mode != 'remote-relay':
                raise RuntimeError('Only the two-TV relay trial supports separate networks')
            routed_relay = start_relay(cleanup, grants)
            env.update(networks.environment())
            env['CG_TV_TEST_TURN_PORT'] = routed_relay.split(':')[-1].split('?')[0]
            args.append('/src/build/check-tv-remote')
        else:
            args.append(binary.with_name('check-tv-remote').resolve(strict=True))
        # Keep AF_UNIX paths short even when the checkout path is long.
        controls = cleanup.enter_context(tempfile.TemporaryDirectory(dir='/tmp'))
        listeners = []
        for index in range(3 if group else 2):
            listener = cleanup.enter_context(socket.socket(socket.AF_UNIX))
            listener.bind(f'{controls}/{index}')
            listener.listen(1)
            listener.settimeout(12)
            listeners.append(listener)
        env.update(CG_TV_TEST_SOCKET_DIR=controls, CG_TV_TEST_ASSETS=str(assets))
    broker = cleanup.enter_context(subprocess.Popen(
        args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env))
    cleanup.callback(broker.terminate)
    if remote:
        def confirm_return():
            broker.stdin.write('left\n')
            broker.stdin.flush()
            if broker.stdout.readline() != 'home\n':
                raise RuntimeError('Caller did not return Home after leaving the group')

        # Keep the initial refusal and relay retry on the same two menus.
        # Restore the direct path for the last call without changing permissions.
        outcomes = {
            'remote': ['direct', 'direct'],
            'remote-relay': ['blocked', 'fallback', 'direct'],
            'remote-group': ['saved'],
            'remote-group-relay': ['saved-relay'],
        }[mode]
        normal = (assets / 'visit.js').read_bytes()
        for turn, outcome in enumerate(outcomes):
            with contextlib.ExitStack() as helpers:
                line = broker.stdout.readline()
                if line != 'ready\n':
                    raise RuntimeError(f'TV chooser stopped before the {outcome} call')
                expected = {'fallback': 2, 'saved-relay': 3}.get(outcome, 0)
                if len(list(grants.iterdir())) != expected:
                    raise RuntimeError('Unexpected number of relay grants')
                forced = outcome in ('blocked', 'fallback')
                if networks:
                    # Block the actual path between subnets. Keep the signed
                    # offers and every ICE candidate intact in this trial.
                    networks.forward(not forced)
                    relay = routed_relay if forced else None
                else:
                    (assets / 'visit.js').write_bytes((b'window.blockDirect = true;\n' if forced else b'') + normal)
                    relay = start_relay(helpers, grants) if forced or outcome == 'saved-relay' else None
                broker.stdin.write((relay or 'direct') + '\n')
                broker.stdin.flush()
                tvs = [helpers.enter_context(contextlib.closing(
                    TV(binary, assets, channel=listener.accept()[0]))) for listener in listeners]
                if outcome == 'saved':
                    tvs[1].on_exit = confirm_return
                if not group and turn == len(outcomes) - 1:
                    tvs.reverse()  # The recipient restarted and is now the caller.
                exercise_contact(tvs, outcome, remote=True)
                if networks:
                    if networks.translated and not all(tv.state.get('mapped') for tv in tvs):
                        raise RuntimeError('Both TVs must learn their translated address via pilot STUN')
                    print('PASS:', 'two NATs' if networks.translated else 'two offline subnets,',
                          outcome, flush=True)
            broker.stdin.write('finished\n')
            broker.stdin.flush()
        if broker.stdout.readline() != 'complete\n':
            raise RuntimeError('TV controls did not recover after hang-up')
        if any(grants.iterdir()):
            raise RuntimeError('A relay pass survived the final hang-up')
        if env.get('CG_TV_PACKAGED') == '1':
            print('PASS: two packaged Home services, two-way audio and video over relay and direct', flush=True)
        return
    launch = json.loads(broker.stdout.readline())
    relay = start_relay(cleanup, grants) if mode not in ('direct', 'no-route', 'temporary', 'saved') else None
    check_contact(binary, assets, cleanup, mode, launch, relay)


def check_contact(binary, assets, cleanup, mode, launch, relay):
    tvs = []
    for call in launch['calls']:
        if mode == 'no-route' and not call['host']:
            continue  # The caller cannot even send an offer.
        profile = call['profile']
        if mode in ('one-pass', 'blocked') and not call['host']:
            del profile['pass']
        if mode == 'wrong-key':
            profile['peerKey'] = '1' * 64
        reader, writer = os.pipe()
        with os.fdopen(reader, 'rb'), os.fdopen(writer, 'wb') as stream:
            stream.write(json.dumps(profile).encode() + b'\n')
            stream.close()
            group = dict(CG_TV_TEST_CONTACT_FD=str(reader), CG_TV_TEST_GROUP_PORT=str(launch['port']))
            if mode in ('saved', 'saved-relay', 'temporary', 'temporary-relay'):
                group['CG_TV_TEST_TEMPORARY'] = '1'
            elif call['host']:
                group['CG_TV_TEST_CALLER'] = '1'
            if relay:
                group['CG_TV_TEST_RELAY_ADDRESS'] = relay
            tvs.append(cleanup.enter_context(contextlib.closing(TV(binary, assets, group=group, pipe=reader))))
    exercise_contact(tvs, mode)


def exercise_contact(tvs, mode, remote=False):
    if mode == 'no-route':
        tv, = tvs
        tv.wait(lambda d: 'Couldn’t connect' in d.get('text', '') and d['focus'] == 'Return Home',
                'missing local connection')
        state = tv.state
        if ('Wi-Fi or Ethernet' not in state['text'] or 'No relay was used' not in state['text']
                or state['buttons'] != ['Return Home'] or tv.intermediate or tv.approvals or tv.review
                or state['offers'] or state['forwards'] or state['captures'] or state['live']):
            raise RuntimeError(f'No safe local connection guidance ({progress(state)})')
        tv.press('Return Home')
        tv.expect_exit()
        return
    if mode in ('saved', 'saved-relay', 'temporary', 'temporary-relay'):
        for i, tv in enumerate(tvs):
            tv.wait(lambda d: 'Start together' in d.get('buttons', []), 'temporary group review')
            if (f'Family call · TV {i + 1}' not in tv.state['text'] or tv.review or
                    tv.state['captures'] or 'Ring both TVs' in tv.state['buttons']):
                raise RuntimeError('Temporary group opened other controls')
            if mode in ('temporary-relay', 'saved-relay') and ('Encrypted calls go through' not in tv.state['text']
                    or tv.state['buttons'] != ['Start together', 'Return Home']):
                raise RuntimeError('Relay consent did not lock the route')
        return play_group(tvs, mode in ('temporary-relay', 'saved-relay'), False, True, mode)
    if mode in ('wrong-key', 'blocked', 'both-blocked'):
        expected = {'wrong-key': 'saved TV', 'blocked': 'No relay was used',
                    'both-blocked': 'or through the relay'}[mode]
        # Leave both windows up until each has reported its own failure.
        # Returning Home on the first must not interrupt the other's check.
        for index, tv in enumerate(tvs, 1):
            tv.wait(lambda d: 'Couldn’t connect' in d.get('text', '') and d['focus'] == 'Return Home',
                    'failed saved connection', timeout=50)
            state = tv.state
            context = f'TV {index}, {mode}, {progress(state)}'
            if tv.intermediate:
                raise RuntimeError(f'Unexpected setup screen ({context})')
            if tv.approvals or tv.review or state['captures'] or state['live']:
                raise RuntimeError(f'Rejected call requested media ({context})')
            if state['forwards'] != int(mode == 'both-blocked'):
                raise RuntimeError(f'Unexpected relay count ({context})')
            if expected not in state['text']:
                raise RuntimeError(f'Unexpected connection failure stage ({context})')
            if state['buttons'] != ['Return Home']:
                raise RuntimeError(f'Unexpected actions after rejection ({context})')
            if remote:
                hint = 'Try a relay' if tv is tvs[0] else 'Allow relay once'
                if hint not in tv.state['text']:
                    raise RuntimeError('Missing recovery steps for this household')
        for tv in tvs:
            tv.press('Return Home')
            tv.expect_exit()
        return
    for tv in tvs:
        tv.wait(lambda d: 'Call connected' in d.get('text', ''), 'verified contact connection')
        expected_route = 'Via relay' if mode == 'fallback' else 'Direct'
        if f'Call connected · {expected_route}' not in tv.state['text']:
            raise RuntimeError('TV did not identify the active call route')
        if (tv.intermediate or tv.approvals or tv.review or tv.state['captures'] or tv.state['live']
                or tv.state['forwards'] != int(mode == 'fallback')
                or tv.state['peerCount'] != 1 + int(mode == 'fallback')
                or 'Unmute' not in tv.state['buttons'] or 'Start video' not in tv.state['buttons']):
            raise RuntimeError('Saved call did not join muted on its approved route')
    a, b = tvs
    a.press('Unmute')
    a.wait(lambda _: a.review, 'native mic review')
    a.key('x' if remote else 'n')
    a.wait(lambda d: not a.review and 'Microphone off. Choose Unmute' in d['text'], 'declining the mic')
    if a.approvals or a.state['live'] or b.state['live']:
        raise RuntimeError('A denied microphone started capture')
    a.press('Unmute')
    a.approve()
    a.wait(lambda d: 'Mute' in d['buttons'], 'microphone on')
    b.wait(lambda d: 'Their microphone is on' in d['text'], 'remote microphone status')
    if b.review or b.approvals or b.state['captures']:
        raise RuntimeError('Peer started a local device')
    a.press('Start video')
    a.approve()
    a.wait(lambda d: 'Stop video' in d['buttons'], 'camera on')
    b.wait(lambda d: d['video'], 'remote video')
    b.press('Start video')
    b.approve()
    a.wait(lambda d: d['video'], 'camera without microphone')
    if a.approvals != 2 or a.state['live'] != 2 or b.approvals != 1 or b.state['live'] != 1:
        raise RuntimeError('Wrong number of media approvals')
    if remote:
        # After camera-only consent, let the recipient join the conversation.
        # Local capture and signaling alone cannot establish two-way delivery.
        b.press('Unmute')
        b.approve()
        for tv in (a, b):
            tv.wait(lambda d: d['live'] == 2 and d.get('receiving'),
                    'receiving audio packets and decoded video')
        b.press('Mute')
        b.wait(lambda d: d['live'] == 1, 'recipient releases microphone')
    if mode == 'recovery':
        return check_recovery(a, b)
    if mode == 'direct' and not remote:
        check_devices(a, b)
    a.press('Mute')
    a.wait(lambda d: d['live'] == 1, 'mute releases microphone')
    a.press('Stop video')
    a.wait(lambda d: d['live'] == 0, 'camera released')
    if remote:
        # The peer can hang up while this TV is still deciding about a
        # fresh capture. The native prompt must disappear without a grant.
        a.press('Start video')
        a.wait(lambda _: a.review, 'camera review before hang-up')
    b.press('End call')
    b.expect_exit()
    a.wait(lambda d: 'Return Home' in d['buttons'] and d['live'] == 0, 'contact disconnected')
    if remote:
        a.wait(lambda _: not a.review, 'pending camera review dismissed')
        if a.approvals != 2:
            raise RuntimeError('A pending camera review was accepted on hang-up')
    a.back()


def start_relay(cleanup, grants):
    server = cleanup.enter_context(subprocess.Popen([
        os.environ['CG_TV_RELAY_BIN'], '--listen', '127.0.0.1:0', '--grants', str(grants)
    ], stdout=subprocess.PIPE, text=True))
    cleanup.callback(server.terminate)
    address = server.stdout.readline().strip()
    if not re.fullmatch(r'ready 127\.0\.0\.1:[0-9]+', address):
        raise RuntimeError('Expected a disposable loopback relay')
    return 'turn:' + address.split()[1] + '?transport=tcp'


def group_passes(cleanup):
    folder = Path(cleanup.enter_context(tempfile.TemporaryDirectory())).resolve()
    grants = folder / 'grants'
    grants.mkdir(mode=0o700)
    relay = start_relay(cleanup, grants)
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


def check_group_devices(a, b, c):
    c.press('Mute')
    c.wait(lambda d: 'Muted' in d['text'] and not d['speakingTo'], 'silent before camera loss')
    c.key('v')
    c.wait(lambda d: 'Camera disconnected' in d['text'] and 'Stop video' not in d['buttons']
           and 'Muted' in d['text'] and d['live'] == 1, 'camera loss preserves mute', timeout=6)
    for tv in (a, b):
        tv.wait(lambda d: 'TV 3 · Audio only' in d['text'] and d['playing'] == 2 and not d['videos'],
                'camera withdrawal on both TVs')
    c.key('m')
    c.wait(lambda d: 'Microphone disconnected' in d['text'] and 'Reconnect mic' in d['buttons']
           and d['live'] == 0 and d['playing'] == 2, 'listen after microphone loss')
    if c.review or c.state['captures'] != 1:
        raise RuntimeError('Group requested capture automatically')
    c.press('Reconnect mic')
    c.wait(lambda d: 'Microphone unavailable' in d['text'] and d['captures'] == 2, 'missing microphone')
    c.press('Reconnect mic')
    c.wait(lambda _: c.review, 'group retry permission')
    c.key('n')
    c.wait(lambda d: not c.review and 'Reconnect mic' in d['buttons'] and d['captures'] == 3
           and not d['live'], 'declined microphone stays off')
    c.press('Reconnect mic')
    c.approve()
    c.wait(lambda d: 'Unmute' in d['buttons'] and d['live'] == 1 and not d['speakingTo']
           and d['playing'] == 2 and 'Stop video' not in d['buttons'], 'recovered mic starts muted')
    c.press('Unmute')
    c.wait(lambda d: d['speakingTo'] == 2, 'replacement mic reaches both TVs')
    if c.approvals != 2 or c.state['captures'] != 4 or any(
            tv.approvals != 1 or tv.state['captures'] != 1 for tv in (a, b)):
        raise RuntimeError('Wrong group permission count after reconnect')
    c.press('Mute')
    c.wait(lambda d: not d['speakingTo'], 'mute replacement microphone')
    c.press('Reconnect camera')
    c.wait(lambda _: c.review, 'camera retry requires permission')
    c.key('n')
    c.wait(lambda d: not c.review and 'Camera unavailable' in d['text'] and
           not d['speakingTo'] and d['live'] == 1, 'declined camera preserves mute')
    c.press('Reconnect camera')
    c.approve()
    c.wait(lambda d: 'Stop video' in d['buttons'] and 'Unmute' in d['buttons'] and
           not d['speakingTo'] and d['live'] == 2, 'restored camera preserves mute')
    for tv in (a, b):
        tv.wait(lambda d: d['videos'] == 1 and d['playing'] == 2, 'restored camera plays on both TVs')
    b.press('Start video')
    b.approve()
    b.wait(lambda d: 'Stop video' in d['buttons'] and 'Unmute' in d['buttons'] and
           not d['speakingTo'] and d['live'] == 2, 'audio-only participant adds video')
    a.wait(lambda d: d['videos'] == 2, 'both cameras playing')
    c.wait(lambda d: d['videos'] == 1, 'audio-only participant now visible')
    if [(tv.approvals, tv.state['captures']) for tv in (a, b, c)] != [(1, 1), (2, 2), (3, 6)]:
        raise RuntimeError('Unexpected device request during camera recovery')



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
    play_group(tvs, use_relay, ring, trio)


def check_group_recovery(tvs, use_relay):
    a, b, c = tvs
    before = [(tv.state['captures'], tv.approvals) for tv in tvs]
    a.press('Start video')
    a.wait(lambda _: a.review, 'camera approval before interruption')
    before[0] = (before[0][0] + 1, before[0][1])
    b.key('i')
    for tv in tvs:
        tv.wait(lambda d: 'Call paused' in d['text'] and not tv.review and
                not d['live'] and not d['playing'] and d['focus'] == 'Return Home',
                'all three TVs release capture and playback')
    b.key('c')
    for tv in tvs:
        tv.wait(lambda d: 'Audio only' in d['buttons'] and d['focus'] == 'Return Home',
                'fresh choice on the same three links')
    a.press('Audio only')
    b.press('Share video')
    b.wait(lambda d: 'Waiting for everyone' in d['text'], 'last TV must choose again')
    for tv, (captures, approvals) in zip(tvs, before):
        if tv.review or tv.state['captures'] != captures or tv.approvals != approvals:
            raise RuntimeError('An old decision survived group interruption')
    c.press('Audio only')
    for tv in tvs:
        if tv is b:
            tv.review_video()
        tv.approve()
    for tv, (captures, approvals) in zip(tvs, before):
        tv.wait(lambda d: 'Unmute' in d['buttons'] and d['playing'] == 2
                and d['videos'] == (0 if tv is b else 1)
                and d['live'] == (2 if tv is b else 1), 'fresh muted playback')
        if (tv.state['speakingTo'] or tv.state['captures'] != captures + 1 or
                tv.approvals != approvals + 1 or tv.state['peerCount'] != 2 or
                tv.state['relayOnly'] != use_relay):
            raise RuntimeError('Unexpected group device or route after recovery')
    b.press('Unmute')
    b.wait(lambda d: d['speakingTo'] == 2, 'unmute both approved links')


def check_two_remaining(tvs, use_relay, abrupt):
    # A saved participant deliberately leaves from the remote. For the
    # temporary group kill the organizer's isolated process without a notice.
    gone = 0 if abrupt else 1
    a = tvs[gone]
    b, c = [tv for tv in tvs if tv is not a]
    before = [(tv.state['captures'], tv.approvals) for tv in (b, c)]
    if abrupt:
        a.proc.kill()
        a.proc.wait(timeout=5)
    else:
        a.press('Leave call')
        a.wait(lambda d: 'You left the call' in d['text'] and not d['live'], 'local exit')
        a.back()
    for tv, other, (captures, approvals) in zip((b, c), (c, b), before):
        review = 'Continue with TV ' + str(tvs.index(other) + 1) + ' only?'
        tv.wait(lambda d: review in d['text'] and d['focus'] == 'Return Home' and
                not d['live'] and not d['playing'], 'review remaining TV', timeout=58)
        if (tv.review or tv.approvals != approvals or tv.state['captures'] != captures or
                ('TV 1 disconnected' if abrupt else 'TV 2 left') not in tv.state['text']):
            raise RuntimeError('Wrong departure or a device started before review')
    b.press('Share video')
    b.wait(lambda d: 'Waiting for everyone' in d['text'], 'second household still needs to choose')
    if b.review or c.review:
        raise RuntimeError('One choice must not enable either device')
    c.press('Audio only')
    b.review_video()
    b.approve()
    c.approve()
    for tv, (captures, approvals) in zip((b, c), before):
        tv.wait(lambda d: d['playing'] == 1 and d['videos'] == int(tv is c) and
                d['live'] == (2 if tv is b else 1) and 'Unmute' in d['buttons'], 'muted pair')
        if (tv.state['speakingTo'] or tv.approvals != approvals + 1 or
                tv.state['captures'] != captures + 1 or tv.state['relayOnly'] != use_relay or
                tv.state['peerCount'] != 2 or 'Leave call' in tv.state['buttons']):
            raise RuntimeError('Existing route, mute or approvals changed')
    c.press('Unmute')
    c.wait(lambda d: d['speakingTo'] == 1, 'speech reaches only the remaining TV')
    b.press('End for everyone')
    for tv in (b, c):
        tv.wait(lambda d: not d['live'] and 'Group visit ended' in d['text'], 'pair ends')
        tv.back()


def play_group(tvs, use_relay, ring, trio, mode=None):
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
        if tv is a or tv is c:
            tv.review_video()
        tv.approve()
    for tv in tvs:
        tv.wait(lambda d: 'End for everyone' in d['buttons'] and d['playing'] == 2
                and d['videos'] == (2 if tv is b else 1)
                and d['live'] == (1 if tv is b else 2), 'three TVs playing')
        if tv.approvals != 1:
            raise RuntimeError('Expected one fresh WebEngine grant per TV')
    b.press('Mute')
    b.wait(lambda d: 'Muted' in d['text'], 'group mute')
    a.press('Stop video')
    b.wait(lambda d: d['videos'] == 1 and 'TV 1 · Audio only' in d['text'], 'camera stopped')
    if trio and not ring:
        check_group_devices(a, b, c)
    check_group_recovery(tvs, use_relay)
    if mode in ('saved', 'temporary') or (ring and trio and use_relay):
        return check_two_remaining(tvs, use_relay, mode == 'temporary')
    if mode in ('temporary-relay', 'saved-relay') and any('Leave call' in tv.state['buttons'] for tv in tvs):
        raise RuntimeError('A shared relay cannot keep a pair after revocation')
    # An approval left open on TV 1 must go away when TV 3 ends the call.
    approvals = a.approvals
    a.press('Start video')
    a.wait(lambda _: a.review, 'new camera approval after resuming')
    c.back()
    a.wait(lambda d: not a.review and not d['live'] and 'Group visit ended' in d['text'],
           'remote hangup cancels pending camera approval', timeout=6)
    if a.approvals != approvals:
        raise RuntimeError('Camera approved without a local decision')
    for tv in (a, b):
        tv.wait(lambda d: d['live'] == 0 and 'Group visit ended' in d['text'], 'group exit')
        if 'Review group again' in tv.state['buttons']:
            raise RuntimeError('A completed call was treated as a missed invitation')
        tv.back()


if __name__ == '__main__':
    contact = None
    if sys.argv[1:2] == ['--contact']:
        contact = sys.argv[2]
        if contact not in ('remote', 'remote-relay', 'remote-group', 'remote-group-relay', 'saved', 'saved-relay', 'temporary', 'temporary-relay', 'direct', 'preferred', 'fallback', 'wrong-key', 'one-pass', 'blocked',
                           'both-blocked', 'no-route', 'recovery'):
            sys.exit('Expected remote, remote-relay, remote-group, remote-group-relay, saved, saved-relay, temporary, temporary-relay, direct, preferred, fallback, wrong-key, blocked, both-blocked, no-route, recovery or one-pass')
        del sys.argv[1:3]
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
    blocked = sys.argv[1:2] == ['--direct-blocked']
    direct = not (group_test or contact) and (blocked or sys.argv[1:2] == ['--direct'])
    if direct:
        sys.argv.pop(1)
    binary, original = [Path(arg).resolve() for arg in sys.argv[1:]]
    if binary.name != 'check-tv-pair' or 'CRUX_OS_SESSION' in os.environ:
        sys.exit('Requires the synthetic pair driver outside the Home session')
    with tempfile.TemporaryDirectory() as scratch, contextlib.ExitStack() as cleanup:
        assets = Path(scratch)
        for name in ('visit.html', 'visit.css', 'face.ttf'):
            shutil.copyfile(original / name, assets / name)
        probe = Path(__file__).with_name('pair-probe.js').read_bytes()
        if contact in ('fallback', 'blocked'):
            probe = b'window.blockDirect = true;\n' + probe
        if contact == 'both-blocked':
            probe = b'window.blockBoth = true;\n' + probe
        if group_test or contact in ('remote-group', 'remote-group-relay', 'temporary', 'temporary-relay', 'saved', 'saved-relay'):
            probe = b'window.testGroupRecovery = true;\n' + probe
        if contact == 'no-route':
            probe = b'window.noLocalRoute = true;\n' + probe
        if contact == 'recovery':
            probe = b'window.testRecovery = true;\n' + probe
        (assets / 'visit.js').write_bytes(probe + b'\n' + (original / 'visit.js').read_bytes())
        if contact:
            run_contact(binary, assets, cleanup, contact)
            if contact == 'remote-relay':
                print('PASS: two TV remotes, one-sided refusal, one-call relay, restart and direct callback')
            elif contact == 'remote':
                print('PASS: offscreen TV pairing, decline, native permissions, hang-up, restart and callback')
            elif contact in ('remote-group', 'remote-group-relay'):
                print('PASS: three TV remotes, save, restart, decline, redial, media consent and return', contact)
            elif contact in ('saved', 'saved-relay'):
                print('PASS: saved group, guest rings, two answers, separate media approvals and device recovery', contact)
            elif contact == 'temporary-relay':
                print('PASS: three temporary TVs, opt-in relay, separate approvals, relay-only call and device recovery')
            elif contact == 'temporary':
                print('PASS: three temporary TVs, code, separate approvals, direct call and device recovery')
            else:
                print('PASS: paired TV contact', contact)
            sys.exit(0)
        if group_test:
            run_group(binary, assets, cleanup, use_relay, ring, trio, retry)
            if retry:
                print('PASS: no partial invitation, remote review, fresh helper and deliberate second ring')
            print('PASS: three TV windows,', 'incoming' if ring else 'planned', 'relay' if use_relay else 'direct',
                  'verification, separate approvals, playback, mute, camera and Back')
            sys.exit(0)
        homes = None
        if direct and not blocked:
            base = Path(cleanup.enter_context(tempfile.TemporaryDirectory()))
            homes = [direct_home(base, slot) for slot in ('a', 'b')]

        def start_client(index):
            group = {'CG_TV_TEST_DIRECT_HOME': str(homes[index])} if homes else {}
            guide = binary.with_name('check-tv-remote')
            program = guide if direct and guide.is_file() else binary
            tv = cleanup.enter_context(contextlib.closing(TV(program, assets, group=group)))
            tv.wait(lambda d: bool(d.get('buttons')), 'TV startup')
            return tv

        run(start_client(0), start_client(1), direct=direct, blocked=blocked, homes=homes)
        if homes:
            callback(start_client(0), start_client(1))
            print('PASS: mutual save, helper restart, direct return call with two-way media')
            # The capability is scoped to the original private owner profile.
            marker = homes[0] / '.crux-home-profile'
            original_marker = marker.read_bytes()
            marker.write_text(os.urandom(32).hex())
            record = homes[1] / '.crux-tv-direct'
            record.chmod(0o644)
            for index in (0, 1):
                tv = start_client(index)
                tv.press('Direct visit')
                tv.wait(lambda d: 'Host directly' in d['buttons'], 'unavailable direct record')
                if 'Connect to saved TV' in tv.state['buttons'] or tv.state['peerCount']:
                    raise RuntimeError('Used a contact from the wrong profile or an exposed file')
                tv.back()
            marker.write_bytes(original_marker)
            record.chmod(0o600)
            print('PASS: different profile and unsafe file permissions withheld the shortcut')
            # Keep the same synthetic route but change the expected peer.
            # An address alone must never stand in for the saved TV.
            record = homes[0] / '.crux-tv-direct'
            contact = json.loads(record.read_bytes())
            contact['pin'] = os.urandom(32).hex()
            record.write_text(json.dumps(contact))
            callback(start_client(0), start_client(1), refused=True)
            for index, home in enumerate(homes):
                tv = start_client(index)
                tv.press('Direct visit')
                tv.press('Forget saved TV')
                tv.wait(lambda d: d['focus'] == 'Cancel', 'forget defaults to cancel')
                tv.press('Forget TV')
                tv.wait(lambda d: 'Host directly' in d['buttons'] and
                        'Wait for saved TV' not in d['buttons'], 'forgot direct contact')
                if (home / '.crux-tv-direct').exists():
                    raise RuntimeError('Forgotten direct contact still exists')
                tv.back()
            print('PASS: wrong saved identity refused and contacts removed')
        if blocked:
            print('PASS: direct visit failed closed without signaling service, relay or capture')
            sys.exit(0)
    print('PASS: two TV windows, code, comparison, decline, video, mute, audio, fresh approvals and Back')
