"""Test the owner shortcut in a private terminal. No accounts, passwords or sudo."""
import select
import os
from pathlib import Path
import pty
import subprocess
import tempfile
import unittest


class TVSetup(unittest.TestCase):
    def invoke(self, command, *, wheel=True, login=True, correct=True, interactive=True, root=False):
        with tempfile.TemporaryDirectory() as scratch:
            directory = Path(scratch)
            script = directory / 'profile.sh'
            sudo = directory / 'fake-sudo'
            sudo.write_text('#!/bin/sh\nprintf "REVIEW %s\\n" "$*"\nexit 42\n')
            sudo.chmod(0o700)
            master, slave = pty.openpty()
            try:
                tty = os.ttyname(slave) if correct else '/dev/null'
                groups = 'owner wheel' if wheel else 'owner wheels'
                source = Path(__file__).with_name('tv-setup.sh').read_text()
                self.assertEqual(source.count('/usr/bin/sudo'), 1)
                source = (source.replace('/usr/bin/sudo', '"$FIXTURE/fake-sudo"')
                          .replace('/usr/bin/id -nG', 'echo ' + groups)
                          .replace('${EUID:-0}', '0' if root else '1001')
                          .replace('/dev/tty2', tty))
                self.assertNotIn('/usr/bin/sudo', source)
                script.write_text(source)
                args = ['bash', '--noprofile', '--norc']
                if login:
                    args.append('--login')
                if interactive:
                    args.append('-i')
                args += ['-c', '. "$FIXTURE/profile.sh"; ' + command]
                result = subprocess.run(args, stdin=slave, stdout=slave, stderr=slave,
                                        timeout=5, cwd=directory,
                                        env={'PATH': '/usr/bin:/bin', 'HOME': scratch,
                                             'FIXTURE': scratch, 'TERM': 'dumb'})
                # macOS drops queued output when the last slave closes.
                output = b''
                while select.select([master], [], [], 0)[0]:
                    chunk = os.read(master, 4096)
                    if not chunk:
                        break
                    output += chunk
                return result.returncode, output.decode(errors='replace')
            finally:
                os.close(slave)
                os.close(master)

    def test_login_only_offers_shortcut(self):
        code, text = self.invoke('type -t tvsetup')
        self.assertEqual(code, 0, text)
        self.assertIn('Type tvsetup', text)
        self.assertNotIn('REVIEW', text)
        for option in ('wheel', 'login', 'correct', 'interactive', 'root'):
            with self.subTest(option=option):
                code, text = self.invoke('type -t tvsetup', **{option: option == 'root'})
                self.assertNotEqual(code, 0, text)
                self.assertNotIn('Type tvsetup', text)

    def test_no_arguments_subshell_or_redirection(self):
        for command in ('tvsetup steam', '( tvsetup )', 'tvsetup </dev/null',
                        'tvsetup >/dev/null', 'tvsetup 2>/dev/null'):
            with self.subTest(command=command):
                code, text = self.invoke(command)
                self.assertEqual(code, 1, text)
                self.assertNotIn('REVIEW', text)

    def test_owner_enters_only_the_fixed_menu_and_no_shell_remains(self):
        code, text = self.invoke('tvsetup; echo RESUMED')
        self.assertEqual(code, 42, text)
        self.assertIn('REVIEW -k -- /usr/bin/crux-approve-client', text)
        self.assertNotIn('RESUMED', text)


if __name__ == '__main__':
    unittest.main()
