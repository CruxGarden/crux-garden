import Foundation

@main
struct SolarCheck {
    static func checkLabels(_ source: Data) throws {
        struct Preset: Decodable { let weather: [String: GardenPalette] }
        let clear = try JSONDecoder().decode([String: GardenPalette].self, from: source)
        let presets = try JSONDecoder().decode([String: Preset].self, from: source)
        let palettes = Array(clear.values) + presets.values.flatMap { $0.weather.values }
        precondition(palettes.count == 24)

        func luminance(_ swatch: GardenPalette.Swatch) -> Double {
            func channel(_ shift: Int) -> Double {
                let x = Double((swatch.rgb >> shift) & 255) / 255
                return x <= 0.04045 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
        }
        func readable(_ text: GardenPalette.Swatch, on fill: GardenPalette.Swatch) -> Bool {
            let a = luminance(text), b = luminance(fill)
            return (max(a, b) + 0.05) / (min(a, b) + 0.05) >= 4.5
        }
        let detail = GardenPalette.buttonDetail(enabled: true, focused: true)
        let caption = GardenPalette.atlasCaption
        precondition(detail == \.activeInk && caption.ink == \.ink && caption.fill == \.field)
        precondition(GardenPalette.buttonDetail(enabled: true, focused: false) == \.quiet)
        precondition(GardenPalette.buttonDetail(enabled: false, focused: true) == \.quiet)
        for palette in palettes {
            precondition(readable(palette[keyPath: detail], on: palette.active), "Files path contrast")
            precondition(readable(palette[keyPath: caption.ink], on: palette[keyPath: caption.fill]), "Atlas contrast")
        }
    }

    static func main() throws {
        let url = URL(fileURLWithPath: CommandLine.arguments[1])
        try checkLabels(Data(contentsOf: url.deletingLastPathComponent().appendingPathComponent("lighting.json")))
        let source = try Data(contentsOf: url)
        let stops = try JSONDecoder().decode([SolarStop].self, from: source)
        func sky(_ hour: Double, _ mode: GardenLighting = .local) -> SolarBlend {
            SolarBlend(stops, hour: mode.hour(localHour: hour))
        }
        for mode in GardenLighting.allCases where mode != .local {
            let held = sky(4.5, mode)
            let observed = held.fraction == 0 ? held.first : held.last
            precondition(observed == mode.key && (held.fraction == 1 || held.fraction == 0))
            precondition(mode.hour(localHour: 4.5) == mode.hour(localHour: 23))
        }
        let samples: [[Any]] = [1.5, 3.75, 5.125, 6.4375, 7.125, 12.5, 18.5625, 19.875, 21.25, 23.0].map { hour in
            let value = sky(hour)
            return [value.first, value.last, value.fraction]
        }
        print("HOME_SOLAR", String(decoding: try JSONSerialization.data(withJSONObject: samples), as: UTF8.self))
        let middle = sky(7.125)
        precondition(middle.first == "dawn" && middle.last == "day" && middle.fraction == 0.5)
        precondition(middle.rgb(0x513e49, 0x405942) == 0x494c46)
        precondition(middle.scene([1, 0, 0, 0, 1, 1], [0, 1, 0, 0, 1, 0]) == [0.5, 0.5, 0, 0, 1, 0.5])
        precondition(sky(6.4375).fraction == 0.15625)
        precondition(sky(23).first == "night" && sky(23).last == "midnight")
        precondition(sky(24).last == "midnight" && sky(24).fraction == 1)
        precondition(sky(0).first == "midnight" && sky(0).fraction == 0)
        precondition(sky(1.5).last == "night" && sky(1.5).fraction == 0.5)
    }
}
