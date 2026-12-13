# Checking a desktop payload against Qt

Take `payload.txt` from a platform artifact or run the same file listing as the [packaging workflow](../../.github/workflows/home-desktop.yml). Use the SBOM directory from the corresponding Qt SDK for the same version, platform and toolchain.

```sh
python3 experiments/home-audit/qt_inventory.py payload.txt "$CMAKE_PREFIX_PATH/sbom" > inventory.csv
python3 -B -m unittest discover -s experiments/home-audit
```

The CSV matches framework executables, plugins and Windows binaries to candidate SDK components by filename. Identical repeated SPDX relationships count once. A name with more than one possible owner stays ambiguous. Investigate every unmatched or ambiguous row. Deployment can change library paths and signatures. Name matches alone do not establish the identity of a binary.

On December 13 the local Apple Silicon package listed 91 binaries. The Qt 6.9.3 SDK matched 67 to qtdeclarative, 17 to qtbase, three to qtsvg and two to qtmultimedia. The two remaining files were the Home executable and the Plasma Native plugin. The deployed multimedia plugin was the Darwin backend. The packaging workflow now runs the inventory against each platform’s own SDK and stores the result in `qt-inventory.csv` beside the installer. For Fedora check the RPM requirements against the installed system packages.

The [earlier Windows 0.1.15 package job](https://github.com/CruxGarden/crux-garden/actions/runs/49076052576/job/150960367974) matched 41 of 57 installed binary names. The other 16 included ten app-local Microsoft runtime libraries, d3dcompiler_47.dll, dxcompiler.dll, dxil.dll, the Home executable, Plasma Native and the Inno uninstaller. The previous vc_redist.x64.exe was present but never invoked.

The [Windows runtime check](windows_runtime.py) follows the import list reported by dumpbin for every staged executable and DLL, including the selected runtime files themselves. It only copies matching DLLs from the x64 release CRT directory. It does not discover arbitrary libraries loaded by name at runtime. The [installation check](../../apps/home-desktop/check-windows.ps1) compares each installed file to staging, compares the runtime DLLs directly to the toolchain copies and writes `windows-runtime.csv`. Signature status is recorded for review. Every installed binary outside the runtime list, Home, Plasma Native and the generated uninstaller must have a single Qt match. The packaging check rejects the optional DirectX compiler and QML debugger plugins. Test on a clean PC without an existing developer runtime and confirm audio on a physical device.

Use the [source comparison and attribution report](sources/README.md) to check the upstream archives separately. The [notice review](sources/README.md#third-party-notice-review) follows SDK dependencies from the matched files. This inventory is an input to [release review](../../docs/adr/0103-home-desktop-distribution.md#public-release-gates). It does not cover embedded third-party components, fonts, other non-binary files, source correspondence or all license obligations. Keep public distribution gated.
