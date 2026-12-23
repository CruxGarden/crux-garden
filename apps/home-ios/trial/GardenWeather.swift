import Foundation

enum GardenWeather: String, CaseIterable {
  case clear = "Clear", rain = "Rain", storm = "Storm", snow = "Snow"

  var climate: SIMD4<Float> {
    switch self {
    case .clear: .zero
    case .rain: SIMD4(1, 0, 0, 0)
    case .storm: SIMD4(0, 1, 0, 0)
    case .snow: SIMD4(0, 0, 1, 0)
    }
  }

  // Settle in roughly one second, including a change partway through a fade.
  func advance(_ current: SIMD4<Float>, seconds: Float, immediate: Bool) -> SIMD4<Float> {
    let target = climate
    if immediate || current == target { return target }
    let next = target + (current - target) * exp(-6 * seconds)
    return (0..<3).allSatisfy { abs(next[$0] - target[$0]) < 0.003 } ? target : next
  }
}
