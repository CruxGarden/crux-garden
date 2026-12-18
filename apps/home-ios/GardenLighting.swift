/// Civil time at the display. Local time follows the clock, including after a preset.
public enum GardenLighting: String, CaseIterable {
    case local = "Local time", dawn = "Dawn", day = "Daylight"
    case twilight = "Twilight", night = "Night", midnight = "Midnight"

    public func hour(localHour: Double) -> Double {
        switch self {
        case .local: return localHour
        case .dawn: return 5.75
        case .day: return 12.5
        case .twilight: return 19.25
        case .night: return 22
        case .midnight: return 0
        }
    }
}
