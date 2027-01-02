import SwiftUI

/// Home chooses a symbol. Paths and paint always come from the installed app.
struct PlasmaMark: View {
  let symbol: String
  let folder: Bool
  let style: LightingStyle

  private enum Finish: String, Decodable { case body, fold, shade, light, line, pearl }

  private struct Layer: Decodable {
    let finish: Finish
    let path: Path
    let width: CGFloat

    private enum Keys: CodingKey { case finish, d, width, x, y, r }

    init(from decoder: Decoder) throws {
      let data = try decoder.container(keyedBy: Keys.self)
      finish = try data.decode(Finish.self, forKey: .finish)
      if finish == .pearl {
        let x = try data.decode(CGFloat.self, forKey: .x)
        let y = try data.decode(CGFloat.self, forKey: .y)
        let r = try data.decode(CGFloat.self, forKey: .r)
        path = Path(ellipseIn: CGRect(x: x - r, y: y - r, width: 2*r, height: 2*r))
        width = 0
        return
      }
      width = try data.decode(CGFloat.self, forKey: .width)
      // The shared artwork uses explicit absolute commands on a 100-point square.
      let scanner = Scanner(string: try data.decode(String.self, forKey: .d))
      func point() throws -> CGPoint {
        guard let x = scanner.scanDouble(), let y = scanner.scanDouble()
        else { throw CocoaError(.fileReadCorruptFile) }
        return CGPoint(x: x, y: y)
      }
      var shape = Path()
      while !scanner.isAtEnd {
        switch scanner.scanCharacter() {
        case "M": shape.move(to: try point())
        case "L": shape.addLine(to: try point())
        case "Q":
          let control = try point()
          shape.addQuadCurve(to: try point(), control: control)
        case "C":
          let a = try point(), b = try point()
          shape.addCurve(to: try point(), control1: a, control2: b)
        case "Z": shape.closeSubpath()
        default: throw CocoaError(.fileReadCorruptFile)
        }
      }
      path = shape
    }
  }

  private static let artwork: [String: [Layer]] = {
    guard let url = Bundle.main.url(forResource: "plasma-icons", withExtension: "json"),
          let data = try? Data(contentsOf: url),
          let paths = try? JSONDecoder().decode([String: [Layer]].self, from: data),
          paths["folder"] != nil, paths["file"] != nil
    else { preconditionFailure("The app requires a complete plasma-icons.json") }
    return paths
  }()

  var body: some View {
    let layers = Self.artwork[symbol] ?? Self.artwork[folder ? "folder" : "file"]!
    let ink = style.color(\.ink), active = style.color(\.active)
    let mint = plasmaHues[0], blue = plasmaHues[1]
    let rim = GraphicsContext.Shading.linearGradient(
      Gradient(colors: [ink, mint, active, blue, ink]),
      startPoint: CGPoint(x: 10, y: 12), endPoint: CGPoint(x: 84, y: 92))
    Canvas { context, size in
      context.scaleBy(x: size.width / 100, y: size.height / 100)
      for layer in layers {
        let top: Color
        switch layer.finish {
        case .pearl:
          let rect = layer.path.boundingRect
          let r = rect.width / 2
          let halo = Path(ellipseIn: rect.insetBy(dx: -2*r, dy: -2*r))
          context.fill(halo, with: .radialGradient(
            Gradient(colors: [mint.opacity(0.61), .clear]),
            center: CGPoint(x: rect.midX, y: rect.midY), startRadius: 0, endRadius: 3*r))
          context.fill(layer.path, with: .radialGradient(
            Gradient(colors: [ink, mint, blue]),
            center: CGPoint(x: rect.midX - 0.28*r, y: rect.midY - 0.34*r),
            startRadius: 0, endRadius: 1.36*r))
          continue
        case .line: top = .clear
        case .light: top = ink
        case .fold: top = active
        case .body: top = style.color(\.action)
        case .shade: top = style.color(\.panel)
        }
        if layer.finish != .line {
          let bottom = layer.finish == .light ? active : style.color(\.field)
          let alpha = layer.finish == .shade ? 0.91 : 0.8
          context.fill(layer.path, with: .linearGradient(
            Gradient(colors: [top.opacity(alpha), bottom.opacity(alpha)]),
            startPoint: CGPoint(x: 20, y: 10), endPoint: CGPoint(x: 64, y: 90)))
        }
        context.stroke(layer.path, with: rim,
                       style: StrokeStyle(lineWidth: layer.width, lineCap: .round, lineJoin: .round))
      }
    }
    .saturation(1 - 0.42 * max(0, Double(style.light[5]) - 1))
  }
}
