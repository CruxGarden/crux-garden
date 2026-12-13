# Checking a desktop payload against Qt

Take `payload.txt` from a platform artifact or run the same file listing as the [packaging workflow](../../.github/workflows/home-desktop.yml). Use the SBOM directory from the corresponding Qt SDK for the same version, platform and toolchain.

```sh
python3 experiments/home-audit/qt_inventory.py payload.txt "$CMAKE_PREFIX_PATH/sbom" > inventory.csv
python3 -B -m unittest discover -s experiments/home-audit
```

The CSV matches framework executables, plugins and Windows binaries to candidate SDK components by filename. Identical repeated SPDX relationships count once. A name with more than one possible owner stays ambiguous. Investigate every unmatched or ambiguous row. Deployment can change library paths and signatures. Name matches alone do not establish the identity of a binary.

On December 13 the local Apple Silicon package listed 91 binaries. The Qt 6.9.3 SDK matched 67 to qtdeclarative, 17 to qtbase, three to qtsvg and two to qtmultimedia. The two remaining files were the Home executable and the Plasma Native plugin. The deployed multimedia plugin was the Darwin backend. The packaging workflow now runs the inventory against each platform’s own SDK and stores the result in `qt-inventory.csv` beside the installer. For Fedora check the RPM requirements against the installed system packages.

The [Windows package job](https://github.com/CruxGarden/crux-garden/actions/runs/49076052576/job/150960367974) matched 41 of 57 installed binary names. Investigate the other 16 separately. They include ten app-local Microsoft runtime libraries, d3dcompiler_47.dll, dxcompiler.dll, dxil.dll, the Home executable, Plasma Native and the Inno uninstaller. The previous vc_redist.x64.exe was present but never invoked. The new installer checks the installed copies of msvcp140.dll, vcruntime140.dll and vcruntime140_1.dll by hash. Test on a clean PC without an existing developer runtime and confirm audio on a physical device.

Use the [source comparison and attribution report](sources/README.md) to check the upstream archives separately. The [notice review](sources/README.md#third-party-notice-review) follows SDK dependencies from the matched files. This inventory is an input to [release review](../../docs/adr/0103-home-desktop-distribution.md#public-release-gates). It does not cover embedded third-party components, fonts, other non-binary files, source correspondence or all license obligations. Keep public distribution gated.
