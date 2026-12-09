# Apple AI on macOS: background removal and other options

Researched 2026-12-09 on the owner's Mac (macOS 27.2.1, Apple M6). Owner decision the same day:
every option below is parked in SPEC §9's v3 lot, none folded into v2 (feature-creep risk).
Re-check the APIs against Apple's docs when a v3 plan picks one up: this is a snapshot.

Files here: `vision-vs-isnet.png` (comparison sheet), `probes/` (the throwaway test programs;
`swiftc -O probe.swift -o probe`, the Python ones run with
`uv run --with onnxruntime --with numpy --with pillow python -I <file>` from a folder holding
`in/` and `out/`).

## 1. Background removal through Apple Vision

**API.** `VNGenerateForegroundInstanceMaskRequest` (macOS 14+; Swift-only
`GenerateForegroundInstanceMaskRequest` on 15+): class-agnostic subject lifting, the "Copy
Subject" of Photos. System framework: no download, no redistribution, no licence notice, on
device. `VNInstanceMaskObservation.generateScaledMaskForImage(forInstances:from:)` gives the
mask at the image's full size.

**Measured** (8 sample photos from `/Library/User Pictures`, 512×512, plus a 2048² upscale):

| | ISNet, CPU (today) | ISNet, ort Core ML EP | Apple Vision |
|---|---|---|---|
| Time per image | ~620 ms | ~130–280 ms | ~11–25 ms (70 ms at 2048²) |
| Download | 179 MB | 179 MB | none |
| Mask | soft, 1024² resized to the layer | same | soft 32-bit float (`L00f`), full image size |

- ISNet was run in Python from the app's cached model file with ADR-0006's preprocessing
  reimplemented (bilinear resize), not through the app: small differences are possible.
- Vision works at about 512 px (`generateMask` returns 512² for a 2048² input) and refines the
  mask up to full size; stickers end at 512 px, so this should not matter.
- **Quality** (`vision-vs-isnet.png`): Vision clearly better on parrot, penguin, sunflower
  (ISNet left them ghosted); even on eagle, owl, zebra. **Not tested on drawings, screenshots
  or anime art**: that is the owner's deciding hand test.
- **Weaknesses:** Vision returns no subject more readily (chalkboard: none, where ISNet kept a
  faint scribble). Borderline images flip: Dandelion was found from the HEIC but not from a PNG
  copy of the same picture. The app's `NOTHING_FOUND` message already covers the case.
- **Core ML EP settings** (onnxruntime 1.2x Python wheel): `MLProgram` + `ALL` failed to build
  the plan; `MLProgram` + `CPUAndGPU` ~285 ms; `MLProgram` + `CPUAndNeuralEngine` ~275 ms;
  `NeuralNetwork` + `ALL` 128–178 ms but ~10 s first load. Unverified: whether pyke's prebuilt
  ONNX Runtime (`ort` `download-binaries`) includes the Core ML EP (`ort` has a `coreml`
  feature).

**Integration sketch.**
- Pure Rust through `objc2-vision` 0.3.2; its siblings (`objc2` 0.6, `objc2-core-video`,
  `objc2-core-image`, `objc2-core-graphics` 0.3.2) are already in `Cargo.lock` via Tauri. No
  Swift toolchain or bridge.
- Layer RGBA → CGImage → Vision → full-size float mask → u8 → the existing
  `apply_mask` (`src-tauri/src/ml/matting.rs`). The mask still multiplies alpha and never
  changes colour, so Restore keeps working (ADR-0006).
- `tauri.macos.conf.json` has `minimumSystemVersion` 11.0: either a runtime check with ISNet
  below 14, or raise the minimum to 14. Owner decision open: keep ISNet as Windows / old-macOS
  fallback (maybe an "Advanced: use ISNet" option), or, Mac-only, drop ISNet, `ort`, the
  downloader and their notices on macOS.
- Needs an ADR-0006 amendment or a new ADR, and SPEC §6 changes.

## 2. Other Apple AI features

1. **Tap-to-segment** (macOS 27, `GenerateIterativeSegmentationRequest`): seed with a point,
   box, lasso or scribble; refine with `addIncludedPoint`/`addExcludedPoint` (13 points max,
   11 for a box). Covers "no subject" and "wrong subject" cases; a sibling of the magic wand.
   Model is an OS-managed on-demand asset (`assetStatus`, `downloadAssets()`): ~3 s download
   here; first run 6.3 s, then ~30 ms. Output is a half-float (`L00h`) buffer; softness not
   checked. Swift-only API, so a small Swift bridge. Source: WWDC26 session 237; Apple doc
   "Segmenting objects with iterative refinement".
2. **Pick one subject among several** (macOS 14+): the same Vision observation's
   `instanceAtPoint` / per-instance masks; "click the subject to keep". Nearly free after §1.
3. **Emoji suggestions from the on-device language model** (Foundation Models, macOS 26+;
   image input new in macOS 27 via `Attachment` in a `Prompt`): look at the sticker and
   propose its 1–20 emoji (Emoji String), maybe pack titles. Only where Apple Intelligence
   is enabled (Apple Silicon, supported language/region): check
   `SystemLanguageModel.default.availability`; always optional. Swift bridge.
4. **Image Playground**: generate a new image (styles include animation, illustration,
   sketch, emoji; photorealistic in 27) to import as a sticker source. The programmatic
   `ImageCreator` was deprecated at WWDC26 (session 375) in favour of the system sheet; showing
   it from a Tauri window needs AppKit bridging. Needs Apple Intelligence.
5. **AI upscaling** (VideoToolbox `VTSuperResolutionScalerConfiguration`, macOS 26): enlarge
   small sources to 512 px. A video API taking image input (reportedly ≤1920 px, beta header),
   model download, a reported Obj-C download bug. Prototype first.
6. **Low value:** Vision OCR on meme captions; the Translation framework; Writing Tools (may
   already appear in the webview's text fields); pasting a Genmoji as an image layer (a Genmoji
   cannot be a sticker's Telegram emoji).

## Sources

- https://developer.apple.com/tutorials/data/documentation/vision/vngenerateforegroundinstancemaskrequest.md
- https://developer.apple.com/documentation/vision/instancemaskobservation.md
- https://developer.apple.com/documentation/vision/segmenting-objects-with-iterative-refinement.md
- https://developer.apple.com/videos/play/wwdc2026/237/ (What's new in image understanding)
- https://developer.apple.com/videos/play/wwdc2026/241/ (What's new in Foundation Models)
- https://developer.apple.com/wwdc26/guides/macos/
- https://developer.apple.com/documentation/foundationmodels/systemlanguagemodel.md
- https://developer.apple.com/videos/play/wwdc2026/375/ (Image Playground)
- https://developer.apple.com/documentation/imageplayground/imageplaygroundstyle.md
- https://developer.apple.com/documentation/videotoolbox/vtsuperresolutionscalerconfiguration.md
- https://developer.apple.com/forums/thread/801487
- https://docs.rs/objc2-vision/0.3.2/objc2_vision/struct.VNGenerateForegroundInstanceMaskRequest.html
