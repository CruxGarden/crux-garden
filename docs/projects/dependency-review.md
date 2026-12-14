# Crux Garden distribution license review

**December 13, 2026 · Engineering assessment for [ADR 0103](../adr/0103-home-desktop-distribution.md).** Keep Crux Garden's own code under [MIT](../../LICENSE). Commercial use is compatible with that license and the LGPL option identified in these desktop Qt modules, subject to the obligations below. Dependencies retain their own licenses. This review does not certify patent coverage, trademark rights, legal compliance or release readiness.

## Current public builds · December 13

The [Fedora 44 preview 3](https://github.com/CruxGarden/crux-garden/releases/tag/fedora-preview-3) and [OS alpha.23](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.2.0-alpha.23) share [revision 4c08b5e](https://github.com/CruxGarden/crux-garden/tree/4c08b5e8eef0f7b7352bda6b6edb30f388710c4a). Separate the older reviews below from these findings.

### Home 0.1.35 and Installer 0.1.23

- Checked the [release hashes](https://github.com/CruxGarden/crux-garden/releases/download/fedora-preview-3/SHA256SUMS) including both prepared source archives. Verified the four published RPMs with GitHub CLI 2.97.0 against the main commit, repository, Fedora promotion workflow and hosted runner policy. Recheck with [the public verifier](../../tools/distribution/verify_fedora.py).
- Each RPM reports MIT AND OFL-1.1 and requires system QtCore. The payloads contain no Qt library, Microsoft DLL or Windows executable. No Windows runtime redistribution right is needed for these Linux payloads. This finding gives no clearance for a Windows candidate.
- Extract the complete RPM with rpm2cpio and cpio to preserve hard links. Compare the eight files in `/usr/lib/crux-home/licenses` or `/usr/share/licenses/crux-garden-installer-preview`. All 32 comparisons matched byte for byte. Compare GPL and LGPL texts with [Home licenses](../../apps/home-desktop/licenses/), NOTICE with the respective project, and MIT texts with LICENSE, plasma-src/LICENSE and plasma-src/plasma-native/LICENSE in the scene kit. Both OFL texts come from plasma-src/plasma-native/qml/fonts. Top-level fonts have a trailing space difference.
- On Fedora 44 aarch64 and emulated x86_64, a regular user ran both published programs with a private copy of QtCore 6.11.3 modified by patchelf. The [replacement check](../../tools/distribution/check-qt-replacement) confirmed the changed bytes and the dynamic loader path while Home entered and left conversation and Installer rendered. No Quick 3D or Quick Timeline initialization appeared on those paths. This exercises replacement of a compatible library. It does not establish every possible plugin path or booted appliance behavior.

### Signed OS payload

[ARM64 inventory](https://iso.crux.garden/os-v0.2.0-alpha.23/packages-arm64.tsv) and [x86_64 inventory](https://iso.crux.garden/os-v0.2.0-alpha.23/packages-x86_64.tsv) each contain twelve Qt entries from the same ten Fedora source packages. Both use noopenh264. Verified the release signature, both inventory hashes, the two license texts and [Home source](https://iso.crux.garden/os-v0.2.0-alpha.23/Home-sources.tar.gz). Fetched all ten Fedora source RPMs twice, checked their internal digests and recorded [SHA-256 pins](../../tools/distribution/qt-alpha23.sha256). The source pins record observed bytes. The signed OS list authenticates source names and URLs.

From a trusted checkout with Python 3.11+, curl and OpenSSL, run `python3 tools/distribution/qt_sources.py /path/to/new-folder`. This collects the above materials including Fedora recipes and patches. Check the source RPMs on Fedora with `rpm -K /path/to/new-folder/*.src.rpm`. See the [rebuild procedure](../../os/release/README.md#source-delivery).

**Open for OS distribution.** Retain and serve the collected sources alongside the download for as long as required. Audit the separate Fedora installer environment and test a rebuilt device image with changed Qt. Review the GPL-only filesystem and Quick Timeline entries and the Quick 3D package, whose spec declares an LGPL alternative but installs GPL texts. Keep the inventory separate from evidence of actual linkage. See [Qt's licensing guidance](https://www.qt.io/development/open-source-lgpl-obligations) and the shipped [LGPL](../../apps/home-desktop/licenses/LGPL-3.0.txt) and [GPL](../../apps/home-desktop/licenses/GPL-3.0.txt). Do not infer commercial device clearance from these desktop tests.

## Earlier reviews

| Distribution | Finding | Decision |
| --- | --- | --- |
| [Fedora 44 preview 1](https://github.com/CruxGarden/crux-garden/releases/tag/fedora-preview-1) | All four RPMs provide the expected notices and use system libraries | No dependency packaging blocker found for these RPMs |
| Home and Installer on macOS and Windows | Shared Qt 6.9.3, 49 distinct third-party records across four packages | Hold public distribution for the remaining evidence below |
| [OS alpha.12](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.2.0-alpha.12) | Both installed images include OpenH264. The ISO also carries a Fedora installation environment | Escalate existing codec distribution now. Hold commercial images and preloaded devices for separate review |

## Fedora desktop packages

Checked the published checksums, RPM headers, file lists and extracted notices for Home 0.1.23 and Installer 0.1.6 on x86_64 and aarch64 at revision `f3d42ab6`. All four declare `MIT AND OFL-1.1`. Eight license and notice files per RPM matched their source inputs, including three identical MIT files stored as hard links. Extract them together. Reading a single hard link as an archive stream can return zero bytes.

The RPMs require shared Qt. Home uses system Qt Multimedia. Installer requires system libcrypto and libzstd. No Qt, FFmpeg, H.264 or Microsoft runtime binaries are inside these RPMs. The [published install tests](https://github.com/CruxGarden/crux-garden/actions/runs/49145760836) exercised both architectures. A user independently installing system packages differs from distributing those packages in an OS image.

The two embedded font families are Outfit and Cormorant Garamond. The source kits also carry Inter and JetBrains Mono. Checked font copyright metadata and the supplied [OFL 1.1](https://openfontlicense.org/open-font-license-official-text/) notices. No reserved name declaration appeared in those notice headers. Keep each font under OFL with its matching notice, including subsets. Recheck if changing upstream files or names. The [scene preparation](../../experiments/plasma-garden/prepare.py) synthesizes the ambient tracks. The [source kit](../../apps/home-desktop/source-kit) pins Plasma UI and Plasma Native to `09ecfb73`. Home includes the Plasma plugin. Installer uses scene assets and the two fonts, without the Plasma plugin. The Mac Installer carries the project MIT text, identical to the two Plasma texts in this revision.

## Desktop Qt review

Replayed the Qt SDK ownership and dependency checks on [Home 0.1.24](https://github.com/CruxGarden/crux-garden/actions/runs/49143662983), [Windows Installer 0.1.9](https://github.com/CruxGarden/crux-garden/actions/runs/49144988654) and local Mac Installer 0.1.9. The [component table](../../experiments/home-audit/sources/reviewed.tsv) records each attribution and license expression per package. A record can describe a build input. The total across columns includes duplicates.

| Package | Qt matches / staged binaries | Reachable SDK packages | Attributions / texts |
| --- | ---: | ---: | ---: |
| Mac Home | 89 / 91 | 148 | 45 / 42 |
| Mac Installer with dynamic libcrypto | 91 / 93 | 150 | 45 / 42 |
| Windows Home | 30 / 37 | 84 | 44 / 41 |
| Windows Installer before compiler removal | 73 / 84 | 128 | 45 / 42 |

[Home 0.1.25](https://github.com/CruxGarden/crux-garden/actions/runs/49147398222) passed graphics and assembly. [Installer 0.1.11](https://github.com/CruxGarden/crux-garden/actions/runs/49148649656) passed all five platform checks. The [Windows job](https://github.com/CruxGarden/crux-garden/actions/runs/49148649656/job/151190320863) counted 45 notices and 42 texts, verified the nucleus and background at 1000 × 640 and uploaded artifact 16691336373. The Windows 0.1.10 check timed out capturing the installed window after passing packaging. The later test allows up to 120 seconds for capture and retains the shader and pixel checks.

**Plasma evaluation at `9c26733`.** Rechecked the Mac and Windows artifacts from [Home 29](https://github.com/CruxGarden/crux-garden/actions/runs/49165312250) and [Installer 16](https://github.com/CruxGarden/crux-garden/actions/runs/49165312219). For each package, `qt/audit.json` matched the reviewed component column and source archive pins. The accompanying notices matched the SHA-256 recorded in each audit. Counts remained 45 attributions and 42 texts except for Windows Home at 44 and 41. The Mac Home inventory now lists 93 files and Windows Installer lists 81. The [Windows Home graphics check](https://github.com/CruxGarden/crux-garden/actions/runs/49165312250/job/151245479026) used llvmpipe. These checks cover candidate records and software rendering. Hardware graphics, source provenance and signing remain separate gates.

Setup also generates an uninstaller on Windows. File matches identify candidate SDK owners by name. The [packager](../../experiments/home-audit/sources/bundle.py) now checks the exact Qt license expression, the third-party matrix, required notices and unexpected non-Qt binaries. Changed terms, missing records or additions require review. These checks cannot detect arbitrary code statically compiled inside a binary.

- **Qt.** Every reachable first-party SDK package offered LGPL-3.0-only. Choose it for Qt Base, Declarative, SVG and Home's Multimedia. No deployed Quick 3D, Virtual Keyboard, Wayland Compositor, qsb compiler, FFmpeg, libx264 or OpenH264 binary appeared in these desktop inventories. Home uses Darwin and Windows media plugins. KWin and extra-cmake-modules are BSD build scripts, retained in the notices. Keep qsb build-only.
- **Attribution.** Accept the seven generic text matches on Mac and eight on Windows [listed here](../../experiments/home-audit/sources/README.md#license-text-checks). MD4, MD5 and SipHash use CC0. SHA-1 has a dedicated public-domain statement. Unicode data and CLDR use Unicode-3.0 with separate copyright lines. Wintab uses the LCS/Telegraphics grant. Tika uses Apache-2.0. Retain the separate JPEG copyright and all applicable texts for combined licenses.
- **Credits.** Use the FreeType License option for FreeType and its rasterizer, CC0 for BLAKE2 and MIT for Vulkan XML. Added product credits for FreeType, the Independent JPEG Group and Imlib2, plus the relevant [Apache Tika NOTICE](https://github.com/apache/tika/blob/5101bc7fb090ed7deffe56837d7633c9485a1e5d/NOTICE.txt) entries for Apache and the PRONOM definitions. Qt modifies the MIME data. Keep the [Apache terms](https://www.apache.org/licenses/LICENSE-2.0) and upstream notices with the source.
- **Public Suffix List.** The [MPL 2.0](https://www.mozilla.org/en-US/MPL/2.0/) data now has a pinned [editable source link](https://github.com/publicsuffix/list/blob/2141aa8a1f634c2b839175c559ceaac6a849592c/public_suffix_list.dat). Its SHA-256 is `11fde94684a1334d1f03f65ed80f94d3bef849401ea224de132916c2194f0d09`. Running Qt Base's `src/3rdparty/libpsl/src/psl-make-dafsa` against it reproduced `psl_data.cpp` byte for byte after CRLF normalization. Preserve this input with release sources.
- **Mac D-Bus.** QtDBus references constants and types from dbus 1.13.12 headers. No separate libdbus binary was identified. Retain the header notice. Have counsel determine whether any covered expression is distributed and whether [AFL 2.1 section 9](https://spdx.org/licenses/AFL-2.1.html) requires an assent step. A generic notice alone does not answer that question.

## Reproducing the Mac replacement check

Work on a private copy of a locally built test app on Apple Silicon. Keep the signed original. The following exercises a changed universal QtCore and the local signing step. An interface-compatible rebuilt framework can replace that step when available. The copy has no Crux Garden publisher identity.

```sh
set -eu
work=$(mktemp -d)
# Set ORIGINAL to the absolute path of the local test .app
app="$work/$(basename "${ORIGINAL:?Set ORIGINAL to the original .app}")"
codesign --verify --deep --strict "$ORIGINAL"
ditto "$ORIGINAL" "$app"
qt="$app/Contents/Frameworks/QtCore.framework/Versions/A/QtCore"
lipo "$qt" -thin arm64 -output "$work/QtCore"
mv "$work/QtCore" "$qt"
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
cd "$work"
case "$app" in
  *"Home.app") exe="Crux Garden Home"; flag=--check-scene ;;
  *"Installer.app") exe="Crux Garden Installer"; flag=--screenshot ;;
  *) exit 2 ;;
esac
DYLD_PRINT_LIBRARIES=1 "$app/Contents/MacOS/$exe" "$flag" 2>loader.log
grep -F "$qt" loader.log
codesign --verify --deep --strict "$ORIGINAL"
```

### Rebuilding QtSvg for the Mac Home check

On December 13 an Apple Silicon scratch copy of Home from the 4K design passed `--check-demo` with a locally compiled arm64 QtSvg. The loader recorded both the bundled SVG image plugin and the replacement framework. Only the offscreen platform plugin came from the SDK during the test. The original bundle passed signature verification again. This is evidence for one replaceable library in a local build. It leaves clean-machine checks, the other modules and vendor binary provenance open.

Run from the repository root with a local Home build in `ORIGINAL`, the matching Qt 6.9.3 macOS SDK in `SDK`, and the downloaded [source archive directory](../../experiments/home-audit/sources/README.md) in `ARCHIVES`. Use absolute paths, Xcode, CMake and Ninja. The bundled platform plugin is Cocoa, so the offscreen check explicitly selects the SDK platform plugin directory.

```sh
set -eu
work=$(mktemp -d)
archive=qtsvg-everywhere-src-6.9.3.tar.xz
grep "  $archive$" experiments/home-audit/sources/SHA256SUMS > "$work/pin"
(cd "$ARCHIVES" && shasum -a 256 -c "$work/pin")
mkdir "$work/src" "$work/build"
tar xf "$ARCHIVES/$archive" -C "$work/src" --strip-components=1
cd "$work/build"
"$SDK/bin/qt-configure-module" ../src -- -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_OSX_ARCHITECTURES=arm64 -DQT_BUILD_EXAMPLES=OFF -DQT_BUILD_TESTS=OFF
cmake --build . --target Svg --parallel 4
app="$work/Crux Garden Home.app"
rel=QtSvg.framework/Versions/A/QtSvg
qt="$app/Contents/Frameworks/$rel"
codesign --verify --deep --strict "$ORIGINAL"
ditto "$ORIGINAL" "$app"
test -f "$qt" && test ! -L "$qt" || exit 1
cp "lib/$rel" "$qt"
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
unset QML_IMPORT_PATH
QT_QPA_PLATFORM_PLUGIN_PATH="$SDK/plugins/platforms" QT_QPA_PLATFORM=offscreen \
  QT_QUICK_BACKEND=software DYLD_PRINT_LIBRARIES=1 \
  "$app/Contents/MacOS/Crux Garden Home" --check-demo 2>loader.log
grep -F "$qt" loader.log
grep -F "$app/Contents/PlugIns/imageformats/libqsvg.dylib" loader.log
codesign --verify --deep --strict "$ORIGINAL"
```

## Conditions before public Mac or Windows delivery

1. **Corresponding source.** [The source comparison](../../experiments/home-audit/sources/README.md#reconstructing-the-sdk-revisions) accounted for 46,963 of 46,964 hashes directly per SDK and reconstructed one metadata file. All 127 license and copyright texts per platform matched the pinned Git trees. The Qt Declarative revision and Multimedia tag reconstructions do not establish binary provenance. Obtain the vendor build inputs or build the deployed libraries from controlled sources. Publish those sources, patches, build and installation scripts, license texts and a prominent source link alongside each release, including Installer. Retain access for the applicable term. Expiring CI artifacts cannot provide that service.
2. **Replacement.** Preserve modification and reverse engineering for debugging. [LGPLv3 sections 3–4](https://doc.qt.io/qt-6/lgpl.html), [GPLv3 section 6](https://doc.qt.io/qt-6/gpl.html) and [Qt guidance](https://www.qt.io/development/open-source-lgpl-obligations) cover notices, replacement and source delivery. On Apple Silicon, scratch copies of the two Developer ID test apps ran with a replaced QtCore binary. The test kept the arm64 slice, re-signed each copy locally with an ad hoc identity and verified the loaded path. Home passed its scene check and Installer authenticated alpha.12. The originals retained valid signatures. This exercises a binary change. Repeat with an independently rebuilt library on clean systems and document the exact owner steps for final packages.
3. **Windows.** Home's five VC145 CRT files matched the release toolchain and had valid signatures at 14.52.37029.0. Installer selected the same five names. Confirm the distributor's [Visual Studio 2026 redistribution rights](https://learn.microsoft.com/en-us/visualstudio/releases/2026/redistribution) and downstream terms, or use a separate Microsoft prerequisite. Hosted runner access alone does not document the publisher's license. [Inno Setup 6.7.1](https://github.com/jrsoftware/issrc/blob/is-6_7_1/license.txt) permits commercial applications with retained credits and URLs. The vendor [requests commercial purchases](https://jrsoftware.org/inno-setup/purchase). Review new versions independently. Installer now excludes d3dcompiler_47, dxcompiler and dxil. Check graphics on a clean PC with no developer SDK.
4. **Other Installer libraries.** Keep [OpenSSL 3](https://openssl-library.org/source/license/index.html) under Apache-2.0 and [Zstandard](https://github.com/facebook/zstd/blob/v1.6.0/LICENSE) under its BSD option. The local Mac 3.6.4 and 1.6.0 notices matched Homebrew. The Mac CI runner reported OpenSSL 3.5.10 and Zstandard 1.6.0. Windows 0.1.9 used vcpkg 3.5.10 and 1.6.0. Recheck actual build inputs and text bytes each release, including static linkage. Etcher is external. Repeat signature, notarization and recovery checks separately.

## OS and hardware

Verified the alpha.12 signature and both linked package manifests against the signed checksums. [x86_64](https://iso.crux.garden/os-v0.2.0-alpha.12/packages-x86_64.tsv) lists 781 packages and [ARM64](https://iso.crux.garden/os-v0.2.0-alpha.12/packages-arm64.tsv) lists 774. All 513 distinct source URLs returned a source RPM header on December 13. This sampled 64 bytes per URL. Full content, permanence, completeness and source delivery for the separate Fedora netinstaller remain to be verified. Retain corresponding source for shipped binaries and prior update versions. Check firmware grants, Fedora branding, installation information and owner replacement on actual devices before commercial release.

Both images include openh264 2.6.0-3.fc44. Its Fedora source spec explicitly replaces the stub. [Cisco's binary terms](https://www.openh264.org/BINARY_LICENSE.txt) require separate delivery for its patent coverage. Do not rely on that coverage for a preloaded image. Have counsel assess continued distribution and any independent rights for alpha.12. [Draft #4](https://github.com/CruxGarden/crux-garden/pull/4) selects [Fedora's compatibility stub](https://packages.fedoraproject.org/pkgs/noopenh264/noopenh264/fedora-44.html) for future images and rejects packages built from the real codec source. It leaves historical releases intact. **A merge to main triggers the OS publication workflow.**

Both architectures in the [OS candidate run](https://github.com/CruxGarden/crux-garden/actions/runs/49147781445) selected Fedora’s noopenh264 2.6.0-4.fc44 stub in the runtime and passed Home scene and device checks. The separate [ARM disk job](https://github.com/CruxGarden/crux-garden/actions/runs/49147781445/job/151193337969) assembled the disk and uploaded artifact 16691491950. Publication was skipped. Physical boot remains untested. This evidence covers the candidate runtime. The published alpha.12 installer findings below are separate. Earlier ISOs and independent patent rights still need review.

The manifests also list Fedora's GPL-licensed FFmpeg libraries, Qt Quick 3D and Quick Timeline. Presence in an image does not establish linkage to Home. Trace actual plugin loading and review the Fedora patches, codec patent position and complete image separately. This review excludes the historical Try launchers, Electron workspace, third-party content services and independent clearance of art and branding.


### Installation environment

On December 13, read the ISO 9660 directory and the SquashFS data for `images/install.img` separately from the embedded runtime in each public alpha.12 ISO. The RPM metadata inside `/usr/lib64/libopenh264.so.2.6.0` identifies **noopenh264 2.6.0-4.fc44** on both architectures. The filename alone cannot distinguish the stub from the codec.

| Public ISO | Library bytes | SHA-256 of the library |
| --- | ---: | --- |
| [ARM64](https://iso.crux.garden/os-v0.2.0-alpha.12/Crux-Garden-OS-0.2.0-alpha.12-arm64.iso) | 68,472 | `c8a696dddbfb362fa42315f98a49237f2514b7e3191c11ee21f9ffa273db806a` |
| [x86-64](https://iso.crux.garden/os-v0.2.0-alpha.12/Crux-Garden-OS-0.2.0-alpha.12-x86_64.iso) | 11,120 | `76c07b08a5c27e37a35e60890f6c9f41553d52dfa19b168b48e0e056e41f2464` |

Used validated HTTP byte ranges and PySquashfsImage 0.9.0 to read the libraries from the public endpoint. Each matched a local proof-of-concept installer library byte for byte. This targeted inspection did not rehash the entire remote ISO or audit every package. The installed alpha.12 runtime still contains the actual codec. Keep the existing counsel escalation and review source delivery for the installer separately.
