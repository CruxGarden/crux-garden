import unittest

from notices import render, review


def edge(source, target, kind="DEPENDS_ON"):
    return dict(spdxElementId=source, relatedSpdxElement=target, relationshipType=kind)


class NoticeTest(unittest.TestCase):
    def setUp(self):
        self.inventory = [{"installed": "bin/Q.dll", "status": "name match",
                           "SDK document": "mod-6.9.3.spdx.json", "SDK file": "./Q.dll",
                           "component": "Library", "version": "6.9.3"},
                          {"installed": "bin/other.exe", "status": "unmatched"}]
        self.source = dict(SPDXID="qt-3rdparty-sources-demo", versionInfo="1", licenseConcluded="MIT",
                           comment="/src_dir/base/util/sub/qt_attribution.json\n    Id: demo\n")
        self.docs = {
            "mod": dict(files=[dict(SPDXID="file", fileName="./Q.dll")],
                        packages=[dict(SPDXID="lib", name="Library", versionInfo="6.9.3")],
                        relationships=[edge("lib", "file", "CONTAINS"),
                                       edge("lib", "DocumentRef-base:qt-3rdparty-sources-demo"),
                                       edge("lib", "DocumentRef-base:unused", "CONTAINS")]),
            "base": dict(files=[], packages=[self.source, dict(SPDXID="unused"),
                                            dict(SPDXID="test-system-3rdparty-lib")],
                         relationships=[edge(self.source["SPDXID"], "DocumentRef-mod:lib"),
                                        edge(self.source["SPDXID"], "test-system-3rdparty-lib")]),
        }
        self.entry = dict(metadata=dict(Id="demo", Name="Demo", Version="1", LicenseId="MIT"),
                          record="util/sub/qt_attribution.json", licenses=[])
        self.report = {"base": dict(attributions=[self.entry], review_required=True,
                                    license_texts={"LICENSES/MIT.txt": "License text"})}

    def packet(self):
        return review(self.inventory, self.docs, self.report)

    def test_cross_module_cycle_and_unmatched_files(self):
        packet = self.packet()
        self.assertEqual(packet["packages"], 3)
        self.assertEqual(packet["unmatched"], ["bin/other.exe"])
        self.assertEqual(packet["system"][0][-1], "test-system-3rdparty-lib")
        entry = packet["notices"]["base/demo"]
        self.assertEqual(entry["paths"], [["bin/Q.dll", "lib", self.source["SPDXID"]]])
        self.assertEqual(entry["basis"], "identifier")
        self.assertIn("License text", "\n".join(render(packet)))
        self.assertEqual(packet["source_review"], ["base"])
        self.assertFalse(packet["issues"])

    def test_disputed_identifier_is_not_used_to_select_text(self):
        self.source["licenseConcluded"] = "BSD-3-Clause"
        with self.assertRaisesRegex(ValueError, "License mismatch"):
            self.packet()

    def test_explicit_file_must_not_fall_back_to_generic_text(self):
        self.entry["licenses"] = ["util/sub/NOTICE"]
        self.entry["metadata"]["Version"] = "2"
        packet = self.packet()
        self.assertEqual(len(packet["issues"]), 2)
        self.assertFalse(packet["texts"])

    def test_ambiguous_attribution_or_wrong_source_path(self):
        self.report["base"]["attributions"].append(self.entry)
        self.assertRaisesRegex(ValueError, "No Qt attribution", self.packet)
        self.entry["record"] = "other/qt_attribution.json"
        self.assertRaisesRegex(ValueError, "No Qt attribution", self.packet)

    def test_unresolved_dependency_and_wrong_inventory(self):
        self.docs["base"]["relationships"].append(edge(self.source["SPDXID"], "absent"))
        self.assertRaisesRegex(ValueError, "Unresolved SDK", self.packet)
        self.inventory[0]["component"] = "other"
        self.assertRaisesRegex(ValueError, "Wrong SDK package", self.packet)

    def test_separate_copyright_text_and_generic_license(self):
        self.entry["metadata"]["CopyrightFile"] = "COPYRIGHT"
        with self.assertRaisesRegex(ValueError, "Regenerate"):
            self.packet()
        self.entry["copyright_file"] = "util/sub/COPYRIGHT"
        self.assertTrue(self.packet()["issues"])
        self.report["base"]["license_texts"]["util/sub/COPYRIGHT"] = "Author"
        packet = self.packet()
        self.assertEqual(packet["notices"]["base/demo"]["texts"],
                         ["base/util/sub/COPYRIGHT", "base/LICENSES/MIT.txt"])
        self.assertIn("Author", "\n".join(render(packet)))

    def test_packaging_rejects_changed_qt_terms(self):
        lib = self.docs["mod"]["packages"][0]
        for expression in ("GPL-3.0-only", "LGPL-3.0-only AND GPL-3.0-only", "NOASSERTION"):
            lib["licenseConcluded"] = expression
            with self.assertRaisesRegex(ValueError, "Review Qt license"):
                review(self.inventory, self.docs, self.report, packaging=True)
        lib["licenseConcluded"] = "LicenseRef-Qt-Commercial OR LGPL-3.0-only OR GPL-2.0-only OR GPL-3.0-only"
        self.assertFalse(review(self.inventory, self.docs, self.report, packaging=True)["issues"])
