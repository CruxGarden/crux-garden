import MetalPerformanceShaders

/// Render the forest only. The pager, captions and controls stay in SwiftUI.
struct OrbitForest {
  static let brightness: Float = 0.74
  static let blurFraction: Float = 0.0075
  // The blur removes fine detail. Keep the expensive scene below its usual
  // pixel budget and reuse the texture for every frame at this size.
  private static let maximumWidth: CGFloat = 384

  static func renderSize(for size: CGSize) -> CGSize {
    guard size.width > maximumWidth else { return size }
    return CGSize(width: maximumWidth, height: max(1, (size.height * maximumWidth / size.width).rounded()))
  }

  let texture: MTLTexture
  let blur: MPSImageGaussianBlur

  static func pipeline(device: MTLDevice, scene: MTLRenderPipelineDescriptor) -> MTLRenderPipelineState? {
    guard MPSSupportsMTLDevice(device),
          let descriptor = scene.copy() as? MTLRenderPipelineDescriptor,
          let color = descriptor.colorAttachments[0] else { return nil }
    // Multiply RGB during the existing render pass. Alpha stays opaque.
    color.isBlendingEnabled = true
    color.sourceRGBBlendFactor = .blendColor
    color.destinationRGBBlendFactor = .zero
    return try? device.makeRenderPipelineState(descriptor: descriptor)
  }

  init?(device: MTLDevice, format: MTLPixelFormat, size: CGSize) {
    let descriptor = MTLTextureDescriptor.texture2DDescriptor(
      pixelFormat: format, width: Int(size.width), height: Int(size.height), mipmapped: false)
    descriptor.storageMode = .private
    descriptor.usage = [.renderTarget, .shaderRead]
    guard let texture = device.makeTexture(descriptor: descriptor) else { return nil }
    self.texture = texture
    blur = MPSImageGaussianBlur(device: device, sigma: Float(texture.width) * Self.blurFraction)
    blur.edgeMode = .clamp
  }

  func matches(_ size: CGSize) -> Bool {
    texture.width == Int(size.width) && texture.height == Int(size.height)
  }

  func shade(_ encoder: MTLRenderCommandEncoder) {
    let level = Self.brightness
    encoder.setBlendColor(red: level, green: level, blue: level, alpha: 1)
  }
}
