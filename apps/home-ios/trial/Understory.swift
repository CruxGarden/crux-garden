import MetalKit
import SwiftUI

struct LightingStyle: Decodable {
  let name, panel, action, field, ink, rest: String
  let light: [Float]
  static let all: [String: LightingStyle] = {
    guard let url = Bundle.main.url(forResource: "lighting", withExtension: "json"),
      let source = try? Data(contentsOf: url),
      let styles = try? JSONDecoder().decode([String: LightingStyle].self, from: source)
    else { return [:] }
    return styles.filter { $0.value.light.count == 6 }
  }()
  static let night =
    all["night"]
    ?? LightingStyle(
      name: "Night", panel: "183430", action: "406456", field: "081e1e", ink: "edf9f4",
      rest: "2a463f", light: [0, 0, 0.08, 0.28, 0.22, 0])
  func color(_ key: KeyPath<LightingStyle, String>) -> Color {
    let value = Int(self[keyPath: key], radix: 16) ?? 0
    return Color(
      red: Double(value >> 16) / 255, green: Double((value >> 8) & 255) / 255,
      blue: Double(value & 255) / 255)
  }
}

/// One background renderer for all the paired views. SwiftUI owns the controls.
struct Understory: UIViewRepresentable {
  var hero: Bool
  var center: CGFloat
  var lighting = LightingStyle.night
  var weather = GardenWeather.clear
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
    renderer.center = center
    renderer.targetLight = lighting.light
    renderer.weather = weather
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
    var hero = false
    var center: CGFloat = 0
    var reduced = false
    var targetLight = LightingStyle.night.light
    var light = LightingStyle.night.light
    var weather = GardenWeather.clear
    private var climate = SIMD4<Float>.zero
    private var elapsed: Float = 0
    private var visibility: Float = 0
    private var queue: MTLCommandQueue?
    private var pipeline: MTLRenderPipelineState?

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
      if pipeline != nil && queue != nil { view.delegate = self }
    }

    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

    func draw(in view: MTKView) {
      let bounds = view.bounds.size
      guard bounds.width > 0 && bounds.height > 0, let pipeline else { return }
      let scale = min(view.contentScaleFactor, sqrt(900000 / (bounds.height * bounds.width)))
      let size = CGSize(
        width: (bounds.width * scale).rounded(), height: (bounds.height * scale).rounded())
      if view.drawableSize != size { view.drawableSize = size }
      guard let cmd = queue?.makeCommandBuffer(), let pass = view.currentRenderPassDescriptor,
        let drawable = view.currentDrawable,
        let encoder = cmd.makeRenderCommandEncoder(descriptor: pass)
      else { return }
      let now = CACurrentMediaTime()
      let dt = Float(min(0.08, now - (last ?? now)))
      let target: Float = hero ? 1 : 0
      visibility =
        reduced || last == nil ? target : visibility + (target - visibility) * (1 - exp(-14 * dt))
      if !reduced { elapsed += dt }
      for i in light.indices {
        light[i] =
          reduced || last == nil
          ? targetLight[i] : light[i] + (targetLight[i] - light[i]) * (1 - exp(-7 * dt))
      }
      climate = weather.advance(climate, seconds: dt, immediate: reduced || last == nil)
      last = now
      let radius = Float(min(74, bounds.width * 0.18) * scale) * visibility
      let y = Float((center) / bounds.height)
      let uniforms = [
        SIMD4<Float>(Float(size.width), Float(size.height), elapsed, radius > 3 ? radius : 0),
        SIMD4<Float>(0.5, y, light[0], light[1]),
        SIMD4<Float>(light[2], light[3], light[4], light[5]),
        climate,
      ]
      encoder.setRenderPipelineState(pipeline)
      uniforms.withUnsafeBytes { bytes in
        encoder.setFragmentBytes(bytes.baseAddress!, length: bytes.count, index: 0)
      }
      encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
      encoder.endEncoding()
      cmd.present(drawable)
      cmd.commit()
    }
  }
}
