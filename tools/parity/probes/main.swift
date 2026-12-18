import Foundation

var rows: [[Any]] = []
for minutes in [195, 1215] {
    for mode in GardenLighting.allCases {
        rows.append([minutes, mode.rawValue, mode.hour(localHour: Double(minutes) / 60)])
    }
}
print("HOME_LIGHTING", String(decoding: try JSONSerialization.data(withJSONObject: rows), as: UTF8.self))
