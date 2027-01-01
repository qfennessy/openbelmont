// The Mac's own reader of text in pictures: swiftc -O read_text.swift -o read_text; read_text <squares' height> <picture>...
// Prints picture, x, y, width, height, confidence and words, with tabs between. Rows of numbers alone are easily read
// upside down, so give it whole lines of a table, not single columns.
import AppKit
import Vision

let high = Int(CommandLine.arguments[1])!
for path in CommandLine.arguments.dropFirst(2) {
  guard let d = NSImage(contentsOfFile: path), let im = d.cgImage(forProposedRect: nil, context: nil, hints: nil) else { continue }
  for y in stride(from: 0, to: im.height, by: max(1, high - 80)) {
    let r = CGRect(x: 0, y: y, width: im.width, height: min(high, im.height - y))
    guard let part = im.cropping(to: r) else { continue }
    let ask = VNRecognizeTextRequest()
    ask.recognitionLevel = .accurate
    ask.usesLanguageCorrection = false // names are not in its word list
    try? VNImageRequestHandler(cgImage: part).perform([ask])
    for o in ask.results ?? [] {
      guard let t = o.topCandidates(1).first else { continue }
      let b = o.boundingBox
      print([(path as NSString).lastPathComponent, String(Int(b.minX * r.width)), String(y + Int((1 - b.maxY) * r.height)), String(Int(b.width * r.width)),
             String(Int(b.height * r.height)), String(format: "%.2f", t.confidence), t.string].joined(separator: "\t"))
    }
  }
}
