from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from windows_runtime import imports, select_runtime, validate_inventory


class WindowsRuntimeTest(unittest.TestCase):
    def test_import_names(self):
        output = b"Dump of file example.dll\r\n  Image has dependencies:\r\n   VCRUNTIME140.dll\r\n  \n    msvcp140_1.DLL\n"
        with patch("subprocess.check_output", return_value=output):
            self.assertEqual(imports(Path("Home.exe")), {"vcruntime140.dll", "msvcp140_1.dll"})
        with patch("subprocess.check_output", return_value=b"unexpected output"):
            self.assertRaises(ValueError, imports, Path("Home.exe"))

    def test_only_imported_runtime_and_its_dependencies(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            for name in ("msvcp140.dll", "vcruntime140.dll", "unused.dll"):
                (folder / name).touch()
            graph = {"home.exe": {"kernel32.dll", "msvcp140.dll"},
                     "msvcp140.dll": {"vcruntime140.dll"}, "vcruntime140.dll": {"msvcp140.dll"}}
            with patch("windows_runtime.imports", side_effect=lambda path: graph[path.name]):
                selected = select_runtime([Path("home.exe")], folder)
                self.assertEqual({p.name for p in selected}, {"msvcp140.dll", "vcruntime140.dll"})
                (folder / "vcruntime140.dll").unlink()
                self.assertRaisesRegex(ValueError, "vcruntime", select_runtime, [Path("home.exe")], folder)

    def test_excluded_files_and_missing_inventory(self):
        rows = [("bin/Qt6Core.dll", "name match"), ("bin/crux-home.exe", "unmatched"),
                ("bin/msvcp140.dll", "unmatched"), ("unins000.exe", "unmatched"),
                ("plasma/Crux/Plasma/plasmanative.dll", "unmatched"),
                ("files/node.exe", "unmatched"),
                ("files/node_modules/better-sqlite3/prebuilds/win32-x64.node", "unmatched")]
        validate_inventory(rows, {"bin/msvcp140.dll"})
        for missing in rows[-2:]:
            with self.subTest(missing=missing):
                self.assertRaises(ValueError, validate_inventory, [r for r in rows if r != missing], {"bin/msvcp140.dll"})
        for path, status in [("files/other.node", "unmatched"),("bin/dxil.dll", "unmatched"), ("bin/qmltooling/tool.dll", "name match"),
                             ("bin/other.dll", "unmatched"), ("bin/Qt6Other.dll", "ambiguous")]:
            with self.subTest(path=path):
                self.assertRaises(ValueError, validate_inventory, rows + [(path, status)], {"bin/msvcp140.dll"})
        self.assertRaises(ValueError, validate_inventory, rows, {"bin/absent.dll"})
