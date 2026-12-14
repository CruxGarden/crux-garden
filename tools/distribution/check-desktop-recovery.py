"""Disposable Fedora integration test. Run under Xvfb with preview 2 installed."""
import os
from pathlib import Path
import subprocess
import tempfile
from unittest.mock import patch

import desktop

if not (Path("/run/.containerenv").exists() or Path("/.dockerenv").exists()) or os.getuid() == 0:
    raise SystemExit("Run as an ordinary user inside a disposable Fedora container.")

real_run = subprocess.run


def smoke(args, **kwargs):
    if len(args) == 1 and Path(args[0]).name in ("crux-home", "crux-installer"):
        flag = "--smoke-test" if Path(args[0]).name == "crux-home" else "--screenshot"
        return real_run([*args, flag], timeout=220)
    return real_run(args, **kwargs)


def exercise(product, base, update):
    root = Path.home() / ".local/share/crux-garden/updates" / product
    root.mkdir(parents=True, exist_ok=True)
    app = desktop.Launcher(product, root, base)
    # Exercise a real pair even after subsequent previews ship.
    with patch.object(desktop, "latest", return_value="fedora-preview-3"):
        app.check()
    assert app.state["pending"] == update
    marker = root.parent.parent / "user-content"
    marker.write_text("retained")
    with patch.object(desktop, "dialog", return_value=True), patch.object(subprocess, "run", smoke):
        app.state["enabled"] = True
        app.launch()
        assert app.state["active"] == update and "trial" not in app.state
        # All recovery operations below must work without contacting GitHub.
        with patch.object(desktop, "fetch", side_effect=AssertionError("offline")):
            app.restore()
            assert app.state["active"] == base and app.run(base)
            app.state["pending"] = update
            app.exe(update).write_bytes(b"damaged")
            app.launch()
            assert app.state["active"] == base and app.state["high"] == update
            assert marker.read_text() == "retained"
    print(product, "verified upgrade, offline recovery and damaged update fallback")


with tempfile.TemporaryDirectory() as scratch:
    os.chdir(scratch)
    exercise("home", 33, 35)
    exercise("installer", 21, 23)
