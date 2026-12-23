import Foundation

@main
struct SolarCheck {
    static func main() throws {
        let source = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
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
        let samples: [[Any]] = [1.5, 4.375, 6.4375, 7.125, 12.5, 18.5625, 20.625, 23.0].map { hour in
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
