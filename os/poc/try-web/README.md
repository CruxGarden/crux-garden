# Try Crux Garden in a desktop browser

A single-user, loopback-only demo. Enter Garden boots a new x86-64 guest through KVM. A private Unix socket carries the display and input through a WebSocket to noVNC. The preview needs no plugins, downloads or guest account. The server supplies the VM CPU time. Disconnect, choose End session or reach the 20-minute limit to discard it. One active session is permitted. Wait for shutdown before reconnecting.

Use a Linux x86-64 host with /dev/kvm access, QEMU with VNC, virtio-vga, xHCI and UEFI support, Node 22 and npm. From this directory install the locked dependencies and build the client. Supply the verified x86-64 runner and a folder containing matching OVMF_CODE.4m.fd and OVMF_VARS.4m.fd. QEMU_SHARE is optional for a nonstandard QEMU installation. Use a clean checkout including the Garden fonts and Gyro mark.

```bash
npm ci
npm run build
CRUX_DISK=/path/Crux-Garden-USB-x86_64.img CRUX_EFI=/path/to/edk2/x64 npm start
```

Open http://127.0.0.1:8473 in a desktop browser. On another computer, forward the same loopback port through SSH to the host. The server checks the exact Host and Origin. Do not expose this development server to the internet. Public deployment needs authentication, resource limits, per-visitor isolation, TLS, privacy review and release approvals. This demo ships no bundled guest credentials.

For verification run the [smoke test](verify.mjs) with Playwright Core and system Chromium on the test host. Set EVIDENCE to the path of a disposable directory for screenshots. Inspect all three captures and confirm the guest exits after End session.
