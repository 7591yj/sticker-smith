// Developer experiment only. Pass finished, trimmed sticker WebMs, never full sources.
import Foundation
import Vision

struct Entry: Decodable {
    let name: String
    let emoji: String
}

let catalog = try JSONDecoder().decode([Entry].self, from: Data(contentsOf:
    URL(fileURLWithPath: "packages/shared/src/emojiCatalogData.json")))
let byName = Dictionary(grouping: catalog, by: { $0.name.lowercased() })

func evaluate(_ file: String) throws -> [String] {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: directory) }

    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    process.arguments = ["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file",
                         "-f", "webm", "-i", URL(fileURLWithPath: file).path,
                         "-vf", "scale=224:224:force_original_aspect_ratio=decrease",
                         "-fps_mode", "passthrough", "-frames:v", "91", directory.path + "/%03d.png"]
    try process.run()
    process.waitUntilExit()
    let frames = try FileManager.default.contentsOfDirectory(atPath: directory.path).sorted()
    guard process.terminationStatus == 0, (3...90).contains(frames.count) else {
        return []
    }

    var scores = [String: Float]()
    for part in [1, 3, 5] {
        let index = frames.count * part / 6
        let request = VNClassifyImageRequest()
        let handler = VNImageRequestHandler(url: directory.appendingPathComponent(frames[index]))
        try handler.perform([request])
        let labels = (request.results ?? []).prefix(5).filter { $0.confidence >= 0.1 }
        for label in labels {
            let name = label.identifier.lowercased().replacingOccurrences(of: "_", with: " ")
            if let emoji = byName[name]?.first?.emoji {
                scores[emoji, default: 0] += label.confidence / 3
            }
        }
    }
    let top = scores.sorted { $0.value == $1.value ? $0.key < $1.key : $0.value > $1.value }
    return top.prefix(3).map(\.key)
}

var predictions = [String: [String]]()
for file in CommandLine.arguments.dropFirst() {
    let key = URL(fileURLWithPath: file).lastPathComponent
    predictions[key] = try evaluate(file)
}
print(String(decoding: try JSONEncoder().encode(predictions), as: UTF8.self))
