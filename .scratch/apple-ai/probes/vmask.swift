import Foundation
import Vision
import CoreImage
import ImageIO
import UniformTypeIdentifiers
let ctx = CIContext()
for path in CommandLine.arguments.dropFirst() {
    let url = URL(fileURLWithPath: path)
    let img = CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithURL(url as CFURL, nil)!, 0, nil)!
    let handler = ImageRequestHandler(img)
    let out = URL(fileURLWithPath: "out/vision_" + url.deletingPathExtension().lastPathComponent + ".png")
    let t = Date()
    guard let obs = try await handler.perform(GenerateForegroundInstanceMaskRequest()) else { print(url.lastPathComponent, "no subject"); continue }
    let pb = try obs.generateScaledMask(for: obs.allInstances, scaledToImageFrom: handler)
    print(url.lastPathComponent, String(format: "%.0f ms", Date().timeIntervalSince(t)*1000))
    let ci = CIImage(cvPixelBuffer: pb)
    let cg = ctx.createCGImage(ci, from: ci.extent, format: .L8, colorSpace: CGColorSpaceCreateDeviceGray())!
    let d = CGImageDestinationCreateWithURL(out as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(d, cg, nil); CGImageDestinationFinalize(d)
}
