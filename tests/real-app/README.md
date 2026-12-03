# Real-app e2e suite (SPM-110, W5)

Drives the REAL built Tauri app — the Rust core, the WebView2/WebKitGTK
webview, the real encoder, the real file system — through WebDriver:
`tauri-driver` (pinned) proxies to the platform's native driver, which
launches the app as its "browser".

Covered CHECKLIST lines (tests/e2e/CHECKLIST.md, "Owner-only on the real
platform"): O-14 (first run, drive letter, non-empty refusal), O-16 (kill
mid-operation, restart, recovery; the held-open file), O-05 (a real Editor
save through the real encoder), O-13 (the window chrome theme). What each
test asserts is in the test files' headers and the W5 report.

## Prerequisites

- The app built WITH the test seams and with the frontend embedded:
  `cd src-tauri && cargo build --release --features e2e-seams,tauri/custom-protocol`
  (the frontend must be built first: `bun install && bun run build`).
  `tauri/custom-protocol` is what `tauri build` turns on for real releases:
  without it a plain cargo build runs in tauri's dev mode and the webview
  loads devUrl (`http://localhost:5173`) instead of the embedded frontend,
  so the suite can only reach Edge's "can't reach this page" error.
- `tauri-driver` on PATH (`cargo install tauri-driver --version 2.2.0 --locked`).
- The native WebDriver server on PATH, matching the installed webview:
  - Windows: `msedgedriver.exe` matching the installed WebView2 runtime.
  - Linux: `WebKitWebDriver` (Debian: the `webkit2gtk-driver` package).

## Run

    cd tests/real-app
    cargo test            # every test, one app launch at a time
    cargo test --test o16_recovery

Environment variables (all optional):

- `SPM_E2E_APP`: the app binary (default: the workspace's
  `src-tauri/target/release/stickerpack-maker[.exe]`).
- `SPM_E2E_TAURI_DRIVER`: the tauri-driver binary (default: on PATH).
- `SPM_E2E_LOGS`: where the per-test working directories (the seam files,
  the drivers' logs, the app's own log) and the failure screenshots go
  (default: the OS temp dir). The CI job points it at the workspace folder
  it uploads on failure.

Each test starts from a clean per-user app config, so the app boots into the
real first-run screen. On Windows, O-16 holds a sticker file open with no
sharing mode (`share_mode(0)`), which POSIX cannot reproduce; there the
held-file leg is skipped with a printed note (the plain recovery still runs).

## The seams (src-tauri/src/e2e_seams.rs, feature `e2e-seams`)

Native OS dialogs cannot be driven by WebDriver, and a crash cannot be timed
from outside. The cargo feature — off in every normal and release build —
adds exactly two seams:

- `SPM_E2E_DIALOG_ANSWERS`: a JSON file of picker answers, consumed first
  in, first out (a string, an array for multi-select, or null for cancel).
- `SPM_E2E_CRASH_FILE`: a file naming a rename-engine fault point
  (`AfterCommit`, `AfterPhase1`, ...); the process exits there, once.

The CI job (`.github/workflows/real-app-e2e.yml`) proves the feature is OFF
in the plain release build by grepping the binary for the seam's marker
strings, and proves the suite itself by running it on `windows-latest`.
