# Tauri desktop stack (Rust core + web UI)

The owner is a non-programmer who prioritizes a good canvas editing experience but wants a small installed app, on Windows now and macOS (possibly Linux) later. We chose Tauri — a Rust core with a web-frontend canvas editor — over Electron (one language and the biggest ecosystem, but ~200–300 MB installed) and Python/PySide (best ML ecosystem, but weaker canvas UX and fiddly cross-platform packaging). The two-language split and Rust image/ML plumbing are the accepted cost; difficult implementation choices get their own ADRs and detailed task breakdowns.

## Consequences

- Canvas editing lives in the webview (a JS canvas library); file, library, and SQLite operations live in Rust.
- Background removal must run offline via ONNX — either in Rust (e.g. `ort`) or in the webview (onnxruntime-web) — not via a Python `rembg` dependency. Which side runs it is a follow-up decision.
- macOS/Linux support later is mostly re-packaging, but native webview differences must be tested, not assumed.

## Amendment (development moves to the Mac; Windows installers from CI, macOS ad-hoc signed, 2026-12-02)

**Development happens on an Apple Silicon Mac; Windows development is dropped after the move; Windows installers keep being published from CI, marked untested; macOS releases will be ad-hoc signed, not notarized (owner, 2026-11-30).**

This changes the opening above — "on Windows now and macOS (possibly Linux) later" no longer describes where development happens, and the owner's routine Windows release check ends at the move — but not the Tauri stack. The two machines will not coexist, and the owner ruled out paid Microsoft and Parallels software; an optional Windows 11-on-ARM VM (UTM or VMware Fusion, unactivated, only if a Windows look is needed) runs the x64 installer under emulation — close to, but not identical to, a native x64 machine (SPM-77, CMT-733/CMT-735; SPM-84 moves the setup).

- The macOS port targets Apple Silicon only (`aarch64-apple-darwin`), no universal binary (owner, 2026-11-30; SPM-77, CMT-733). The owner added it to the v3 lot on 2026-11-28.
- Windows installers keep being published after the move, built by the SPM-83 CI workflow (`.github/workflows/windows-installer.yml`: `workflow_dispatch` only, `windows-latest`, `x86_64-pc-windows-msvc`), marked untested (SPM-83, CMT-736). The workflow landed in SPM-83 and the owner's Windows check on the CI-built installer passed (CMT-745), so the release process uses the GitHub-built installer; `docs/RELEASING.md` Phase 2 skips the owner's native install-and-test and marks releases untested in the release notes and the README.
- macOS releases will be ad-hoc signed (Tauri's `bundle.macOS.signingIdentity` is `-`, set in `src-tauri/tauri.macos.conf.json`), with no paid Apple Developer Program — no Developer ID signing or notarization (owner, 2026-11-30; SPM-82, CMT-734). The README is to carry a run-at-your-own-risk note with the Gatekeeper steps; SPM-82 is still todo.
- The app is built primarily for the owner; the public repo exists so others can fork it (owner, 2026-11-30; SPM-82). Release notes and the README must distinguish CI-built Windows installers from ones the owner has run.
- The Consequences line above still holds for the port: native webview differences must be tested, not assumed. SPM-78..81 plan the WKWebView checks (Cmd shortcuts and Finder wording, macOS Upload-list drag, font fallback, scrollbars, form controls, focus rings, dialog behaviour, and a re-measurement of the 128 MiB custom-font guard). How the port tasks' one-off Windows parity checks reconcile with Phase 2's no-owner-release-test policy remains open (EPIC-11, SPM-77..83).

## Amendment (background removal runs in Rust, 2026-12-04)

The follow-up decision on where background removal runs was settled on 2026-11-23: in Rust, on `ort` (ADR-0006).
