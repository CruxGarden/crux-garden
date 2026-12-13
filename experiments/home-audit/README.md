# Checking a desktop payload against Qt

Take `payload.txt` from a platform artifact or run the same file listing as the [packaging workflow](../../.github/workflows/home-desktop.yml). Use the SBOM directory from the corresponding Qt SDK for the same version, platform and toolchain.

```sh
python3 experiments/home-audit/qt_inventory.py payload.txt "$CMAKE_PREFIX_PATH/sbom" > inventory.csv
python3 -B -m unittest discover -s experiments/home-audit
```

The CSV matches framework executables, plugins and Windows binaries to candidate SDK components by filename. Identical repeated SPDX relationships count once. A name with more than one possible owner stays ambiguous. Investigate every unmatched or ambiguous row. Deployment can change library paths and signatures. Name matches alone do not establish the identity of a binary.

On December 13 the local Apple Silicon package listed 91 binaries. The Qt 6.9.3 SDK matched 67 to qtdeclarative, 17 to qtbase, three to qtsvg and two to qtmultimedia. The two remaining files were the Home executable and the Plasma Native plugin. The deployed multimedia plugin was the Darwin backend. The packaging workflow now runs the inventory against each platform’s own SDK and stores the result in `qt-inventory.csv` beside the installer. For Fedora check the RPM requirements against the installed system packages.

### December 13 · Signed Apple Silicon test packages

The first mounted Developer ID disk images passed [signature checks](../../tools/distribution/notarize-mac). The [Qt source review](sources/README.md#third-party-notice-review) used a fresh file list for each signed app and the Qt 6.9.3 macOS SDK. License mapping and signature verification are independent checks.

| Package | Signed binaries | Architecture slices | Qt filename matches | Reachable packages | Candidate attributions | Texts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Home | 91 | 180 | 89 | 148 | 45 | 41 |
| Installer | 92 | 183 | 91 | 150 | 45 | 41 |

The unmatched names were the two application executables and Home's Plasma Native plugin. Both notice runs reported zero mapping issues and exited 3 for outstanding review. These results cover this local build only. Check static dependencies separately, including Installer's OpenSSL and Zstandard. Retain the SDK source, system dependency and attribution review before publication. Neither disk image was submitted to Apple.

### December 13 · Packages with embedded third-party notices

After adding [separate copyright files](sources/README.md#packaged-notices-and-sources), both local Developer ID disk images passed all 363 architecture checks again. The read-only mounted apps contained byte-identical copies of the generated notices. Both files contained 45 attributions and 42 texts, including the JPEG copyright. Home passed its scene check. Installer authenticated OS alpha.12. Neither was submitted for notarization.

The dynamic load commands of all 183 binaries referenced only system paths and loader-relative, executable-relative or run-path names. The local Installer build links static libcrypto and Zstandard. Its OpenSSL and Zstandard notices matched the Homebrew installation files for 3.6.4 and 1.6.0 respectively. Repeat on the exact release machine. This check covers notice bytes and linkage, leaving the source and terms review open.

[Home 0.1.24](https://github.com/CruxGarden/crux-garden/actions/runs/49143662983) installed Windows baseline 0.1.0, upgraded and restored the original executable hash. The installed Qt file inventory matched 30 of 38 names, with five Microsoft runtime libraries, the app, Plasma and the uninstaller separately accounted for. Windows selected 44 notices and 41 text files. The [graphics check](https://github.com/CruxGarden/crux-garden/actions/runs/49143662983/job/151175820752) rendered Home and the Gyro conversation, then returned Home. The [assembly check](https://github.com/CruxGarden/crux-garden/actions/runs/49143662983/job/151176105050) verified both notice files and all eight upstream archive digests. This was a branch build.

### Installer variants

The [Mac CI build](https://github.com/CruxGarden/crux-garden/actions/runs/49143662761/job/151174342967) bundled a dynamic libcrypto. The developer recipe explicitly links a static archive. A second local 0.1.8 package reproduced CI's dynamic layout. The signed image passed 93 binary checks across 184 architecture slices, with unchanged third-party notice bytes. The executable loaded libcrypto from the bundle's Frameworks directory. The mounted Installer authenticated alpha.12. Record the actual linkage in the release review.

[Windows Installer 0.1.8](https://github.com/CruxGarden/crux-garden/actions/runs/49143662761/job/151174342977) packaged 45 attributions and 42 texts. Review its five Visual C++ runtime DLLs, D3DCompiler, DXCompiler, DXIL, OpenSSL, Zstandard and Inno Setup separately. The first screenshot was missing Gyro and the garden. See [the Direct3D test](../../apps/os-installer/README.md#direct3d-rendering).

### Windows packages

The [earlier Windows 0.1.15 package job](https://github.com/CruxGarden/crux-garden/actions/runs/49076052576/job/150960367974) matched 41 of 57 installed binary names. The other 16 included ten app-local Microsoft runtime libraries, d3dcompiler_47.dll, dxcompiler.dll, dxil.dll, the Home executable, Plasma Native and the Inno uninstaller. The previous vc_redist.x64.exe was present but never invoked.

The [Windows runtime check](windows_runtime.py) follows the import list reported by dumpbin for every staged executable and DLL, including the selected runtime files themselves. It only copies matching DLLs from the x64 release CRT directory. It does not discover arbitrary libraries loaded by name at runtime. The [installation check](../../apps/home-desktop/check-windows.ps1) compares each installed file to staging, compares the runtime DLLs directly to the toolchain copies and writes `windows-runtime.csv`. Signature status is recorded for review. Every installed binary outside the runtime list, Home, Plasma Native and the generated uninstaller must have a single Qt match. The packaging check rejects the optional DirectX compiler and QML debugger plugins. Test on a clean PC without an existing developer runtime and confirm audio on a physical device.

[Home 0.1.18 on Windows](https://github.com/CruxGarden/crux-garden/actions/runs/49115227904/job/151084045411) installed 38 binaries, down from 57 in [0.1.17](https://github.com/CruxGarden/crux-garden/actions/runs/49092087465/job/151010849846). The Windows Actions archive decreased from 30,246,586 to 23,229,551 bytes (23.2%). These sizes include the compressed installer and audit files. Comparing the two setup logs found 11 fewer QML debugger plugins, three fewer shader compiler DLLs and five fewer MSVC DLLs.

All five retained runtime files matched the x64 redistributable and reported version 14.52.37029.0 with valid signatures. The installed files were msvcp140.dll, msvcp140_1.dll, msvcp140_2.dll, vcruntime140.dll and vcruntime140_1.dll. Their signatures do not authenticate Home itself. The [separate software graphics test](https://github.com/CruxGarden/crux-garden/actions/runs/49115227904/job/151084962975) verified the two rendered frames.

Use the [source comparison and attribution report](sources/README.md) to check the upstream archives separately. The [notice review](sources/README.md#third-party-notice-review) follows SDK dependencies from the matched files. This inventory is an input to [release review](../../docs/adr/0103-home-desktop-distribution.md#public-release-gates). It does not cover embedded third-party components, fonts, other non-binary files, source correspondence or all license obligations. Keep public distribution gated.
