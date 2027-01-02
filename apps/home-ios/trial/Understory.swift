import MetalKit
import SwiftUI

/// The bundled Qt palette already includes the weather adjustment. Never
/// blend an extra veil of scene color into a panel or control.
struct LightingStyle: Decodable {
  typealias Palette = GardenPalette
  private struct Weather: Decodable {
    let rain, storm, snow: Palette
  }
  let name: String
  private(set) var light, forest: [Float]
  private var colors: Palette
  private var transition: (SolarBlend, Palette)?
  private let weather: Weather
  private enum CodingKeys: CodingKey { case name, light, weather, forest }

  init(from decoder: Decoder) throws {
    let data = try decoder.container(keyedBy: CodingKeys.self)
    name = try data.decode(String.self, forKey: .name)
    light = try data.decode([Float].self, forKey: .light)
    forest = try data.decode([Float].self, forKey: .forest)
    colors = try Palette(from: decoder)
    weather = try data.decode(Weather.self, forKey: .weather)
  }

  private static let stops: [SolarStop] = {
    guard let url = Bundle.main.url(forResource: "solar", withExtension: "json"),
      let source = try? Data(contentsOf: url),
      let rows = try? JSONDecoder().decode([SolarStop].self, from: source),
      rows.first?.hour == 0, rows.last?.hour == 24,
      zip(rows, rows.dropFirst()).allSatisfy({ $0.hour < $1.hour }),
      rows.allSatisfy({ all[$0.key] != nil })
    else { preconditionFailure("The app requires a complete solar.json") }
    return rows
  }()
  private static let keys = ["dawn", "day", "twilight", "evening", "night", "midnight"]
  static let all: [String: LightingStyle] = {
    guard let url = Bundle.main.url(forResource: "lighting", withExtension: "json"),
      let source = try? Data(contentsOf: url),
      let styles = try? JSONDecoder().decode([String: LightingStyle].self, from: source),
      keys.allSatisfy({ styles[$0]?.light.count == 6 && styles[$0]?.forest.count == 5 })
    else { preconditionFailure("The app requires a complete lighting.json") }
    return styles
  }()
  static let night = all["night"]!

  private func palette(_ weather: GardenWeather) -> Palette {
    switch weather {
    case .clear: colors
    case .rain: self.weather.rain
    case .storm: self.weather.storm
    case .snow: self.weather.snow
    }
  }

  static func clockHour() -> Double {
    let parts = Calendar.autoupdatingCurrent.dateComponents([.hour, .minute, .second], from: Date())
    return Double(parts.hour!) + Double(parts.minute!) / 60 + Double(parts.second!) / 3600
  }

  static func resolve(_ key: String, _ weather: GardenWeather, localHour: Double) -> LightingStyle {
    let mode = GardenLighting.allCases.first { $0.key == key } ?? .night
    let blend = SolarBlend(stops, hour: mode.hour(localHour: localHour))
    let end = all[blend.last]!
    var style = blend.fraction == 1 ? end : all[blend.first]!
    style.colors = style.palette(weather)
    if blend.first != blend.last && blend.fraction > 0 && blend.fraction < 1 {
      style.light = blend.scene(style.light, end.light)
      style.forest = blend.scene(style.forest, end.forest)
      style.transition = (blend, end.palette(weather))
    }
    if weather == .rain || weather == .storm {
      if weather == .storm { style.forest[0] *= 1.28 }
      style.forest[1] *= 0.44
      style.forest[2] *= 0.58
      style.forest[4] = 0
    } else { style.forest[3] = 0 }
    if weather == .snow { style.forest = style.forest.map { $0 * 0.36 } }
    return style
  }

  func color(_ key: KeyPath<Palette, Palette.Swatch>) -> Color {
    let start = colors[keyPath: key].rgb
    let value = transition.map { $0.0.rgb(start, $0.1[keyPath: key].rgb) } ?? start
    return Color(.sRGB, red: Double(value >> 16) / 255,
                 green: Double((value >> 8) & 255) / 255, blue: Double(value & 255) / 255)
  }
}

struct LocalLightingClock: ViewModifier {
  let mood: String
  @Binding var hour: Double
  @Environment(\.scenePhase) private var phase
  private var following: Bool { phase == .active && mood == GardenLighting.local.key }

  func body(content: Content) -> some View {
    content
      .task(id: following) {
        guard following else { return }
        while !Task.isCancelled {
          hour = LightingStyle.clockHour()
          do { try await Task.sleep(for: .seconds(60)) } catch { return }
        }
      }
      .onReceive(NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)) { _ in
        if following { hour = LightingStyle.clockHour() }
      }
  }
}

/// One background renderer for all the paired views. SwiftUI owns the controls.
struct Understory: UIViewRepresentable {
  var hero: Bool
  var center: CGFloat
  var lighting = LightingStyle.night
  var weather = GardenWeather.clear
  var orbit = false
  var still = false, soft = false, slowGyro = false, pearl = false
  @Environment(\.scenePhase) private var phase
  @Environment(\.accessibilityReduceMotion) private var reduced

  func makeUIView(context: Context) -> MTKView {
    let view = MTKView(frame: .zero, device: MTLCreateSystemDefaultDevice())
    view.isUserInteractionEnabled = false
    view.isOpaque = false
    view.backgroundColor = .clear
    view.autoResizeDrawable = false
    view.preferredFramesPerSecond = 30
    view.isPaused = true
    context.coordinator.prepare(view)
    return view
  }

  func updateUIView(_ view: MTKView, context: Context) {
    let renderer = context.coordinator
    renderer.hero = hero
    renderer.orbit = orbit
    renderer.center = center
    renderer.targetLight = lighting.light
    renderer.weather = weather
    renderer.soft = soft
    renderer.slowGyro = slowGyro
    renderer.pearl = pearl
    let reduced = self.reduced || still
    renderer.reduced = reduced
    let pause = reduced || phase != .active || view.delegate == nil
    if view.isPaused != pause { view.isPaused = pause }
    if view.isPaused { renderer.last = nil }
    if view.enableSetNeedsDisplay != reduced { view.enableSetNeedsDisplay = reduced }
    if reduced && phase == .active { view.setNeedsDisplay() }
  }

  static func dismantleUIView(_ view: MTKView, coordinator: Renderer) {
    view.isPaused = true
    view.delegate = nil
  }

  func makeCoordinator() -> Renderer { Renderer() }

  @MainActor final class Renderer: NSObject, MTKViewDelegate {
    var last: CFTimeInterval?
    var soft = false
    var hero = false
    var orbit = false
    var center: CGFloat = 0
    var reduced = false
    var targetLight = LightingStyle.night.light
    var light = LightingStyle.night.light
    var weather = GardenWeather.clear
    private var climate = SIMD4<Float>.zero
    var slowGyro = false, pearl = false
    private var elapsed: Float = 0, gyroTime: Float = 0
    private var visibility: Float = 0
    private var queue: MTLCommandQueue?
    private var pipeline: MTLRenderPipelineState?
    private var orbitPipeline: MTLRenderPipelineState?
    private var forest: OrbitForest?

    func prepare(_ view: MTKView) {
      guard let device = view.device,
        let url = Bundle.main.url(forResource: "Plasma", withExtension: "msl"),
        let source = try? String(contentsOf: url, encoding: .utf8),
        let library = try? device.makeLibrary(source: source, options: nil)
      else { return }
      let desc = MTLRenderPipelineDescriptor()
      desc.vertexFunction = library.makeFunction(name: "gardenVertex")
      desc.fragmentFunction = library.makeFunction(name: "main0")
      desc.colorAttachments[0].pixelFormat = view.colorPixelFormat
      queue = device.makeCommandQueue()
      pipeline = try? device.makeRenderPipelineState(descriptor: desc)
      orbitPipeline = OrbitForest.pipeline(device: device, scene: desc)
      if pipeline != nil && queue != nil { view.delegate = self }
    }

    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

    func draw(in view: MTKView) {
      let bounds = view.bounds.size
      guard bounds.width > 0 && bounds.height > 0, let pipeline else { return }
      let scale = min(view.contentScaleFactor, sqrt((soft ? 260000 : 900000) / (bounds.height * bounds.width)))
      let now = CACurrentMediaTime()
      let dt = Float(min(0.08, now - (last ?? now)))
      let target: Float = hero ? 1 : 0
      visibility =
        reduced || last == nil ? target : visibility + (target - visibility) * (1 - exp(-14 * dt))
      if !reduced {
        elapsed += dt
        gyroTime += dt * (slowGyro ? 0.5 : 1)
      }
      for i in light.indices {
        light[i] =
          reduced || last == nil
          ? targetLight[i] : light[i] + (targetLight[i] - light[i]) * (1 - exp(-7 * dt))
      }
      climate = weather.advance(climate, seconds: dt, immediate: reduced || last == nil)
      last = now
      let radius = Float(min(74, bounds.width * 0.18) * scale) * visibility
      // Let Gyro finish fading before filtering. A reduced-motion change
      // reaches its target immediately, even when only one frame is drawn.
      let gyroRadius: Float = radius > 3 ? radius : 0
      var size = CGSize(width: (bounds.width * scale).rounded(), height: (bounds.height * scale).rounded())
      if orbit && !hero && gyroRadius == 0 && orbitPipeline != nil {
        let target = OrbitForest.renderSize(for: size)
        if forest?.matches(target) != true {
          forest = OrbitForest(device: pipeline.device, format: view.colorPixelFormat, size: target)
        }
        // An unavailable filter or texture leaves the original scene intact.
        if forest != nil { size = target }
      } else {
        forest = nil
      }
      let direct = forest == nil
      if view.framebufferOnly != direct { view.framebufferOnly = direct }
      if view.drawableSize != size { view.drawableSize = size }
      guard let cmd = queue?.makeCommandBuffer(), let pass = view.currentRenderPassDescriptor,
        let drawable = view.currentDrawable else { return }
      if let forest { pass.colorAttachments[0].texture = forest.texture }
      guard let encoder = cmd.makeRenderCommandEncoder(descriptor: pass) else { return }
      let y = Float((center) / bounds.height)
      let uniforms = [
        SIMD4<Float>(Float(size.width), Float(size.height), elapsed, gyroRadius),
        SIMD4<Float>(0.5, y, light[0], light[1]),
        SIMD4<Float>(light[2], light[3], light[4], light[5]),
        climate,
        SIMD4<Float>(gyroTime, pearl ? 0.82 : 0, 0, 0),
      ]
      if let forest, let orbitPipeline {
        encoder.setRenderPipelineState(orbitPipeline)
        forest.shade(encoder)
      } else {
        encoder.setRenderPipelineState(pipeline)
      }
      uniforms.withUnsafeBytes { bytes in
        encoder.setFragmentBytes(bytes.baseAddress!, length: bytes.count, index: 0)
      }
      encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
      encoder.endEncoding()
      if let forest {
        forest.blur.encode(commandBuffer: cmd, sourceTexture: forest.texture,
                           destinationTexture: drawable.texture)
      }
      cmd.present(drawable)
      cmd.commit()
    }
  }
}
