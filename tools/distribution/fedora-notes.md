**Fedora 44 only.** Run `uname -m` and choose the matching **x86_64** or **aarch64** RPM under Assets.

- **Home** runs the interactive Plasma Garden. Start **Settings → Play demo** or press **F9** for the live 48-second tour. Press **Esc** to explore on your own, **F11** for fullscreen and **F8** for frame timing. [Try the sample conversations and apps](https://github.com/CruxGarden/crux-garden/blob/main/experiments/plasma-daylight/README.md#try-the-demo). Press **M** for audio or launch `crux-home --idle-seconds 90` for automatic exploration.
- **Installer** downloads and verifies [Crux Garden OS](https://github.com/CruxGarden/crux-garden/releases?q=os-v) for a separate drive or VM. Fedora installs GNOME Disks for writing media. **Writing an image erases the selected drive.** Check the destination carefully.

### Verify and install

Use a current authenticated GitHub CLI. Replace `FILE.rpm` with the downloaded filename. Stop if verification fails.

```sh
gh attestation verify FILE.rpm --repo CruxGarden/crux-garden --source-ref refs/heads/main --signer-workflow CruxGarden/crux-garden/.github/workflows/fedora-preview.yml --deny-self-hosted-runners
sudo dnf install ./FILE.rpm
```

GitHub signs build provenance for these files. There is no embedded RPM signature or automatic desktop update repository. Keep a verified previous package for `sudo dnf downgrade ./PREVIOUS.rpm`. Tested in Fedora containers with virtual displays. Physical media and graphics hardware still need testing.

The tag includes both applications' source code. The scene archives contain their prepared Qt and Plasma inputs. Fedora supplies the runtime libraries.

### Desktop updates and recovery

If your app menu includes **Updates and recovery**, open Home or Installer and choose whether to enable automatic updates. Each app checks when opened, once a day after a successful check. The next launch opens a verified update after 12 seconds. Choose **Later** to defer.

Right-click the app icon to check now, pause updates, or restore the previous version offline. **Open system copy** bypasses updates. If the desktop hides these actions, run `/usr/bin/crux-home` or `/usr/bin/crux-installer` to open that copy. Existing previews through preview 3 need a one-time verified RPM upgrade to get the launcher. Keep using Fedora updates for system libraries.
