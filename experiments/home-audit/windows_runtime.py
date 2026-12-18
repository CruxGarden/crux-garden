"""Stage the x64 release CRT used by Home and check the installed binary inventory."""
import argparse
import csv
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess


def imports(path):
    output = subprocess.check_output(["dumpbin", "/nologo", "/dependents", path])
    names = {line.strip().decode("ascii").lower() for line in output.splitlines()
             if re.fullmatch(rb"[a-zA-Z0-9_.-]+\.dll", line.strip(), re.IGNORECASE)}
    if not names:
        raise ValueError(f"No imports found in {path}")
    return names


def select_runtime(binaries, redist):
    available = {p.name.lower(): p for p in redist.glob("*.dll")}
    pending = list(binaries)
    selected = set()
    while pending:
        for name in imports(pending.pop()):
            if name in available:
                source = available[name]
                if source not in selected:
                    selected.add(source)
                    pending.append(source)
            elif re.match(r"(?:concrt|msvcp|vccorlib|vcruntime)\d", name):
                raise ValueError(f"Missing release runtime {name}")
    if not selected:
        raise ValueError("Expected app-local MSVC dependencies")
    return sorted(selected)


def validate_inventory(rows, runtime):
    # All other DLLs must have a single SDK match. Setup creates the uninstaller.
    expected = {
        "bin/crux-home.exe", "plasma/crux/plasma/plasmanative.dll", "unins000.exe",
        "files/node.exe", "files/node_modules/better-sqlite3/prebuilds/win32-x64.node",
    } | runtime
    unknown = set()
    for path, status, *_ in rows:
        path = path.lower()
        name = PurePosixPath(path)
        if ("qmltooling" in name.parts or name.name.startswith(("qmldbg_", "d3dcompiler_"))
                or name.name in ("dxcompiler.dll", "dxil.dll", "opengl32sw.dll")):
            raise ValueError(f"Unexpected Windows dependency {path}")
        if status != "name match":
            if status != "unmatched":
                raise ValueError(f"Ambiguous SDK component {path}")
            unknown.add(path)
    if not runtime or expected != unknown:
        raise ValueError(f"Windows inventory differs from expected components: {sorted(expected ^ unknown)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    stage = commands.add_parser("deploy")
    stage.add_argument("tree", type=Path)
    stage.add_argument("redist", type=Path)
    check = commands.add_parser("check")
    check.add_argument("inventory", type=Path)
    check.add_argument("runtime", type=Path)
    args = parser.parse_args()
    if args.command == "deploy":
        binaries = [p for p in args.tree.rglob("*") if p.suffix.lower() in (".exe", ".dll", ".node")]
        for source in select_runtime(binaries, args.redist):
            print(f"Deploying {source.name}")
            shutil.copyfile(source, args.tree / "bin" / source.name)
    else:
        with args.runtime.open(encoding="utf-8-sig", newline="") as stream:
            runtime = {row["installed"].lower() for row in csv.DictReader(stream)}
        with args.inventory.open(encoding="utf-8-sig", newline="") as stream:
            rows = csv.reader(stream)
            next(rows)
            validate_inventory(rows, runtime)


if __name__ == "__main__":
    main()
