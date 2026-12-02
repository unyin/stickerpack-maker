# End-to-end harness (SPM-89)

Automates the owner's Windows checklist for the React Editor (S08-S12) and for the Pack Manager and
Settings screens (SPM-96). The app runs in a real
Chromium (the engine family of WebView2), served by the repo's own Vite config, with the Tauri/Rust
side replaced by an in-memory fake that lives in the page. Nothing under `src/` is changed, with one temporary exception: item 43 (Fast Refresh) edits a label in `src/views/editor/LayersPanel.tsx` on disk and puts it back (the original is parked in `node_modules/.vite-e2e/restore.json` and restored by the test's `finally`, by the exit/SIGINT/SIGTERM handlers and by the next run's startup, so an aborted run cannot leave it modified).

[`CHECKLIST.md`](./CHECKLIST.md) is the map: every test name starts with its item number(s), e.g.
`[#32] Enter ends the edit ...`. The results of the last full run are in
`e2e-results.md`, beside the worktree directory (`spm-worktrees/e2e-results.md`).

## Run

```sh
bun run e2e                 # everything, about 5-6 minutes
bun run e2e:sheet           # the screenshot sheet, into tests/e2e/sheet-output/ (gitignored)
bun test --preload ./tests/e2e/harness/preload.ts ./tests/e2e/text.e2e.ts   # one file
bun test --preload ./tests/e2e/harness/preload.ts ./tests/e2e/*.e2e.ts -t "#32"   # one item
```

`bun test` (the unit suite) does not pick these up: bun only discovers `*.test.*` / `*.spec.*`, and
the e2e files are `*.e2e.ts`. The `--preload` stops the browser and the dev server after the run;
without it a single-file run still works (the next run kills a stale server through a pid file).

| Variable | Meaning | Default |
| --- | --- | --- |
| `E2E_CHROMIUM` | the `chrome-headless-shell` (or any Chromium) executable | `~/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell` |
| `E2E_LD_LIBRARY_PATH` | extra library directory the browser needs | `~/.cache/spm-e2e-libs/root/usr/lib/x86_64-linux-gnu` |
| `E2E_PORT` | dev-server port | `5295` |
| `E2E_SERVER_LOG` | file that receives the Vite server's output (debugging) | unset |

## Machine setup (Linux/WSL without root)

1. `playwright-core` is a devDependency (Apache-2.0, build/test tooling only, never shipped, so it
   is not in the third-party notices). It does not download browsers. Get Playwright's headless
   shell once: `bunx playwright-core install chromium-headless-shell` (lands in `~/.cache/ms-playwright`).
2. The headless shell needs `libnspr4` and `libnss3`. Without root:
   `apt-get download libnspr4 libnss3`, then `dpkg -x <each>.deb ~/.cache/spm-e2e-libs/root`.
   `E2E_LD_LIBRARY_PATH` points at `.../root/usr/lib/x86_64-linux-gnu`.
3. On the Mac: point `E2E_CHROMIUM` at an Apple Silicon Chromium/headless shell (Playwright's
   `install chromium-headless-shell` also fetches one) and leave `E2E_LD_LIBRARY_PATH` empty
   (`E2E_LD_LIBRARY_PATH=` is honoured: the default only applies when the variable is unset).

## How it works

- `vite.e2e.config.ts` extends the repo's `vite.config.ts` with two dev-only plugins:
  - `installFake` injects `fake/install.ts` into `index.html` ahead of `src/main.ts`, so the fake
    is in place before the app boots (this is what keeps `src/` untouched);
  - `exposeController` appends a read-only `globalThis.__spmController = editorController` line to
    the Editor controller module *as the dev server serves it* (not on disk). Tests use it only for
    what the UI cannot show: the stage's zoom/pan (to turn document pixels into mouse positions),
    the crop box node, brush/tolerance values, the pixels of a layer, and the text-style defaults.
    Every other assertion is on DOM text, titles, disabled flags, focus and the Actions/Layers lists.
- `fake/install.ts` uses `@tauri-apps/api/mocks` (`mockWindows`, `mockIPC` with event mocking). The
  pixel commands carry their request in an HTTP-style header that `mockIPC` drops, so the install
  wraps `__TAURI_INTERNALS__.invoke` to capture it. Drag-drop is simulated by emitting
  `tauri://drag-enter|over|drop|leave` through the mocked event plugin.
- `fake/backend.ts` is the in-memory Library: packs, stickers, files (real PNG/WEBP bytes made with
  `OffscreenCanvas`), the dialog plugin (a queue of answers; empty = cancel), settings/re-point, and
  `editor_save_image` (target, format, forced sizes for the over-the-cap flows). It records every
  call. `window.__e2e.backend` is the steering handle (queue dialog answers, hold a command to keep
  the Editor busy, make a sticker vanish after import, force encoded sizes).
- `fake/imaging.ts` stands in for `src-tauri/src/editor/` with the same wire formats and structural
  behaviour (placement, merge, crop, cut/erase, wand flood fill, selection composition, effects, text
  rendering). It is not pixel-identical to Rust (no tiny-skia anti-aliasing, a simplified glow).
- Fixtures (all generated in the page, so no binary files are committed): `photo` 300x200,
  `odd` 333x177, `small` 64x48, `square` 512x512, `wide` 512x300, `big` 1000x800, `sticker.webp`
  400x300, `huge` 2100x300 (over the 2000 px import cap). Quadrants red/green/blue/yellow with a
  black disc, so the wand and the eyedroppers have regions to find.
- Each test gets a fresh page (the Editor controller is a module singleton, so a reload is the only
  clean session). A test fails on any uncaught page error.
- A test of a known app bug can use `e2eKnownBug` (none today): it passes while the bug reproduces, and fails with a
  "bug no longer reproduces" message once it is fixed, so the note cannot go stale.

## What it cannot cover

- Real Rust: encoding, size caps, the flood fill's exact pixels, text shaping/fallback fonts, the
  library database, file moves. Those are the Rust tests' and the owner's.
- Real WebView2 behaviour: focus on right-click, the Windows Alt/system-menu rules (item 5), AltGr,
  real clipboard (Ctrl+V uses a synthetic paste event), Explorer drag-and-drop, native dialogs.
- Looks: contrast, spacing, icons, "feels like before". Layout is only checked where a test says so
  (scroll reveal compares bounding boxes).
- A tab switch mid-gesture is simulated with `element.click()` on the nav button while Playwright's
  mouse button stays down; that is the closest the harness gets to a real hop.
