import Foundation

var current = SIMD4<Float>.zero
var rows: [[Any]] = []
for choice in GardenWeather.allCases + [.clear] {
  let start = current
  let reduced = choice.advance(start, seconds: 0, immediate: true)
  for frame in 1...30 {
    current = choice.advance(current, seconds: 1 / 30, immediate: false)
    if frame == 1 && start != reduced { precondition(current != start && current != reduced) }
    precondition(current.w == 0)
  }
  precondition(current == reduced)
  rows.append([choice.rawValue, current.x, current.y, current.z])
}
print(String(decoding: try JSONSerialization.data(withJSONObject: rows), as: UTF8.self))
