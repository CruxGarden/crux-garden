import json
import tempfile
import unittest
from pathlib import Path

from qt_inventory import cross_reference, index_sdk


class InventoryTest(unittest.TestCase):
    def test_match_and_ambiguity(self):
        owner = dict(SPDXID="module", name="Core", versionInfo="6.9.3")
        link = dict(relationshipType="CONTAINS", spdxElementId="module", relatedSpdxElement="lib")
        sdk = dict(packages=[owner], relationships=[link, link],
                   files=[dict(SPDXID="lib", fileName="./bin/Qt6Core.dll")])
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            with self.assertRaises(ValueError):
                index_sdk(folder)
            (folder / "one.spdx.json").write_text(json.dumps(sdk))
            paths = [r"bin\qt6core.DLL", r"bin\crux-home.exe", "notes.md"]
            match, other = cross_reference(paths, index_sdk(folder))
            self.assertEqual(match[1], "name match")
            self.assertEqual(match[4], "Core")
            self.assertEqual(other[1], "unmatched")
            (folder / "two.spdx.json").write_text(json.dumps(sdk))
            match, _ = cross_reference(paths, index_sdk(folder))
            self.assertEqual(match[1], "ambiguous")

    def test_mac_binaries_only(self):
        rows = list(cross_reference([
            "Contents/Frameworks/QtCore.framework/Versions/A/QtCore",
            "Contents/Frameworks/QtCore.framework/Versions/A/Resources/Info.plist",
            "Contents/MacOS/Crux Garden Home",
            "Contents/PlugIns/multimedia/libdarwinmediaplugin.dylib",
        ], {}))
        self.assertEqual(len(rows), 3)
