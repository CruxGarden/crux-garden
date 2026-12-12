import AppKit
import Virtualization

// Adapted from Try Omarchy's MemoryPolicy. See LICENSE-Try-Omarchy.
func guestMemory() -> UInt64 {
    let gib: UInt64 = 1 << 30
    let budget = ProcessInfo.processInfo.physicalMemory >= 16 * gib ? 8 * gib : 4 * gib
    return min(budget, VZVirtualMachineConfiguration.maximumAllowedMemorySize)
}

@MainActor
final class Preview: NSObject, NSApplicationDelegate, @preconcurrency VZVirtualMachineDelegate, NSWindowDelegate {
    private let scratch = DisposableVMWorkspace()
    private var machine: VZVirtualMachine?
    private let display = VZVirtualMachineView(frame: NSRect(x: 0, y: 0, width: 1152, height: 648))
    private var window: NSWindow!
    private var quitting = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let bar = NSMenu()
        let appMenu = NSMenu()
        bar.addItem(withTitle: "", action: nil, keyEquivalent: "").submenu = appMenu
        appMenu.addItem(withTitle: "About Try Crux Garden", action: #selector(about), keyEquivalent: "").target = self
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Try Crux Garden", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let viewMenu = NSMenu(title: "View")
        bar.addItem(withTitle: "View", action: nil, keyEquivalent: "").submenu = viewMenu
        viewMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f").keyEquivalentModifierMask = [.control, .command]
        NSApp.mainMenu = bar
        window = NSWindow(contentRect: display.frame, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.title = "Try Crux Garden"
        window.contentAspectRatio = NSSize(width: 16, height: 9)
        window.contentMinSize = NSSize(width: 640, height: 360)
        window.backgroundColor = .black
        window.delegate = self
        window.contentView = display
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        do {
            let scratchURL = try scratch.prepare()
            let config = VZVirtualMachineConfiguration()
            let efi = VZEFIBootLoader()
            efi.variableStore = try VZEFIVariableStore(creatingVariableStoreAt: scratchURL.appendingPathComponent("efi"))
            config.bootLoader = efi
            config.cpuCount = min(8, ProcessInfo.processInfo.processorCount, VZVirtualMachineConfiguration.maximumAllowedCPUCount)
            config.memorySize = guestMemory()
            let graphics = VZVirtioGraphicsDeviceConfiguration()
            graphics.scanouts = [VZVirtioGraphicsScanoutConfiguration(widthInPixels: 1280, heightInPixels: 720)]
            config.graphicsDevices = [graphics]
            config.keyboards = [VZUSBKeyboardConfiguration()]
            config.pointingDevices = [VZUSBScreenCoordinatePointingDeviceConfiguration()]
            config.entropyDevices = [VZVirtioEntropyDeviceConfiguration()]
            guard let url = Bundle.main.url(forResource: "Crux-Garden-USB-arm64", withExtension: "img") else {
                throw CocoaError(.fileNoSuchFile)
            }
            let disk = try VZDiskImageStorageDeviceAttachment(url: url, readOnly: true)
            config.storageDevices = [VZVirtioBlockDeviceConfiguration(attachment: disk)]
            try config.validate()
            let vm = VZVirtualMachine(configuration: config)
            machine = vm
            vm.delegate = self
            display.virtualMachine = vm
            display.capturesSystemKeys = false
            window.makeFirstResponder(display)
            vm.start { result in
                if case let .failure(error) = result { self.fail(error) }
            }
        } catch { fail(error) }
    }

    @objc func about() {
        let alert = NSAlert()
        alert.messageText = "Try Crux Garden"
        alert.informativeText = "Botanical Plasma  ·  ARM64 preview\n\nPress Space to visit Gyro and Esc to return Home. The conversation is scripted.\n\nThis offline VM keeps changes in memory until you quit. It cannot see your Mac’s files.\n\nIncludes code from Try Omarchy under the MIT license."
        alert.runModal()
    }

    func fail(_ error: Error) {
        let alert = NSAlert(error: error)
        alert.messageText = "Crux Garden couldn’t start"
        alert.informativeText = error.localizedDescription
        alert.runModal()
        NSApp.terminate(nil)
    }
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }
    func guestDidStop(_ virtualMachine: VZVirtualMachine) {
        if !quitting { NSApp.terminate(nil) }
    }
    func virtualMachine(_ virtualMachine: VZVirtualMachine, didStopWithError error: Error) {
        if !quitting { fail(error) }
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard !quitting, let vm = machine, vm.canStop else { return .terminateNow }
        quitting = true
        vm.stop { _ in sender.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }
    func applicationWillTerminate(_ notification: Notification) {
        display.virtualMachine = nil
        machine = nil
        scratch.remove()
    }
}
let app = NSApplication.shared
let preview = Preview()
app.delegate = preview
app.setActivationPolicy(.regular)
app.run()
