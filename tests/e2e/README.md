# End-to-end harness (SPM-89)

Automates the owner's Windows checklist for the React Editor (S08-S12) and for the Pack Manager and
Settings screens (SPM-96). The app runs in a real
Chromium (the engine family of WebView2), served by the repo's own Vite config, with the Tauri/Rust
side replaced by an in-memory fake that lives in the page. Nothing under `src/` is changed, with one temporary exception: item 43 (Fast Refresh) edits a label in `src/views/editor/LayersPanel.tsx` on disk and puts it back (the original is parked in `node_modules/.vite-e2e/restore.json` and restored by the test's `finally`, by the exit/SIGINT/SIGTERM handlers and by the next run's startup, so an aborted run cannot leave it modified).

[`CHECKLIST.md`](./CHECKLIST.md) is the map: every test name starts with its item id, e.g.
`[#32] Enter ends the edit ...` for the Editor's items 1–45 (`[#N]`), and
`[PL-xx]` (pack list), `[PV-xx]` (pack view), `[UL-xx]` (Upload list dialog) and `[ST-xx]` (Settings and
first run) for the Pack Manager and Settings. The Sheet-reviewed items' measured halves are `[S-xx]`
(`sheet-review.e2e.ts`), the Owner-only items' page halves are `[O-xx]` (`owner-only.e2e.ts`), and
regression tests outside the checklist start with the Trekker task id instead, e.g. `[SPM-98] ...`.
`tests/checklist-ids.test.ts` cross-checks every id against `CHECKLIST.md`: every id a test runs must be
claimed by the id table (a sub-letter test like `#8b` is claimed by its number's range), every id claimed as
automated must have a test (a claimed number is backed by its sub-letter tests; the only ids allowed to go
untested are the ones a manual section owns and nothing claims), and every id-bearing file must be listed in
the table, under a name that is a real file. The results of the last full run are in
`e2e-results.md`, beside the worktree directory (`spm-worktrees/e2e-results.md`).

## Run

Run the suite through the script, from the main checkout: `tools/agents/e2e-worktree.sh <worktree> [port] [file ...]`
(no file: everything, about 11 minutes; with files: just those). On a Mac it holds `caffeinate -i` for the run (see
below). The raw commands below are for reference: on a Mac they must run inside `caffeinate -i`, or the Mac may
idle-sleep mid-run.

```sh
bun run e2e                 # everything, about 11 minutes
bun run e2e:sheet           # the screenshot sheet: one PNG per screen and dialog per theme, in tests/e2e/sheet-output/{light,dark}/ plus index.html (gitignored)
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

Playwright starts headless Chromium with `--hide-scrollbars`, so in the default browser a scrollbar
takes no width. A test about a scrollbar's width (SPM-102) passes `classicScrollbars: true` to `e2e()`
and runs in a second Chromium without that flag, where scrollbars take 15px as they do in WebView2.

### The Mac must not sleep mid-run (SPM-122)

A system idle-sleep freezes Chromium and bun together, and whichever test straddles it times out ("element
was detached", a locator that never appears, a test over its 90 s cap, "execution context was destroyed"
after Vite's socket drops). The Mac idle-sleeps on battery two minutes after the display goes off, and a
`caffeinate` held by an agent session lapses after a few minutes. `tools/agents/e2e-worktree.sh` therefore
holds `caffeinate -i -w <its pid>` for the whole run: run e2e only through it. `pmset -g log` shows a sleep
as "Entering Sleep state" / "Wake" lines; compare them with the run's time span when a test times out.
Closing the lid still sleeps the Mac: `caffeinate -i` does not prevent clamshell sleep, so keep the lid open.

### S-02's reference images

`[S-02]` compares the stage's painted pixels against `tests/e2e/s02-stage-{light,dark}.png`, two
recorded reference PNGs. **The references are renderer-specific**: they were captured by this
Chromium drawing this exact scene, so they must be re-recorded on a new machine or a new Chromium
version, and after any deliberate visual change to the stage. Record mode rewrites them through the
same flow and clip the test compares with:

```sh
S02_RECORD=1 bun test --preload ./tests/e2e/harness/preload.ts ./tests/e2e/sheet-review.e2e.ts
```

With `S02_RECORD` unset (the normal run) the two PNGs are read and compared; record mode overwrites
them instead and skips the comparison. Commit the re-recorded PNGs together with the change that
made them necessary.

### Platform differences

**Shortcuts and modifier clicks use `ControlOrMeta`, never a bare `"Control"`.** On macOS Ctrl+click is
a right-click, and Ctrl+A / Ctrl+Z are not select-all / undo in fields.

**Some panel layouts depend on text metrics.** `system-ui` is San Francisco on the Mac and a
fallback font on Linux, so a panel's content height differs by platform. At the 600px floor the left
tools body is 332px tall. Select's content is 344px on macOS Chromium: the body is in scroll mode, but
with only a 12px spill, and Paste (bottom 522) is fully visible above the body's visible bottom (523, inside its 1px
border) without scrolling. Text (329px on macOS) then has no scroll range. Linux's fallback font is wider (Select was
363px before SPM-112's non-wrapping Tolerance row; not re-measured since). The tests that need a clipped Paste or a
body that can scroll back up (#44, #27c) therefore run at 1100x580 on every platform (`LEFT_TOOLS_CLIP_HEIGHT` in
`harness/editor.ts`), below the real minHeight: the body is 312px, Select scrolls 32px (Paste's bottom 522 against a
visible bottom of 503) and Text 17px. [#44] separately scrolls each category to its end at the real 600 floor.
Chromium's metrics do not prove the Tauri WKWebView's.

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
    the crop box node, brush/tolerance values, the pixels of a layer, the text-style defaults, the
    drawn selection's polygon and wand mask (`session.region`) and the layer transformer's anchor layout.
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
- The fake models the Rust contract (signatures, serde shapes, checks, error wording), not what the UI
  expects; the limits come from `src/shared/limits.json`. Its steering levers (none is an IPC command):
  `checkFailures` (a pack whose full open check fails), `lockedFolders` (a folder `delete_pack` cannot
  remove), `failSendCopy`, `licenceFailure`, plus `addLibraryDir(path, entries, schemaOk)` (folders on the
  fake disk that `repoint_library` validates and `create_library` refuses when non-empty) and
  `addFontFile(path)` (a loadable font; `read_custom_emoji_font` fails on any unregistered path).
- **Boot query levers.** Pass `{ query: "..." }` in the test options. `?library=unconfigured` opens
  the first-run screen; `?library=invalid` opens Settings with an unusable Library (add `&error=...`
  to set its error message). `?fonts=N` adds N installed font families. These levers act at boot,
  before any `e.backend()` lever can.
- **Invoke faults.** `Ed.fault(cmd, message, times = 1)` (`harness/editor.ts`) makes the page's next `times`
  calls of `cmd` fail the way a refusing core does: the invoke promise rejects with Rust's `Err(String)`
  text. It wraps `__TAURI_INTERNALS__.invoke` in the page (the seam `fake/install.ts` already uses), so
  the shared fake is untouched, the fault dies with the page, and a refused call never reaches the fake:
  its call log and disk show that nothing was done. `Ed.refused(cmd)` counts the calls a fault refused,
  so a test can prove its failure came from the fault. Use it for a failure the fake has no lever for;
  prefer the fake's own levers (below) where they exist.
- A held command (`backend.hold(cmd)` / `release(cmd)`) waits on entry; the model download waits inside
  its copy instead, after its first progress report, as Rust's does (`Backend.GATED_INSIDE`).
- The fake keeps the core's **presence memo**: `open_pack` (and Refresh) re-read every file and remember
  what each looked like, `load_pack_view` answers from that memo and reads only files it never saw, so a
  file that vanishes shows as Missing only after an explicit check (open or Refresh). Tests drop
  files with `dropStickerFile` / `dropThumbnailFile` and refresh to see the difference.
- `harness/pack-manager.ts` (`Pm`, built on the Editor harness's `Ed`) is the Pack Manager's page object:
  tabs, list rows, pack view tiles and panel, dialogs (`dialogButton`, `clickDialog`), the Upload list,
  Settings cards, and `run(fn, arg)` to steer the fake from a test.
- `sheet.ts` is the screenshot sheet (`bun run e2e:sheet`, not a test): it tours every screen and every
  in-app dialog in light and dark, writes PNGs to `tests/e2e/sheet-output/{light,dark}/` and an
  `index.html` contact sheet beside them. It checks itself: the schedule is declared up front, the
  manifest (`manifest.json`) lists the EXPECTED shots independently of what the tour captured, and the
  run exits non-zero on any page error, console error, failed step or missing shot.
  `sheet-review.e2e.ts` (`[S-01]`–`[S-11]`) asserts the Sheet-reviewed items' measurable halves with
  numbers (WCAG contrast, bounds, columns, copy); the owner judges the looks by eye
  (CHECKLIST "Sheet-reviewed").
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
- Looks: text and boundary contrast is measured where it matters (`sheet-review.e2e.ts`, `UL-12`) and
  layout where a test says so (scroll reveal compares bounding boxes); what no headless run can judge —
  taste, composition, icons, "feels like before" — is the owner's, and the screenshot sheet exists for it.
- A tab switch mid-gesture is simulated with `element.click()` on the nav button while Playwright's
  mouse button stays down; that is the closest the harness gets to a real hop.
