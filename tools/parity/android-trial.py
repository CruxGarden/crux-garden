"""Optional compact UI smoke test. Boot a new disposable AVD and never use a personal device."""
import json
import os
from pathlib import Path
import re
import shutil
import shlex
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
SDK = Path(os.environ['ANDROID_HOME']).resolve()
PORT = os.environ.get('GARDEN_AVD_PORT','5582')
if not PORT.isdigit() or not 5554 <= int(PORT) <= 5682 or int(PORT) % 2:
    raise ValueError('Expected an even emulator port between 5554 and 5682')
GPU = 'host' if os.environ.get('GARDEN_AVD_HOST_GPU') == '1' else 'swiftshader_indirect'
SERIAL = f'emulator-{PORT}'
ADB = SDK / 'platform-tools/adb'
PACKAGE = 'garden.crux.navigationtrial'
HOUSEHOLD_ONLY = os.environ.get('GARDEN_HOUSEHOLD_TRIAL') == '1'
LIGHTING_ONLY = os.environ.get('GARDEN_LIGHTING_TRIAL') == '1'
REPEATED_HOUR = os.environ.get('GARDEN_REPEATED_HOUR_TRIAL') == '1'
CALENDAR_ONLY = os.environ.get('GARDEN_CALENDAR_TRIAL') == '1'
REVIEW_ONLY = os.environ.get('GARDEN_REVIEW_TRIAL') == '1'
REPLAY_ONLY = os.environ.get('GARDEN_FILES_REPLAY_ONLY') == '1'
ACCESS_ONLY = os.environ.get('GARDEN_FILES_ACCESS_ONLY') == '1'
APPS_ONLY = os.environ.get('GARDEN_APPS_TRIAL') == '1'
PREVIEW_ONLY = os.environ.get('GARDEN_FILES_PREVIEW_ONLY') == '1'
# Stop inside the trial so the owner and AVD finally blocks can still run.
FULL_TOUR = os.environ.get('GARDEN_PAIRED_RUNTIME') and not any(
    (CALENDAR_ONLY, REPEATED_HOUR, REVIEW_ONLY, LIGHTING_ONLY, REPLAY_ONLY, ACCESS_ONLY, HOUSEHOLD_ONLY, PREVIEW_ONLY, APPS_ONLY))
DEADLINE = time.monotonic() + (1500 if FULL_TOUR else 780)


def devices():
    return subprocess.check_output([ADB, 'devices'], text=True, timeout=15)


def call(*args):
    if time.monotonic() >= DEADLINE:
        raise TimeoutError('Android tour deadline reached')
    return subprocess.check_output([ADB, '-s', SERIAL, *args], text=True, timeout=35).strip()


def hierarchy():
    # The first dump as a menu or keyboard opens can be empty.
    # Retry the read only. Never replay a gesture or print the private form.
    for _ in range(3):
        try:
            xml = call('exec-out', 'uiautomator', 'dump', '/dev/tty')
            if '<?xml' in xml and '</hierarchy>' in xml:
                return ET.fromstring(xml[xml.index('<?xml'):xml.index('</hierarchy>') + 12])
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, ET.ParseError):
            pass
        time.sleep(.4)
    raise RuntimeError('Android accessibility tree unavailable')


def capture_frame(*, png=False):
    # ADB can exit mid-capture. Retry the read on this device only and
    # reject partial frames before sampling even a single control.
    # Keep Android diagnostics out of the pixel stream. A non-PTY shell
    # preserves binary output and gives us the remote command's exit status.
    command = [ADB, '-s', SERIAL, 'shell', '-T', 'screencap']
    if png:
        command.append('-p')
    for attempt in range(3):
        if attempt:
            time.sleep(.35)
        try:
            result = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20)
        except subprocess.TimeoutExpired:
            # A busy emulator can stall partway through a frame. Retry only
            # the screenshot within the existing three-attempt limit.
            continue
        raw = result.stdout
        if result.returncode:
            continue
        if png:
            if raw.startswith(b'\x89PNG\r\n\x1a\n') and raw.endswith(b'IEND\xaeB\x60\x82'):
                return raw
        else:
            # API 35 emits a 16-byte header followed by uncompressed RGBA.
            width = int.from_bytes(raw[:4], 'little')
            height = int.from_bytes(raw[4:8], 'little')
            if width and height and len(raw) == 16 + 4 * width * height:
                if int.from_bytes(raw[8:12], 'little') != 1:
                    raise ValueError('Expected RGBA_8888 from the disposable API 35 display')
                return raw
    raise RuntimeError('Could not capture a complete Android display frame')


def has_label(nodes, label):
    # Only icon controls may satisfy these waits through their accessibility
    # names. Keep exact visible-text checks for content and permissions.
    return any(n.get('text') == label or (
        label in {'Search', 'Go to', 'Via Apps', 'Run app', 'Refresh', 'Close', 'History',
                  'Files', 'Graph', 'Details', 'Orbit', 'Browse', 'Atlas'}
        and n.get('content-desc') == label and n.get('clickable') == 'true'
        and n.get('enabled') == 'true') for n in nodes)


def home_panel_state(nodes):
    # Report only known states. Never include accessibility text, a screenshot,
    # credentials, or the identity of another foreground package.
    if not nodes:
        return 'outside-app'
    labels = {node.get('text') for node in nodes}
    if {'Lighting', 'Calendar'} <= labels:
        return 'menu'
    if {'Library', 'Dewdrop'} <= labels:
        return 'library'
    if labels & {'Allow Calendar for this phone in Devices on Home.',
                 'Share devices with this phone in Devices on Home.',
                 'Sharing ended. Ask Home to share devices again.'}:
        return 'denied'
    if labels & {'Home unavailable. Check your connection and refresh Calendar.',
                 'Home unavailable. Check your connection and refresh.'}:
        return 'offline'
    if labels & {'Checking Calendar…', 'Checking devices…'}:
        return 'loading'
    if 'Calendar' in labels:
        return 'calendar-tabs' if 'Upcoming' in labels else 'calendar-shell'
    if 'Smart Home' in labels:
        return 'devices'
    return 'other'


def wait_for_screen(name, heading, context, *, timeout=15, ready=None):
    # The editor can remain visible while Home commits a change. Require both
    # observations together in the new view. Never tap Save a second time.
    deadline = time.monotonic() + timeout
    while True:
        # The lighting tour visits 72 panels. UIAutomator already waits
        # for idle. Keep the readiness checks and retry the observation.
        time.sleep(.1 if LIGHTING_ONLY else .45)
        nodes = [n.attrib for n in hierarchy().iter('node') if n.get('package') == PACKAGE]
        if has_label(nodes, heading) and has_label(nodes, context) and (ready is None or ready(nodes)):
            return nodes
        if time.monotonic() >= deadline:
            # Even failed runs must keep drafts and pairing data out of logs.
            if name in ('library-options', 'home-menu', 'empty-calendar', 'study-panel',
                        'calendar-private', 'appliances-private'):
                raise ValueError(f'Home panel wait {name} with {home_panel_state(nodes)}')
            raise ValueError(f'Expected screen did not settle: {name}')


def home_menu(target):
    # A PNG capture and color settling may outlive the previous Library tree.
    # Only tap the actual icon in a fresh Library frame, never a matching title.
    def options(nodes):
        return [n for n in nodes if n.get('content-desc') == 'Home options'
                and n.get('enabled') == 'true' and n.get('clickable') == 'true']

    def ready(controls):
        if len(controls) != 1 or controls[0].get('enabled') != 'true':
            return False
        edges = list(map(int, re.findall(r'-?\d+', controls[0].get('bounds', ''))))
        return len(edges) == 4 and 0 <= edges[0] < edges[2] and 0 <= edges[1] < edges[3]

    def rows(nodes):
        # ListPopupWindow handles clicks on behalf of its TextView rows.
        # A label alone can be present before its on-screen bounds settle.
        return all(ready([n for n in nodes if n.get('text') == label])
                   for label in ('Lighting', target))

    library = wait_for_screen('library-options', 'Library', 'Dewdrop', ready=lambda ns: ready(options(ns)))
    action('Home options', options(library))
    return wait_for_screen('home-menu', 'Lighting', target, ready=rows)


def check(out):
    def screen(name, heading, context, *, timeout=15):
        nodes = wait_for_screen(name, heading, context, timeout=timeout)
        png = capture_frame(png=True)
        (out / f'{name}.png').write_bytes(png)
        return nodes

    def tap(name):
        match, = [n for n in tree if n['content-desc'] == name and n['clickable'] == 'true']
        x1, y1, x2, y2 = map(int, re.findall(r'\d+', match['bounds']))
        if min(x2 - x1, y2 - y1) < 126:  # 48 dp at 420 dpi
            raise ValueError(f'Undersized control {name}')
        call('shell', 'input', 'tap', str((x1+x2)//2), str((y1+y2)//2))

    def require_selected(name):
        if not any(n['content-desc'] == name and n['selected'] == 'true' for n in tree):
            raise ValueError(f'Lost map selection {name}')

    if 'Success' not in call('install', str(out / 'build/GardenTrial.apk')):
        raise RuntimeError('Could not install fixture')
    call('shell', 'am', 'start', '-W', '-n', PACKAGE + '/garden.crux.home.GardenTrial')
    time.sleep(1)
    tree = screen('home', 'Home', 'Files')
    if runtime := os.environ.get('GARDEN_PAIRED_RUNTIME'):
        connected(runtime, screen)
        return
    tap('Films')
    tree = screen('films', 'Films', 'Home')
    film = 'Across the Stillwater'
    location = 'Home   ›   Films'
    tap(film)
    tree = screen('film', film, location)
    tap('Open')
    tree = screen('preview', film, 'Preview')
    tap('Back')
    tree = screen('return', film, location)
    tap('Atlas')
    tree = screen('atlas', film, location)
    tap('Details')
    tree = screen('meta', film, location)
    require_selected('Details')
    if not any(n['text'] == 'Film' for n in tree):
        raise ValueError('Incorrect Atlas metadata')
    tap('Graph')
    tree = screen('map', film, location)
    require_selected(film)
    def position(tree):
        match = next(n for n in tree if n['content-desc']=='Tidal Forms' and n['clickable']=='true')
        l,t,r,b = map(int, re.findall(r'\d+',match['bounds']))
        return (l+r)//2, (t+b)//2
    x,y = position(tree)
    center = next(n for n in tree if n['content-desc']==film and n['selected']=='true')
    l,_,r,_ = map(int, re.findall(r'\d+',center['bounds']))
    dx = 170 if x < (l+r)//2 else -170
    call('shell','input','swipe',str(x),str(y),str(x+dx),str(y),'440')
    tree = screen('orbit', film, location)
    a,b = position(tree)
    if abs(a-x) + abs(b-y) < 35:
        raise ValueError('Dragging a pearl must orbit without opening')
    tap('Reset graph')
    tree = screen('framed', film, location)
    if position(tree) != (x,y):
        raise ValueError('Reset moved the starting pearl')
    tap('Tidal Forms')
    tree = screen('score', 'Tidal Forms', 'Home   ›   Music')
    require_selected('Tidal Forms')
    call('shell', 'input', 'keyevent', 'BACK')
    tree = screen('restored', film, location)
    require_selected(film)
    def action(label):
        time.sleep(.5)
        root = hierarchy()
        nodes = [n.attrib for n in root.iter('node') if n.get('package') == PACKAGE]
        match = next((n for n in nodes if label.lower() in
                      (n['text'].lower(), n['content-desc'].lower())), None)
        if not match:
            raise ValueError(f'Missing {label} among {[n["text"] for n in nodes]}')
        x1,y1,x2,y2 = map(int, re.findall(r'\d+',match['bounds']))
        call('shell', 'input', 'tap', str((x1+x2)//2), str((y1+y2)//2))

    tap('Browse')
    action('File actions')
    action('Move to')
    action('Home › Music')
    tree = screen('moved',film,'Home   ›   Music')
    tap('File actions')
    action('Move to Trash')
    action('Move to Trash')
    tree = screen('trashed','Music','Home')
    tap('File actions')
    action('Restore')
    action('Home › Music › ' + film)
    tree = screen('recovered',film,'Home   ›   Music')
    tap('File actions')
    action('Tags')
    action('Tags, separated by commas')
    call('shell','input','text','dawn')
    action('Save')
    action('Atlas')
    action('Details')
    tree = screen('tagged',film,'Home   ›   Music')
    if not any(n['text'] == '#dawn' for n in tree):
        raise ValueError('Tag missing after restore')
    print('Compact Garden navigation passed on Android API', call('shell', 'getprop', 'ro.build.version.sdk'))


def action(label, nodes=None):
    # The launcher or a loading view can still own the first frame. Retry
    # observation only. A caller-supplied frame binds the tap to that view.
    deadline = time.monotonic() + 15
    while True:
        tree = nodes
        if tree is None:
            time.sleep(.1 if LIGHTING_ONLY else .5)
            tree = [n.attrib for n in hierarchy().iter('node') if n.get('package') == PACKAGE]
        match = next((n for n in tree if label.lower() in
                      (n.get('text', '').lower(), n.get('content-desc', '').lower())), None)
        if match:
            break
        if nodes is not None or time.monotonic() >= deadline:
            raise ValueError(f'Missing {label}')
    x1,y1,x2,y2 = map(int, re.findall(r'\d+',match['bounds']))
    call('shell', 'input', 'tap', str((x1+x2)//2), str((y1+y2)//2))


def connected(runtime, screen):
    from paired import paired_owner
    palettes = json.loads((ROOT / 'apps/home-scene/lighting.json').read_text())

    def frame_pixels(raw, bounds):
        if bounds is None:
            return raw[16:]
        width = int.from_bytes(raw[:4], 'little')
        height = int.from_bytes(raw[4:8], 'little')
        left, top, right, bottom = map(int, re.findall(r'-?\d+', bounds))
        if not (0 <= left < right <= width and 0 <= top < bottom <= height):
            raise ValueError('Control is outside the captured frame')
        return b''.join(raw[16+4*(y*width+left):16+4*(y*width+right)] for y in range(top, bottom))

    def check_regions(light, weather, regions):
        palette = palettes[light]
        if weather != 'Clear':
            palette = palette['weather'][weather.lower()]
        # The accessibility tree can update before the compositor finishes
        # fading the old surface. Require every token in one settled frame.
        deadline = time.monotonic() + 4
        while True:
            areas = [(name, bounds() if callable(bounds) else bounds, keys)
                     for name, (bounds, keys) in regions.items()]
            raw = capture_frame()
            missing = []
            for name, bounds, keys in areas:
                pixels = frame_pixels(raw, bounds)
                # Require solid glyph cores and flat fills inside each control.
                missing.extend((name, key) for key in keys
                               if pixels.count(bytes.fromhex(palette[key] + 'ff')) < 80)
            if not missing:
                return
            if time.monotonic() >= deadline:
                raise ValueError(f'Missing {light} {weather} {missing} pixels')
            time.sleep(.35)

    def check_colors(light, weather='Clear', keys=('panel', 'action', 'field', 'ink', 'rest'), bounds=None):
        check_regions(light, weather, {'surface': (bounds, keys)})

    def wait_for_text(label):
        deadline = time.monotonic() + 35
        while time.monotonic() < deadline:
            nodes = [n.attrib for n in hierarchy().iter('node') if n.get('package') == PACKAGE]
            if has_label(nodes, label):
                return nodes
            time.sleep(.4)
        raise ValueError(f'Missing {label}')

    def pair(code, name):
        tunnel='tcp:'+code.split(':')[2]
        call("reverse",tunnel,tunnel)
        action("Pairing code")
        for j in range(0, len(code), 20):
            call('shell', 'input', 'text', code[j:j+20])
        action("Pair device")
        # A real link starts a private guide. Exercise its controls on the
        # access fixture, then leave the normal shelf for the other journeys.
        if ACCESS_ONLY and name == 'live':
            wait_for_text('Gyro · Your access')
            action('Learn more')
            action('Close help')
            action('Next step')
            wait_for_text('Skip')
            action('Back one step')
            wait_for_text('Gyro · Your access')
            action('Continue later')
            action('Home options')
            action('Resume guide')
        wait_for_text('Gyro · Your access')
        action('Continue later')
        return screen(name, 'Library', 'Dewdrop', timeout=35)

    def calendar_colors(agenda, light, weather, *, empty=False):
        # Sample the actual header and tabs. The underlying Library uses
        # the same palette, so matching colors elsewhere is insufficient.
        controls = {'Calendar': ('panel', 'ink'), 'Upcoming': ('action', 'ink'), 'Month': ('rest', 'ink')}
        if empty:
            controls['No upcoming items.'] = ('panel', 'quiet')
        regions = {}
        for text, keys in controls.items():
            node, = [n for n in agenda if n['text'] == text]
            if text in ('Upcoming', 'Month'):
                expected = 'true' if text == 'Upcoming' else 'false'
                if node['enabled'] != 'true' or node['selected'] != expected:
                    raise ValueError('Expected an open agenda with Upcoming selected')
            regions[text] = (node['bounds'], keys)
        check_regions(light, weather, regions)

    def smart_colors(panel, light, weather):
        # Identify the lamp by its accessible action, but never activate it.
        button, = [n for n in panel if n['content-desc'].startswith(('Turn on ', 'Turn off '))]
        if button['content-desc'] != 'Turn on Study' or button['enabled'] != 'true':
            raise ValueError('Expected only the shared Study light, initially off')
        regions = {'Turn on Study': (button['bounds'], ('rest', 'ink'))}
        for text, keys in [('Smart Home', ('panel', 'ink')), ('Study', ('field', 'ink')),
                           ('Off', ('field', 'quiet'))]:
            node, = [n for n in panel if n['text'] == text]
            regions[text] = (node['bounds'], keys)
        check_regions(light, weather, regions)

    def calendar_view():
        action('Home options')
        action('Lighting')
        action(palettes['day']['name'])
        action('Home options')
        action('Calendar')
        calendar_colors(wait_for_text('Month'), 'day', 'Clear')
        action('Month')

        def days():
            time.sleep(.45)
            cells = []
            for node in hierarchy().iter('node'):
                if node.get('package') != PACKAGE:
                    continue
                match = re.fullmatch(r'(.+), (\d+) items?', node.get('content-desc', ''))
                if match:
                    cells.append((match[1], int(match[2]), node.get('selected') == 'true',
                                  node.get('content-desc')))
            return cells

        def selected(cells):
            result, = [cell for cell in cells if cell[2]]
            return result

        def select(cell):
            action(cell[3])
            chosen = selected(days())
            if chosen[0] != cell[0]:
                raise ValueError('Calendar selected the wrong date')
            return chosen[1]

        def entries(*expected):
            # A compact display may show only one row below the grid.
            # Scroll the month list, then return to its navigation controls.
            nodes = wait_for_text(expected[0])
            if not all(any(n['text'] == title for n in nodes) for title in expected):
                call('shell', 'input', 'swipe', '520', '1830', '520', '850', '300')
                wait_for_text(expected[-1])
                call('shell', 'input', 'swipe', '520', '850', '520', '1970', '250')
                wait_for_text('Today')

        current = days()
        initial = selected(current)[0]
        pair_day, = [cell for cell in current if cell[1] == 2]
        first = select(pair_day)
        entries('Prepare lanterns', 'Light lanterns')
        action('Next month')
        following = days()
        single, = [cell for cell in following if cell[1] == 1]
        second = select(single)
        entries('Collect lanterns')
        third = select([cell for cell in following if cell[1] == 0][2])
        empty = wait_for_text('No items on this day in the current agenda.')
        if any(n['text'].endswith(' lanterns') for n in empty):
            raise ValueError('Empty calendar date still displayed an item')
        action('Today')
        # Read again if the accessibility tree still describes the old grid.
        # Never tap a second time to manufacture a successful return.
        for _ in range(3):
            if selected(days())[0] == initial:
                return [first, second, third, True]
        return [first, second, third, False]

    def calendar_badge(mode, visible):
        deadline = time.monotonic() + 25
        while time.monotonic() < deadline:
            nodes = [n.attrib for n in hierarchy().iter('node') if n.get('package') == PACKAGE]
            # A missing view or an interrupted Files connection is not evidence
            # of a hidden count. Wait for the requested tab in the linked Library.
            if (any(n['content-desc'] == mode and n['selected'] == 'true' for n in nodes)
                    and any(n['text'] == 'Library' for n in nodes)
                    and any(n['content-desc'] == 'Home options' and n['enabled'] == 'true' for n in nodes)):
                if any(n['text'] in ('Due fern', 'Due moss', 'Later seed') for n in nodes):
                    raise ValueError('A Calendar title appeared outside Calendar')
                badges = [n for n in nodes if re.fullmatch(r'\d+ due', n['text'])
                          or re.fullmatch(r'\d+ Calendar items? due', n['content-desc'])]
                if not visible and not badges:
                    return 0
                if visible and badges:
                    badge, = badges
                    number = int(badge['text'].split()[0])
                    if badge['content-desc'] != f'{number} Calendar items due':
                        raise ValueError('Calendar count missing its accessible label')
                    check_colors('day', keys=('active', 'activeInk'), bounds=badge['bounds'])
                    return number
            time.sleep(.4)
        raise ValueError('Calendar count did not update in ' + mode)

    def interrupt_review():
        call('shell', 'cmd', 'statusbar', 'expand-notifications')
        try:
            deadline = time.monotonic() + 8
            while True:
                windows = call('shell', 'dumpsys', 'window', 'displays')
                if any('mCurrentFocus' in line and 'NotificationShade' in line for line in windows.splitlines()):
                    break
                if time.monotonic() >= deadline:
                    raise ValueError('Shade did not take window focus')
                time.sleep(.25)
            activities = call('shell', 'dumpsys', 'activity', 'activities')
            if not any('ResumedActivity' in line and PACKAGE in line for line in activities.splitlines()):
                raise ValueError('Expected Home to stay resumed behind the shade')
        finally:
            call('shell', 'cmd', 'statusbar', 'collapse')
        time.sleep(2)
        return wait_for_text('Ask Gyro')

    def revoked_review(owner, timer):
        name = 'timer' if timer else 'light'
        title = 'Calendar' if timer else 'Smart Home'
        denial = ('Allow Calendar for this phone in Devices on Home.' if timer
                  else 'Share devices with this phone in Devices on Home.')
        hidden = {'Ask Gyro', 'Review', 'Speak', 'Start timer', 'Turn on', 'Review light',
                  'Turn on Study', 'Turn on Study?', 'Study', 'Start timer for 1 hour?',
                  'New', 'Timer', 'Month', 'Upcoming', 'History'}

        def count():
            nodes = wait_for_text(denial)
            return sum(n['class'] == 'android.widget.EditText' or
                       n['text'] in hidden or n['content-desc'] in hidden for n in nodes)

        action('Home options')
        action(title)
        initial = count()
        owner.step('review-calendar' if timer else 'review-light')
        action('Refresh')
        shared = wait_for_text('Ask Gyro')
        if not timer and (not any(n['content-desc'] == 'Turn on Study' for n in shared)
                          or any(n['text'] == 'Hall' for n in shared)):
            raise ValueError('Expected the Study light alone')
        # Opening the shade takes window focus without pausing this activity.
        # Exercise a typed draft only, without asking for audio permission.
        action('Ask Gyro')
        action('Timer request' if timer else 'Light request')
        call('shell', 'input', 'text', 'Fern')
        draft = wait_for_text('Fern')
        if not any(n['class'] == 'android.widget.EditText' and n['text'] == 'Fern' for n in draft):
            raise ValueError('Review field did not retain the draft')
        returned = interrupt_review()
        if any(n['class'] == 'android.widget.EditText' or n['text'].lower() in ('fern', 'review') for n in returned):
            raise ValueError('Gyro retained the draft after losing window focus')

        def submit(words):
            action('Ask Gyro')
            action('Timer request' if timer else 'Light request')
            call('shell', 'input', 'text', words.replace(' ', '%s'))
            action('Review')

        # Interrupt an actual confirmation as well as the draft. The owner
        # holds only the later one-hour or switch-on proposal for withdrawal.
        submit('Set a two-hour timer' if timer else 'Turn off the Study light')
        question = 'Start timer for 2 hours?' if timer else 'Turn off Study?'
        confirm = 'Start timer' if timer else 'Turn off'
        proposed = wait_for_text(question)
        if not any(n['text'].lower() == confirm.lower() and n['enabled'] == 'true' for n in proposed):
            raise ValueError('Expected a usable confirmation before interrupting')
        returned = interrupt_review()
        if any(n['text'].lower() in (question.lower(), confirm.lower()) for n in returned):
            raise ValueError('Gyro retained a confirmation after losing window focus')

        submit('Set a one-hour timer' if timer else 'Turn on the Study light')
        owner.step(name + '-held')
        # HOME returns before the launcher takes focus. An immediate restart
        # can lose that race and leave the denial behind the launcher.
        launcher = call('shell', 'cmd', 'package', 'resolve-activity', '--brief',
                        '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.HOME')
        package, separator, _ = launcher.splitlines()[-1].partition('/')
        if not package or not separator:
            raise ValueError('No default launcher on the disposable phone')
        call('shell', 'input', 'keyevent', 'KEYCODE_HOME')
        deadline = time.monotonic() + 12
        while time.monotonic() < deadline:
            windows = call('shell', 'dumpsys', 'window', 'displays')
            if any('mCurrentFocus' in line and package + '/' in line for line in windows.splitlines()):
                break
            time.sleep(.25)
        else:
            raise ValueError('Launcher did not take window focus')
        owner.step(name + '-revoke')
        call('shell', 'am', 'start', '-W', '-n', PACKAGE + '/garden.crux.home.GardenTrial')
        wait_for_text(denial)
        owner.step(name + '-release')
        after = count()
        action('Close')
        wait_for_text('Dewdrop')
        return initial, after

    def prefix_note(original, prefix):
        action('Edit note')
        # Opening a dialog does not guarantee that its field has input focus.
        # Deliberately place the cursor and verify input before leaving or saving.
        nodes = wait_for_screen('note-editor', original, 'SAVE')
        action(original, [n for n in nodes if n['class'] == 'android.widget.EditText'])
        call('shell', 'input', 'keyevent', 'MOVE_HOME')
        call('shell', 'input', 'text', prefix)
        wait_for_screen('note-input', prefix + original, 'SAVE')

    def replay_note():
        action('Dewdrop')
        branch = screen('history-branch','Dewdrop','Edit note')
        if any(n['content-desc']=='Forward' for n in branch):
            raise ValueError('New branch kept obsolete Forward history')
        prefix_note('Silver', 'fog')
        call('shell','input','keyevent','HOME')
        time.sleep(1)
        call('shell','am','start','-W','-n',PACKAGE+'/garden.crux.home.GardenTrial')
        screen('resume-draft','fogSilver','SAVE')
        action('Save')
        screen('conflict','fogSilver','Files changed. Copy your draft and refresh before trying again.')
        action('Cancel')
        action('Home options')
        action('Refresh')
        screen('current','Dewdrop','Golden')
        prefix_note('Golden', 'forest')
        action('Save')
        time.sleep(1)
        screen('edit','Dewdrop','forestGolden')
        action('Home options')
        action('Undo note edit')
        undone = wait_for_text('Golden')
        undo_ok = any(n['text'] == 'Dewdrop' for n in undone) and not any(n['text'] == 'forestGolden' for n in undone)
        action('Home options')
        action('Redo note edit')
        redone = wait_for_text('forestGolden')
        redo_ok = any(n['text'] == 'Dewdrop' for n in redone) and not any(n['text'] == 'Golden' for n in redone)
        action('Home options')
        wait_for_text('Undo note edit')
        call('shell','am','force-stop',PACKAGE)
        call('shell','am','start','-W','-n',PACKAGE+'/garden.crux.home.GardenTrial')
        time.sleep(2)
        action('Dewdrop')
        screen('persist','Dewdrop','forestGolden')
        action('Home options')
        restarted = wait_for_text('Trash')
        reset = not any(n['text'].startswith(('Undo ', 'Redo ')) for n in restarted)
        call('shell', 'input', 'keyevent', 'BACK')
        print('FILE_REPLAY_UI ' + json.dumps([undo_ok, redo_ok, reset]))
        if not (undo_ok and redo_ok and reset):
            raise ValueError('Unexpected managed Files replay or session state')
        print('Android relaunch passed')

    def file_access(owner):
        def labels(nodes):
            return {n[key] for n in nodes for key in ('text', 'content-desc')}

        def fresh_pair(step, name):
            nodes = pair(owner.step(step), name)
            if labels(nodes) & {'Back', 'Forward'}:
                raise ValueError('Navigation history survived pairing')
            return nodes

        def revoked(name):
            nodes = screen(name, 'Access revoked', 'Pair again')
            forbidden = {'Dewdrop', 'forestGolden', 'mistforestGolden', '#dawn', 'Library',
                         'Back', 'Forward', 'Open in Files', 'Retry connection', 'Home options'}
            return not (labels(nodes) & forbidden) and not any(
                n['class'] == 'android.widget.EditText' for n in nodes)

        action('Home options')
        action('Forget on this phone')
        action('File actions')
        action('Connect to Home')
        fresh_pair('second', 'second')
        action('Dewdrop')
        prefix_note('forestGolden', 'mist')
        owner.step('revoke')
        action('Save')
        warning = 'Save unconfirmed. Copy your draft and check Home before trying again.'
        local = screen('unsent', 'mistforestGolden', warning)
        draft_kept = (any(n['class'] == 'android.widget.EditText' and n['text'] == 'mistforestGolden'
                          for n in local) and
                      [n['enabled'] for n in local if n['text'] == 'SAVE'] == ['false'])
        action('Cancel')
        if not revoked('revoked'):
            raise ValueError('Revoked content remained after closing the draft')
        action('Pair again')
        library = fresh_pair('reader', 'reader')
        action('Dewdrop')
        note = screen('readonly', 'Dewdrop', 'forestGolden')
        action('Home options')
        menu = wait_for_text('Forget on this phone')
        visible = labels(library + note + menu)
        changes = {'Edit note', 'File options', 'New note', 'New folder', 'Tags', 'Trash',
                   'Rename', 'Move', 'Move to Trash', 'Restore'}
        read_only = not (visible & changes) and not any(
            label.startswith(('Undo ', 'Redo ')) for label in visible)
        call('shell', 'input', 'keyevent', 'BACK')
        wait_for_text('forestGolden')

        # The owner revokes this reader while the Atlas detail query is in flight.
        owner.step('inspect')
        action('Details')
        inspection_hidden = revoked('inspection-denied')
        action('Pair again')
        fresh_pair('history', 'new-reader')
        action('Dewdrop')
        action('Details', wait_for_text('forestGolden'))
        screen('before-history', 'Dewdrop', 'Open in Files')
        owner.step('revoke-history')
        action('Back')
        history_hidden = revoked('history-denied')
        result = [draft_kept, read_only, inspection_hidden, history_hidden]
        print('FILE_ACCESS_UI ' + json.dumps(result))
        if not all(result):
            raise ValueError('Unexpected Files access after re-pairing or revocation')

    with paired_owner(runtime, repeated_hour=REPEATED_HOUR, calendar_only=CALENDAR_ONLY, review_only=REVIEW_ONLY,
                      lighting_only=LIGHTING_ONLY, replay_only=REPLAY_ONLY, access_only=ACCESS_ONLY,
                      household_only=HOUSEHOLD_ONLY, preview_only=PREVIEW_ONLY, apps_only=APPS_ONLY) as owner:
        action("File actions")
        action("Connect to Home")
        pair(owner.step('invite'), 'live')
        if APPS_ONLY:
            app_path = owner.step('allow-versions')
            action('Search', wait_for_text('Search'))
            action('Name, note or #tag', wait_for_text('Search files'))
            call('shell', 'input', 'text', 'Dew')
            action('Search', wait_for_text('Dew'))
            action('Graph', wait_for_text('Clear'))
            center = [n for n in wait_for_text('2D') if n['content-desc'] == 'Dew' and n['selected'] == 'true']
            action('Dew', center)
            action('Clear', wait_for_text('Clear'))
            action('Orbit', wait_for_text('Orbit'))
            action('Browse', wait_for_text('Browse'))
            action('Dewdrop', wait_for_text('Dewdrop'))
            details = wait_for_text('Save version')
            if not any(n['text'] == '#mist' for n in details):
                call('shell', 'input', 'swipe', '520', '1830', '520', '850', '300')
            action('#mist', wait_for_text('#mist'))
            graph = wait_for_text('2D')
            names = {n['content-desc'] for n in graph}
            if not {'Dewdrop', 'Observatory'} <= names or 'Night sky' in names or not any(
                    n['content-desc'] == '#mist' and n['selected'] == 'true' for n in graph):
                raise ValueError('Tag graph did not isolate both matches around #mist')
            action('Back', graph)
            action('Save version', wait_for_text('Save version'))
            action('Version name', wait_for_text('Version name'))
            call('shell', 'input', 'text', 'Morning')
            action('Save')
            action('View current', wait_for_text('View current'))
            wait_for_text('Morning')
            action('Early light', wait_for_text('Early light'))
            saved = screen('atlas-version', 'Early light', 'Saved version')
            if any(n['text'] in ('Open in Files', 'Show in folder') for n in saved):
                raise ValueError('Version has a Files action')
            action('Compare with current', saved)
            def await_node(check, reason):
                deadline = time.monotonic() + 25
                while time.monotonic() < deadline:
                    nodes = [n.attrib for n in hierarchy().iter('node') if n.get('package') == PACKAGE]
                    match = next((n for n in nodes if check(n)), None)
                    if match:
                        return match
                    time.sleep(.4)
                raise ValueError(reason)
            await_node(lambda n: 'Silver' in n['text'] and 'Blue' in n['text'], 'Missing version comparison')
            action('Restore this version')
            action('Restore')
            action('Show in folder', wait_for_text('Show in folder'))
            await_node(lambda n: n['content-desc'] == 'Dewdrop' and n['selected'] == 'true',
                       'The containing folder lost the selected note')
            action('Back')
            for name in ('Open in Files', 'Edit note', 'Add link',
                         'Find in Atlas or paste an address'):
                action(name, wait_for_text(name))
            call('shell', 'input', 'text', 'Settings')
            action('Find')
            match = await_node(lambda n: n['text'].startswith('Settings') and n['clickable']=='true'
                               and not n['class'].endswith('EditText'), 'Missing Settings result')
            action(match['text'], [match])
            await_node(lambda n: n['content-desc']=='Remove link to Settings', 'Missing attachment')
            action('Save')
            screen('note-history', 'Dewdrop', 'Settings')
            action('Settings', wait_for_text('Settings'))
            wait_for_text('Phone settings')
            for name in ('Go to', 'Find in Atlas', 'Find in Atlas or paste an address'):
                action(name, wait_for_text(name))
            call('shell', 'input', 'text', 'Gyro')
            action('Find')
            action('Gyro · Home', wait_for_text('Gyro · Home'))
            action('Back', wait_for_text('Ask about a timer'))
            action('Forward', wait_for_text('Phone settings'))
            action('Back', wait_for_text('Ask about a timer'))
            wait_for_text('Phone settings')
            for name in ('Graph', 'Go to', 'Home', 'Gyro', 'Details', 'Ask about a timer'):
                action(name, wait_for_text(name))
                time.sleep(.5)
            action('Cancel', wait_for_text('Timer request'))
            action('Close', wait_for_text('Close'))
            action('Ask about Smart Home', wait_for_text('Ask about Smart Home'))
            action('Light request', wait_for_text('Light request'))
            call('shell','input','text','Turn%son%sthe%sStudy%slight')
            action('Review')
            wait_for_text('Turn on Study?')
            action('Cancel', screen('gyro-review', 'Review light', 'Turn on Study?'))
            action('Close', wait_for_text('Close'))
            action('Talk to Gyro', wait_for_text('Talk to Gyro'))
            action('Message or Library command', wait_for_text('Message or Library command'))
            call('shell', 'input', 'text', 'Forecast')
            action('Send', wait_for_text('Send'))
            action('History', wait_for_text('Clear skies'))
            action('Forecast', wait_for_text('Forecast'))
            action('Save reply as note', screen('gyro-chat', 'Clear skies', 'Save reply as note'))
            action('Confirm change', wait_for_text('Confirm change'))
            action('Open in Atlas', wait_for_text('Library updated.'))
            action('Back', screen('gyro-note', 'Gyro reply', 'Save version'))
            action('Offline Wikipedia', wait_for_text('Talk to Gyro'))
            action('Search Wikipedia', wait_for_text('Search Wikipedia'))
            call('shell', 'input', 'text', 'Lake')
            action('Search', wait_for_text('Lake'))
            action('Mountain lake', wait_for_text('Mountain lake'))

            def turn_page():
                # Scroll the full page with normal flings. Don't tap while it
                # is still moving or assume any fixed number of text lines.
                for _ in range(16):
                    call('shell', 'input', 'swipe', '520', '1880', '520', '420', '95')
                    time.sleep(.55)
                    visible = [n.attrib for n in hierarchy().iter('node') if n.get('package') == PACKAGE]
                    if any(n['text'] == 'Next page' for n in visible):
                        action('Next page', visible)
                        return
                raise ValueError('Could not reach Next page')

            wait_for_text('Page 1 of 2')
            turn_page()
            second = screen('offline-reading', 'Page 2 of 2', 'Previous page')
            if not any(n['text'].startswith('Second shore') for n in second):
                raise ValueError('Missing second page text')
            action('Previous page', second)
            action('Back to results', wait_for_text('Page 1 of 2'))
            results = wait_for_text('Mountain lake')
            if not any(n['text'] == 'Lake' and n['class'].endswith('EditText') for n in results):
                raise ValueError('Wikipedia lost the search')
            action('Mountain lake', results)
            wait_for_text('Page 1 of 2')
            owner.step('replace-books')
            turn_page()
            changed = wait_for_text('That edition changed. Search again to use an available edition.')
            if any(n['text'] in ('Mountain lake', 'Back to results') for n in changed):
                raise ValueError('Wikipedia kept a stale edition')
            if not any(n['text'] == 'Lake' and n['class'].endswith('EditText') for n in changed):
                raise ValueError('Wikipedia lost the search on edition change')
            action('Search', changed)
            action('New mountain lake', wait_for_text('New mountain lake'))
            wait_for_text('Page 1 of 2')
            owner.step('revoke-books')
            turn_page()
            denied = wait_for_text('Ask the owner to share Wikipedia in Devices on Home.')
            if any(n['text'] in ('Lake', 'Mountain lake', 'New mountain lake', 'Back to results') for n in denied):
                raise ValueError('Wikipedia retained content after access was withdrawn')
            action('Close', denied)
            wait_for_text('Ask about Smart Home')
            def open_address(path):
                action('Go to', wait_for_text('Go to'))
                action('Open address', wait_for_text('Open address'))
                action('Atlas address', wait_for_text('Open Atlas address'))
                call('shell', 'input', 'text', shlex.quote(path))
                action('Open')

            open_address(app_path + '&gate=' + app_path.split('/')[2])
            wait_for_text('Ask about Smart Home')
            open_address(app_path)
            for visit_number in range(2):
                visit = wait_for_text('Via Apps')
                if any(n['text'] == 'Stars' for n in visit):
                    raise ValueError('Pasting an address launched the app')
                action('Back', visit)
                gyro = wait_for_text('Ask about Smart Home')
                if visit_number == 0:
                    action('Forward', gyro)
            for name in ('Graph', 'Go to', 'Apps'):
                action(name, wait_for_text(name))
            action('Go to', wait_for_screen('apps', 'Apps', 'Go to'))
            action('Night sky', wait_for_text('Night sky'))
            action('Details', wait_for_text('Via Apps'))
            action('Run app', wait_for_text('Run app'))
            action('Increase Stars',wait_for_text('Stars'))
            action('Rules  →',wait_for_text('1'))
            action('Previous page',wait_for_text('Count the stars.'))
            nodes = screen('app-player', 'Stars', '1')
            action('Done',nodes)
            action('Run app',wait_for_text('Via Apps'))
            action('Done', wait_for_text('0'))
            for name in ('Via Apps', 'Library', 'New app'):
                action(name, wait_for_text(name))

            def unchanged_draft(label):
                rows = wait_for_text(label)
                if not any(n['text'] == 'SAVE TO LIBRARY' and n['enabled'] == 'false' for n in rows):
                    raise ValueError('Save must be unavailable for an unnamed or unchanged app')
                return rows

            action('App name', unchanged_draft('App name'))
            call('shell','input','text','Lanterns')
            action('Preview')
            action('Increase Stars',wait_for_text('Stars'))
            action('Done',wait_for_text('1'))
            action('Save to Library')
            action('Edit app', wait_for_text('Edit app'))
            action('Add line', unchanged_draft('Add line'))
            action('Task', wait_for_text('Task'))
            action('Line text', wait_for_text('Line text'))
            call('shell','input','text','Pack%sbinoculars')
            action('Insert')
            nodes = screen('app-author', 'Add line', 'SAVE TO LIBRARY')
            if not any('[ ] Pack binoculars' in node['text'] for node in nodes):
                raise ValueError('Task missing from the app draft')
            action('Save to Library', nodes)
            action('Add to Apps', wait_for_text('Add to Apps'))
            action('Go to', wait_for_text('Remove from Apps'))
            action('Apps', wait_for_text('Apps'))
            action('Go to', wait_for_screen('saved-apps', 'Apps', 'Go to'))
            action('Lanterns', wait_for_text('Lanterns'))
            action('Run app', wait_for_text('Via Apps'))
            action('Field guide  →', wait_for_text('Stars'))
            action('Done', wait_for_text('Pack binoculars'))
            action('Remove from Apps', wait_for_text('Remove from Apps'))
            wait_for_screen('kept-in-library', 'Go to', 'Add to Apps')
            return
        if PREVIEW_ONLY:
            denied = 'On Home, open Devices → Share previews → Allow previews.'
            action('Cloud.txt', wait_for_text('Cloud.txt'))
            action('Preview', wait_for_text('Preview'))
            action('Close', wait_for_text(denied))
            owner.step('allow-previews')
            action('Preview', wait_for_text('Preview'))
            action('Close', wait_for_text('Garden field notes'))
            action('Up', wait_for_text('Preview'))
            for name in ('Orbit', 'Go to', 'Apps', 'Browse'):
                action(name,wait_for_text(name))
                time.sleep(.5)
            categories = [('Music', 'Sky.wav'), ('Films', 'Lake.mp4'), ('Books', 'Fern.pdf'), ('Photos', 'Leaf.png')]
            for section, filename in categories:
                action(section, wait_for_text(section))
                action('Browse in Library', wait_for_text('Browse in Library'))
                wait_for_text('Clear filter')
                rows = wait_for_text(filename)
                if any(n['text'] in {f for _, f in categories if f != filename} for n in rows):
                    raise ValueError('Mixed media types in ' + section)
                if section == 'Music':
                    action('Search', rows)
                    action('Name or #tag', wait_for_text('Search Music'))
                    call('shell', 'input', 'text', 'Lake')
                    action('Search', wait_for_text('Lake'))
                    empty = wait_for_text('No matches')
                    if any(n['text'] == 'Lake.mp4' for n in empty):
                        raise ValueError('Music search left its category')
                    action('Back', empty)
                    action(filename, wait_for_text(filename))

                    def media_controls(nodes):
                        return {n['text'].lower() for n in nodes} & {'play', 'pause', 'resume', 'start over'}

                    def require_closed_player(message):
                        nodes = wait_for_text(message)
                        if media_controls(nodes) or any(n['class'] == 'android.widget.SeekBar' for n in nodes):
                            raise ValueError('Music controls visible without original access')
                        action('Close', nodes)

                    def ready_player(*expected):
                        deadline = time.monotonic() + 35
                        while time.monotonic() < deadline:
                            nodes = [n.attrib for n in hierarchy().iter('node') if n.get('package') == PACKAGE]
                            controls = media_controls(nodes)
                            if 'pause' in controls:
                                raise ValueError('Opening or seeking started music without Play')
                            if controls == set(expected) and any(n['class'] == 'android.widget.SeekBar' and
                                    n['content-desc'] == 'Seek' and n['enabled'] == 'true' for n in nodes):
                                return nodes
                            time.sleep(.4)
                        raise ValueError('Music player did not show ' + ' and '.join(expected))

                    action('Open original', wait_for_text('Open original'))
                    require_closed_player('On Home, open Devices → Share originals → Allow originals.')
                    owner.step('allow-originals')
                    action('Open original', wait_for_text('Open original'))
                    # Tap the middle of the native seek bar without starting playback.
                    action('Seek', ready_player('play'))
                    action('Close', ready_player('resume', 'start over'))
                    action('Open original', wait_for_text('Open original'))
                    ready_player('resume', 'start over')
                    owner.step('stop-originals')
                    require_closed_player('Couldn’t confirm access. Open the file again to retry.')
                    action('Back', wait_for_text('Open original'))
                    wait_for_text('Clear filter')
                    rows = wait_for_text(filename)
                    print('FILE_PLAYBACK_UI [true,true,true,true]')
                if section != 'Photos':
                    action('Back', rows)
                    action('Back', wait_for_text('Browse in Library'))
            action('Leaf.png', wait_for_text('Leaf.png'))
            action('Preview', wait_for_text('Preview'))

            def photo_visible(nodes):
                return any(n['class'] == 'android.widget.ImageView' and n['content-desc'] == 'Leaf.png' for n in nodes)

            def check_photo():
                until = time.monotonic() + 25
                while not photo_visible(wait_for_text('Leaf.png')):
                    if time.monotonic() >= until:
                        raise ValueError('Missing the authorized photo')
                    time.sleep(.3)
            check_photo()
            action('Close', wait_for_text('Leaf.png'))
            action('Details', wait_for_text('Details'))
            meta = wait_for_text('Open in Files')
            if photo_visible(meta):
                raise ValueError('Photo was carried into Details')
            owner.step('at-meta')
            action('Preview', wait_for_text('Preview'))
            check_photo()
            owner.step('stop-previews')
            cleared = wait_for_text(denied)
            if photo_visible(cleared):
                raise ValueError('Photo remained after revoking access')
            action('Close', cleared)
            action('Files', wait_for_text('Files'))
            action('Back', wait_for_text('Preview'))
            wait_for_text('Clear filter')
            action('Back', wait_for_text('Leaf.png'))
            action('Forward', wait_for_text('Browse in Library'))
            action('Clear filter', wait_for_text('Clear filter'))
            wait_for_text('Dewdrop')
            print('FILE_PREVIEW_UI [true,true,true,true]')
            return
        if REPEATED_HOUR:
            call('shell', 'settings', 'put', 'global', 'auto_time_zone', '0')
            call('shell', 'cmd', 'alarm', 'set-timezone', 'America/Los_Angeles')
            owner.step('hour-start')
            for title in ('Early fern', 'Late fern'):
                if title == 'Late fern':
                    call('shell', 'am', 'force-stop', PACKAGE)
                    call('shell', 'am', 'start', '-W', '-n', PACKAGE + '/garden.crux.home.GardenTrial',
                         '--el', 'trialNow', '1730622600000')
                    wait_for_text('Dewdrop')
                action('Home options')
                action('Calendar')
                action('Month', wait_for_text('Month'))
                action('Today', wait_for_text('Today'))
                action('New')
                nodes = wait_for_text('New schedule')
                clock, = [n for n in nodes if re.fullmatch(r'0?1:30(?:\s*AM)?', n['text'], re.I)]
                # Accept the displayed wall time through the real system picker.
                action(clock['text'], nodes)
                action('OK')
                action('Title')
                call('shell', 'input', 'text', title.replace(' ', '%s'))
                action('Save', wait_for_text(title))
                wait_for_text('Today')
            return
        if REPLAY_ONLY or ACCESS_ONLY:
            replay_note()
            if ACCESS_ONLY:
                file_access(owner)
            else:
                owner.step('replay-check')
            return
        if LIGHTING_ONLY:
            owner.step('lighting-calendar')
            # Keep automatic zone detection on the freshly booted AVD from
            # overriding the shift from early night to the Daylight plateau.
            call('shell', 'settings', 'put', 'global', 'auto_time_zone', '0')

            def zone(hour):
                utc = int(call('shell', 'date', '-u', '+%H'))
                offset = (hour - utc + 12) % 24 - 12
                target = f'Etc/GMT{-offset:+d}' if offset else 'Etc/UTC'
                call('shell', 'cmd', 'alarm', 'set-timezone', target)
                time.sleep(1)
                if int(call('shell', 'date', '+%H')) not in (hour, hour + 1):
                    raise ValueError('AVD time zone did not change')

            zone(1)
            check_colors('night')
            action('Home options')
            action('Lighting')
            action('Local time')
            screen('lighting-local', 'Library', 'Dewdrop')
            action('Search')
            action('Name, note or #tag')
            call('shell', 'input', 'text', 'Dew')
            wait_for_text('Dew')
            zone(10)
            dialog = screen('dialog-day', 'Search files', 'Dew')
            check_colors('day', keys=('panel', 'ink', 'rest'))
            # The keyboard can resize the dialog after the first hierarchy dump.
            # Re-read the actual editor for each frame, keeping its exact bounds.
            def editor_bounds():
                editor, = (n for n in wait_for_text('Dew') if n['class'] == 'android.widget.EditText'
                           and n['text'] == 'Dew')
                if editor['focused'] != 'true':
                    raise ValueError('Search lost focus while changing light')
                return editor['bounds']

            check_colors('day', keys=('field',), bounds=editor_bounds)
            editor, = (n for n in dialog if n['class'] == 'android.widget.EditText' and n['text'] == 'Dew')
            action('Cancel')
            screen('files-day', 'Library', 'Dewdrop')
            check_colors('day')
            zone(1)
            action('Home options')
            wait_for_text('Lighting')
            zone(10)
            menu = screen('menu-day', 'Lighting', 'Calendar')
            lighting = next(n for n in menu if n['text'] == 'Lighting')
            check_colors('day', keys=('rest', 'ink'), bounds=lighting['bounds'])
            call('shell', 'input', 'keyevent', 'BACK')
            wait_for_text('Library')
            checked = set()
            calendars = set()
            smart_panels = set()
            conditions = ('Clear', 'Rain', 'Storm', 'Snow')
            weather = 'Clear'
            for key in ('night', 'dawn', 'twilight', 'evening', 'midnight', 'day'):
                action('Lighting', home_menu('Calendar'))
                action(palettes[key]['name'])
                for choice in conditions:
                    if weather != choice:
                        action('Weather · ' + weather, home_menu('Weather · ' + weather))
                        action(choice)
                        weather = choice
                    suffix = '' if choice == 'Clear' else '-' + choice.lower()
                    # check_colors captures the actual display immediately below.
                    # Retain a second PNG only for explicitly requested diagnostics.
                    observe = screen if os.environ.get('GARDEN_ANDROID_OUTPUT') else wait_for_screen
                    observe('lighting-' + key + suffix, 'Library', 'Dewdrop', timeout=35)
                    check_colors(key, choice)
                    checked.add((key, choice))
                    menu = home_menu('Calendar')
                    action('Calendar', menu)
                    agenda = wait_for_screen('empty-calendar', 'Calendar', 'No upcoming items.',
                                             timeout=35)
                    calendar_colors(agenda, key, choice, empty=True)
                    calendars.add((key, choice))
                    action('Close', agenda)
                    menu = home_menu('Smart Home')
                    action('Smart Home', menu)
                    panel = wait_for_screen('study-panel', 'Smart Home', 'Study', timeout=35)
                    smart_colors(panel, key, choice)
                    smart_panels.add((key, choice))
                    action('Close', panel)
                # Keep the current weather while changing presets, exercising
                # both pickers independently without resetting after every row.
                conditions = conditions[::-1]
            print('LIGHTING_UI ' + json.dumps([len(checked), editor['focused'] == 'true',
                                             lighting['enabled'] == 'true']))
            print('PAIRED_CALENDAR_COLORS ' + json.dumps([len(calendars)]))
            print('PAIRED_SMART_COLORS ' + json.dumps([len(smart_panels)]))
            return
        if CALENDAR_ONLY:
            owner.step('calendar-view')
            print('CALENDAR_UI ' + json.dumps(calendar_view()))
            owner.step('skipped-start')
            action('Refresh')
            action('History')
            action('Show skipped (2)')
            filtered = wait_for_text('Show all activity')
            labels = [n['text'] for n in filtered]
            if ('Return maps' not in labels or 'Weekend walk' not in labels or
                    'Collect lanterns' in labels or not any(s.startswith('Next · Forest walk ·') for s in labels)):
                raise ValueError('Skipped history did not show the renamed series and one-off')
            skipped = sum(label.endswith(' · Skipped') for label in labels)
            links = labels.count('View in Month')
            action('View in Month')
            grid = wait_for_text('Today')
            count, = [int(match[1]) for n in grid if n['selected'] == 'true'
                      and (match := re.fullmatch(r'.+, (\d+) items?', n['content-desc']))]
            call('shell', 'input', 'swipe', '520', '1830', '520', '850', '300')
            visible = wait_for_text('Skip if more than a minute late')
            titles = [n['text'] for n in visible]
            if 'Forest walk' not in titles or 'Event · Weekly' not in titles or 'Weekend walk' in titles:
                raise ValueError('History opened the wrong event in Month')
            print('CALENDAR_SKIPPED ' + json.dumps([skipped, links, count]))
            action('Close')
            wait_for_text('Library')
            owner.step('due-start')
            calendar_badge('Files', False)
            action('Home options')
            action('Calendar')
            initial = wait_for_text('Show due (2)')
            if not {'Due fern', 'Due moss', 'Later seed'} <= {n['text'] for n in initial}:
                raise ValueError('Upcoming did not show both due and pending items')
            action('Show due (2)')
            titles = [n['text'] for n in wait_for_text('Show all')]
            if not {'Task · Due', 'Reminder · Due'} <= set(titles):
                raise ValueError('Due did not show the task and reminder')
            action('Show all')
            restored = [n['text'] for n in wait_for_text('Later seed')]
            if 'Show due (2)' not in restored:
                raise ValueError('Upcoming lost the due count')
            print('CALENDAR_DUE ' + json.dumps([sum(t in titles for t in ('Due fern', 'Due moss')),
                                               titles.count('Later seed'), restored.count('Later seed')]))
            choice = 'Show due count in Files'
            initial_choice, = [n for n in initial if n['text'] == choice]
            if initial_choice['checked'] != 'false':
                raise ValueError('Count enabled without opting in')
            action(choice)
            action('Close')
            files_count = calendar_badge('Files', True)
            action('Details')
            atlas_count = calendar_badge('Details', True)
            owner.step('count-revoke')
            hidden_count = calendar_badge('Details', False)
            owner.step('count-restore')
            action('Files')
            calendar_badge('Files', False)
            action('Home options')
            action('Calendar')
            restored_choice, = [n for n in wait_for_text(choice) if n['text'] == choice]
            switched_off = restored_choice['checked'] == 'false' and restored_choice['enabled'] == 'true'
            print('CALENDAR_COUNT ' + json.dumps([files_count, atlas_count, hidden_count, switched_off]))
            action('Close')
            wait_for_text('Library')
            owner.step('due-end')
            owner.step('series-start')
            action('Home options')
            action('Calendar')
            wait_for_text('Task · Due')
            action('Show due (1)')
            action('Water seedlings')
            action('Snooze 10 min')
            empty = [n['text'] for n in wait_for_text('Nothing due right now.')]
            if 'Show all' not in empty or 'Water seedlings' in empty or any(t.startswith('Show due (') for t in empty):
                raise ValueError('Snooze left a stale due item or no way back')
            action('Show all')
            snoozed = wait_for_text('Task · Snoozed')
            prefix = 'Originally scheduled for '
            scheduled, = [n['text'].removeprefix(prefix) for n in snoozed if n['text'].startswith(prefix)]
            if not scheduled or not any(n['text'] == 'Daily' for n in snoozed):
                raise ValueError('Snooze hid the occurrence or recurrence')
            owner.step('series-snoozed')
            action('Water seedlings')
            action('Edit schedule')
            wait_for_text('Changing the time replaces this snooze.')
            action('Water seedlings')
            call('shell', 'input', 'keyevent', 'MOVE_END')
            call('shell', 'input', 'text', '%stoday')
            action('Save')
            wait_for_screen('series-edited', 'Water seedlings today', 'Task · Snoozed', timeout=35)
            owner.step('series-edited')
            action('Water seedlings today')
            task = wait_for_screen('series-actions', 'Water seedlings today', 'Complete')
            action('Complete', task)
            next_task = wait_for_text('Task · Daily')
            if any(n['text'].startswith(prefix) for n in next_task):
                raise ValueError('Snooze carried into the next occurrence')
            action('History')
            wait_for_text('Task · Completed')
            wait_for_text('Scheduled for ' + scheduled)
            action('Upcoming')
            owner.step('retry-start')
            action('Refresh')
            wait_for_text('No upcoming items.')

            def submit(title):
                action('New')
                action('Title')
                call('shell', 'input', 'text', title)
                wait_for_text(title)
                action('Save')
                hidden = wait_for_text('Save unconfirmed. Refresh Calendar before trying again.')
                if any(n['text'] in ('Retry save', title) for n in hidden):
                    raise ValueError('Phone offered a retry before refreshing')

            submit('Pear')
            action('Refresh')
            wait_for_text('Retry save')
            owner.step('retry-review')
            action('Retry save')
            after = wait_for_text('Pear')
            if any(n['text'] == 'Retry save' for n in after):
                raise ValueError('Phone kept a confirmed draft')
            submit('Plum')
            owner.step('retry-revoke')
            action('Refresh')
            denied = wait_for_text('Allow Calendar for this phone in Devices on Home.')
            if any(n['text'] in ('Retry save', 'Pear', 'Show all', choice)
                   or n['text'].startswith('Show due (') for n in denied):
                raise ValueError('Phone retained Calendar after denial')
            return
        if REVIEW_ONLY:
            calendar = revoked_review(owner, True)
            lamp = revoked_review(owner, False)
            files = any(n['text'] == 'Dewdrop' for n in wait_for_text('Library'))
            owner.step('review-return')
            print('REVIEW_UI ' + json.dumps([calendar[0], lamp[0], calendar[1], lamp[1], files]))
            return
        check_colors('night')
        # Keep the manual tour intact. The household gate needs Daylight on
        # Calendar and Smart Home, without running every weather combination.
        lights = ('day',) if HOUSEHOLD_ONLY else ('dawn', 'twilight', 'evening', 'midnight', 'local', 'day')
        for key in lights:
            action('Home options')
            action('Lighting')
            action('Local time' if key == 'local' else palettes[key]['name'])
            time.sleep(.8)
            screen('lighting-' + key, 'Library', 'Dewdrop')
            if key != 'local':
                check_colors(key)
        prior_weather = 'Clear'
        weather_choices = () if HOUSEHOLD_ONLY else ('Rain', 'Storm', 'Snow', 'Clear')
        for choice in weather_choices:
            action('Home options')
            action('Weather · ' + prior_weather)
            action(choice)
            time.sleep(1.2)
            screen('weather-' + choice, 'Library', 'Dewdrop')
            check_colors('day', choice)
            if choice == 'Snow':
                call('shell','am','force-stop',PACKAGE)
                call('shell','am','start','-W','-n',PACKAGE+'/garden.crux.home.GardenTrial')
                wait_for_text('Dewdrop')
                check_colors('day', choice)
            prior_weather = choice
        action('Calendar', home_menu('Calendar'))
        permission = 'Allow Calendar for this phone in Devices on Home.'
        screen('calendar-private','Calendar',permission)
        owner.step('calendar')
        action('Refresh')
        screen('calendar-due','Water herbs','Task · Due')
        check_colors('day', keys=('panel', 'action', 'ink', 'quiet', 'rest'))
        action('Month')
        month = screen('calendar-month', 'Today', 'Water herbs')
        def marked(nodes):
            return [n for n in nodes if n['content-desc'].endswith(', 1 item')]
        action('Next month')
        empty = 'No items on this day in the current agenda.'
        following = screen('calendar-next', 'Today', empty)
        if any(n['text'] == 'Water herbs' for n in following):
            raise ValueError('A task appeared in the wrong month')
        action('Today')
        today = screen('calendar-today', 'Today', 'Water herbs')
        counts = [len(marked(nodes)) for nodes in (month, following, today)]
        if counts != [1, 0, 1] or marked(today)[0]['selected'] != 'true':
            raise ValueError('Expected one marked date selected after returning to Today')
        action(marked(today)[0]['content-desc'])
        print('HOUSEHOLD_MONTH ' + json.dumps(counts))
        action('Water herbs')
        action('Complete')
        if marked(screen('calendar-completed', 'Today', empty)):
            raise ValueError('Completed task still marked in the month')
        action('History')
        screen('calendar-history','Water herbs','Task · Completed')
        action('New')
        action('Title')
        call('shell','input','text','Chimes')
        action('Save')
        screen('calendar-added','Chimes','Reminder · Once')
        action('Chimes')
        action('Edit schedule')
        action('Choose repeat')
        action('Weekly')
        action('Chimes')
        call('shell','input','keyevent','MOVE_END')
        call('shell','input','text','Evening')
        action('Save')
        screen('calendar-edited','ChimesEvening','Reminder · Weekly')
        action('Refresh')
        screen('calendar-edited-refresh','ChimesEvening','Reminder · Weekly')
        action('ChimesEvening')
        action('Cancel series')
        action('Cancel series')
        action('History')
        screen('calendar-cancelled','ChimesEvening','Reminder · Cancelled')
        action('Ask Gyro')
        action('Timer request')
        call('shell','input','text','Gyro,%sset%sa%sone-hour%stimer')
        action('Review')
        wait_for_text('Start timer for 1 hour?')
        screen('calendar-review','Start timer for 1 hour?',
               'Visual alert while Calendar is open. No sound or background alarm.')
        owner.step('timer-preview')
        action('Start timer')
        running = screen('calendar-hour','1-hour timer','Timer · Running')
        if not any(re.fullmatch(r'\d+:\d\d:\d\d left', n['text']) for n in running):
            raise ValueError('Timer countdown missing')
        action('1-hour timer')
        menu = wait_for_text('Stop timer')
        if any(n['text'] == 'Edit schedule' for n in menu):
            raise ValueError('Running timer invited an edit')
        action('Stop timer')
        action('Stop timer')
        action('History')
        screen('calendar-stopped','1-hour timer','Reminder · Cancelled')
        action('Timer')
        action('5 seconds')
        action('Start timer')
        wait_for_text('Timer · Due')
        screen('calendar-due-timer','5-second timer','Timer · Due')
        action('5-second timer')
        action('Dismiss')
        action('History')
        screen('calendar-dismissed','5-second timer','Reminder · Dismissed')
        owner.step('unshare')
        action('Refresh')
        denied = screen('calendar-revoked','Calendar',permission)
        if any(n['text'] in ('Water herbs','Chimes','ChimesEvening','1-hour timer','5-second timer') for n in denied):
            raise ValueError('Calendar details survived revocation')
        action('Close')
        screen('calendar-return','Library','Dewdrop')
        action('Smart Home', home_menu('Smart Home'))
        permission = 'Share devices with this phone in Devices on Home.'
        screen('appliances-private','Smart Home',permission)
        owner.step('appliances')
        action('Refresh')
        shared = screen('appliances','Hall','Target 68°F')
        check_colors('day', keys=('panel', 'field', 'ink', 'quiet', 'rest'))
        if not {'Turn on Study','Turn on Den'} <= {n['content-desc'] for n in shared}:
            raise ValueError('Missing shared light or initial state')
        if any('Private' in str(n) or 'light.private' in str(n) for n in shared):
            raise ValueError('Unshared appliance visible')
        action('Ask Gyro')
        action('Light or temperature request')
        call('shell','input','text','Gyro,%sturn%son%sthe%sStudy%slight')
        action('Review')
        wait_for_text('Turn on Study?')
        screen('appliances-light-review','Review light','Turn on Study?')
        owner.step('light-preview')
        action('Turn on')
        changed = screen('appliances-light','On','Change verified.')
        if not {'Turn off Study','Turn on Den'} <= {n['content-desc'] for n in changed}:
            raise ValueError('Study alone should be on after confirmation')
        action('Change target for Hall')
        action('Cancel')
        screen('appliances-cancel','Target 68°F','On')
        action('Ask Gyro')
        action('Light or temperature request')
        call('shell','input','text','Gyro,%sset%sthe%stemperature%sto%s70%sdegrees')
        action('Review')
        wait_for_text('Set Hall to 70°F?')
        screen('appliances-review','Review temperature','Set Hall to 70°F?')
        owner.step('preview')
        action('Set')
        screen('appliances-target','Target 70°F','Change verified.')
        action('Include Study in Evening')
        action('Include Den in Evening')
        action('Run Evening (2)')
        wait_for_text('1 verified. 1 unconfirmed.')
        partial = screen('appliances-partial','1 verified. 1 unconfirmed.','Retry failed lights')
        if not {'Turn off Study','Turn on Den'} <= {n['content-desc'] for n in partial}:
            raise ValueError('Unexpected lamp state after partial Evening')
        action('Retry failed lights')
        wait_for_text('1 verified. 0 unconfirmed.')
        retried = screen('appliances-retried','1 verified. 0 unconfirmed.','Den')
        if not {'Turn off Study','Turn off Den'} <= {n['content-desc'] for n in retried}:
            raise ValueError('Retry did not restore both lamps')

        def verify_removed(step):
            owner.step(step)
            action('Refresh')
            denied = screen('appliances-' + step,'Smart Home',permission)
            if any(name in str(n) for n in denied for name in ('Hall','Study','Den','°F')):
                raise ValueError('Shared appliance details survived ' + step)

        verify_removed('expire')
        owner.step('regrant')
        action('Refresh')
        screen('appliances-regranted','Hall','Target 70°F')
        verify_removed('unplug')
        action('Close')
        screen('appliances-return','Library','Dewdrop')
        if HOUSEHOLD_ONLY:
            # Prove Files still works after withdrawing both household grants.
            # The owner also checks the edited bytes after relaunch.
            replay_note()
            return
        action('Observatory')
        action('Graph')
        action('Next group')
        action('Trail 7')
        action('Details')
        details = screen('atlas-detail','Trail 7','Created')
        if not any(n['content-desc']=='Browse Library in Atlas' for n in details):
            raise ValueError('Details is missing a folder in the authorized trail')
        action('Browse Observatory in Atlas')
        screen('atlas-parent-graph','Observatory','Trail 1')
        action('Details')
        screen('atlas-parent-detail','Contents','98')
        action('Back')
        screen('connection','Trail 7','Observatory')
        action('Open in Files')
        action('#mist')
        action('Graph')
        action('Jump to group')
        action('Last group')
        screen('last-tag','#mist','Wind 98')
        action('Previous group')
        screen('previous-tag','#mist','Wind 96')
        action('Next group')
        screen('next-tag','#mist','Wind 98')
        action('Back')
        action('Forward')
        returned = screen('forward-tag','#mist','Wind 98')
        if any(n['content-desc']=='Forward' for n in returned):
            raise ValueError('Forward still available after last visit')
        # The final two matches are on the second page. Their ancestors
        # are part of this page, even though they aren't matches.
        action('Files')
        screen('search-folders','Wind 98','Library › Observatory')
        action('Folders for Wind 98')
        action('Observatory')
        opened = screen('search-parent','Observatory','Trail 1')
        if any(n['content-desc']=='Folders for Wind 98' for n in opened):
            raise ValueError('Search remained open after following the folder')
        action('Back')
        screen('search-resumed','Wind 98','Library › Observatory')
        action('Graph')
        screen('search-graph','#mist','Wind 98')
        action('Back')
        action('Back')
        screen('from-search','Trail 7','Open in Files')
        call('shell','input','keyevent','BACK')
        returned = screen('group-return','Graph','Trail 7')
        if not any(n['content-desc']=='Previous group' for n in returned):
            raise ValueError('Graph lost previous group control')
        action('Back')
        root = screen('library-return','Library','Dewdrop')
        if not any(n['content-desc']=='Forward' for n in root):
            raise ValueError('No Forward history after Back')
        replay_note()
        action('Graph')
        screen('graph','Dewdrop','Details')
        action('Details')
        screen('meta','Dewdrop','Note')
        action('Open in Files')
        action('File options')
        action('Move')
        action('Observatory')
        action('Move here')
        action('Details')
        screen('moved','Dewdrop','Observatory')
        action('Open in Files')
        action('File options')
        action('Move')
        action('Move here')
        action('File options')
        action('Move to Trash')
        action('Confirm trash')
        action('Home options')
        action('Trash')
        screen('trash','Trash','Dewdrop')
        action('Restore')
        screen('restored','Dewdrop','forestGolden')
        action('Tags')
        action('Tags, separated by commas')
        call('shell','input','text','Dawn')
        action('Save')
        action('#dawn')
        screen('tagged','#dawn','Dewdrop')
        action('Graph')
        def pearl(nodes):
            match = next(n for n in nodes if n['content-desc']=='Dewdrop' and n['clickable']=='true')
            return list(map(int, re.findall(r'\d+',match['bounds'])))
        initial = pearl(screen('tag-graph','#dawn','Dewdrop'))
        action('2D')
        action('Zoom in')
        flat = screen('zoom','#dawn','Dewdrop')
        if not any(n['content-desc']=='2D' and n['selected']=='true' for n in flat):
            raise ValueError('Wrong graph mode')
        if pearl(flat)[1] >= initial[1] - 10:
            raise ValueError('Zoom did not move the linked pearl')
        action('Reset graph')
        action('3D')
        if pearl(screen('reset','#dawn','Dewdrop')) != initial:
            raise ValueError('Reset did not frame the tag')
        action('Dewdrop')
        action('Details')
        screen('tag-member','Dewdrop','Library')
        action('Open in Files')
        screen('from-tag','Dewdrop','forestGolden')
        action('Back')
        screen('meta-return','Dewdrop','Open in Files')
        call('shell','input','keyevent','BACK')
        screen('tag-return','#dawn','Dewdrop')
        action('Home options')
        action('Lighting')
        action('Dawn')
        action('Files')
        screen('dawn','#dawn','Dewdrop')
        owner.step('pause')
        action('Forward')
        screen('offline','Home unavailable','Retry connection')
        owner.step('resume')
        action('Retry connection')
        screen('retry','#dawn','Dewdrop')
        action('Forward')
        screen('forward-retry','Library','Open in Files')
        file_access(owner)


def trial(work, out):
    if SERIAL in devices():
        raise RuntimeError(f'{SERIAL} already in use')
    name = f'GardenTrial{os.getpid()}'
    avd = work / f'{name}.avd'
    avd.mkdir()
    (work / f'{name}.ini').write_text(f'avd.ini.encoding=UTF-8\npath={avd}\ntarget=android-35\n')
    (avd / 'config.ini').write_text(f"""AvdId={name}
avd.ini.displayname={name}
abi.type=arm64-v8a
hw.cpu.arch=arm64
hw.cpu.ncore=2
hw.device.name=pixel_8
hw.lcd.width=1080
hw.lcd.height=2400
hw.lcd.density=420
hw.ramSize=2048
image.sysdir.1=system-images/android-35/google_apis_playstore/arm64-v8a/
tag.id=google_apis_playstore
tag.ids=google_apis_playstore
""")
    with (out / 'emulator.log').open('w') as log:
        emulator = subprocess.Popen(
            [SDK / 'emulator/emulator', '-avd', name, '-port', PORT, '-no-window', '-no-audio',
             '-no-snapshot', '-no-boot-anim', '-gpu', GPU, '-camera-back', 'none',
            '-camera-front', 'none', *(['-timezone', 'Etc/UTC'] if CALENDAR_ONLY else [])],
            env=dict(os.environ, ANDROID_AVD_HOME=str(work)),
            stdout=log, stderr=subprocess.STDOUT)
        try:
            # A fresh Play Store image can take over two minutes to finish
            # booting while the other platform trials are compiling. This only
            # extends startup. Keep the device identity and UI checks intact.
            for _ in range(240):
                if emulator.poll() is not None:
                    raise RuntimeError((out / 'emulator.log').read_text()[-850:])
                if SERIAL + '\tdevice' in devices():
                    if call('emu', 'avd', 'name').splitlines()[0] != name:
                        raise RuntimeError('Unexpected emulator identity')
                    try:
                        ready = (call('shell', 'getprop', 'sys.boot_completed') == '1' and
                                 'package:' in call('shell','pm','path','android'))
                    except subprocess.CalledProcessError:
                        ready = False  # ADB can briefly go offline during first boot.
                    if ready:
                        time.sleep(3)
                        if SERIAL + '\tdevice' not in devices():
                            continue
                        if call('emu','avd','name').splitlines()[0] != name:
                            raise RuntimeError('Unexpected emulator identity')
                        check(out)
                        return
                time.sleep(1)
            raise TimeoutError('Emulator boot timed out')
        finally:
            if emulator.poll() is None:
                emulator.terminate()
                try:
                    emulator.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    emulator.kill()
                    emulator.wait()


def clock_fixture(work):
    # Only the disposable copy reads the trial clock. Keep the AVD, TLS,
    # creation receipts, poll timers and owner on their real clocks.
    apps = work / 'apps'
    shutil.copytree(ROOT / 'apps/home-android', apps / 'home-android')
    # The visit renderer is bundled from the same sources as the regular APK.
    for source in ('apps/home-web', 'packages', 'node_modules'):
        (work / source).symlink_to(ROOT / source, target_is_directory=True)
    for name in ('home-desktop/garden-view/sample.json', 'home-scene/plasma.frag',
                 'home-scene/forest.mjs', 'home-scene/lighting.json', 'home-scene/solar.json', 'home-scene/plasma-icons.json'):
        (apps / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / 'apps' / name, apps / name)
    panel = apps / 'home-android/trial/CalendarPanel.kt'
    source = panel.read_text()
    for original, updated in [
        ('private var selectedDay =', '''private val trialNow = host.intent.getLongExtra("trialNow", 1730619000000L)
    private var selectedDay ='''),
        ('LocalDate.now()', 'Instant.ofEpochMilli(trialNow).atZone(ZoneId.systemDefault()).toLocalDate()'),
        ('val now = System.currentTimeMillis()', 'val now = trialNow'),
        ('fromMonth, System.currentTimeMillis()', 'fromMonth, trialNow'),
    ]:
        if original not in source:
            raise RuntimeError('Missing Calendar clock input')
        source = source.replace(original, updated)
    panel.write_text(source)
    return work


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='garden-trial-') as scratch:
        work = Path(scratch)
        output = Path(os.environ.get('GARDEN_ANDROID_OUTPUT', work / 'output')).resolve()
        output.mkdir()
        project = clock_fixture(work) if REPEATED_HOUR else ROOT
        subprocess.run([project / 'apps/home-android/trial/build', output / 'build'], cwd=project, check=True)
        trial(work, output)
