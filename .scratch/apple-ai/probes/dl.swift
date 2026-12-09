import Vision
let req = GenerateIterativeSegmentationRequest(seedPoint: NormalizedPoint(x: 0.5, y: 0.5))
print("before:", await req.assetStatus)
let t = Date()
do { try await req.downloadAssets(); print("downloaded in", Date().timeIntervalSince(t), "s") } catch { print("download error:", error) }
print("after:", await req.assetStatus)
