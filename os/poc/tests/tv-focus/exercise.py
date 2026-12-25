"""Prove the real clients agree with each helper event in an isolated Cage."""
from contextlib import contextmanager
import subprocess
import sys


@contextmanager
def process(name, *command):
    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as child:
        def expect(event):
            received = child.stdout.readline().rstrip()
            if received != event:
                raise AssertionError(f'{name} expected {event}, received {received!r} (exit {child.poll()})')
            print(name, child.pid, received)

        def request(action):
            if name == 'helper':
                print('request', action)
                print(action, file=child.stdin, flush=True)
            else:
                print('?', end='', file=child.stdin, flush=True)
                expect(f'hidden {action}')

        try:
            yield expect, request
        finally:
            child.stdin.close()
            if child.wait(timeout=3):
                raise RuntimeError(f'{name} exited {child.returncode}')


client = sys.argv[2] if len(sys.argv) > 2 else './client'
with process('Home', './client', 'garden.crux.Home') as (home, probe_home):
    home('active')
    with process('helper', sys.argv[1]) as (event, request):
        event('ready')
        with process('game', client, 'org.example.Game') as (game, probe_game):
            event('away')
            home('inactive')
            game('active')
            probe_home(1)
            for turn in (1, 2):
                request('home')
                event('home')
                game('inactive')
                home('active')
                probe_game(turn)
                if turn == 1:
                    # The transient call cannot displace the running game.
                    # The next helper event must still be the resumed game.
                    with process('call', './client', 'garden.crux.TVCall') as (call, _):
                        home('inactive')
                        call('active')
                    home('active')
                request('resume')
                event('away')
                home('inactive')
                game('active')
                probe_home(turn + 1)
        event('lost')
        home('active')

        # If the client exits in the background, the saved resume target
        # must disappear without waiting for another Home activation.
        with process('game', client, 'org.example.Game') as (game, probe_game):
            event('away')
            home('inactive')
            game('active')
            probe_home(4)
            request('home')
            event('home')
            game('inactive')
            home('active')
            probe_game(1)
        event('lost')
print(f'PASS: {client} two returns and resumes preserved both clients. Foreground and background exits cleared Resume.')
