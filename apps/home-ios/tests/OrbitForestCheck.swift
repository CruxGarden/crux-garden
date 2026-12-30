// Host check on a Metal Mac. Compile with trial/OrbitForest.swift and run
// from the workspace root. No device, Home, or user preferences are needed.
import MetalPerformanceShaders

@main struct OrbitForestCheck {
  static func main() throws {
    guard let device = MTLCreateSystemDefaultDevice(), MPSSupportsMTLDevice(device),
          let queue = device.makeCommandQueue() else { fatalError("Metal is required") }
    let source = try String(contentsOfFile: "apps/home-ios/trial/Plasma.msl", encoding: .utf8)
    let library = try device.makeLibrary(source: source, options: nil)
    let scene = MTLRenderPipelineDescriptor()
    scene.vertexFunction = library.makeFunction(name: "gardenVertex")
    scene.fragmentFunction = library.makeFunction(name: "main0")
    scene.colorAttachments[0].pixelFormat = .bgra8Unorm
    let orbit = OrbitForest.pipeline(device: device, scene: scene)!
    precondition(!scene.colorAttachments[0].isBlendingEnabled)
    let normal = try device.makeRenderPipelineState(descriptor: scene)
    struct Preset: Decodable { let light: [Float] }
    let url = URL(fileURLWithPath: "apps/home-scene/lighting.json")
    let presets = try JSONDecoder().decode([String: Preset].self, from: Data(contentsOf: url))
    let phone = OrbitForest.renderSize(for: CGSize(width: 900, height: 1950))
    precondition(phone == CGSize(width: 384, height: 832))
    for (w, h, mood) in [(320, 688, "day"), (384, 177, "night")] {
      let light = presets[mood]!.light
      let uniforms = [SIMD4<Float>(Float(w), Float(h), 1, 0),
                      SIMD4<Float>(0.5, 0.2, light[0], light[1]),
                      SIMD4<Float>(light[2], light[3], light[4], light[5]), .zero]
      let size = CGSize(width: w, height: h)
      precondition(OrbitForest.renderSize(for: size) == size)
      let forest = OrbitForest(device: device, format: .bgra8Unorm, size: size)!
      precondition(forest.matches(size) && !forest.matches(CGSize(width: h, height: w)))
      precondition(abs(forest.blur.sigma / Float(w) - 0.0075) < 0.00001)
      precondition(forest.blur.edgeMode == .clamp)
      let output = MTLTextureDescriptor.texture2DDescriptor(
        pixelFormat: .bgra8Unorm, width: w, height: h, mipmapped: false)
      output.storageMode = .shared
      output.usage = [.renderTarget, .shaderWrite]
      let destination = device.makeTexture(descriptor: output)!
      func render(_ soften: Bool) -> [UInt8] {
        let cmd = queue.makeCommandBuffer()!
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = soften ? forest.texture : destination
        pass.colorAttachments[0].storeAction = .store
        let encoder = cmd.makeRenderCommandEncoder(descriptor: pass)!
        encoder.setRenderPipelineState(soften ? orbit : normal)
        if soften { forest.shade(encoder) }
        uniforms.withUnsafeBytes { encoder.setFragmentBytes($0.baseAddress!, length: $0.count, index: 0) }
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
        if soften {
          forest.blur.encode(commandBuffer: cmd, sourceTexture: forest.texture, destinationTexture: destination)
        }
        cmd.commit()
        cmd.waitUntilCompleted()
        precondition(cmd.status == .completed)
        var bytes = [UInt8](repeating: 0, count: 4*w*h)
        destination.getBytes(&bytes, bytesPerRow: 4*w, from: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0)
        return bytes
      }
      let before = render(false), after = render(true)
      precondition(render(false) == before, "Returning from Orbit changed the normal scene")
      var normalSum = 0, orbitSum = 0, normalEdges = 0, orbitEdges = 0
      for i in before.indices {
        if i % 4 == 3 {
          precondition(after[i] == 255)
          continue
        }
        normalSum += Int(before[i])
        orbitSum += Int(after[i])
        if i % (w*4) >= 4 {
          normalEdges += abs(Int(before[i]) - Int(before[i - 4]))
          orbitEdges += abs(Int(after[i]) - Int(after[i - 4]))
        }
      }
      let level = Double(orbitSum) / Double(normalSum)
      let edges = Double(orbitEdges) / Double(normalEdges)
      print("Orbit \(mood) \(w)x\(h) brightness \(level), horizontal contrast \(edges)")
      precondition(abs(level - 0.74) < 0.02 && edges < 0.74, "Forest must be darker and softer")
    }
  }
}
