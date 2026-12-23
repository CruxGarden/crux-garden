// Run on macOS after exporting the paired iOS trial screenshots.
import Foundation
import ImageIO

struct Preset: Decodable {
    let name: String
    let weather: [String: Surfaces]
    let clear: Surfaces
    enum CodingKeys: CodingKey { case name, weather }
    init(from decoder: Decoder) throws {
        let data = try decoder.container(keyedBy: CodingKeys.self)
        name = try data.decode(String.self, forKey: .name)
        weather = try data.decode([String: Surfaces].self, forKey: .weather)
        clear = try Surfaces(from: decoder)
    }
}

struct Surfaces: Decodable {
    let panel, field, rest, action, ink: String
}

let source = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let presets = try JSONDecoder().decode([String: Preset].self, from: source)
let folder = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)

enum Sample { case library, heading, selectedAgenda, deviceName, deviceButton }

func check(_ name: String, _ colors: Surfaces, _ sample: Sample = .library) {
    let url = folder.appendingPathComponent(name + ".png")
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
          let space = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(data: nil, width: image.width, height: image.height,
                                  bitsPerComponent: 8, bytesPerRow: image.width * 4, space: space,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
          let pixels = context.data?.assumingMemoryBound(to: UInt32.self)
    else { fatalError("Cannot read \(name) in sRGB") }

    // Honor the embedded display profile. Allow a one-step rounding error
    // per channel when the 8-bit screenshot was captured in Display P3.
    context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    let area = image.width * image.height
    var counts: [UInt32: Int] = [:]
    for i in 0..<area {
        counts[pixels[i].bigEndian >> 8, default: 0] += 1
    }
    func require(_ role: String, _ hex: String, _ minimum: Double) {
        let color = UInt32(hex, radix: 16)!
        func range(_ shift: Int) -> ClosedRange<UInt32> {
            let channel = (color >> shift) & 255
            return (channel == 0 ? 0 : channel - 1)...min(255, channel + 1)
        }
        var count = 0
        for r in range(16) {
            for g in range(8) {
                for b in range(0) {
                    count += counts[(r << 16) | (g << 8) | b, default: 0]
                }
            }
        }
        precondition(Double(count) >= minimum * Double(area),
                     "\(name) missing \(role) #\(hex)")
    }
    // Scale with the capture. Require broad flat fills, not isolated dots
    // of a similar color in the scene. Each crop must also contain
    // its own text in the expected ink.
    switch sample {
    case .library:
        require("panel", colors.panel, 0.05)
        require("field", colors.field, 0.002)
        require("rest", colors.rest, 0.002)
        require("action", colors.action, 0.002)
    case .heading:
        require("panel", colors.panel, 0.35)
    case .selectedAgenda:
        require("action", colors.action, 0.35)
    case .deviceName:
        require("field", colors.field, 0.35)
    case .deviceButton:
        require("rest", colors.rest, 0.35)
    }
    require("ink", colors.ink, sample == .library ? 0.00005 : 0.003)
}

func checkCalendar(_ colors: Surfaces, suffix: String = "") {
    check("calendar-title" + suffix, colors, .heading)
    check("calendar-agenda" + suffix, colors, .selectedAgenda)
}

if CommandLine.arguments.contains("--calendar") {
    checkCalendar(presets["day"]!.clear)
    print("Verified iOS Calendar Daylight panel, heading and selected Agenda tab.")
} else if CommandLine.arguments.contains("--all-weather") {
    var verifiedLibrary = Set<String>()
    var verifiedCalendar = Set<String>()
    var verifiedSmart = Set<String>()
    for preset in presets.values {
        var conditions = preset.weather
        conditions["clear"] = preset.clear
        for (condition, palette) in conditions {
            let suffix = "-" + preset.name + "-" + condition.capitalized
            check("lighting" + suffix, palette)
            verifiedLibrary.insert(suffix)
            checkCalendar(palette, suffix: suffix)
            verifiedCalendar.insert(suffix)
            check("smart-title" + suffix, palette, .heading)
            check("smart-study" + suffix, palette, .deviceName)
            check("smart-button" + suffix, palette, .deviceButton)
            verifiedSmart.insert(suffix)
        }
    }
    print("LIGHTING_UI [\(verifiedLibrary.count)]")
    print("PAIRED_CALENDAR_COLORS [\(verifiedCalendar.count)]")
    print("PAIRED_SMART_COLORS [\(verifiedSmart.count)]")
} else {
    for preset in presets.values { check("lighting-" + preset.name, preset.clear) }
    let night = presets["night"]!
    for (condition, palette) in night.weather { check("weather-" + condition.capitalized, palette) }
    check("weather-Clear", night.clear)
    print("Verified iOS Library colors across \(presets.count) lighting presets and Night weather choices.")
}
