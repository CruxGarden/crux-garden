"""Rehearse direct-disk first boot with shell doubles and no system accounts."""
from pathlib import Path
import subprocess
import tempfile
import unittest


HERE = Path(__file__).resolve().parent

# No commands on PATH. Neither this test nor the script can invoke the real
# useradd, id or passwd. A simulated account and its state survive a restart.
DOUBLES = r'''
install() { [[ "$*" == "-d -m 700 ./state" ]]; }
id() {
    [[ -e uid ]] || return 1
    case "$*" in
        "owner"|"-u owner") echo "$(<uid)" ;;
        "-nG owner") echo "$groups" ;;
        *) return 1 ;;
    esac
}
useradd() {
    [[ "$*" == "-m -G wheel owner" && ! -e uid ]] || return 1
    echo create >> calls
    echo 1001 > uid
    echo L > status
}
passwd() {
    if [[ "$*" == "-S owner" ]]; then
        echo "owner $(<status) 2026-12-20 0 99999 7 -1"
        [[ "$result" != unreadable ]]
        return
    fi
    [[ "$*" == owner ]] || exit 80
    echo prompt >> calls
    case "$result" in
        interrupt) exit 81 ;;
        retry) result=ok; return 1 ;;
        incomplete) return 0 ;;
        committed) echo P > status; exit 82 ;;
        late) echo PS > status; result=ok; return 1 ;;
        *) echo P > status ;;
    esac
}
clear() { :; }
sleep() { :; }
sync() { echo "sync $*" >> calls; [[ "$result" != full || "$*" != "-f /etc" ]]; }
touch() { [[ "$1" == "./state/owner-created" ]] && : > "$1"; }
mv() {
    [[ "$*" == "-T ./state/owner-pending ./state/owner-created" ]] || return 1
    /bin/mv ./state/owner-pending ./state/owner-created
}
'''


class FirstBoot(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        (self.root / 'state').mkdir(mode=0o700)
        self.marker = self.root / 'state/owner-created'
        self.calls = self.root / 'calls'
        self.calls.touch()
        script = (HERE / 'update/owner').read_text()
        self.script = DOUBLES + script.replace('/var/lib/crux-os', './state')

    def boot(self, result='ok', groups='owner wheel'):
        return subprocess.run(['/bin/bash', '-c', self.script], cwd=self.root,
                              env={'PATH': str(self.root / 'empty'), 'result': result, 'groups': groups},
                              text=True, capture_output=True, timeout=4)

    def prompts(self):
        return self.calls.read_text().splitlines().count('prompt')

    def test_success_and_bad_confirmation(self):
        run = self.boot('retry')
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual(self.prompts(), 2)
        self.assertTrue(self.marker.exists())
        self.assertIn('sync -f /etc', self.calls.read_text())
        self.assertEqual(self.boot().returncode, 0)
        self.assertEqual(self.prompts(), 2)

    def test_interrupted_before_password_resumes_only_the_same_new_account(self):
        self.assertEqual(self.boot('interrupt').returncode, 81)
        self.assertFalse(self.marker.exists())
        (self.root / 'uid').write_text('1002')
        self.assertNotEqual(self.boot().returncode, 0)
        self.assertEqual(self.prompts(), 1)
        (self.root / 'uid').write_text('1001')
        self.assertEqual(self.boot().returncode, 0)
        self.assertTrue(self.marker.exists())
        self.assertEqual(self.prompts(), 2)
        self.assertEqual(self.calls.read_text().splitlines().count('create'), 1)

    def test_restart_after_password_change_never_prompts_again(self):
        self.assertEqual(self.boot('committed').returncode, 82)
        self.assertFalse(self.marker.exists())
        self.assertEqual(self.boot().returncode, 0)
        self.assertEqual(self.prompts(), 1)
        self.assertTrue(self.marker.exists())
        self.assertFalse((self.root / 'state/owner-pending').exists())

    def test_previously_configured_owner_without_marker_is_preserved(self):
        (self.root / 'uid').write_text('1001')
        (self.root / 'status').write_text('PS')
        self.assertEqual(self.boot().returncode, 0)
        self.assertTrue(self.marker.exists())
        self.assertEqual(self.prompts(), 0)
        self.assertNotIn('create', self.calls.read_text())

    def test_missing_or_replaced_pending_account_stops_setup(self):
        self.assertEqual(self.boot('interrupt').returncode, 81)
        (self.root / 'uid').unlink()
        self.assertNotEqual(self.boot().returncode, 0)
        (self.root / 'uid').write_text('1001')
        pending = self.root / 'state/owner-pending'
        pending.unlink()
        pending.symlink_to(self.root / 'uid')
        self.assertNotEqual(self.boot().returncode, 0)
        self.assertEqual(self.prompts(), 1)
        self.assertFalse(self.marker.exists())

    def test_write_failure_leaves_setup_retryable_without_changing_password(self):
        self.assertNotEqual(self.boot('full').returncode, 0)
        self.assertFalse(self.marker.exists())
        self.assertEqual(self.boot().returncode, 0)
        self.assertEqual(self.prompts(), 1)

    def test_recheck_password_status_after_a_late_error(self):
        self.assertEqual(self.boot('late').returncode, 0)
        self.assertTrue(self.marker.exists())
        self.assertEqual(self.prompts(), 1)

    def test_password_command_must_actually_have_set_a_password(self):
        self.assertNotEqual(self.boot('incomplete').returncode, 0)
        self.assertFalse(self.marker.exists())
        self.assertEqual(self.prompts(), 1)

    def test_unexpected_existing_accounts_are_never_taken_over(self):
        for uid, status, groups, result in [
            ('0', 'P', 'wheel', 'ok'), ('1001', 'P', 'owner wheels', 'ok'),
            ('1001', 'L', 'wheel', 'ok'), ('1001', 'NP', 'wheel', 'ok'),
            ('1001', 'unknown', 'wheel', 'ok'), ('1001', 'P', 'wheel', 'unreadable'),
        ]:
            with self.subTest(uid=uid, status=status, groups=groups, result=result):
                (self.root / 'uid').write_text(uid)
                (self.root / 'status').write_text(status)
                self.assertNotEqual(self.boot(result, groups).returncode, 0)
                self.assertFalse(self.marker.exists())
                self.assertEqual(self.prompts(), 0)

    def test_greetd_waits_for_successful_direct_disk_setup(self):
        unit = (HERE / 'update/crux-owner.service').read_text().splitlines()
        self.assertIn('ConditionKernelCommandLine=crux.owner', unit)
        self.assertIn('ConditionPathExists=!/var/lib/crux-os/owner-created', unit)
        self.assertIn('Before=greetd.service', unit)
        self.assertIn('RequiredBy=greetd.service', unit)


if __name__ == '__main__':
    unittest.main()
