import Foundation

/// Civil time at the display. Local time follows the clock, including after a preset.
public enum GardenLighting: String, CaseIterable {
    case local = "Local time", dawn = "Dawn", day = "Daylight"
    case twilight = "Twilight", evening = "Evening", night = "Night", midnight = "Midnight"

    // Keep the paired client's existing preference keys independent of labels.
    var key: String {
        switch self {
        case .local: "local"
        case .dawn: "dawn"
        case .day: "day"
        case .twilight: "twilight"
        case .evening: "evening"
        case .night: "night"
        case .midnight: "midnight"
        }
    }

    public func hour(localHour: Double) -> Double {
        switch self {
        case .local: return localHour
        case .dawn: return 5.75
        case .day: return 12.5
        case .twilight: return 19.25
        case .evening: return 20.5
        case .night: return 22
        case .midnight: return 0
        }
    }
}

struct GardenPalette: Decodable {
    struct Swatch: Decodable {
        let rgb: UInt32
        init(from decoder: Decoder) throws {
            let input = try decoder.singleValueContainer()
            let hex = try input.decode(String.self)
            guard hex.count == 6, let value = UInt32(hex, radix: 16) else {
                throw DecodingError.dataCorruptedError(in: input, debugDescription: "Expected RRGGBB")
            }
            rgb = value
        }
    }
    let panel, action, field, ink, quiet, rest, active, activeInk, hover, pressed: Swatch

    static func buttonDetail(enabled: Bool, focused: Bool) -> KeyPath<GardenPalette, Swatch> {
        enabled && focused ? \.activeInk : \.quiet
    }

    // Atlas captions sit outside the pearl's keyboard focus fill.
    static let atlasCaption = (ink: \GardenPalette.ink, fill: \GardenPalette.field)
}

struct SolarStop: Decodable {
    let hour: Double
    let key: String

    init(from decoder: Decoder) throws {
        var row = try decoder.unkeyedContainer()
        hour = try row.decode(Double.self)
        key = try row.decode(String.self)
    }
}

/// Share one eased fraction between the scene and the weather-adjusted sRGB surfaces.
struct SolarBlend {
    let first, last: String
    let fraction: Double

    init(_ stops: [SolarStop], hour: Double) {
        let index = stops.indices.dropFirst().first { hour <= stops[$0].hour }!
        let a = stops[index - 1], b = stops[index]
        first = a.key
        last = b.key
        let u = (hour - a.hour) / (b.hour - a.hour)
        fraction = u * u * (3 - 2 * u)
    }

    func scene(_ a: [Float], _ b: [Float]) -> [Float] {
        if fraction == 1 { return b }
        return zip(a, b).map { $0 + ($1 - $0) * Float(fraction) }
    }

    func rgb(_ a: UInt32, _ b: UInt32) -> UInt32 {
        var result: UInt32 = 0
        for shift in [16, 8, 0] {
            let start = Double((a >> shift) & 255)
            let end = Double((b >> shift) & 255)
            result |= UInt32((start + (end - start) * fraction).rounded()) << shift
        }
        return result
    }
}
