import Foundation

@main struct ImportBatchCheck {
  static func main() throws {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: dir) }
    let source = dir.appendingPathComponent("source"), body = dir.appendingPathComponent("body")
    let empty = Data(), large = Data((0...131072).map { UInt8(truncatingIfNeeded: $0) }), one = Data([255])
    func stage(_ files: [(Int, Data)]) throws -> Bool {
      try Data().write(to: body)
      let output = try FileHandle(forWritingTo: body)
      defer { try? output.close() }
      for (size, bytes) in files {
        try bytes.write(to: source)
        let input = try FileHandle(forReadingFrom: source)
        defer { try? input.close() }
        guard try PairedImport.stage(input, size: size, into: output) else { return false }
      }
      try output.synchronize()
      let stored = try Data(contentsOf: body)
      precondition(stored == files.reduce(Data()) { $0 + $1.1 })
      return true
    }
    let complete = try [
      stage([(0, empty), (0, empty)]),
      stage([(0, empty), (large.count, large), (1, one), (0, empty)]),
      stage([(large.count - 1, large)]), stage([(2, one)]), stage([(0, one)]),
      stage([(large.count, large), (0, one)])
    ]
    print("IMPORT_BATCH", complete)
  }
}
