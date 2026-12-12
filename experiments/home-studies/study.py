"""Reassemble a native study without writing to the original Gyro tree."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BASE = ROOT / "apps/gyro/native"
NATIVE = HERE / "native"
STUDIES = json.loads((NATIVE / "studies.json").read_text())
MARK = ROOT / "docs/projects/home/design/gyro-mark.png"


def sources(name):
    for filename, owner in STUDIES[name].items():
        path = NATIVE / owner / filename
        if not path.is_file():
            raise FileNotFoundError(f"{name} needs {path}")
        yield path


def prepare(name, *, output=None):
    work = HERE / ".work" / (output or name)
    (work / "evidence").mkdir(parents=True, exist_ok=True)
    for src in sources(name):
        shutil.copyfile(src, work / src.name)
    # The archived CMake projects originally consumed an earlier build's catalog.
    cmake = work / "CMakeLists.txt"
    cmake.write_text(cmake.read_text().replace(
        "$ENV{GYRO_SRC}/build/persona.json", "${CMAKE_CURRENT_SOURCE_DIR}/persona.json"
    ))
    subprocess.run(["node", "generate.mjs", work / "persona.json"], cwd=BASE, check=True)
    shutil.copyfile(MARK, work / "mark.png")
    if (work / "Home.qml").exists():
        # Qt detects image format from content. Allow a local cover override.
        if not (work / "cover.jpg").exists():
            shutil.copyfile(MARK, work / "cover.jpg")
        if os.environ.get("PLASMA_QML"):
            module = Path(os.environ["PLASMA_QML"]).resolve()
            if not (module / "Crux/Plasma/qmldir").is_file():
                raise ValueError("PLASMA_QML must contain Crux/Plasma/qmldir")
            link = work / "plasma"
            if link.is_symlink():
                link.unlink()
            link.symlink_to(module, target_is_directory=True)
    return work


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("name", nargs="?", choices=list(STUDIES))
    parser.add_argument("--prepare-only", action="store_true")
    args = parser.parse_args()
    if not args.name:
        for name in STUDIES:
            print(name, len(list(sources(name))), "source files")
        return
    work = prepare(args.name)
    if not args.prepare_only:
        env = dict(os.environ, GYRO_SRC=str(BASE))
        subprocess.run(["cmake", "-S", ".", "-B", "out", "-G", "Ninja",
                        "-DCMAKE_BUILD_TYPE=Release"], cwd=work, env=env, check=True)
        subprocess.run(["cmake", "--build", "out", "--parallel", "4"],
                       cwd=work, env=env, check=True)
    print("Study directory", work)


if __name__ == "__main__":
    main()
