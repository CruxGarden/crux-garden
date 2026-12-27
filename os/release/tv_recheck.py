"""Reuse a same-branch installer only for edits to the offline TV tests."""
import json
import os
import subprocess
import sys

TEST_FILES = {
    b"os/release/tv_wire.py", b"os/release/installed_pair.py", b"os/release/tv_recheck.py",
    b".github/workflows/os-boot.yml",
    b"NEXT-AGENT-HANDOFF.md", b"ROADMAP.md", b"os/release/inspect-tv-boot",
    b"os/release/test-installed-home", b"os/release/test_installed_home.py",
}


def git(*args):
    return subprocess.check_output(["git", *args])


def previous(artifacts, repo_id, branch):
    if not branch.startswith("codex/"):
        return None
    ancestors = set(git("rev-list", "--first-parent", "--max-count=10", "HEAD").decode().splitlines()[1:])
    for item in artifacts:
        run = item.get("workflow_run") or {}
        sha = run.get("head_sha")
        if (item.get("name") != "installer-x86_64" or item.get("expired") is not False
                or run.get("repository_id") != repo_id or run.get("head_repository_id") != repo_id
                or run.get("head_branch") != branch or sha not in ancestors
                or type(run.get("id")) is not int or run["id"] <= 0):
            continue
        names = git("diff", "--no-renames", "--name-only", "-z", sha, "HEAD", "--")
        if names and set(names.rstrip(b"\0").split(b"\0")) <= TEST_FILES:
            return run["id"]
    return None


if __name__ == "__main__":
    build = previous(json.load(sys.stdin)["artifacts"], int(os.environ["GITHUB_REPOSITORY_ID"]),
                     os.environ["GITHUB_REF_NAME"])
    if build:
        print(f"Rechecking installer from run {build}", file=sys.stderr)
        print(f"build={build}")
