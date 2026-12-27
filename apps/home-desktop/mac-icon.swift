// Build-time only. Use the Xcode SDK on both Mac architectures so packaging
// never has to build a separate image-processing toolchain from source.
import CoreGraphics
import Foundation
import ImageIO

func fail(_ reason: String) -> Never {
    FileHandle.standardError.write(Data("Mac icon: \(reason)\n".utf8))
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 3 else { fail("expected a mark and an output iconset") }
let mark = URL(fileURLWithPath: args[1])
let directory = URL(fileURLWithPath: args[2], isDirectory: true)
guard let source = CGImageSourceCreateWithURL(mark as CFURL, nil),
      let gyro = CGImageSourceCreateImageAtIndex(source, 0, nil),
      gyro.width == 1024, gyro.height == 1024 else { fail("expected a 1024 × 1024 mark") }

func canvas(_ size: Int) -> CGContext {
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                                  bytesPerRow: 0, space: space,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { fail("could not allocate bitmap") }
    context.interpolationQuality = .high
    return context
}

// Keep the shared Home and Installer artwork and placement in 1024px units.
let master = canvas(1024)
master.setFillColor(red: 7/255, green: 27/255, blue: 23/255, alpha: 1)
master.addPath(CGPath(roundedRect: CGRect(x: 48, y: 48, width: 928, height: 928),
                      cornerWidth: 205, cornerHeight: 205, transform: nil))
master.fillPath()
master.draw(gyro, in: CGRect(x: 146, y: 146, width: 732, height: 732))
guard let icon = master.makeImage() else { fail("could not render master") }

try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
for points in [16, 32, 128, 256, 512] {
    for scale in 1...2 {
        let pixels = points * scale
        let suffix = scale == 1 ? "" : "@2x"
        let file = directory.appendingPathComponent("icon_\(points)x\(points)\(suffix).png")
        let context = canvas(pixels)
        context.draw(icon, in: CGRect(x: 0, y: 0, width: pixels, height: pixels))
        guard let image = context.makeImage(),
              let output = CGImageDestinationCreateWithURL(file as CFURL, "public.png" as CFString, 1, nil)
        else { fail("could not prepare \(file.lastPathComponent)") }
        CGImageDestinationAddImage(output, image, nil)
        guard CGImageDestinationFinalize(output) else { fail("could not write \(file.lastPathComponent)") }
    }
}
