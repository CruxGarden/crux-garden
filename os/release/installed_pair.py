"""Remote-only, offline, installed TV invitation and saved return ring."""
from contextlib import ExitStack, chdir
from pathlib import Path
import os
import re
import shutil
import subprocess
import time


def keypad(number):
    row, col = 1, 0  # Direct entry focuses 4.
    for digit in number:
        target, across = divmod('123456789.0'.index(digit), 3)
        yield from ['up' if target < row else 'down'] * abs(target - row)
        yield from ['left' if across < col else 'right'] * abs(across - col)
        yield 'ret'
        row, col = target, across


def extract(text, length):
    # Require the complete visible code on one line. Never log OCR text.
    for line in text.splitlines():
        number = re.sub(r'\s+', '', line)
        if re.fullmatch('[0-9]{%d}' % length, number):
            if length == 18 and (not number.startswith('4') or
                                 int(number[:-2]) % 97 != int(number[-2:])):
                continue
            return number


def read_frame(mode, deadline, numeric=False):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        return ''
    command = ['tesseract', 'view.png', 'stdout', '--psm', mode]
    if numeric:
        command += ['-c', 'tessedit_char_whitelist=0123456789']
    result = subprocess.run(command, env={**os.environ, 'OMP_THREAD_LIMIT': '1'},
                            capture_output=True, timeout=min(25, remaining), check=True)
    return result.stdout.decode('utf-8', 'replace')


def comparison_line(image):
    # Once the comparison prompt is visible, isolate the large centered
    # line. A full-frame digit pass can mistake button edges for numbers.
    from itertools import groupby
    from PIL import Image
    w, h = image.size
    radius = min(w, h) // 4
    area = image.crop((w//2-radius, h*9//20, w//2+radius, h*3//5))
    hist = area.histogram()
    paper = hist.index(max(hist))
    binary = area.point(lambda v: 255 if abs(v - paper) > 65 else 0)

    def spans(bits):
        return [list(run) for ink, run in groupby(range(len(bits)), key=bits.__getitem__) if ink]

    rows = max(spans(binary.getprojection()[1]), key=len, default=[])
    if len(rows) < min(w, h) * 0.03:
        return
    line = binary.crop((0, rows[0], binary.width, rows[-1]+1))
    glyphs = spans(line.getprojection()[0])
    if len(glyphs) != 8:
        return
    gap = max(2, len(rows)//7)
    result = Image.new('L', (sum(map(len, glyphs)) + gap*11, len(rows) + gap*4), 255)
    x = gap*2
    for cols in glyphs:
        tile = line.crop((cols[0], 0, cols[-1]+1, len(rows)))
        result.paste(0, (x, gap*2, x+tile.width, gap*2+tile.height), tile)
        x += tile.width + gap
    return result


class MissingScreen(RuntimeError):
    pass


class Screen:
    def __init__(self, path, process, controller):
        self.path = path
        self.process = process
        self.controller = controller

    def press(self, *keys):
        if any(k not in ('left', 'right', 'up', 'down', 'ret', 'esc') for k in keys):
            raise ValueError('Only remote navigation is allowed')
        with chdir(self.path):
            self.controller['press'](*keys)

    def expect(self, name, pattern, digits=0, timeout=65):
        from PIL import Image, ImageOps
        deadline = time.monotonic() + timeout
        saw_prompt = False
        while time.monotonic() < deadline and self.process.poll() is None:
            time.sleep(1.5)
            with chdir(self.path):
                self.controller['monitor']({'execute': 'screendump', 'arguments': {'filename': 'display.ppm'}})
                with Image.open('display.ppm') as frame:
                    mono = frame.convert('L')
                frames = [(mono, '3'), (mono, '6'),
                          (ImageOps.invert(mono).point(lambda v: 255 if v > 105 else 0), '6')]
                if name == 'Apps':
                    # Sparse text mode separates the small second-row labels
                    # from the icons and the animated background.
                    w, h = mono.size
                    shelf = mono.crop((w//2, h//2, w, h)).resize((w, h))
                    frames.insert(0, (shelf, '11'))
                    frames.append((frames[-1][0], '11'))
                for image, mode in frames:
                    image.save('view.png')
                    # Both guests are rendering on the same small runner.
                    # Limit OCR parallelism and discard partial output on a
                    # timeout. Retry a fresh frame without replaying input.
                    try:
                        text = read_frame(mode, deadline)
                        for reason in ('No media route', 'No direct address', 'No matching route',
                                       'Secure setup failed', 'listen for calls', 'start the invitation'):
                            if re.search(reason, text, re.I):
                                raise RuntimeError('Installed TV invitation failed: ' + reason)
                        if re.search(r'No connection service or relay was used|Try hosting on the other TV|Visit ended', text, re.I):
                            raise RuntimeError('Installed direct route failed during ' + name)
                        if not re.search(pattern, text, re.I):
                            continue
                        saw_prompt = True
                        if digits:
                            # A wide-spaced zero in Outfit can be read as O.
                            # Read the same frame as digits only. Never guess
                            # a replacement or bypass the invitation checksum.
                            number = extract(text, digits) or extract(read_frame('6', deadline, True), digits)
                            if digits == 8 and not number:
                                line = comparison_line(mono)
                                if line is not None:
                                    line.save('view.png')
                                    number = (extract(read_frame('8', deadline, True), digits) or
                                              extract(read_frame('7', deadline, True), digits))
                            if not number:
                                continue
                        print('Installed pair:', self.path.name, name, flush=True)
                        return number if digits else None
                    except subprocess.TimeoutExpired:
                        print('Installed pair:', self.path.name, 'slow frame during', name, flush=True)
                        break
        if saw_prompt and digits:
            raise RuntimeError('Installed pair could not read digits for ' + name + ' on ' + self.path.name)
        raise MissingScreen('Installed pair did not reach ' + name + ' on ' + self.path.name)

    def home(self, saved):
        if not saved:
            self.expect('Welcome', r'\bWelcome\b|Explore Home', timeout=180)
            self.press('down', 'ret')
            self.expect('Shortcuts', r'Import files[\s\S]*Visit family', timeout=45)
            self.press('down', 'down', 'down', 'ret')
        else:
            # The breadcrumb shows only Home at startup. Right moves
            # through Library to Apps and stops at the last section. The
            # first press may only wake the TV. Never retry a selection.
            for attempt in range(6):
                self.press('right')
                time.sleep(2)
                self.press('right')
                try:
                    self.expect('Apps', r'\bConnect\b', timeout=24)
                    break
                except MissingScreen:
                    if attempt == 5 or self.process.poll() is not None:
                        raise
            self.press('down', 'down', *(['right'] * 10), 'ret')
        self.expect('family menu', r'Try a direct visit|Call directly')
        self.press('down', 'ret')
        self.expect('launcher', r'Open TV calls')
        self.press('ret')
        self.expect('chooser', r'Call from TV|Join a visit')
        self.press('ret')
        self.expect('saved choices' if saved else 'direct menu',
                    r'Wait for saved TV|Connect to saved TV' if saved else r'Host directly')

    def shutdown(self):
        self.press('esc')
        self.expect('back in Home', r'Open TV calls')
        with chdir(self.path):
            self.controller['monitor']({'execute': 'system_powerdown'})


def pair(first, second):
    second.press('right', 'ret')
    second.expect('keypad', r'someone\s+you\s+trust|Clear\s+0\s+Delete')
    first.press('ret')
    code = first.expect('private invitation', r'\bDirect visit\b|Share these digits|within five minutes|Compare the next numbers', 18)
    second.press(*keypad(code))
    second.press('ret')  # final explicit Connect, before comparison
    values = [tv.expect('comparison', r'Numbers match|Compare both screens', 8) for tv in (first, second)]
    if values[0] != values[1]:
        raise RuntimeError('Different verification numbers. Both TVs stopped before confirmation.')
    for tv in (first, second):
        tv.press('left', 'ret')  # Leave visit is the safe default.
    for tv in (first, second):
        tv.expect('save choice', r'Save this TV')
    first.press('left', 'ret')
    first.expect('waiting for consent', r'Waiting for the other person')
    second.press('left', 'ret')
    for tv in (first, second):
        tv.expect('saved', r'TV saved on this device')


def callback(first, second):
    first.press('ret')
    first.expect('waiting', r'Waiting for your saved TV')
    second.press('ret')
    for tv in (first, second):
        tv.expect('verified saved connection', r'TV connected')
    second.press('right', 'right', 'ret')
    first.expect('incoming video call', r'Answer with video')
    # These VMs have no capture devices. Confirm decline, never fake media.
    first.press('ret')
    for tv in (first, second):
        tv.expect('decline', r'Call declined')


def check(controller, wire):
    root = Path.cwd()
    first, second = root / 'first-tv', root / 'second-tv'
    second.mkdir(mode=0o700)
    with chdir(second):
        shutil.copyfile(str(controller['firmware']).replace('_CODE', '_VARS'), 'vars.fd')
        controller['install']()
    for saved in (False, True):
        with ExitStack() as stack:
            def report(index, stage):
                name = 'first-tv' if index == 0 else 'second-tv'
                print(f'Installed pair: {name} {stage}', flush=True)

            ports = stack.enter_context(wire['cable'](report))
            screens = []
            for i, path in enumerate((first, second)):
                with chdir(path):
                    endpoint = ports[i]
                    mac = wire['MAC'][i].hex(':')
                    proc, _ = stack.enter_context(controller['vm'](
                        'paired', ['-netdev', f'socket,id=private,fd={endpoint.fileno()}',
                                   '-device', 'virtio-net-pci,netdev=private,mac=' + mac],
                        port=endpoint))
                    screens.append(Screen(path, proc, controller))
            print('Installed pair: both virtual machines started', flush=True)
            time.sleep(65)
            for tv in screens:
                controller['enter_profile'](saved, tv.expect, tv.press)
                tv.home(saved)
            (callback if saved else pair)(*screens)
            for tv in screens:
                tv.shutdown()
            for tv in screens:
                if tv.process.wait(timeout=180) != 0:
                    raise RuntimeError('Installed TV did not shut down cleanly')
    print('PASS: two installed TV profiles, direct pairing, restart and incoming video invitation declined',
          flush=True)
