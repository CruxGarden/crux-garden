package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

var kernel32 = syscall.NewLazyDLL("kernel32.dll")

func notify(message string, flags int) uintptr {
	body, _ := syscall.UTF16PtrFromString(message)
	title, _ := syscall.UTF16PtrFromString("Try Crux Garden")
	r, _, _ := syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW").Call(0, uintptr(unsafe.Pointer(body)), uintptr(unsafe.Pointer(title)), uintptr(flags))
	return r
}

func run() error {
	if nativeMachine() == imageFileMachineArm64 {
		return fmt.Errorf("This build needs an Intel or AMD x64 Windows PC.")
	}
	if notify("Start the private Crux Garden preview?\n\nRequires Windows Hypervisor Platform. The first launch extracts about 2 GB into your local app data folder. Allow a minute for setup.\n\nSpace visits Gyro. Esc returns Home. Close the window to discard the session.", 0x41) != 1 {
		return nil
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	base, err := os.UserCacheDir()
	if err != nil {
		return err
	}
	dir, err := unpack(exe, filepath.Join(base, "TryCruxGarden"))
	if err != nil {
		return err
	}
	// Use a fresh private EFI store for each run. The OS lives on a read-only drive.
	nv, err := os.ReadFile(filepath.Join(dir, "OVMF_VARS.4m.fd"))
	if err != nil {
		return err
	}
	tmp, err := os.MkdirTemp(dir, "session-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	name := filepath.Join(filepath.Base(tmp), "efi.fd")
	if err = os.WriteFile(filepath.Join(dir, name), nv, 0600); err != nil {
		return err
	}
	// WHPX compatibility CPU profile adapted from Try Omarchy for Windows.
	cmd := exec.Command(filepath.Join(dir, "qemu-system-x86_64.exe"),
		"-name", "Try Crux Garden", "-L", "share", "-nodefaults", "-nic", "none", "-no-reboot",
		"-machine", "q35,accel=whpx", "-cpu", "qemu64,+ssse3,+sse4.1,+sse4.2,+popcnt,+aes", "-smp", "4", "-m", "4096",
		"-display", "sdl", "-device", "virtio-vga,xres=1280,yres=720", "-device", "virtio-rng-pci",
		"-device", "qemu-xhci", "-device", "usb-tablet", "-device", "usb-kbd",
		"-drive", "file=OVMF_CODE.4m.fd,if=pflash,format=raw,unit=0,readonly=on",
		"-drive", "file="+name+",if=pflash,format=raw,unit=1",
		"-drive", "file=Crux.img,if=none,id=live,format=raw,readonly=on", "-device", "usb-storage,drive=live,bootindex=1")
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	log, err := os.Create(filepath.Join(dir, "last-start.log"))
	if err != nil {
		return err
	}
	defer log.Close()
	cmd.Stderr = log
	if err = cmd.Run(); err != nil {
		return fmt.Errorf("Could not run the preview (%v). Check Windows Hypervisor Platform and hardware virtualization. See %s", err, log.Name())
	}
	return nil
}
func main() {
	if err := run(); err != nil {
		notify(err.Error(), 0x10)
		os.Exit(1)
	}
}
