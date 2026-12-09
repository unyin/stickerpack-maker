import Foundation
import Vision
import CoreVideo
import ImageIO

func stats(_ pb: CVPixelBuffer, label: String) {
    CVPixelBufferLockBaseAddress(pb, .readOnly); defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
    let w = CVPixelBufferGetWidth(pb), h = CVPixelBufferGetHeight(pb)
    let fmt = CVPixelBufferGetPixelFormatType(pb)
    let fcc = String(bytes: [UInt8((fmt>>24)&255),UInt8((fmt>>16)&255),UInt8((fmt>>8)&255),UInt8(fmt&255)], encoding: .ascii) ?? "?"
    let bpr = CVPixelBufferGetBytesPerRow(pb)
    let base = CVPixelBufferGetBaseAddress(pb)!
    var distinct = Set<Int>(); var partial = 0; var total = 0
    if fmt == kCVPixelFormatType_OneComponent32Float {
        for y in 0..<h { let row = (base + y*bpr).assumingMemoryBound(to: Float.self)
            for x in 0..<w { let v = row[x]; total += 1; if v > 0.02 && v < 0.98 { partial += 1 }; distinct.insert(Int(v*1000)) } }
    } else if fmt == kCVPixelFormatType_OneComponent8 {
        for y in 0..<h { let row = (base + y*bpr).assumingMemoryBound(to: UInt8.self)
            for x in 0..<w { let v = row[x]; total += 1; if v > 5 && v < 250 { partial += 1 }; distinct.insert(Int(v)) } }
    }
    print("\(label): \(w)x\(h) fmt=\(fcc) distinctLevels=\(distinct.count) partialPx=\(partial) of \(total)")
}

for path in CommandLine.arguments.dropFirst() {
    let url = URL(fileURLWithPath: path)
    let src = CGImageSourceCreateWithURL(url as CFURL, nil)!
    let img = CGImageSourceCreateImageAtIndex(src, 0, nil)!
    print("== \(url.lastPathComponent) \(img.width)x\(img.height)")
    let handler = ImageRequestHandler(img)
    let t0 = Date()
    do {
        let obs = try await handler.perform(GenerateForegroundInstanceMaskRequest())
        let t1 = Date().timeIntervalSince(t0)
        guard let obs else { print("no subject"); continue }
        print(String(format: "foreground: %.0f ms, instances=%d", t1*1000, obs.allInstances.count))
        stats(try obs.generateMask(for: obs.allInstances), label: "lowres mask")
        let t2 = Date()
        stats(try obs.generateScaledMask(for: obs.allInstances, scaledToImageFrom: handler), label: "scaled mask")
        print(String(format: "scaled: %.0f ms", Date().timeIntervalSince(t2)*1000))
    } catch { print("foreground error: \(error)") }
    // iterative (macOS 27)
    do {
        let req = GenerateIterativeSegmentationRequest(seedPoint: NormalizedPoint(x: 0.5, y: 0.5))
        print("iterative assetStatus: \(await req.assetStatus)")
        let t3 = Date()
        let o = try await handler.perform(req)
        print(String(format: "iterative: %.0f ms", Date().timeIntervalSince(t3)*1000))
        if let pb = o?.pixelBuffer { pb.withUnsafeBuffer { stats($0, label: "iterative mask") } }
    } catch { print("iterative error: \(error)") }
}
