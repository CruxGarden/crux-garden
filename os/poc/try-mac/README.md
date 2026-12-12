# Try Crux Garden for Apple Silicon

Build on macOS with Swift 6, Xcode Command Line Tools and ImageMagick installed. From the repo root, set OUT to a new absolute output directory and IMAGE to the verified ARM64 USB image. Use the same raw image that passed the installer-independent runner check.

```bash
os/poc/try-mac/build "$IMAGE" "$PWD/docs/projects/home/design/gyro-mark.png" "$OUT"
```

Open Try-Crux-Garden.dmg, drag Try Crux Garden into Applications and launch it. Space visits Gyro, Escape returns Home, Control-Command-F toggles full screen and Command-Q ends the session. This private test build has an ad hoc signature and the virtualization entitlement. Developer ID distribution and notarization are outstanding.

The app boots the ARM64 image with Apple's Virtualization framework using temporary EFI variables. The VM has one read-only virtio disk, a 1280 × 720 display, keyboard, pointer and entropy device. It has no networking, shared folders, host disk access, microphone or guest agent. Changes inside Linux disappear on quit. The demo fits within 4 or 8 GiB of guest RAM depending on the Mac. This is a software graphics test environment. Measure real hardware separately.

## Attribution

The [MIT-licensed Try Omarchy project](https://github.com/omacom/try-omarchy/tree/68742e9f41805a469033b520d387454af0dde71d) informed the drag-to-install experience. Adapted the Swift helper in macos/Sources/OmarchyVMHelper/DisposableVMWorkspace.swift for temporary EFI storage and the memory recommendation in MemoryPreferences.swift for this guest. The original [MIT notice](LICENSE-Try-Omarchy) is included in the application. The launcher uses its own VM setup and UI. No Omarchy guest image or host integrations are bundled.
