# E2E tests drive headless Chromium against a faked Tauri backend

The Editor's owner Windows checklists for the React port (S08-S12) were consolidated into 43
deduplicated items (34 full, 8 partial, 1 owner-only), collected from PRs #60-#62
(tests/e2e/CHECKLIST.md). The unit suite runs without a browser (model code, plus server-rendered
React markup and style-token checks; ADR-0010's 2026-12-04 amendment), so these view-layer
interaction checks were the owner's to click. On 2026-12-02 the owner asked to automate them, with
the Rust side left to `cargo test` (SPM-89). SPM-89 built the harness (PR #63); its run found bugs
that SPM-90..92 fixed (PR #64, merged 2026-12-02; CMT-810, CMT-812, CMT-824).

## Decision

**The Editor is tested end-to-end in a real headless Chromium (the engine family of WebView2)
served by the repo's own Vite dev server, with the whole Tauri/Rust side replaced by an in-page
in-memory fake. It runs as `bun run e2e`, about 2-3 minutes (CMT-810).**

- **The mocked seam is the Tauri IPC, not the app.** `vite.e2e.config.ts` injects `fake/install.ts`
  into `index.html` ahead of `src/main.ts`, without production source changes. One checklist item
  (43) is a runtime exception: it temporarily edits `src/views/editor/LayersPanel.tsx` on disk and
  restores it — a best-effort attempt through the test's `finally`, exit/signal handlers and
  next-run startup (the restore marker is removed even if a restore write fails).
  `@tauri-apps/api/mocks` intercepts IPC; the fake backend implements the commands the tests need
  and throws for unknown non-plugin commands, with the pixel commands' HTTP-style request header
  recovered by wrapping `__TAURI_INTERNALS__.invoke`. Plain `bun test` does not discover the
  `*.e2e.ts` files; the e2e script names them explicitly.
- **`fake/backend.ts` is an in-memory Library** — packs, stickers, real PNG/WEBP bytes made with
  `OffscreenCanvas`, a dialog-answer queue, settings, `editor_save_image` — that records every
  call. `fake/imaging.ts` mirrors the wire formats and structural behaviour of
  `src-tauri/src/editor/` (placement, merge, crop, wand fill, effects, text), but is not
  pixel-identical to Rust.
- **Assertions use DOM text, titles, disabled flags, focus and the Actions/Layers lists.** A
  served-only `__spmController` hook also exposes zoom/pan, the crop node, brush/tolerance values,
  layer pixels, document/layer metadata and pending/default text styles; tests also inspect the
  fake backend's call log and request metadata. Every test name starts with its CHECKLIST item
  number(s). The post-fix run recorded on main was 65 pass, 1 skip (item 5) (CMT-815, CMT-824);
  the earlier run recorded 66 pass, 1 skip, 0 fail, including three known-bug tests (CMT-811).
- **What the fake cannot cover stays where it was.** Real Rust (encoding, size caps, flood-fill
  pixels, text shaping, the library database, file moves) belongs to `cargo test` and the owner;
  real WebView2 behaviour (item 5's Alt/AltGr, the real clipboard, Explorer drag-and-drop, native
  dialogs) and looks are the owner's. CMT-811 listed seven manual groups, CMT-812 records the
  owner's Windows verification of the right-click behaviour, and CMT-824 later reports about six
  remaining manual items. The owner triaged the first run's findings (2026-12-02): a stroke dropped
  across an app-tab round trip mid-drag (#4b) and the canvas right-click behaviour (#34b) were
  ruled accepted behaviour, not bugs; #30b became SPM-90, the refused number entries became
  SPM-91, and Esc discarding an effect while keeping the layer selection became SPM-92. E2E
  findings are fixed and reviewed on Claude models, overriding the OpenCode and Vibe pins (owner,
  2026-12-02, AGENTS.md "E2E findings are fixed and reviewed on Claude").

## Rejected alternatives

- **Manual-only, no e2e.** The 43-item pass was the expensive step the owner asked to shrink
  (SPM-89); the manual list is now about six items (CMT-824).

## Consequences

- The fake duplicates the Rust contracts the suite exercises. Changes to those contracts require
  corresponding updates in `tests/e2e/fake/backend.ts` and/or `tests/e2e/fake/imaging.ts`; the
  fake cannot prove pixel parity.
- The `e2eKnownBug` helper passes only for an assertion-like error — matched by its message
  (a regular expression, not a Bun assertion type) — whose message matches the named symptom, and fails
  with "known bug no longer reproduces" when the body succeeds. No tests currently use it; it
  remains available.
- The harness stays useful for the shadcn pass (EPIC-5).
- This extends, does not amend, ADR-0010's "tests are unaffected" consequence: the regular suite
  stays browser-free (model code, plus server-rendered React markup since S08/S09 and style-token
  tests since SPM-53, see ADR-0010's 2026-12-04 amendment); the e2e harness adds a separate
  real-browser view-layer suite. The AGENTS.md review-before-manual-testing rule still governs
  owner passes — the recorded fix workflow ran e2e before the owner's Windows pass (CMT-815) — but
  no standing e2e requirement is recorded.
