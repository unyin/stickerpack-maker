# Stickerpack Maker — v1 Specification

Status: agreed in a grilling session on 2026-11-18. This document is the source of truth for v1 scope.
Vocabulary: see `GLOSSARY.md`. Durable decisions: see `docs/adr/` (0001 stack, 0002 independent copies, 0003 order-encoded filenames, 0004 crash-safe rename mechanics, 0005 editor hybrid split, 0006 background removal, 0007 library upgrades, 0008 effect preview drawn by Rust, 0009 selection as a floating area).

## 1. Overview

A local-first desktop app for making Telegram sticker packs, with two tools:

- **Editor** — image editing to produce finished stickers and thumbnails.
- **Pack Manager** — database and file operations organizing stickers into packs.

No Telegram network calls in v1. The data model mirrors Telegram's rules so Bot API sync
(`createNewStickerSet`, `addStickerToSet`, `replaceStickerInSet`, `setStickerPositionInSet`,
`setStickerEmojiList`, `setStickerSetTitle`, `setStickerSetThumbnail`) is a clean later addition.
Uploads in v1 are manual via @Stickers, in filename order, from the Upload list (§5): each file
dragged straight out of the app or from the explorer (Finder on a Mac).

## 2. Platform and stack

- Windows v1; macOS port in progress (EPIC-11): Apple Silicon only, ad-hoc signed, not
  notarized (owner, 2026-11-30); Linux maybe. (ADR-0001)
- **Keys and wording by platform** (owner, 2026-12-11, SPM-78). One seam, `src/platform.ts`,
  decides. On macOS **Cmd** is the only shortcut and multi-select modifier: Ctrl does not trigger
  a shortcut and Ctrl+click does not multi-select (it is the Mac's right-click). Windows keeps
  Ctrl (and whatever it accepted before). Wheel zoom is the one exception: a Ctrl+scroll zooms on
  a Mac too, because WebKit reports a trackpad pinch as ctrl+wheel. The UI text follows the
  platform: Windows says "Ctrl+S", "Ctrl+Z", "Ctrl+Y", "Ctrl+X", "Ctrl+V", "Ctrl+click" and "Open
  in explorer"; a Mac says "⌘S", "⌘Z", "⇧⌘Z" (Redo; ⌘Y works too), "⌘X", "⌘V", "⌘-click" and "Show
  in Finder" (tooltips and messages naming Explorer say Finder). This spec writes the Windows
  keys; read each Ctrl as Cmd on a Mac and each Open in explorer as Show in Finder.
- **Tauri**: Rust core (files, library, SQLite) + web-frontend canvas editor.
- Background removal runs offline via ONNX with a one-time model download. ONNX runs in Rust
  (`ort`, ONNX Runtime linked statically) with the ISNet general-use model (ADR-0006).
- **Image clipboard** in Rust on `arboard` (SPM-67): two commands, `clipboard_set_image` and
  `clipboard_get_image`, are registered but no control calls them yet; SPM-68 wires them (§9 v2
  plan). An RGBA image crosses the Tauri boundary as raw bytes (ADR-0005). The write command
  puts it on the system clipboard as the registered PNG format plus an alpha-carrying
  `CF_DIBV5`, the formats WebView2, Qt apps such as Telegram Desktop, GIMP and Office read
  (cross-app alpha fidelity is an owner hand test before SPM-68 ships); the read command is
  meant for the Paste button. Until then the Paste button reads through the webview's clipboard
  API (§6), and the webview's paste event stays for Ctrl+V (⌘V on a Mac), because it also takes
  image files copied in Explorer (Finder).
- **View layer: React with shadcn/ui on Base UI** (ADR-0010; SPM-53; style owner-picked
  2026-12-01). The code sits in `src/components/ui` (shadcn CLI, `components.json`, style
  `base-nova`) with `cn()` in `src/lib/utils.ts` and the `@` alias for `src`.
  - **Tailwind v4 without Preflight**, in one hand-owned entry, `src/shadcn.css`, imported
    by `src/main.ts`: the layer order `theme, base, components, utilities`, the theme and
    utilities imports and `tw-animate-css`, never `preflight.css`. The five app stylesheets
    stay unlayered, so they always win and no existing element changes. Utilities are
    generated only from an explicit `@source` list (`src/components/ui`, `src/lib`, then one
    line per adopted surface file: SPM-55 lists `shell.tsx`, `views/settings.tsx` and the
    Pack Manager's `pack-list`, `pack-view`, `panels`, `upload-list` and `emoji-field`, and
    SPM-56 the Editor's `views/editor/Toolbar`, `ToolsPanel`, `EffectControls`,
    `TextControls`, `RightPanel`, `LayersPanel`, `EmojiPanel` and `StatusStrip`),
    hand-maintained file by file because directory entries would scan surfaces that are not
    migrated yet. The shell, Settings, the Pack Manager and the Editor's controls are on
    shadcn components now (Button, Badge, Input, Textarea, NativeSelect, Checkbox); their
    own layout stays in the app stylesheets, and the tabs stay custom Buttons (no Tabs
    component is installed). SPM-93 (T5, owner rule 2026-12-02: the new styling wherever
    possible) moved the remaining surfaces onto the components: the first-run screen
    (Buttons, as Settings), the Editor's effect sliders (the shadcn `Slider`,
    `src/components/ui/slider.tsx`, whose thumb input is the named range input; the value
    field stays the shared Input and the wheel, drag and revert rules stay SPEC §6's own),
    the Editor's empty-state **Open image** and the saved-note link (a `link`-variant
    Button), the colour swatches (`ColorSwatch`, the shared Input's frame around the OS
    colour picker, which stays the picking UI), the Pack Manager's dialog bodies (the
    New-pack inputs and buttons and the Send dialog's Delete originals checkbox), the
    in-message link buttons (`pm-link`, a `link`-variant Button at the `inline` size), the
    notice's X (`pm-banner-close`, a ghost Button at the notice's fixed size) and the
    eyedropper (the outline icon Button's class list, applied by hand because eyedropper.ts
    is an imperative island). What stays app-styled, each for a reason: (a) the pack-row
    opener (`pm-pack-open`), a composite layout element whose exact box is an invariant of
    the pack row; (b) the Editor's canvas (Konva, ADR-0005) and its in-canvas text editor (a
    native textarea laid over the canvas, `text-edit.ts`, sized and positioned by the
    layer); (c) the Save dialog's PNG/WEBP halves and its Replace / Save-as-new radios,
    native radios (no shadcn RadioGroup is installed; the halves are one segmented
    rectangle, §6 Save) — a follow-up if the owner wants them converted; (d) the shared
    dialog's footer buttons, which are shadcn Buttons but whose disabled state and reason
    are set imperatively by the dialog code, so they keep the native `title` while disabled;
    (e) the `.pm-missing-art` placeholders in the dialog bodies, whose colour rule keeps its
    `:not(.tone-surface)` seam; and (f) the eyedropper's tooltip, an exception: the island
    builds its DOM by hand outside React, so it cannot render through `Tip` and keeps the
    native `title` (also while disabled, with the blocker reason); routing it through `Tip`
    is a follow-up. A small Preflight reset in `@layer base` is scoped to `[data-slot]`
    elements (shadcn's components) and their descendants. The CLI must not rewrite this
    file.
  - **Dark**: `@custom-variant dark` keys on `data-theme="dark"` (what `src/theme.ts` sets),
    not on a `.dark` class or the OS setting.
  - **Nova style**: 36px default controls, radius 0.625rem (owner pick, 2026-12-02,
    SPM-95: the rendered sheet's variant (b), replacing the 2026-12-01 32px default). The
    sizes are the owner's chosen whole-pixel values (owner ruling, 2026-12-02, SPM-95): heights
    xs 28, sm 32, default 36, lg 40, the default and compact side paddings 11px and 5px, and
    the default's 9px icon-side padding —
    radius, colours and type are unchanged — and they live in the components' size variants
    as Tailwind utilities, standard classes on Tailwind's 0.25 spacing scale (`h-7`, `h-8`, `h-9`, `h-10`,
    `px-2.75`, `px-1.25`, `pr-2.25`/`pl-2.25`, `size-9`, `min-h-18`, the checkbox's 18px `size-4.5`) — never
    a global override: default `h-9` (36px) with `px-2.75`, lg 40px, sm 32px, xs
    28px, the icons 36 / 32 / 28 / 40, Input, NativeSelect and the InputGroup 36px (the sm
    select 32px), Textarea 72px (`min-h-18`) and Checkbox 18px. Where a surface's own limits
    need a smaller control it takes a VARIANT of the same component, never a fork (SPM-56): the
    Editor's top row is the Button `compact` size — 36px tall with 5px side padding, the row's
    measured spacing, which keeps its ten buttons on one line at the 1100px floor — the
    panels' list buttons and the status strip `sm` (32px), the right panel's action cells and
    both panels' tab leaves `xs` (28px), and the effect sliders' value fields 24px so a row stays
    the height of its slider. The tab leaves and the colour swatches are the shared Input's
    frame at 36x32px with the OS picker inside (`height: auto` on the leaf). Measured at a
    1100px window on the 36px tree (SPM-95): the row's natural width stays 1060px with no
    overflow, one control height (36px) tall, and 31.9px
    of slack in its flexible spacer (41.9px before the whole-pixel rounding, 51.9px at SPM-56's
    32px controls, 67.9px at the 37px buttons before it). The Pack view header's one line at
    36px was measured on the SPM-95 branch, before the Title became a Textarea (SPM-94): 60px
    tall, no overflow, its 38px field pin unchanged. On the combined tree it is guarded by
    `[SPM-94] a Title that fits keeps the header on one line at the 1100x600 floor` in
    `title-wrap.e2e.ts`, which pins the field to 37.5-38.5px and checks that the other header
    controls sit on its line; the 60px total height is not asserted anywhere.
  - **App colours in shadcn's variables**, on `:root`, as `var()` onto the app's tokens, so
    the dark theme follows without a second set. `--background` is `--bg`; `--card` and
    `--popover` are `--panel`; `--foreground` is `--text`; `--primary` is `--accent` with
    `--accent-text` on it; `--secondary` is `--panel`; `--muted-foreground` is `--muted`;
    `--destructive` is `--danger-text`; `--ring` is `--accent-ink`. The app already owns
    `--muted`, `--border` and `--accent` with other meanings, so shadcn's three are
    `--muted-sx`, `--border-sx` and `--accent-sx`, re-exposed as Tailwind's `muted`,
    `border` and `accent`. shadcn has no success or warning, so `--success` (`--success-text`)
    and `--warning` (`--warn-text`) are added.
  - **The shared tone variants** (SPM-55, folding in the former "Unified tone styles"): the
    three tinted palettes live as unlayered rules in `src/shadcn.css`, not as Tailwind
    utilities. `.tone-success`, `.tone-danger` and `.tone-warning` each define ONE palette as
    custom properties (`--tone-fill`, `--tone-ink`, `--tone-edge`) read from the app's
    `--success-*` / `--danger-*` / `--warn-*` tokens; `.tone-surface` paints fill, boundary
    and text, `.tone-outline` the boundary only, `.tone-text` the text only, and
    `.tone-warning-outline` overrides just the boundary (a Missing sticker over the Reorder
    fill). A colour edit to a token in `src/styles.css` therefore reaches every tinted
    control in the app: the copy flash, Upload…, the shell banner, the warn banners, flags,
    the sticker count, the warn Emoji String boxes, the Reorder tiles and the message lines,
    plus `button.danger` and `.message`, which the danger tone still paints as legacy
    participants (the imperative dialog's buttons; the Pack Manager's, Settings' and the
    first-run screen's message lines). Since SPM-56 the Editor takes the variants directly:
    **Close** is the Button `destructive` variant, its message line carries
    `tone-danger tone-text`, and so do the status strip's off readout and a blocked effect
    target.
  - **Boundary values** (the faithful mapping fails 3:1, owner decisions 2026-12-01;
    revised 2026-12-02): `--input` is the app's `--border` (what `button.secondary` and the
    inputs used before SPM-53) and is exempt from 3:1 by owner decision 2026-12-02: the
    measured value read too strong around enabled, unhighlighted controls (SPM-99). The
    default button's border is `--accent-ink`, the destructive button's `--danger-border`,
    the outline button's `--input`. Inactive tab text is `text-muted-foreground` (muted-foreground / card in the
    table below). A checked checkbox's border is `--accent-ink` (from the prototype sheet,
    not the owner's listed fixes; the Checkbox landed with SPM-56's Feather toggle). `--border` keeps
    the app's value for decorative separators and panel dividers, as today (about 1.1 to
    1.5:1); the owner accepted dialog frames at about 1.1 to 1.3:1, the backdrop separating
    them (2026-12-01).
  - **The Live badge's fill is the one measured exception**: `--live-bg` carries
    `--accent-text` at 6.05:1, but the fill itself sits at only 2.50:1 against the page and
    2.67:1 against the top bar in the light theme, on purpose (owner, 2026-11-25: not
    heavier). It is a state badge whose label names the state, so nothing else rests on the
    fill.
  - **Focus ring as drawn**: full-opacity `ring-ring` (`--accent-ink`), with no alpha
    modifier on any focus or invalid ring or border colour and no focus border override that
    lowers a variant's rest border; a test scans `src/components` for violations.
  - **App selectors stay off shadcn components**: the app's unlayered element selectors beat
    every layered Tailwind utility, so they used to style shadcn components too. They carry
    `:not([data-slot])` now (`button:not([data-slot]) { font: inherit }`,
    `button:not([data-slot]):disabled`, `button:not([data-slot]):has(> .icon)`), which
    SPM-54 scoped for the three button rules and SPM-55 kept for its adopted surfaces.
    SPM-56 left `src/styles.css` alone and added no scoping, because a surface may also carry
    its OWN metrics on top of a size variant from its own stylesheet — as `.nav-btn` already
    does for the shell's tabs: the Editor's `.view.editor .editor-tool-list button`,
    `.view.editor .editor-layer-actions button` and `.editor-effect-actions button` keep the
    panel lists' measured padding, type size and width over the Button `sm`/`xs` sizes. They
    are deliberate surface layout, not a component fork: the height, radius, fill, boundary
    and label colour stay the component's.
    The first-run screen is now Buttons like Settings (SPM-93), so `data-slot` is on its
    controls too.
  - **The dialog, the pickers and the tooltips are shadcn components** (SPM-54, T2): the
    app's one dialog is the shadcn Dialog behind `src/react/app-dialog.tsx`, whose
    `openDialog`/`confirmChoice` take React bodies while `dialogOpen()` stays what the
    keyboard guards poll; the pickers (the fonts, the target pack of Save and Send to pack)
    are the Command-based `src/components/picker.tsx`, keeping the old combobox's
    type-to-search, arrow keys, Enter/click pick, and the blur and Esc revert; the list's rows
    are **flush with the dropdown's sides** — square ends, no side inset, the highlight spanning
    the full width — and only the popup's own rounded corners trim the first and last row (owner
    finding, 2026-12-02, SPM-102); and every
    control's tooltip renders through `src/components/Tip.tsx` (shadcn Tooltip, one
    `TipProvider` per React root, with no Base UI delay group; the open delay is 2000 ms on every
    tooltip, owner decision 2026-12-10, SPM-118, the one constant `TOOLTIP_OPEN_DELAY` in `Tip.tsx`). A disabled shadcn Button
    shows the same styled tooltip (SPM-93): Chromium suppresses the mouse events of a natively disabled control,
    so `Tip` renders such a Button focusable-when-disabled — `aria-disabled` and
    `data-disabled` instead of the `disabled` attribute, no wrapper element — and Base UI
    blocks its click and keys. Its box is the enabled button's: the `[SPM-93]` tests in
    `tests/e2e/disabled-hover.e2e.ts` measure every visible disabled Button, then measure
    the same button again with `aria-disabled`, `data-disabled` and `disabled` stripped, and
    the two boxes agree within 0.5px. The surfaces are the Editor, the Pack view with the
    Create… dialog, Send to pack's disabled New pack… and the first-run screen. Any other
    disabled control (an input, a select, the slider, the dialog footer's buttons and the
    imperative eyedropper) keeps the native `title` with its blocker reason (CMT-837).
    A disabled Button stays in the Tab order, and code that looks for the first enabled one
    tests `aria-disabled` as well as `:disabled`. The imperative `dialog.ts`, `combobox.ts`
    and their stylesheets are retired.
  - **Contrast rule**: every text pair, focus ring and state cue below is at least 3:1 in
    both themes. Control boundaries are exempt by owner decision 2026-12-02 (SPM-99): the
    frames `--input` draws (inputs, selects, textareas, the outline button, an unchecked
    checkbox, the picker popup) and the decorative `--border` are reported but not
    thresholded; `--input` also tints the faint fills of the dark Checkbox and the Input
    Group, which no threshold covers. What the state cues are: the `--accent-ink`
    boundaries (the default button, a checked checkbox, the focus ring), the
    `--danger-border` and tone edges, and the tone fills' text. A slider's value fill
    (`--primary`, 2.41:1 on its track in Light) is exempt too (owner decision 2026-12-04):
    the thumb carries the position and the fill keeps the Telegram-blue accent.
    `tests/shadcn-contrast.test.ts` is the source of truth: it asserts the thresholded pairs
    and that this table equals the computed ratios, exempt rows included; print the table
    with `SHADCN_CONTRAST_TABLE=1 bun test tests/shadcn-contrast.test.ts`.

    | Pair | Light | Dark |
    | --- | --- | --- |
    | foreground / background | 14.97 | 15.27 |
    | background / foreground (tooltip) | 14.97 | 15.27 |
    | foreground / card | 15.98 | 13.80 |
    | card-foreground / card | 15.98 | 13.80 |
    | popover-foreground / popover | 15.98 | 13.80 |
    | primary-foreground / primary | 6.27 | 6.27 |
    | primary-foreground / primary hover | 5.21 | 5.21 |
    | primary-foreground / live | 6.05 | 6.05 |
    | secondary-foreground / secondary | 15.98 | 13.80 |
    | muted-foreground / muted | 5.57 | 7.98 |
    | muted-foreground / background | 5.57 | 7.98 |
    | muted-foreground / card | 5.95 | 7.21 |
    | accent-foreground / accent | 14.97 | 15.27 |
    | destructive (text) / background | 7.97 | 10.59 |
    | destructive (text) / card | 8.51 | 9.57 |
    | destructive (text) / danger-bg | 7.65 | 8.84 |
    | success (text) / success-bg | 4.74 | 7.20 |
    | success (text) / background | 5.01 | 10.44 |
    | success (text) / card | 5.35 | 9.43 |
    | muted-foreground / success-bg | 5.28 | 5.50 |
    | warning (text) / warn-bg | 7.49 | 10.03 |
    | warning (text) / background | 7.55 | 12.63 |
    | warning (text) / card | 8.06 | 11.41 |
    | input (boundary, exempt) / background | 1.24 | 1.53 |
    | input (boundary, exempt) / card | 1.32 | 1.38 |
    | slider fill (exempt) / track | 2.41 | 7.01 |
    | primary border (accent-ink) / background | 5.16 | 7.01 |
    | primary border (accent-ink) / card | 5.51 | 6.33 |
    | destructive border / background | 4.03 | 4.24 |
    | destructive border / card | 4.30 | 3.83 |
    | success border / background | 3.28 | 5.27 |
    | success border / card | 3.50 | 4.76 |
    | warning border / background | 3.57 | 4.49 |
    | warning border / card | 3.82 | 4.05 |
    | warning border / success-bg | 3.39 | 3.10 |
    | ring (focus, full opacity) / background | 5.16 | 7.01 |
    | ring (focus, full opacity) / card | 5.51 | 6.33 |
    | border (decorative, exempt) / background | 1.24 | 1.53 |
    | border (decorative, exempt) / card | 1.32 | 1.38 |
- Difficult implementation choices get ADRs and detailed task breakdowns.
- **UI conventions** (owner decisions 2026-11-21, 2026-11-22, 2026-11-25):
  - Every two-option confirmation in the app (deletes, Draft/Live, invalid import, creating
    a Library) uses the one shared in-app dialog: the safe choice is the default (focused,
    primary), and Esc and closing choose the safe option. Buttons read action first, safe
    choice last (one exception: the "even WEBP is too large" question, §6 Save). Forms
    that collect input (New pack, Send to pack) are not confirmations: their submit button
    stays primary.
  - Disabled controls look disabled (faded).
  - Every control's tooltip reads **Name (Shortcut) — one-line description**; when the control
    is disabled, the blocker reason replaces the description entirely, so the tooltip still
    says what is missing (owner decision 2026-11-25). Tooltips open on hover only (not on
    focus), after the open delay of 2 s (owner decision 2026-12-10, SPM-118; it was 0.5 s, then 1 s)
    and never sooner: a tooltip that has shown does not make its neighbours open instantly, and
    it does not follow the pointer to other controls. Using a control (press, drag, wheel
    or scroll-stepping over it, a key) closes its tooltip and keeps it shut, pending opening
    included, until the pointer leaves that control and comes back (owner 2026-12-10, SPM-118).
    Open tooltips stay open while hovered, so they can be clicked: the popup takes the pointer
    (owner, 2026-12-02). Clicking the popup dismisses it and that click never reaches the
    control beneath; clicking the trigger closes its tooltip, and moving the pointer off both
    the trigger and the popup closes it. A disabled control still takes the pointer (no
    `pointer-events: none` on Button or NativeSelect, SPM-102), so hovering it shows its
    native-title reason; it only does not light up on hover or sink on press.
  - Every message that stays until dismissed has an **X** close button on its left as well as
    **Dismiss** on its right; both do the same (owner decision 2026-11-22). The red message
    line (errors and blocked-action reasons, in the Editor and the Pack Manager) is not such a
    message: it stays until the next command replaces or clears it, and has neither (owner
    decision 2026-11-22; reaffirmed 2026-11-25). In the Editor it sits in a reserved row under
    the toolbar with a fixed minimum height that never collapses — the old collapse-when-empty
    behaviour is gone, so the interface never jumps when a message appears or disappears
    (§6 Layout); no overlay redesign, no close buttons (owner decision 2026-11-25).

## 3. Domain model

### Pack
- **Title**: free text, 1–64 characters; always editable.
- **Short Name**: Telegram slug — letters/digits/underscores, must begin with a letter, no
  consecutive underscores, ≤64 characters. Auto-derived from the title, manually editable
  **only while Draft; locked once Live** (Telegram short names are immutable after creation).
  The `_by_<bot_username>` suffix applies only to bot-created sets (future sync, not v1).
  Short Names are **unique within the Library** (case-insensitive) because each pack's folder
  is named after its Short Name; an auto-derived name that is taken gets a numeric suffix
  (`cats_2`), a typed one is refused. Windows reserved names (`con`, `prn`, `aux`, `nul`,
  `com0`–`com9`, `lpt0`–`lpt9`) are refused; an auto-derived name that would be reserved
  gets a `_pack` suffix (e.g. `con_pack`).
- **Status**: **Draft** (default for new packs; not yet on Telegram) or **Live** (exists on
  Telegram). v1: manual toggle both ways; each direction asks for confirmation (owner decision
  2026-11-21): Draft→Live confirms that going Live locks the Short Name, Live→Draft warns.
  Both are in-app dialogs with exactly two buttons and no Cancel. Draft→Live is titled "Go Live?"
  with **Go Live** and **Keep Draft**; Live→Draft is titled "Revert to Draft?" with **Make Draft** and
  **Keep Live**. The keep button (Keep Draft / Keep Live) is the default (focused, primary), also on
  Esc and close (owner decision 2026-11-21).
  Live status otherwise changes nothing in v1 beyond the badge and the short-name lock.
- **Thumbnail**: optional; see §6.
- Deleting a **Draft** pack deletes its folder and files after confirmation. Deleting a
  **Live** pack deletes locally only, warning that the Telegram pack remains and must be
  removed via @Stickers.
- Warn (do not block) when a pack exceeds **120 stickers** (Telegram's cap).
- **Hard cap: 999 stickers per pack** (owner decision 2026-12-13, SPM-130). Sticker files are
  named by position in three digits (`001.png`), and position 1000 would give `1000.png`,
  which sorts before `101.png` in @Stickers. The Rust core refuses to add past 999, so import
  (files, folders, drops), Send to pack and the Editor's Save as a new sticker all stop at it.
  The whole operation is refused, never a part of it, with a message that names the limit
  and the 120 limit, never the number 999 (owner decision 2026-12-14: every message counts
  against 120): "Adding 5 would put you 882 stickers over the 120-sticker limit; this pack
  can't take that many more." ("the target pack" when sending; "You are 879 stickers over
  the 120-sticker limit; this pack can't take any more." when the pack is already at the cap).
  The over-120 warning reads "You are 10 stickers over the 120-sticker limit. Remove them
  before uploading." Files that fail the sticker
  rules do not count toward an import. Replace, reorder and delete add nothing and are never
  refused. The 120 warning is unchanged and still shows between 121 and 999. A cap at 120
  would save no space: names stay three digits either way.

### Sticker
- One finished, flattened PNG or WEBP image belonging to **exactly one pack**, with its own
  **Emoji String** and position. (ADR-0002)
- Static packs may mix PNG and WEBP; there is no pack-level format.
- **Emoji String**: 1–20 emoji. Validation warns, never blocks (drafts may be incomplete).
  One-click copy of the exact string to clipboard.
- **Duplicate**: independent copy of image file + emoji string into another pack, appended at
  its end; editable separately afterwards.
- **Move**: duplicate + delete original, offered as one action.
- **Missing**: file absent from the library (desync). Highlighted in the Pack Manager;
  cannot be edited, duplicated, or moved until replaced via the validated drop-in path (§5).

### Library
- App-managed folder chosen at first run (suggested default `Documents\Stickerpack Library`),
  containing the SQLite DB and one folder per pack, named after the pack's Short Name (a Draft
  Short Name edit renames the folder). Path shown in settings.
- **Manual re-pointing in v1**: settings can point the app at another library folder (moved or
  restored library). Re-pointing expects an intact library (DB included).
- **Crash safety of the DB**: the DB uses SQLite's default rollback journal. A crash or power
  loss mid-commit can leave a hot `library.db-journal`; whenever the app checks a Library
  (status, re-pointing, every command) it first opens the DB read-write once so SQLite rolls
  back to the last committed state and removes the journal itself (SPM-129). The journal is
  never deleted by hand. On a read-only Library the rollback cannot happen and the Library is
  reported Invalid, as before.
- A **fresh** library + DB can always be created from scratch (first run, or re-point at an
  empty folder). **Reconstructing** metadata (titles, short names, emoji, status, thumbnails)
  from orphaned image files is out of scope for v1.
- A successful **re-point or fresh-Library creation from Settings** re-boots the app and keeps
  it on Settings, showing the new path at once. First run and a normal app start still open the
  Editor, and an unusable Library still starts on Settings with its banner (owner decision
  2026-11-30).
- An older Library's database is upgraded to the current schema when the app opens it: the
  migrations it lacks are applied once, in order, in one transaction (owner decision
  2026-11-21; ADR-0007).

## 4. Files and order (ADR-0003)

- Sticker files are named by position: `001.png`, `002.webp`, … — three-digit zero-padding,
  extension = actual format. Thumbnail is unnumbered (`thumbnail.png` / `thumbnail.webp`).
- Reorder, insert, duplicate, move, and delete **rename files on disk** so filenames always
  match pack order. Renames must be crash-safe (two-phase to avoid collisions); DB and
  filenames must never disagree after an operation.
- The library is app-managed: renaming files outside the app desyncs it.
- **Desync checks run when a pack is opened, on a manual refresh, and each time the Pack list
  is shown (SPM-25). Never on app start** (the app opens in the Editor). Each check first
  recovers the pack's own interrupted work (ADR-0004), then marks absent files **Missing**.
- "Open in explorer" ("Show in Finder" on a Mac) opens the pack folder **with the sticker's file
  selected**.

## 5. Pack Manager

Command map agreed with the owner on 2026-11-19 (SPM-4). One selection→panel paradigm for
stickers, Missing stickers, and the thumbnail.

### Top bar (owner decisions 2026-11-26, SPM-26)
Left to right: a **reserved back slot**, the **Editor** and **Pack Manager** tabs, the app
name **Stickerpack Maker** pushed to the right, and the **Settings** tab in the top-right
corner. Nothing in the bar moves between states (in a pack, on the Pack list, in the Editor
or Settings, a long pack Title).
- **Back slot**: a secondary button **← Pack list** (tooltip "Back to the list of packs"),
  visible only while the Pack Manager shows a pack and otherwise hidden but still taking its
  space (visibility, not display). It does what the pack header's old button did, and like it
  is disabled while the pack view is busy.
- **Tab icons**: every tab has an icon (18px) and a label with a 6px gap: Editor = scissors,
  Pack Manager = layers, Settings = cog (drawn in `src/icons.ts`; chosen from a sheet rendered
  and measured at the real size).
- **The Pack Manager tab names the open pack on every screen**: "Pack Manager", a "›"
  separator, then the pack's Title (font-weight 600, capped at 160px with an ellipsis), while
  a pack is open; plain "Pack Manager" when none is. The name follows the pack's Title as it is
  edited and disappears when the pack is closed, deleted or left for the list, and when the
  Library changes. Tooltip: from the Editor or Settings with a pack open, **Back to “<full
  Title>”**; while the pack is on screen, **Back to the list of packs**; otherwise none.
- **Tab clicks**: the Pack Manager tab from another screen shows the open pack (and
  any pending reveal after an Editor save), as before; clicked while the pack is on screen it
  goes to the Pack list (ignored while the pack view is busy); on the Pack list it reloads
  the list.

### Pack view modes
- **Normal (default)**: dragging does nothing. Selection: click = select that sticker
  (replaces any selection); Ctrl+click (⌘-click on a Mac) = toggle in/out; Shift+click = range;
  Esc = clear selection. One selected → detail panel; several → aggregate panel.
- **Reorder** (toggle button in the pack toolbar): drag to reorder, one sticker at a time;
  selection shortcuts inactive; Esc or the toggle exits. Reorder renames files on disk (§4).
  Reorder mode is obvious at a glance: every sticker tile turns a theme-matched green, and a
  faded copy of the dragged sticker follows the cursor (owner decision 2026-11-21).
- The two modes are mutually exclusive; the toggle is always visible.
- **The grid takes no keyboard focus** (owner decision 2026-11-26, SPM-26): sticker tiles and
  the thumbnail slot are not focusable, so no focus ring ever shows on them (the owner saw one
  after Shift-click and Esc). Selection is by mouse; Esc (clear selection, exit Reorder) and
  Delete work from anywhere outside a text field.
- Sticker tiles have one fixed size and show position, preview and at most one warning
  flag: **Missing** takes priority over the emoji-count flag. The Emoji String shows in the
  detail panel, not on the tile (owner decisions 2026-11-21 and 2026-11-22).
- The side panel is full-height and always beside the grid, at every window width; the grid
  scrolls on its own (owner decision 2026-11-21). Both reserve their scrollbar's space, so
  nothing narrows or jumps when a scrollbar appears (owner decision 2026-11-22).
- Pack toolbar, in this order: **Refresh** (refresh icon before the label), **Add images…**,
  the sticker count (fixed width), **Open in explorer** (opens the pack's folder), and
  **Reorder** last, so its "Done reordering" label never moves another control (owner
  decision 2026-11-22). The Reorder-mode instructions (including that selection is off)
  show in the side panel, not the toolbar, so the toolbar never changes.

### Detail panel (single selection)
- Large preview; metadata: position, format, dimensions, file size.
- **Emoji String**: inline editable box of four rows of five that shows all 20 emoji at once
  (type, or Win+. for the Windows emoji panel); past 20 it grows a row instead of scrolling.
  Everything that is not an emoji is stripped when it is saved, and the count counts the
  stored emoji (owner decision 2026-11-27). Beside the box: a
  small square icon-only **copy** button (a successful copy shows ✓ with a soft green fill,
  border and icon, `--success-*`, the red failure tint's mirror, here and in the Upload list:
  owner decision 2026-11-25) and the live 1–20 count; the count warning shows
  below (owner decisions 2026-11-21). Emoji are drawn with the colour emoji font first, never
  as monochrome text glyphs (owner decision 2026-11-22). The emoji font is a Settings choice
  (SPM-17, owner decisions 2026-11-21): **Android** — bundled Noto Color Emoji (SIL OFL 1.1),
  the default, covering emoji the installed Segoe UI Emoji lacks (e.g. 🫵, Unicode 15);
  **Twemoji** — bundled (COLRv0), artwork CC-BY 4.0 with the credit shown in Settings and the
  licence texts shipped beside the fonts (SPM-117: WebKit draws COLRv1 emoji as blocky clip-box
  rectangles in the text-edit overlay, so Twemoji ships as COLRv0 and Noto as an SVG-only font,
  `Noto-SVG.ttf`: an OT-SVG table, no COLR or CPAL. WebKit draws that table in the overlay and the
  canvas draws it with resvg (owner decision 2026-12-12, SPM-126). COLR was dropped, with the
  variation-selector subtable, so WebKit draws variation-selector-16 emoji such as 🏳️‍🌈 ❤️ 1️⃣
  from Noto instead of Apple Color Emoji (owner decision 2026-12-13). Chromium and WebView2 cannot
  draw OT-SVG, so the bundled Noto draws blank in the DOM there; accepted, the Mac is the supported
  platform (owner decision 2026-12-13). Provenance and recipe in `public/fonts/README.md`);
  **Windows** — the platform's system emoji font, nothing bundled (Segoe
  UI Emoji on Windows; on macOS the option is labelled "macOS (system Apple Color Emoji)", SPM-79);
  **custom font file** — a user-picked .ttf/.otf/.woff2, read from where it is and never shipped;
  a custom file that is missing, not a font, over the app's own 512 MiB cap (SPM-79: it bounds
  what is read whole and passed over IPC), or refused by the embedded web engine (some
  fonts the OS itself renders are rejected inside the app — not a bug drawable around) falls
  back to Android with a message in Settings; the over-limit message names the limit up front,
  because the engine's own refusal is an opaque "Invalid font data" (owner decision 2026-11-27).
  The refused-by-the-engine message shows the file name only (no path): one sentence, "<file>
  looks like a font, but the app's embedded web engine refused to load it.", followed by the
  engine's raw error in brackets; explanation plus raw error together is intended, the raw
  error alone being the earlier problem (owner ruling 2026-12-02).
  The choice changes every emoji in the app without a restart (one font-family stack on the
  emoji fields' shared variable, re-measuring the Emoji String box; since SPM-20, Editor
  text layers' emoji follow the same choice — the Rust text renderer draws them in colour
  from the style's chain), and persists in the app
  config next to the Library path.
- Actions: **Edit** first asks **Edit / Replace… / Cancel** (Cancel is the safe default):
  Edit opens the flattened image in the Editor, Replace runs the Replace flow below (owner
  decision 2026-11-21). A session opened with Edit remembers that sticker: saving it
  offers to replace the sticker in its slot (§6 Save; owner decision 2026-11-22).
  Opening in the Editor while it has unsaved changes asks first, in the shared dialog: "The
  editor has unsaved changes. Do you want to discard these or continue editing?" (Discard /
  Keep editing, Keep editing by default); either way the view then switches to the Editor,
  which opens the sticker only after Discard. **Replace** (preserves position + emoji;
  validated drop-in or via Editor, §5 replacement rules below); **Send to pack…**; **Open in
  explorer** (folder opens with the file selected; the button ends with an "opens in another
  program" icon, as every Open in explorer button does); **Delete** (confirmation dialog
  showing the preview and position (no Emoji String; owner 2026-12-04), then permanent;
  Delete key shortcut). No double-click behavior in v1.

### Aggregate panel (multiple selection)
- "N stickers selected" + combined file size. Exactly two actions: **Send to pack…** and
  **Delete** (bulk confirmation showing the affected stickers' previews and positions, no
  Emoji Strings; owner 2026-12-04). Per-sticker actions require
  single selection.

### Send to pack (single and bulk; the unified Duplicate/Move command)
- Dialog: the pack picker (a searchable pack field with Draft/Live badges, described in §6
  Save), current pack excluded, with inline **New pack…** (Title → auto Short Name, Draft)
  beside it (owner decision 2026-11-22). The dialog always opens with focus in the pack
  field, even when a pack is already chosen, so Enter never sends at once (owner decision
  2026-11-22).
- Checkbox **"Delete originals after sending"**, default off. Off = Duplicate; on = Move.
- Stickers append at the target's end in source-pack order, each with its emoji string
  copied — independent copies (ADR-0002).
- **Two-phase transaction, enforced in the library core**: (1) copy and verify every
  selected sticker; (2) only if ALL copies succeeded and the checkbox is on, delete the
  originals and **renumber the source pack to fill the gaps** (files renamed; no erroneous
  Missing states afterwards).
- Failure rules: any copy failure → roll back partial copies, originals untouched, per-file
  error report. Delete-phase failure → explicit report of the final state (what was copied,
  what remains); never silent loss. Target reaching the 120-sticker cap → warning; the send
  would take the target past the 999 hard cap (§3) → refused whole before any copy, nothing changed.

### Replacement rules
- *Drop-in*: file must already be a valid sticker (PNG/WEBP, one side exactly 512 px,
  ≤512 KB). Non-conforming files are **hard-blocked** with "open in editor / cancel". The Replace picker
  lists the Editor's formats too, and a picked JPEG is hard-blocked the same way (owner,
  2026-12-08, SPM-113).
- *Editor*: edit the existing flattened image, or edit a new image, then save into the slot. The
  hard-blocked drop-in's "open in editor" opens the picked file with the slot as the session's
  origin, so saving offers **Replace #N in <pack>** (the default), per §6.

### Missing stickers
- Warning badge on the tile; the pack view's summary is the warn state of the toolbar's sticker
  count (§5 Pack-level; owner decisions 2026-11-25); panel banner with **Replace file** (the validated drop-in path)
  and **Delete** (removes the slot and renumbers the pack to fill the gap). Edit and Send
  are disabled with the reason shown.

### Thumbnail slot
- Same panel paradigm minus emoji and position: Create (new image or a copy of any pack
  sticker, via Editor thumbnail mode), Replace, Delete, Open in explorer. Visually distinct
  slot at the end of the list; unnumbered file (§4).

### Upload list
Upload list is a dialog over the pack view, titled "Upload list", not a third pack view mode
(the modes above stay Normal and Reorder). It lists the pack to upload it through @Stickers:
every sticker in order with its emoji, to copy from. All of it is owner decisions 2026-11-25.
- **Opening it.** The header button **Upload…** (§5 Pack-level). It works in Draft and
  Live. It is disabled when the pack has no stickers, a thumbnail alone not counting, with the
  reason "The pack has no stickers yet" as its tooltip; enabled, its tooltip reads "Upload…
  — Every sticker in order with its emoji, for uploading through @Stickers" (§2). It
  is disabled while the view is busy, like its header siblings. Opening it while Reorder is on
  ends Reorder first. It is a modal built on the app's shared dialog (§2), so the pack view's
  file-drop import ignores a file dropped on the window while it is open. It always opens
  scrolled to the top; focus starts on the first enabled Open in explorer button (Close if
  none); Esc or **Close** closes it. Light and dark themes.
- **Lines above the list.** On a Draft pack, the muted note "This pack is a Draft: press Go Live
  once @Stickers' /publish succeeds." Over 120 stickers, the pack-size message of §3 as a warning
  line: informational, it blocks nothing. Both can show.
- **The list.** A vertical scrollable list in pack order. Every sticker is one fixed-height
  row, and no row carries a warning flag. Columns: the position (**#N**, sized for "#120"), a 56px
  preview, an icon-only **Open in explorer** button, a **copy** button, and the **emoji box**,
  the one flexible column. Tab order within a row: Open in explorer, copy, emoji box; Close is
  last. The Open in explorer button shows only the "opens in another program" icon, named for
  assistive technology "Open #N in explorer", with the tooltip "Open in explorer — Show this
  file in File Explorer, selected" (§2, §4). The copy button and its feedback are the detail
  panel's (✓ and a green tone on success, a red tone on failure; see Pack-level, Tones).
- **Ready to go live.** While the pack is ready, the header **Upload…** button takes the
  success tone (a soft green fill with its border and text; Pack-level, Tones; no change of size) and its tooltip's description
  becomes "Upload… — Ready to go live: every sticker has its file and 1–20 emoji", so colour is
  never the only signal (owner decisions 2026-11-25). Ready means all of: at least 1 sticker; at
  most 120; no sticker Missing; every Emoji String counted as the app counts (only emoji are stored)
  at 1–20 emoji; the pack is a Draft; a thumbnail, if set, is not Missing (no thumbnail does
  not block). Otherwise the button and its tooltip are as above; a disabled button is never
  green, and a Live pack never is. It is recomputed on every render, so emoji edits (panel or
  dialog), Refresh, add/delete and Go Live / Revert to Draft all update it.
- **The emoji box.** A fixed two-row box that never resizes and scrolls inside past 20 emoji. It
  saves like the detail panel's Emoji String box (§5 Detail panel): on change, non-emoji
  stripped, warn-only (never blocks), Enter ends the edit, through the same command, so the
  edit reaches the Library and the pack view's tiles and panel. The dialog's preferred width fits
  ten emoji per row, computed from the measured width of an emoji glyph in the emoji font
  (re-fitted when fonts finish loading); it is capped at the window, so the emoji box shrinks and
  nothing overflows sideways, with the copy button always fully visible.
- **A Missing sticker.** Its row shows the Missing art on a dashed border; Open in explorer is
  disabled with the Missing reason as its tooltip (§2), the preview cannot be dragged, and
  the emoji box and copy still work.
- **The thumbnail.** When the pack has one, it is the last entry: no #N, its preview, its Open
  in explorer button, no copy button, and the muted text "Thumbnail — no emoji" where the
  emoji box would be. If its file is Missing: the Missing art, Open in explorer disabled
  with the tooltip "The thumbnail file is Missing; replace it first.", not draggable. With
  no thumbnail there is no entry.
- **Drag out.** Each present file's preview, stickers and the thumbnail, is a drag handle (grab
  cursor, an accent outline on hover, tooltip "Drag to Telegram — Drag this file straight into
  the @Stickers chat"). Pressing it and moving a few pixels starts a native OS file drag of that
  file, so it can be dropped into Telegram Desktop. The webview names only a sticker or pack id;
  the app resolves the path itself (as Open in explorer does), so the page can never ask to drag
  an arbitrary file. Windows (OLE drag and drop) and macOS (AppKit dragging session) drag the
  file out; the cursor image is a small PNG made by the app, since Windows may not decode WEBP.
  The gesture runs on mouse events (a left press, then moves and the release followed on the
  window), because the macOS drag session swallows the real mouse-up; the app sends the webview
  a synthetic mouse-up when the drag ends, so the next press starts a drag too (SPM-80).
  Linux does not drag. The drag handle is pointer-only by nature (a native file drag); each
  entry's Open in explorer button is the keyboard route to the file.
- **No page-style selection.** Dragging the mouse across empty space selects nothing and images
  do not drag as images (the body is `user-select: none`, `img` has `-webkit-user-drag: none`);
  text boxes (inputs, textareas) and read-only text that shows a path, file name, URL, error or
  notice stay selectable (for example `.message` error lines, the Editor message row, notices
  and banners, the pack info notice, the rejected-files list, the detail panels' File and other
  rows, Upload-list notes, the Settings and first-run paths and credits, the invalid-file
  dialog), buttons inside them excepted, while pack names, sticker tiles and the toolbar do not
  (SPM-80, owner report 2026-12-13).

### Pack-level
- **UI conventions**: the app-wide dialog and dismissible-message rules are in §2.
- Create pack (Title → auto Short Name, editable while Draft; new packs are Draft).
- Pack list: shows how many packs the Library holds; each pack has **Open in explorer**, which
  opens the pack's folder (owner decisions 2026-11-21). From SPM-25 (owner decisions
  2026-11-25) each row also carries the pack's state, and the list is reorderable:
  - **Every show of the list is a full open check.** Each pack gets exactly what opening it
    gets (recovery, then the presence check, remembered like an open's), so the badges are
    true; the cost was measured on a 50 x 120-sticker Library (about 50 ms release, 120 ms
    debug). A pack whose check fails does not break the list: its row reads **Check failed**
    (the error as its tooltip); its counts and emoji come from the database and its
    thumbnail shows the None placeholder (see below).
  - **The row**, in columns that line up across rows (one grid, each row a subgrid): grip, a
    40px thumbnail, the Title with the Short Name under it (one line each, ellipsis, both in
    full in the tooltip), the **status badge**, the Draft/Live badge,
    Open in explorer, Delete.
  - **Search box**: an `<input type="search">` ("Search packs", 240px; accessible name, its
    `aria-label`: "Search packs by Title or Short Name") in the Pack list header,
    just before **New pack…** (tab order: search, then New pack…; no shortcut). It filters as
    you type, in the webview only: a pack shows when its Title or Short Name contains the
    trimmed text, case-insensitively, in the stored order; empty or blank text shows every
    pack. The header count reads "N of M packs" whenever the search has text, even when
    every pack matches ("2 of 5 packs", "9 of 9 packs", "0 of 1 pack"); with no text it is
    the plain total ("9 packs").
    With no match the list holds one line, "No packs match “text”."; a Library with no packs
    keeps "No packs yet. Create one to start." The webview's own clear button and Esc empty
    the box. **Reordering is off while the box has text**: the grips are hidden (their column
    stays, so nothing shifts) and a press on one starts no drag; clicking a row still opens its
    pack. The filter is kept across reloads of the list (after a delete or reorder, an error)
    and across leaving a pack and coming back, so the user returns to the next matching pack.
  - **Opening a pack**: a click anywhere on the row opens it, except on the grip and the row's
    buttons (Open in explorer, Delete), which keep their own behaviour; the click that ends a
    drag never opens. The row shows a pointer cursor and tints on hover, except the row being
    dragged; the grip's own hover stays visible on a tinted row. The title stays the one
    keyboard-focusable open control. Opening packs in quick succession shows the last one
    asked for, whichever finishes loading first; an earlier one that fails shows no error. Going
    back to the list, or revealing a sticker in the pack already open, also cancels a pack still
    opening.
  - **The thumbnail cell**: the pack's own thumbnail (tooltip "Thumbnail"); with none, the
    first sticker in a dashed frame ("No thumbnail: Telegram shows the first sticker"), or the
    Missing art when that sticker is Missing ("... which is Missing"); a Missing thumbnail
    file shows the Missing art ("The thumbnail file is Missing"); with no thumbnail and no
    stickers, a neutral "None" ("No thumbnail and no stickers yet"). A pack whose check failed
    shows the same "None" ("The pack could not be checked"): its files were never verified.
  - **The status badge** comes from ONE issue rule (`model/pack-issues.ts`) that the Pack
    view's green **Upload…** shares (ready = a Draft with no issues). Issues, most severe
    first: N Missing stickers ("1 sticker is Missing" / "N stickers are Missing"); Thumbnail
    Missing ("The thumbnail file is Missing"); over the limit, "N / 120" ("You are M
    stickers over the 120-sticker limit. Remove them before uploading.", M = N − 120;
    "Remove it" when M is 1); emoji issues, "1 emoji issue" / "N emoji issues" ("1 sticker's
    Emoji String is outside 1–20" / "N stickers' Emoji Strings are outside 1–20");
    Empty ("No stickers yet"). With several, ONE badge: the most severe label plus " +N" (N =
    the others), and the tooltip lists every line. Issues show on Live packs too. A Draft with
    none reads **Ready to upload** (soft success tone; "Every check passes: ready for
    @Stickers"); a Live pack with none shows no status badge. Issues are warn-toned.
  - **Stored display order.** The list's order is stored in the Library (migration 0003) and
    is display only: it never renames a folder or a sticker file. **New packs go at the
    top.** Existing packs of an older Library are backfilled newest first, so the list reads
    newest first from the upgrade on. Deleting a pack closes the gap.
    The pack pickers (Send to pack, the Editor's save target) list packs alphabetically by
    Title (case-insensitive, natural number order: "Pack 2" before "Pack 10"), not in the
    stored order.
  - **Drag to reorder**, from the row's **grip** only (six dots, a 32px-wide handle at the
    row's left edge, tooltip "Drag to reorder"). No
    Reorder mode or toggle. Pointer-only, like the Upload list's drag handle and the Pack
    view's Reorder mode: a faded copy of the row follows the cursor, the dragged row fades, a
    4px accent line between rows marks the drop, Esc mid-drag cancels, and releasing stores
    the order and reloads. There is no keyboard route to it.
- Pack header: Title always editable (its own "← Pack list" button is gone: the top bar
  carries it, see **Top bar** below; owner decision 2026-11-26, SPM-26); Short Name editable only
  in Draft, with "🔒 Locked" beside its label (the full reason as its tooltip) so the header
  never changes height (owner decisions 2026-11-22); the Draft/Live badge and its button sit
  right after the Short Name, labelled **Go Live** / **Revert to Draft** like the dialogs they
  open (owner decision 2026-11-21). Draft/Live manual toggle both ways, each direction
  confirmed (owner decision 2026-11-21); Draft→Live offers
  Go Live / Keep Draft, Keep Draft by default; Live→Draft offers Make Draft / Keep Live, Keep Live
  by default (owner decision 2026-11-21). **Upload…** sits immediately right of that
  status button (Upload list, above). The Draft/Live badge and the status button each keep
  a fixed width that fits the longer of their two labels ("Draft"/"Live", "Go Live"/"Revert
  to Draft"), so toggling the status never moves Upload…; the width is reserved by
  laying the other label invisibly over the shown one, not by a pixel value, so it holds in
  whatever font Windows draws. The header stays on one line at the 1100px window minimum
  (owner decisions 2026-11-25). The status button and Upload… use the default Button side
  padding (11px, §2), with no override.
  A Title too long for that line is never clipped, it makes the header wrap: the field is a
  one-row textarea that sizes to its own text (`field-sizing: content`, max-width 100%, and
  the 260px minimum it always had; an input cannot wrap, it only scrolls its text out of
  sight) and, when even one line cannot hold it, it takes its own line at full width and grows
  to a second row, with Short Name and the status row wrapping below it — so a full-length
  Title (64 characters, limits.json) is shown whole, and the one-line rule above holds for
  every Title that fits it (owner, 2026-12-02, SPM-94). Measured in the e2e harness at the
  1100px window floor, in its default font: 64 worst-case "W" glyphs need 1271px at the
  Title's 18px/600 against 1060px of header line (1038px inside the field), so the Title
  takes two rows there; the 251px-wide field before the rule clipped 1020px of that text.
  The harness's `system-ui` is DejaVu Sans, wider than Windows' Segoe UI, so the rule is
  conservative. The field's single-row height stays 38px, so every Title that fits keeps the
  header's one line.
- **The Live badge** is a solid green fill (`--live-bg`, one value in both themes, so nothing
  changes between themes) with the same dark text (`--accent-text`) as before, loud on purpose;
  Draft stays the quiet grey badge. It applies in the pack header and the Pack list alike (one
  shared badge), and the reserved width above is unchanged. The text is 6.1:1 on the fill; the
  fill against the page is 2.5:1 on `--bg` and 2.7:1 on `--panel` in light (dark 6.8:1, 6.1:1), the
  same as the old blue badge (~2.6:1), not pushed higher so it does not turn heavy (owner
  decisions 2026-11-25).
- **The reserved notification area.** The pack view's red message line and its info notice share
  ONE area above the sticker grid, and hold nothing else. Both are strictly single-line: a long
  text ends in an ellipsis, with the full text in its tooltip (`title`) and, for the notice, in
  its `role=status` text for screen readers. The area's height is exactly one message line + the
  gap + one single-line notice + the focus-ring padding (a calc over the `--notice-*` properties
  in `.pm-notices`). It never grows, never collapses (an empty message line still reserves its
  row) and never scrolls: overflow is impossible by construction, not hidden, so the grid's top
  edge never moves when a notice appears or is dismissed (the Editor's reserved message row, §6,
  is the precedent). The message line still has no close and stays until replaced; the notice
  keeps the X and Dismiss. The Pack list is not part of this (owner decisions 2026-11-25).
- **The toolbar's sticker count carries the pack-level warnings.** The over-120 warning and the
  Missing summary are no longer banners: when the pack has more than 120 stickers OR any Missing
  sticker, the count ("125 stickers", the same text, at a fixed width now wide enough for the glyph and the longest count and unchanged between the clean and warn states) takes the warn tone
  (`--warn-*`) and shows a warning glyph inside its reserved width, so colour is never the only
  signal and nothing in the toolbar moves. Its tooltip and accessible text give the reasons: the
  over-120 text, and/or "N Missing.". The width fits the glyph and "999 stickers". Tiles keep their
  Missing flags, and the detail panel keeps its own Missing banner (owner decisions 2026-11-25).
- **The import notice and "Show…".** After an import, ONE notice reads as the import summary; when
  files were rejected it is followed by a **Show…** link button. The text is truncated, never the
  link. Show… opens a dialog titled "Not added" (the shared dialog, Close and Esc) listing each
  rejected file with its reason and, where the Editor can import it, **Open in editor**. The list
  belongs to the notice: Dismiss or the next action's notice replaces it. There is no separate
  "Not added:" banner (owner decisions 2026-11-25).
- **Tones.** One shared style per tint, so a colour edit propagates. Since SPM-55 they are the
  shared tone variants of §2 (`src/shadcn.css`): `.tone-success`, `.tone-danger` and
  `.tone-warning` each define one palette from the `--success-*` / `--danger-*` / `--warn-*`
  tokens, and `.tone-surface`, `.tone-outline`, `.tone-text` and `.tone-warning-outline` choose
  which parts to paint. Every tinted control uses them: the copy button's success flash (green)
  and failure flash, toggled for the flash as before, the ready **Upload…**, the Pack list's
  status badges, the flags, the warn banners and the pack-size note, the sticker count's warn
  state (with its glyph), the warn Emoji String boxes, the Missing-art placeholders (the ones
  inside the dialog bodies keep the app's own colours, through the
  `.pm-missing-art:not(.tone-surface)` seam), the delete-pack confirmation's warning line, the
  Upload list's Missing entry borders, the Reorder tiles (a Missing sticker keeps the warning
  boundary over the green) and the red message line. Text on the fills is at least 4.5:1 and the
  borders at least 3:1 on the page and panel, in both themes (§2's table). On hover a toned
  button keeps its fill and darkens its border to the text colour. (Owner decisions 2026-11-25;
  SPM-55.)
- **Bulk import**: drag-drop multiple images onto a pack, or pick them with Add images. Same
  validity rule as drop-in — valid files added as-is in natural filename order ("sticker2"
  before "sticker10"), because Windows hands dropped files over in its own drag order, not
  Explorer's view order (owner decision 2026-11-21); invalid files rejected per-file with an
  "open in editor" option. Imported stickers get no emoji; empty-emoji stickers are flagged.
  A drop imports only while the Pack view is on screen; on the Editor a drop opens there (§6).
  The picker lists the Editor's formats (PNG, JPEG, WEBP). A picked JPEG is rejected per-file
  like a dropped one, with its reason and "open in editor". Sticker files stay PNG or WEBP,
  added as-is, never converted (owner, 2026-12-08, SPM-113).
- Pack-view messages that stay until dismissed (notices such as "Checked the pack folder…"
  and the import summary) have an **X** on the left as well as **Dismiss** on the right
  (owner decision 2026-11-22).
- Desync checks on pack open, manual refresh and each show of the Pack list, never on app start (§4).
- 120-sticker warning (the sticker count's warn state, above); pack deletion semantics per §3.

## 6. Editor

### Layout: top row, panels, status strip (SPM-15)
The Editor's frame is one top row, a reserved message row, a left tools panel, the canvas, a
right tabbed panel and a bottom status strip. The record below is the agreed design for this
pass.

- **One top row** (the Editor toolbar), left to right: **Undo**, **Redo** | **Fit in 512**,
  **Cover 512**, **Long side 512** | the free-resize cluster, reading as one sentence —
  **[Long/Short] side [N] px Resize** | **Guide**, **Crop to {size}** | a flexible spacer |
  **Save…**, **Close**. Thin vertical rules divide neighbouring groups: rules 1–3 sit
  exactly 8px from the controls on both sides; the fourth sits after the flexible spacer,
  8px from **Save…** on its right and 8px from the spacer on its left (owner decision
  2026-11-25). Undo, Redo, Save… and Close become icons and the seven renamed sizing and
  crop controls stay text (owner decisions 2026-11-25; the icon pass is planned for v2 — §9 v2 plan).
  The row holds its one line from the window's 1100px minimum up (Window, below).
- **The reserved message row** sits under the top row: fixed minimum height, never collapsed
  (§2; the CMT-290 canvas jump).
- **A bottom status strip**: the live readout (Crop and sizing, below) on the left; on the
  right, in this order, the zoom level, the **Reset view** button and the unsaved-changes dot
  (owner decision 2026-11-25 — Reset view sits in the status cluster, never floating at the
  canvas/panel boundary).
- **A left tabbed tools panel (192px)**: browser-style tab leaves stuck on the panel's top
  edge and protruding past it over the canvas until the icon pass (§9 v2 plan). The tabs:
  - **Select**: Move, Rectangle, Lasso, Wand; the Tolerance and Feather fields; the contextual
    actions Cut and Paste.
  - **Paint**: Erase, Restore, Warp; the Brush field; Remove background, which stays
    conceptually with its brushes (owner decision 2026-11-25), with Cancel download beside it
    while the model downloads.
  - **Effects**: Outline and Glow.
  - **Text**: Add text, Edit text and the five text style controls — the CMT-366 resolution:
    text-outline styling lives under Text, the Outline EFFECT tool under Effects.
  - Tool **settings live in the panel under their tool**: Warp's strength and radius while
    Warp is active, Outline's or Glow's controls with Apply/Cancel while that effect is active
    (Layers and tools, below). The effect's `On: <layer>` target line **wraps within the
    panel** at any name length, over as many lines as it needs; the owner accepts Apply/Cancel
    being pushed down (owner ruling, from the Windows test, 2026-11-25). The horizontal effect
    bar is **retired**: its appearing and disappearing used to shift the canvas, the CMT-290
    disease, and a change inside the panel never moves it. Sliders stay wheel-scrollable with
    direct-entry fields (2026-11-23 decision), narrower for the panel (owner decision
    2026-11-25).
- **Panel switching** (owner decision 2026-11-25): a tab click shows its category and stays
  there; every tool activation **except Move** surfaces that tool's category — by its button or
  its shortcut. **Move never moves the panel**: its toolbar button, and every automatic return
  to Move (Cut, an Outline or Glow **Cancel or Apply**, a discarded Outline/Glow preview, a
  text edit ending), leave the left panel where it is. The ONE exception is Move's keyboard
  shortcut (**V**), which surfaces Select (owner decision 2026-11-30). Opening text editing
  (Add text, Edit text, a double-click on a text layer) surfaces Text, and the panel stays where
  it is when the edit ends, because the panel follows the active editing surface; using the
  Text tab's five style controls does NOT end an open edit or leave Text (SPM-87, below) — the
  tab stays while they restyle the text being edited. Selecting or deselecting layers never
  switches — text layers included, the owner dropped the auto-switch — and neither do
  undo/redo, saving, or a view change.
- **Single-key tool shortcuts**, active only while no text field or typing overlay has focus
  (like Delete and Ctrl+Z today): **V** Move, **R** Rectangle, **L** Lasso, **W** Wand,
  **E** Erase, **Shift+E** Restore, **B** Warp, **O** Outline, **G** Glow, **T** activates the
  Text category. The bindings sit in a changeable data-driven table; a rebinding UI is parked
  in the v3 lot (§9; owner, 2026-11-28). The existing modified shortcuts (Ctrl+Z/Y/X/V/S, Delete, Esc) are unchanged.
- **A right panel (240px)** with tabs **Layers / Actions / Emoji**:
  - **Layers**: the layer list in a bounding box; the action buttons BELOW the box's bottom
    edge, a two-column grid — the left column changes the stack's size (a tall **Add image as
    layer…**, its ellipsis marking the picker dialog, over **Delete**), the right column
    manipulates layers (**Move up**, **Move down**, **Merge selected**) (owner decision
    2026-11-25). CMT-193's move of Add image as layer into the Layers panel lands here. The
    list displays **stack-bottom-first** and is **bottom-anchored**: the base image sits at the
    box's bottom edge nearest the action buttons, newer layers rise above it, so
    rows keep their flow positions — nothing reorders — and the box caps at
    **seven rows**, scrolling internally beyond (owner ruling, from the Windows
    test, 2026-11-25 — no more than 7 layers expected). The selected layer's row
    is revealed on every render: adds auto-select their new layer, so a layer
    added past the cap always scrolls into view; an out-of-view selection
    scrolls to it; a fully-visible selection never nudges; and revealing the
    Layers tab lands on the focused row (owner ruling, from the Windows test,
    2026-11-25).
  - **Actions**: a READ-ONLY list of every undoable document action, oldest first, with a
    current-position marker. It prefills with **twenty zebra-striped lines** — empty decorative
    rows filling to twenty — the history's view wanting size where the stack only needs its
    rows (owner ruling, from the Windows test, 2026-11-25). Its scroll **tracks the current
    action**: the current row is kept in view, never nudged when already visible, and a tab
    reveal lands on the current row. The box ends at its twenty rows' height
    with plain panel below it — no stretching to the window bottom (owner
    ruling, from the Windows test, 2026-11-25) — giving way at the 600px window
    minimum like the Layers box. The history records a human-readable label IN-BAND at
    apply() time (`{state, label}` entries). The selection's own steps (SPM-23) nest under a
    Select entry and vanish with the trail's rules — the next document action clears them —
    and the memory budget can drop the oldest entries. Clickable jump-to-state is a PLANNED
    LATER promotion, not v1 (owner adopted the labels-now/read-only-now plan, 2026-11-25).
  - **Emoji**: a typed text box, with a fixed five-row height that never resizes, for the
    session's sticker Emoji String — the anti-jump rule; an internal scrollbar is the overflow
    safety valve only. When the session edits an origin sticker, edits commit IMMEDIATELY on
    Enter or blur: pack metadata, neither an undo step nor a dirtying change. For a fresh
    image the typed emoji is STAGED and assigned to whatever sticker the image becomes at save
    (the save dialog's "without emoji" hint changes accordingly, Save below). A gone origin
    disables the box with its reason. Validation is warn-only 1–20 with empty allowed, as
    everywhere (§7). In Thumbnail mode the tab is HIDDEN (owner decision 2026-11-25 — parity
    for geometry, honesty for content: buttons-in-rows stay visible-when-disabled, but a tab
    to content that does not exist in the mode may not show). The Editor's panels are built once
    and cached, so the tab's visibility must be recomputed from the session's mode on every
    refresh; the Windows live test must check that swapping Thumbnail → Sticker does not leave
    the tab hidden for stickers (owner's live-test note, 2026-11-25).
- **Panel bodies scroll when their contents would spill** (owner rule, 2026-12-02, SPM-95):
  the window opens about 1000px tall, so height is not a layout constraint by default, but a
  shrunken window may not clip a panel's contents or make them unreachable — the left tools
  panel's and the right panel's bodies (`.editor-tools-body`) become vertical scroll containers
  exactly while their contents would overflow them, and revert to the non-clipping default
  (the font picker's overlaying list, above) once everything fits again. The boxes inside the
  panels (Layers' seven-row cap, Actions' twenty rows, the Emoji box) keep their own internal
  scrolling. The icon pass (EPIC-10) will compact the panels later. At the 600px floor minimum
  the left Select body already spills; the right panel's boxes give way there, so its body
  spills only below that floor — the production window cannot reach it, and the e2e case pins
  the mechanism at a below-floor height through the harness. The mode is **per panel, not per
  tab**: a panel is in it while ANY of its tabs would spill, with a stable scrollbar gutter, so
  a scrollbar (15-17px on Windows) never narrows one tab's contents against another's.
- **Switching a side panel's tab moves nothing but the swapped content** (owner finding,
  2026-12-02, SPM-102, after a Windows pass): the tab strip, every leaf's x and width, the
  panel body's box and its content width stay put. The selected leaf is semibold and the
  others regular, and bold text is wider, so each label always lays out at its semibold width
  (a hidden semibold copy of the text sets the leaf's width; `TabLabel`). The selected leaf's
  extra height (the leaf look) is the one intended change. The e2e regression test
  (`panel-jump.e2e.ts`, in a browser that draws classic scrollbars) measures all of it at the
  default window and at the floor.
- **Both modes keep identical GEOMETRY** in the top row, the panels and the strip (owner
  decision 2026-11-20, CMT-72): Thumbnail mode greys out **Long side 100** in place, visible
  and disabled with its reason (Save, below). The ONE exception is the Emoji tab's hiding
  above (owner decision 2026-11-25).
- **Window**: the app opens at **1350×1000** by default (was 1200×800; owner decision
  2026-11-25 — it fits a 1080p work area), and its minimum width becomes **1100px** (was 900;
  owner decision 2026-11-25 — the agreed minimum for the one-row toolbar).
- **The controls are shadcn components** (SPM-56; SPEC §2 "View layer" has the sizes): the
  top row's ten buttons (nine text actions and Close; the primary, outline and destructive
  Button variants), both panels' tab leaves (the `leaf` variant) and their buttons, the number
  fields, the Feather checkbox, the Emoji box and the status strip's Reset view. The shared
  tone variants paint Close, the red message line, the off readout and a blocked effect
  target. The layout above is unchanged — one row from the 1100px floor, the 8px rules,
  192px and 240px. Since SPM-93 the effect sliders, the colour swatches and the eyedroppers
  are shadcn too (§2); only the canvas and the in-canvas text editor keep their own controls
  (§2's exceptions).
- **Implementation notes** for this pass: **Close** gains the app's danger colour treatment
  (owner decision 2026-11-25), with a boundary that passes the project's 3:1 UI rule in BOTH
  themes — the `--danger-border` token measured 2.70:1 on `--bg` in dark, the same class of fix
  primary buttons got with `--accent-ink`; and the save dialog's clipped focus outline on
  **New pack…** (CMT-282) is fixed here.

### Import and canvas
- Source formats: .jpg, .jpeg, .jfif, .png, .webp.
- The canvas starts square at the active constraint set's side: **512×512** for stickers,
  **100×100** for thumbnails (owner decision 2026-11-20); it is never set from the imported
  image. The opened image is placed at its native pixel size, centred on the canvas, and may
  overflow it.
- Imports larger than **2000×2000** (the import cap) trigger the shared two-option dialog
  (§2): **Scale to fit** scales to fit within 2000×2000 preserving aspect ratio (longest
  side 2000); **Cancel**, the default, aborts the import.
- The image is draggable on the canvas (pan/zoom for editing comfort).
- One session at a time (owner decision 2026-11-20): with no session open, **Open image**
  starts one; while a session is open, another image can only be brought in with **Add image
  as layer** (native pixel size, centred on the canvas, on top; may overflow; same 2000×2000
  rule). Starting over means **Close** first, which warns when there are unsaved changes.
- **Drop an image on the Editor** (owner decisions 2026-11-26, SPM-27). Dropping an image file
  anywhere on the Editor screen counts; it acts only while the Editor is on screen (the Pack
  view's bulk import keeps its own screen, and an Editor drop never imports into a pack).
  While a file is dragged over, the work area gets the Pack view's dashed accent outline,
  removed on leave and on drop. Only the **first** file in Windows' drop order counts; with
  several, the message line adds that the rest are ignored.
  - Not an importable file (not .jpg/.jpeg/.jfif/.png/.webp, a folder too): nothing opens or
    changes; error line `Can't open “x.gif”: the Editor opens PNG, JPEG and WEBP files.`, plus
    ` Dropped files after the first are ignored.` with several. Later files are not tried.
  - Nothing open: the file opens exactly as **Open image** does (the 2000×2000 question
    included); with several files the note `Opened “a.png”; dropped files after the first are
    ignored.`
  - An image already open: the shared dialog (§2) titled **Dropped image**, body `What should
    happen to “b.png”?`, buttons **Add as layer**, **Open instead**, **Cancel** (primary, the
    default; Esc and closing = Cancel). **Add as layer** behaves as Add image as layer (one
    undo step; note `Added “b.png” as a layer.`). **Open instead** goes through the same
    questions as the Pack Manager's open (unsaved changes, or the gone origin; Keep editing
    leaves everything as it was), then opens a normal sticker session with no origin. Cancel
    changes nothing; with several files the note `Dropped files after the first were ignored.`
  - A thumbnail session open: the same dialog plus a muted second line `Open instead starts a
    new sticker, not a thumbnail for “<pack title>”.`, and the middle button reads **Open as
    sticker instead**; Add as layer adds into the thumbnail session; Open as sticker instead
    opens a sticker session, then the note `Opened “b.png” as a sticker.`
  - A dialog open: the drop does nothing. The Editor busy: the drop does nothing and the line
    says `Busy: try the drop again in a moment`.
  - The notes use the neutral note style; "Can't open" uses the error style.

### Crop and sizing
- Togglable **box overlay** at the active constraint set's side (owner decision 2026-11-20):
  a 512×512 box for stickers, 100×100 for thumbnails. Fixed at canvas center; never
  draggable/resizable; drawn **above all layers** so it stays visible when layers cover the
  canvas.
  Drag the image to choose what survives. The overlay is **on by default** and the **Guide**
  button shows or hides it (owner decision 2026-11-20; renamed 2026-11-25 from Crop box, a
  name that read as if clicking it would crop); the toggle hides the canvas outline too, one
  toggle for both, while the checkerboard still shows where the canvas is (owner decision
  2026-11-21). The box is the set's side,
  **capped at the canvas size on each axis**, so it is never larger than the canvas: a
  512×439 canvas gets a 512×439 box (owner decision 2026-11-20). It follows the canvas size,
  staying centred; when the canvas and box sides differ by an odd number, its top-left is
  rounded down to a whole pixel, so it always covers whole pixels. The **Crop** button keeps
  its dynamic label naming the actual guide size (e.g. **Crop to 512×512**, or
  **Crop to 512×439** on a cropped canvas) (owner confirmed 2026-11-21; naming 2026-11-25).
- **Crop** is destructive: everything outside the box (512×512 for stickers, 100×100 for
  thumbnails, capped at the canvas size as above) is discarded; the canvas size stays as it
  is (owner decision 2026-11-20).
  - A layer inside the box is left exactly as it is. A layer crossing the box edge keeps
    only the whole pixels it covers inside the box: it becomes an unrotated, unscaled layer
    at that spot, with its rotation and scale baked into its pixels. It keeps its name and
    its place in the stack (owner confirmed 2026-11-21).
  - Layers **entirely outside** the box are discarded in the same single undo step (owner
    decision 2026-11-20). If every layer is entirely outside, Crop is disabled ("Nothing is
    inside the box"), because a session always keeps at least one layer.
  - A layer **crossing the box edge** whose part inside the box is **fully transparent**
    (every pixel's alpha 0) is discarded the same way, in the same single undo step (owner
    decision 2026-11-21): nothing of it is left inside the box. Text layers follow the same
    rule, on the pixels their crossing part rasterises to. The "at least one layer" rule is
    unchanged: the pre-click check cannot see pixels, so a Crop that would drop every layer
    this way runs, changes nothing, and says "Nothing is inside the box".
  - Crop is disabled, with the reason in its tooltip, when nothing lies outside the box (owner confirmed 2026-11-21).
  - Crop never moves the view: the canvas origin does not move.
  - Text layers on Crop (owner confirmed 2026-11-21): a text layer
    is measured by its rendered box, turned and scaled with the layer, like an image by its
    pixels, so every rule above applies to it unchanged. Inside the box it stays
    editable text; entirely outside it is discarded like an image; crossing the box edge it
    is rasterised (in Rust) and clipped like an image, becoming an image layer with the same
    name and place: text cannot both stay editable and lose its outside part. The "at least
    one layer" rule is unchanged. After such a Crop a neutral (not red) note in the
    message line says how many text layers were converted, e.g. "1 text layer crossed the
    crop edge and was converted to an image."; Undo brings the text back and clears the note (owner decision
    2026-11-22).
- Sizing tools (whole image, aspect preserved, transparency padding where relevant). "Whole
  image" = everything on the canvas treated as one layer, exactly like selecting every layer
  and resizing them together (owner decision 2026-11-20). Sides below are Sticker mode's;
  Thumbnail mode uses 100 for tools 1, 2 and 4, so they read **Fit in 100**, **Cover 100** and
  **Long side 100** (see Save):
  1. **Fit in 512**: scale the whole image so its longest side is 512, set the canvas to
     512×512 and centre the image; the user can then reposition it, and the rest is
     transparent padding.
  2. **Long side 512**: scale the whole image so its longest side is 512, then set
     the canvas to the scaled image's size in whole pixels (no padding).
  3. **Free resize**, which reads as one sentence in the top row: a side-kind select with the
     options **Long** and **Short**, the static text "side", the px number field, the static
     text "px", then **Resize** (owner decision 2026-11-25). It scales the whole image so its
     longest or shortest side (owner request 2026-11-21) is the entered value, a whole number
     of pixels from 1 to 2000. The canvas size does not change; the image keeps its
     centre where it was.
  4. **Cover 512**: Cover is to Fit what CSS cover is to contain (owner request
     2026-11-21): scale the whole image so its shortest side is 512, set the canvas to
     512×512 and centre the image. Spillover outside the canvas is KEPT (non-destructive):
     the user drags the image to choose which part shows; Save clips the rest (§Save), and
     Crop is available if wanted. Enabled in both modes (**Cover 100** in Thumbnail mode):
     the result always meets either constraint set.
- Only sizing tools 1, 2 and 4 change the canvas size (owner decision 2026-11-20; tool 4,
  2026-11-21). Nothing else
  does: not opening an image (the canvas starts at the constraint set's side), adding a
  layer, merging, deleting, Crop, free resize, or undo/redo of any of these.
- The sizing tools change the canvas or the image, **never the view**: zoom and pan stay where
  the user left them (owner decision 2026-11-20). The canvas keeps its top-left corner where
  it was on screen, so the outline grows or shrinks by the same factor as the canvas.
  Undo/redo of a sizing tool behaves the same.
- **Middle-mouse click-and-drag pans the view** without moving any layer (owner decision
  2026-11-21). It works anywhere on the stage, over layers too, in every tool; it never
  selects or moves a layer, and it triggers no browser autoscroll. It counts as a manual view
  change like a left-drag pan or wheel zoom (an automatic fit never overrides it; only Reset
  view re-fits), and the zoom readout updates.
- **Scroll on the canvas** is a Settings choice (owner, 2026-12-08, SPM-114), and it decides
  what "wheel zoom" means everywhere in this section: while painting, picking and the like, the
  wheel does what the setting says. Cmd or Ctrl with a scroll zooms in every mode. **Zoom**
  zooms on every plain scroll (shift+scroll included, as before); a trackpad's scroll then
  zooms step by step, which is why macOS defaults to Pan. **Pan** pans on every scroll, both
  axes, like a middle-drag. **Adaptive** guesses mouse wheel against trackpad from the event's
  deltas: a wheel zooms, a trackpad scroll pans (the Mac mouse notch, a deltaY that is a whole
  multiple of WebKit's 4.000244140625 line step, is recognised as a mouse; owner Mac recordings
  2026-12-10, SPM-118). It is a guess and can be wrong, and Settings says so. The default is Pan
  on macOS and Zoom on Windows (and any other platform); a config without the field gets that
  platform default. A pinch always zooms, in every setting,
  smoothly and around the fingers' centre: Chromium sends it as ctrl+wheel, WebKit (the Mac) as
  gesture events, and the page itself never magnifies. A scroll pan counts as a manual view
  change like a middle-drag pan (an automatic fit never overrides it; only Reset view re-fits),
  uses the same zoom limits, and the zoom readout updates. Only the canvas reads these rules;
  the wheel over sliders and panels is unchanged.
- **Reset view** is the only way to re-fit: it re-centres the canvas and zooms to fit it in
  the view (never above 100%), without changing the image. The view is fitted automatically
  only when an editing session opens.
- **Switching to another tab and back keeps the view and the session** (SPM-48): zoom and pan
  come back where the user left them (the canvas is rebuilt on return and the saved view put
  back), the undo trail is intact, and text being typed commits as the tab is left. The
  tools panel comes back on the same category tab, and a half-typed free-resize side length
  is still in its field. A newly opened image still fits.
- **Live readout** of the canvas size against the active constraint set (owner decision
  2026-11-20): Sticker mode means longest side 512; Thumbnail mode means exactly 100×100.
  It shows the canvas size and either that it meets the set or how many pixels each side is
  over or under (e.g. "600×400 px · needs longest side 512: 88 px over"), and updates on
  every change, undo and redo included (owner confirmed 2026-11-21).
- **Selected layer's size** (owner requests 2026-11-21, decided 2026-11-23): the layer list
  shows the one selected layer's current pixel size, live — it updates on any resize,
  rotation, move, undo and redo. A rotated or scaled layer shows its ON-CANVAS BOUNDING BOX
  (owner decision 2026-11-23, against the scaled-size recommendation): the axis-aligned box
  it occupies on the canvas, rotation included, in whole pixels — the same box Crop measures
  a layer by. Nothing is shown with no layer or several layers selected.

### Layers and tools
- Session layer model: base image, pasted cutouts, text objects. Undo/redo throughout.
- **Cut / paste / resize** floating parts. Details below are owner
  confirmed 2026-11-21 (SPM-9; the Wand, 2026-11-24, SPM-22):
  - **Move / Rectangle / Lasso / Wand** tools: with one of the latter three, the left
    button draws a selection instead of moving layers or panning; wheel zoom and
    middle-drag pan still work, even mid-drag (only the left button's release ends a
    drag). A bare Alt has no side effects on Windows: the editor marks it handled, so
    the system menu never engages and the wheel keeps zooming (owner re-test ruling
    2026-11-24). The selection stays until it is used, replaced, or cleared with Esc
    (Esc clears it before it clears the layer selection). It is not a step of the
    document's history, but it has its own step trail (SPM-23, owner decisions
    2026-11-24): Ctrl+Z and Ctrl+Y (Ctrl+Shift+Z too) step the selection back and
    forward while selection steps exist, then fall through to document undo/redo, and
    the toolbar's Undo/Redo buttons follow the same route. One step per committed
    selection change — a tolerance drag is one step — and every step-back keeps the
    redo trail. The stored selection stays visible under every draft being drawn (the
    draft draws over it): the modifier is read at release, so a plain draw shows the
    old selection until its release replaces it. The trail follows the owner's rule
    (2026-11-24): Esc clears it all, and a document edit clears the trail outright —
    even when a plain Rectangle/Lasso survives the edit; a Cut or Delete that consumes
    the selection clears it; a document undo or redo clears it only when it removes the
    selection.
  - The **Lasso** is a hybrid (owner decision 2026-11-22, in the style of GIMP's Free
    Select): a click adds a waypoint (a straight edge from the last point), a drag draws
    freehand, and the two mix in one lasso, which stays open between presses with a
    rubber band to the pointer. It closes by pressing on its start point (or releasing a
    freehand stroke there), by a double-click on one spot (two clicks, not a stroke), or by
    Enter. While it is open, Esc cancels it (the previous selection stays) and Backspace
    removes its last segment: the last waypoint, or the whole last freehand stroke while
    the point the stroke began at stays a waypoint, as in GIMP (owner re-tests
    2026-11-22). A plain closed lasso with no area clears the selection.
  - The **Wand** (SPM-22, owner decisions 2026-11-24) selects the colour-similar pixels
    around a click: the target follows the effects tools (the selected image layer, else
    the base image) and the click also selects it. A pixel matches when it is visible and
    no RGB channel drifts more than the tolerance — a percent of full range, default 20, in
    the Tolerance field beside the tools — from the clicked sample; the fill is contiguous
    (4-connected: pixels touching only at a corner are not joined), stopping at the first
    non-matching pixel, and the mask carries a 1-px feather (half coverage on its
    boundary), so erasing up to manga ink lines leaves no razor cut through the
    anti-aliased band. The Feather checkbox beside Tolerance switches the feather
    off for hard edges; it is on by default (owner decision 2026-11-24) and governs every
    contribution a selection is built from, below. A selection that runs to the layer's own
    edge stays fully covered there, so erasing a background to the panel's edge leaves no
    faint half-covered line along it. A click-drag sets the tolerance live, with a readout
    beside the pointer (up increases, down decreases — the warp strength's own convention),
    re-filling the layer
    in coarse steps as it changes (a performance choice, not a promise of any particular
    step). A plain click replaces the selection; with a selection drawn, Shift adds the
    clicked region to it and Alt removes it (with both held, Shift wins) — the way back
    from an accidental compose is the selection's own step-undo (above), not the
    document's undo. The region draws like the others (a dashed outline, one loop per
    boundary of the merged area) and dies with any edit or undo, its step trail with it.
    A fully transparent or out-of-layer click, and a text layer or several
    selected layers, say why in the message line and change nothing.
  - **The selection composes across the tools** (SPM-23, owner decisions 2026-11-24): a
    selection is one floating area, independent of the layer or the tool that built it — a
    stack of contributions, each tagged add or subtract: a wand fill in the grid it was
    filled in (with that layer's transform), or a Rectangle/Lasso polygon in document
    pixels. Shift and Alt compose whatever is drawn onto whatever is already there: the
    modifier is read at release for Rectangle, at close for Lasso (Enter, double-click,
    release-on-start and press-on-start each read their own event's Shift/Alt), and at
    press for the Wand; with no selection drawn, every modifier acts as a plain draw.
    With a selection drawn, a modifier gesture that ends with no area drawn — a bare
    click, or a lasso that closes empty — keeps the existing selection (owner decision
    2026-11-24): a modifier gesture that adds nothing changes nothing, so an accidental
    under-slop click while trying to Shift-drag onto the selection does not wipe it. A
    plain unmodified click or empty lasso still clears the selection as before. Cut and Delete
    resolve the target at press: the ONE SELECTED IMAGE LAYER the selection touches — the
    Rectangle/Lasso rule made universal, whichever tool or layers built the selection (no
    layer, or several, says to select the one image layer; a selection that touches none
    says so; there is no cross-target refusal). The merge runs in the target layer's own
    pixel grid, so a polygon cuts exactly as a plain Rectangle/Lasso does and a wand fill
    applied to its own layer moves the very same pixels (only a fill carried to another
    layer resamples, softly); the dashed outline shows the merged area, holes included,
    and like a plain selection keeps any part of it past the canvas (SPM-24). A composed
    selection inherits the wand's lifetime — any edit or undo drops it — while a plain
    unmodified Rectangle/Lasso stays plain geometry in document pixels and survives
    edits, its whole-pixel Cut/Delete unchanged. The Feather checkbox governs a polygon
    contribution's boundary too (soft when on, hard when off). Three wand flows change with
    the unified rule (owner decisions 2026-11-24): a wand region with another layer
    selected now cuts or erases from that selected layer, where the selection touches it;
    with no or several layers selected Delete is refused with the select-one-image-layer
    reason; and Shift + wand-click on another layer adds that region to the selection
    instead of starting fresh. Every committed change of the selection is ONE step of its
    own trail — each wand click, each Rectangle/Lasso commit, a tolerance drag as one
    step — and a subtract that empties the selection is a step too, so Ctrl+Z brings the
    selection back; the steps are taken back and forward before the document's own
    undo/redo runs, and the trail dies with the selection (the selection bullet above).
  - **Cut** works on exactly one selected image layer that the selection touches (its
    tooltip says why not). The selected pixels (whole pixels whose centres lie inside the
    selection; a lasso that crosses itself leaves the overlap out) move into a new floating
    image layer named "Cutout", **directly above** the source, at the same spot, with the
    source's rotation and scale; the source keeps a transparent hole. One undo step. The
    cutout is trimmed to its visible pixels; a selection holding no visible pixels cuts
    nothing. After a cut the cutout is selected and the Move tool is back, so it can be
    dragged and resized at once. Text layers are not cut (merge them into an image first).
    Delete erases a drawn selection's pixels from the one selected image layer it touches
    (owner decisions 2026-11-24, amending the 2026-11-21 rule that Delete never touched
    pixels): whole pixels for a plain Rectangle/Lasso selection, the merged coverage for a
    composed one (a wand fill's feathered mask, a polygon's rasterised boundary), keeping
    the layer's restore source so Restore brings them back, as ONE undo step; with no
    selection drawn it deletes the selected layers, never pixels. Ctrl+X
    runs Cut (lifting the
    selection to a new layer, not to the clipboard; when Cut is blocked it shows the
    tooltip's reason in the message line), and there is no Ctrl+C (owner decision
    2026-11-21).
  - **Paste**: Ctrl+V with an image on the clipboard (or the Paste button, where the
    webview allows reading the clipboard) adds it as a new layer named "Pasted image",
    native size, centred on the canvas, on top, with the same 2000×2000 import cap dialog
    as Add image as layer. PNG, JPEG and WEBP clipboard data are accepted. Ctrl+V also
    pastes an image file copied in the file explorer; the Paste button cannot see copied
    files (the webview's clipboard API reads only image data), so when it finds no image it
    says "No image data on the clipboard. Copied an image file? Press Ctrl+V." (owner
    decision 2026-11-22).
  - Floating parts are moved and resized with the same handles as every layer (corner
    anchors, aspect kept, rotation), at any time.
  - Handle modifiers are Konva's built-in ones (owner decision 2026-11-22): holding **Alt**
    while dragging a corner handle resizes the layer around its centre instead of
    anchoring the opposite corner; holding **Shift** while dragging the rotation handle
    snaps the rotation to 15° steps.
- **Enlarge selected parts**: local warp/bulge (strength + radius), paints on the selected layer.
  Details (SPM-8; owner decision 2026-11-21: a destructive brush): the **Warp** tool paints
  on the selected image layer, or the base image (the bottom layer) when nothing is
  selected; text layers are not warped (merge them into an image first), and with several
  layers selected it says to select one. Each press places ONE bulge, which magnifies the
  pixels around the press point in place (meme style), within its radius (owner decision
  2026-11-22): a click uses the panel's strength and radius (radius in on-screen document
  px); a press-drag keeps the bulge at the press point and sets its **radius** to the
  pointer's distance from it, live, with the ring following; holding **Shift** during the
  drag sets the **strength** instead, which follows the pointer's vertical movement — up
  increases, down decreases (owner decision 2026-11-23) — relative to its value when
  Shift went down (about 1% per 2 screen px, 1–100%), with the radius frozen; letting
  go of Shift goes back to the radius, continuing from its frozen value, so nothing
  jumps. Shift is read from each
  pointer event (held, not tapped), and may already be down at the press. A readout
  beside the pointer shows "Radius N px" or "Strength N%". A drag's final radius and
  strength become the panel's values. The layer keeps its size and transform (one piece);
  each press is one undo step on release. (Shrinking/pinch is parked for v3.)
- **Background removal**: one-click offline ONNX auto removal + manual refine brush. The ISNet
  model (Apache-2.0) and ONNX Runtime (MIT) are credited in Settings, Credits (SPM-19, owner
  decision 2026-11-26), which also has an "Open licence texts" button that opens the
  bundled THIRD-PARTY-NOTICES.txt in the default text app (SPM-29). Details (SPM-7, ADR-0006; owner decisions 2026-11-22):
  - **Remove background** works on the selected image layer, or the base image when nothing
    is selected (like Outline and glow); with text or several layers selected it is
    disabled, with the reason in its tooltip. It makes the background transparent (the
    alpha only; colours stay) as one undo step. When the model finds no subject, the red
    message line says so and nothing changes.
  - One model: **ISNet general use** (no model choice in the UI; the anime model offered on
    2026-11-22 was dropped by the owner on 2026-11-23 — colour anime is out of scope, and
    manga is handled by the Wand tool above, SPM-22).
  - The model runs offline in Rust. Its first use asks in the shared dialog (§2),
    "Download the background removal model?", naming its size, with
    **Download** and **Cancel** (the default); its one-time download (179 MB)
    shows its progress as a neutral note in the message
    line, with a **Cancel download** button beside Remove background while it runs. It is
    checked against a pinned checksum and kept in the app data folder; after that removal
    never uses the network. A failed download says why in the red line and changes nothing.
  - **Erase** and **Restore** are canvas tools in the Paint category, with Warp (§Layout).
    They paint on the same layer Remove background would use: Erase makes pixels transparent,
    Restore paints back the layer's pixels from before its first background removal or Erase
    stroke. The brush is round with a one-pixel soft edge, sized in canvas px (**Brush**
    field, 1–500, default 40), with its outline at the pointer; going over a spot again in
    the same stroke does not erase it further. Each finished stroke is one undo step.
    Wheel zoom and middle-drag pan work while painting. A press that cannot paint (text or
    several layers selected, or nothing to restore yet) says why in the red line.
  - A layer keeps what Restore paints back while it is moved, resized or rotated, and
    loses it when Cut, a Crop across it, a merge or an effect replaces its pixels. Restore
    then says so on a press, and to undo that step first (owner decision 2026-11-22).
- **Outline** and **fuzzy glow**: target the selected layer, or the base image when nothing
  is selected. Details (SPM-8):
  - One-shot (owner decision 2026-11-22): while the **Outline** or **Glow** tool is active,
    a live preview shows the effect with the current settings (outline: colour, width;
    glow: colour, radius, softness, opacity); **Apply** bakes it into the layer's pixels as
    ONE undo step and returns to the Move tool (since SPM-18, Outline on a text layer
    commits a style change instead — see the tool's bullet below); changing settings is
    not an undo step.
    Normal blending only (owner decision 2026-11-21). The preview is drawn by Rust with
    Apply's own code, so the preview is the result (ADR-0008).
  - The settings sliders take more than dragging (owner decision 2026-11-23): scrolling the
    mousewheel or trackpad over one steps its value within its range (hover is enough, up
    increases), and the value shown beside each slider is an
    editable field — a typed whole number commits on Enter or blur, clamped into the
    range; invalid or empty reverts, and Esc reverts and blurs; nothing reverts while typing.
    The sliders are the shadcn Slider (SPM-93) and the slider drops focus once a drag or key
    press ends. The Warp panel's sliders work the same way. Every Editor number field that
    refuses an entry does the same
    (SPM-91, owner decision 2026-12-02): at Enter or blur the field goes back to the
    value it last held — the current one, nothing changed — instead of keeping the
    refused text, and the fields that give a refusal message still show it. This covers
    the Text tab's Size and Outline width, Brush, Tolerance and the effect sliders'
    number boxes; the free-resize side-length field is the one exception, its typed text
    never being rewritten (§Crop and sizing). Nothing reverts while typing.
  - Scroll steps (owner decision 2026-12-10, SPM-118; replaces the old "one step per wheel
    event" rule of 2026-11-23): the WHOLE slider row (name, track, number box and the gaps
    between them) captures scroll, and so does every Editor number field's row, its label (Text Size
    and Outline width, Brush, Tolerance), by hover alone without focus: nothing over them
    ever scrolls the panel, so every wheel event is swallowed, also ones that make no step
    and ones at a range limit. Up increases, the value clamps to the control's range and
    commits the way typing or dragging does. Never more than one step per notch: a
    mouse-wheel notch is exactly one step; a trackpad's small deltas are accumulated, one
    step per 12 px of scroll (tuned on owner Mac recordings 2026-12-10, SPM-118: a slow short
    swipe of 11 to 33 px gives 0 to 2 steps, a normal one of 56 to 123 px gives 4 to 10; a line
    or page delta is a mouse wheel, one step per event, and so is the Mac mouse notch, which the
    Adaptive guess recognises by its deltaY of 4.000244140625 or a whole multiple; on macOS a fast
    spin's accelerated, fractional events still count one step each while they keep arriving
    within 250 ms, owner recordings 2026-12-10; such a burst lasts while the events stay
    fractional with deltaX 0, and a whole-number delta (the WebKit trackpad signature) or any
    deltaX ends it and is classified afresh), the
    remainder kept, and the accumulator resets when the direction reverses or after a 250 ms
    pause. A scrolled number field commits each step at once, as typing and Enter would, but
    scrolling never moves focus: a field the owner clicked into keeps it (typing and Enter or
    blur behave as before, blurring or returning to the text overlay); a slider's paired box
    shows the scrolled value and keeps it on blur. Tooltips are ignored for scrolling: a wheel
    over a tooltip acts as if it were not there (the control or panel under it gets the wheel),
    while a click on the tooltip still dismisses it. A burst of scroll steps on one control is
    ONE History entry: it ends after about 1 s without a step on that control, when the pointer
    leaves the control, or when another control is scrolled; Undo then reverts the whole
    scrolled adjustment (owner decision 2026-12-10, SPM-118; the entries that exist are the text
    restyles, Size and Outline width: the sliders, Brush and Tolerance are settings, not undo
    steps). Each step still updates the canvas live. A scroll over a field holding typed text
    steps from that text when it is a valid number, else from the last committed value.
    A text restyle started by a scroll step (Size, Outline width) keeps its two fields enabled
    while it draws (the rest of the Text cluster stays disabled), so the pointer never flips to the
    not-allowed cursor under a scroll; steps that arrive meanwhile are queued against the
    layers they were aimed at and applied in order when it ends (consecutive steps of one burst
    on the same layers merge, the newest value of each setting winning; each burst stays its
    own undo step), so a fast scroll loses no step (owner finding 2026-12-10, SPM-118). A
    control that is truly unavailable (no fonts, another action running) still shows
    not-allowed.
  - Every colour picker in the Editor (outline, glow and text) has an eyedropper beside
    it (owner decision 2026-11-23; canvas-only per CMT-296: the browser EyeDropper API
    ships in WebView2 but its sampler does not work in the embedded runtime): clicking it
    starts a pick on the canvas — a crosshair cursor with a magnifier loupe following the
    pointer, showing the zoomed pixels and the #rrggbb under it — and a click samples the
    composited pixel as shown (every layer and a visible effect preview included; the
    guides, rings and the loupe excluded) and applies it exactly as typing it into the
    picker would, so the tool and its preview stay, recoloured. A pick made while a
    text edit is open (the Text tab's two eyedroppers) keeps that edit open: the colour
    restyles it live and focus returns to the text box with the caret where it was
    (SPM-90, SPM-87). Wheel zoom and middle-drag pan keep working during the pick; a
    fully transparent spot refuses, saying so in the message line, and the pick stays
    for another try (an open text edit stays open too); Esc, switching tools or ending
    the session cancels the pick.
  - The unapplied preview (owner decision 2026-11-22) exists only until Apply: switching
    tool (or **Cancel**), picking another layer as the target (in the Layers list;
    re-picking the layer that is already the target, such as the base image while
    nothing was selected, keeps the tool and its preview, and while several layers are
    selected there is no target yet, so choosing one makes it the target; owner decision
    2026-11-22),
    undo/redo, any other edit, and closing the Editor all discard it, and it never enters
    the undo history. An **Esc** with an Outline or Glow preview active is a discard of the
    effect ONLY (SPM-92, owner decision 2026-12-02, replacing the 2026-11-23 rule that a
    deselecting Esc was the discard): back to Move, and the layer selection stays; the
    next Esc, with no effect left, clears the selection as usual. This also holds with
    nothing selected: Esc then returns to Move (it replaces the 2026-11-23 rule that Esc
    with nothing selected changes nothing). Re-picking the already-target layer is not
    a discard (owner decision 2026-11-23). Every discard also returns to the Move tool
    (owner decision 2026-11-22). An unapplied preview alone does not make the document
    dirty, so closing warns only about applied, unsaved changes. Settings keep their
    latest values until the app closes (never saved; each app start uses the defaults).
  - The effect grows the layer: an outline or glow reaching past the layer's edge makes
    the layer larger (its top-left moves out), not clipped; the save still clips to the
    canvas. Sizes are in on-screen document px, so a scaled layer looks the same.
  - The layer is chosen before the tool (owner decision 2026-11-22): in Outline and Glow
    a click on the canvas selects nothing and nothing moves (empty space still pans).
    With several layers selected the tool says to select one (merge them first to treat
    them as one). A text layer gets the effect too, split since SPM-18: **Outline** sets
    the layer's outline style instead — the preview is the restyled text and Apply commits
    it as one undo step, the layer staying editable text at the same place, with no
    conversion note, the panel's width field staying document px and being converted into the
    style's own px on commit (divided by the layer's scale), so its on-screen reach is the
    same at any layer scale, within the style's whole-px rounding, as on a raster layer —
    a conversion below 1 own px lands the smallest real outline, never none (0 stays the
    width field's own way to remove one); a shrunk layer's widest settings can convert
    past the style's 0–100 range, and the message line refuses them, committing nothing;
    **Glow** still rasterises the layer in
    Rust and it becomes an image layer with the same name and place; a neutral note says
    so.
- **Text**: own layer, movable/resizable until save (system fonts, size, color). Details
  (owner confirmed 2026-11-21, SPM-9):
  - **Add text** opens a text box centred on the canvas; double-click a text layer (or
    **Edit text**) edits it in place. Enter finishes, Shift+Enter starts a new line, Esc
    cancels, clicking elsewhere finishes. A new text layer is centred on the canvas and
    named after its first line. Blank text creates or changes nothing (delete a text layer
    with Delete). While text is typed, every key (Delete, undo/redo, Esc) acts on the text,
    never on the layers. The text box follows the view when it is panned or zoomed while
    typing, and the wheel zooms even with the pointer over the text box.
  - **The style controls work on the text being typed** (SPM-87, owner decision
    2026-11-30): while a text is open in the typing overlay — an existing layer or a new
    one — the font, size, colour, outline colour and outline width controls keep the edit
    open and restyle the text BEING EDITED, live in the overlay (family, size and colour;
    the outline still shows on the committed render only, as below), the Text tab staying
    shown, and focus returns to the overlay afterwards so typing continues. A mid-edit font
    or size change leaves the overlay's line spacing at the DOM's own (`normal`) until the
    commit, the new style's Rust metrics being known only then — the same accepted
    approximation class as the overlay's fonts. For a new
    text they set its style the same way before its first commit. Enter (or a committing
    blur, a click on the canvas) then lands the text and every style change made during the
    edit as ONE undo step, and the style fields the edit changed also stick for the next
    text, as a restyle of a selected layer does (below); Esc cancels the whole edit, style
    changes included, leaving the next-text style exactly as it was before the edit opened,
    and a blank commit does the same and still creates or changes nothing. Nothing is
    written to the document or its history while the
    edit is open, so undo never sees a half-restyled text. A control use that ends without a
    change — a cancelled colour dialog, re-picking the font already set — leaves the edit
    PARKED: open, with the overlay unfocused. Esc then cancels the whole edit, and a click
    outside the style controls, the text box and the Text tab's own panel commits it (the
    Text tab's blank space keeps the edit open, next bullet), as a click elsewhere does
    while typing; a click back into the text box resumes typing.
  - **Blank space in the Text tab keeps the edit open** (owner decision 2026-11-30): a left
    press anywhere in the Text category's panel — its blank space, the padding around a
    row, anything that is neither one of the five style controls and their eyedroppers nor
    the Add text / Edit text buttons — ends nothing.
    The text box keeps focus, so typing continues with the caret where it was; the press is
    swallowed before it can move focus, and no commit fires. The Size and Outline rows'
    captions and " px" count as blank space too: they do not focus their field while an
    edit is open (owner check 2026-12-01). A press on one of the five controls (or their
    eyedroppers) still parks and refocuses as above; a press on the Add
    text or Edit text buttons, on the canvas, on another category, on a layer row or on the
    right panel commits as it always did, and Esc still cancels. A right-click on the
    canvas ends the edit like any press elsewhere (owner decision 2026-12-02: accepted);
    a right-click on the text box itself keeps it open.
  - The font list is the system's installed families, shown in a font picker where each
    name is drawn in its own typeface and typing filters the list (names starting with
    the typed text first); arrow keys move, Enter or a click picks, Esc or leaving the
    field keeps the current font (owner decision 2026-11-22); its open list is WIDER than its
    closed field, so long names stay readable while scrolling, with truncation after a pick
    allowed — scoped to the font picker only, the pack picker unchanged (owner decision
    2026-11-25); an open font list closes when the panel body scrolls and its field moves,
    while scrolling inside the list keeps it open (provisional, 2026-12-03, SPM-107; owner
    to confirm close vs follow); a session's first text uses Impact when installed (else a common sans, else
    the first family). Size is a whole number of px within the range in
    src/shared/limits.json (1–1000); default 64 px, black. The
    outline controls (SPM-18, owner decision 2026-11-22, SPM-8 grilling R2-Q11) sit with
    them: an outline colour picker and an outline width, a whole number of px from 0 to
    the range in src/shared/limits.json (0–100); 0 means no outline — also how an outline
    is removed — and a new text starts with none. The width is in the layer's own px like
    the font size, so a resized text layer scales its outline with it, and the outline
    colour applies when a width is set. The outline colour picker keeps its colour when the
    width goes to 0 (by scroll or typing; owner decision 2026-12-10, SPM-118), so raising
    the width again brings the same colour back; selecting a text layer that has an outline
    shows that layer's colour, one without keeps the picker's colour. The next-text carry-over
    holds the outline as the style's own null at width 0, and the picker's colour is what the
    next width above 0 uses. The font, size, colour and outline controls
    restyle the selected text layers (one undo step) — unless that layer is open in the
    typing overlay, where they restyle the PENDING edit instead (SPM-87, above) — and
    every committed change also sticks for the next new text, so the last font, size,
    colour and outline used carry over (owner re-test 2026-11-22), a committed text edit's
    changes included. A mid-edit change stays pending until that commit; Esc and a blank
    commit drop it, leaving the next-text style as it was. Only the property changed
    carries over; selecting a text layer alone changes nothing, so while one is selected the
    controls show its style and Add text still uses the next-text style (owner decision
    2026-11-22). To set the next text's style without restyling a layer, deselect first
    (Esc).
    After a committed change on the font list, size field or colour picker, the control
    gives up focus so Ctrl+Z, Delete, Esc and Ctrl+V work at once (typing in the size field
    is not intercepted); during an open edit the focus goes back to the overlay instead,
    so typing continues (SPM-87).
  - Text is laid out and rasterised in Rust (left-aligned lines, the font's own line
    spacing, kerning). Since SPM-20 (owner decision 2026-11-22, superseding the
    2026-11-21 leave-as-is call) a character the chosen font lacks is no longer lost: it
    falls back per character — the fixed preference list first (Segoe UI, Arial, Microsoft
    YaHei, Yu Gothic, and the usual Linux faces), then any installed font whose cmap
    covers it — drawn at the same font size on the chosen font's line metrics; only a
    character no installed font covers draws the chosen font's tofu. An
    emoji-presentation character (or any character followed by VS16) draws IN COLOUR from
    the emoji style's font chain (the §5 setting), never as a monochrome outline — a
    chain font that only outlines it is skipped — while plain digits and other
    text-presentation characters never leave the text font. Emoji runs (ZWJ sequences,
    flags, keycaps) are shaped with rustybuzz (SPM-79: GSUB and AAT `morx`), emoji runs only;
    text stays unshaped (full shaping parked as SPM-116, SPM-9's line, now explicit), and a
    joiner nothing consumes draws nothing. Known residuals with the installed Apple Color
    Emoji (ADR-0005, SPM-79): the canvas places it 1/8 em higher than the editing overlay,
    where CoreText draws it; a scaled-up layer's emoji come out soft because the strike is
    picked by the font size, not the size in the sticker (both SPM-121); and below about
    29 px it advances about 1 px narrower per emoji on the canvas than in the DOM (`trak`,
    SPM-120). Bitmap emoji ARE painted on the canvas (SPM-69): a custom emoji font that
    carries its colour as CBDT/CBLC bitmaps or PNG sbix draws instead of falling back to
    Noto — the strike nearest at or above the text's size is chosen (the largest when none
    is that big), decoded, scaled and composited in the same tiny-skia path as COLR layers,
    placed by the strike's own metrics. Above the font's biggest strike emoji upscale and
    look slightly soft: the owner's font tops out at a 96 px strike, and the DOM has the
    same limit. Limits (owner decision 2026-11-24, amended by SPM-69): a custom emoji font
    the Rust parser still cannot colour-paint (woff2 bytes) renders in the DOM but the
    canvas falls back to the bundled Noto — woff2 decoding is parked in the v3 lot — and
    SVG-in-OpenType is rejected for custom and system fonts (§9 Rejected ideas; owner,
    2026-11-27), revised for the bundled Noto only (owner decision 2026-12-12, SPM-126; the
    bundled Noto is SVG-only since 2026-12-13, so it has no COLR painter fallback). Since SPM-18 an optional outline (the text controls above)
    strokes those glyph outlines BEHIND the fill — round joins, the width the
    reach beyond the ink in the layer's own px, the same reach the pixel Outline
    effect's width gives on an unscaled layer (the tool converts its document
    px on commit), so the two read as one feature — and the layer's box grows
    by the outline's width on every
    side while the glyphs stay where they were (the transform shifts; undo/redo and the
    typing overlay follow the model, so nothing jumps). Colour emoji are painted, not
    outlined, so an outline never rings them; their ink still grows the box like any
    ink. While text is typed the outline shows on the committed canvas render, not in
    the typing overlay: DOM text cannot stroke glyph outlines, the same accepted
    approximation class as the overlay's fonts. The canvas
    shows exactly that rendering, so the view, merge, Crop, the sizing tools and the save
    agree on its pixels and its box. Resizing a text layer scales it (it stays
    text, and is drawn sharp at its size when merged or saved); its font size field keeps
    its typed size.
- **Merge selected layers**: flatten chosen layers together mid-session so effects can be
  applied to the merged result before the final save flatten. Text layers merge too: they
  are rasterised in Rust as part of the merge (SPM-9).
- **Delete selected layers** (button or Delete key; undoable; owner decision 2026-11-20). A
  session always keeps at least one layer: deleting every layer is refused — use Close to
  start over.

### Save (hard-blocked)
- No project files: saved output is flattened and final. Re-editing opens the flattened image.
- Saving flattens what is **inside the canvas**; anything outside the canvas is clipped
  (discarded) (owner decision 2026-11-20).
- Save dialog: pick target pack (create-new inline); choose **PNG or WEBP** per save.
  Details (SPM-10, 2026-11-22):
  - **Save…** sits at the right of the Editor toolbar, before Close; **Ctrl+S** does the
    same. While the canvas misses the constraint set it is disabled, with the reason (the
    live readout's text and the sizing tool that fixes it) as its tooltip; Ctrl+S then shows
    that reason in the message line. A save attempted while an Erase, Restore or Warp
    operation (above) is mid-press is refused with its reason in the message line instead —
    the operation's pixels reach the document only when it ends — and while the model
    download runs, the disabled Save… shows the download's progress as its tooltip, with
    Ctrl+S putting that reason in the message line (owner decision 2026-11-23).
  - The pack is chosen in the same pack picker as Send to pack (owner decision 2026-11-22): a
    field like the font picker. Clicking or typing opens the list of packs (Title, Short
    Name, sticker count, Draft/Live badge); typing filters it (Titles starting with the text
    first, then Titles or Short Names containing it); the arrow keys and Enter or a click
    pick; Esc or leaving the field keeps the current pack. **New pack…** sits beside the
    field and creates a Draft pack inline (Title → auto Short Name), which is then chosen.
    The field starts on the pack open in the Pack Manager, else the last pack saved into
    this session, else empty. When a pack is already chosen, the dialog opens with focus on
    **Save**, so Enter saves at once; otherwise in the pack field. The format starts on the
    session's last save's (PNG the first time). The PNG/WEBP choice is a **segmented
    control** (owner decision 2026-11-25, the SPM-15 pass; the reference is
    vizgpt.ai/tools/telegram-sticker-resizer's "Output format" selector): one horizontal
    rectangle split into two halves labelled **PNG** and **WEBP**, the active half tinted (a
    fill swap, not a sliding thumb), with a real two-radio group underneath carrying the
    keyboard and screen-reader behaviour.
  - **Saving an edited sticker** (owner decision 2026-11-22): a session opened with the Pack
    Manager's Edit remembers that sticker. Its save dialog starts with two options at the
    top: **Replace #N in <pack>** (the default; N and the pack as they are now, even after
    a reorder or rename) and **Save as a new sticker**, which shows the pack picker. A
    session opened from an image file with no slot as its origin shows only the pack picker.
    Ctrl+S then Enter replaces. A replace keeps the sticker's position and Emoji String; the
    format starts on the sticker's own, and a PNG↔WEBP change changes the file's extension
    (`002.png` → `002.webp`, ADR-0003, through the crash-safe renames of ADR-0004). The over-cap flow
    below applies the same way. If the sticker no longer exists (deleted, sent away with
    Move, or the Library changed), the dialog says so, disables Replace and selects Save as
    a new sticker: a save never writes to another slot. After a replace the note says
    "Replaced #N in “<pack>”", the unsaved-changes flag clears and the Pack Manager shows
    the new picture. After any save the session edits the saved sticker, so the next save
    offers to replace it, a new sticker included. Thumbnail-mode sessions came with SPM-12.
  - A save as a new sticker appends it at the pack's end with an order-encoded file name
    (ADR-0003) and the session's Emoji String — the Emoji tab's value: for a fresh image the
    one typed there, held staged until that save; for an origin session the origin sticker's
    string (edited there and written through to it); with none the string is empty and the
    sticker is flagged in the Pack Manager, like bulk imports (§Layout; the save dialog's hint
    follows the same value). The Library core checks the file as a sticker once more before it
    enters the pack.
  - After a save the dialog closes, the unsaved-changes flag clears, the session stays open,
    and a neutral note follows: for a new sticker it names the file, its position, the pack
    and the file size (a replace's note is above). A Pack Manager showing that pack re-reads
    it when its tab is shown again. The note ends with a **Show in Pack Manager** link (a
    button styled as a link, named after the sticker; owner decision 2026-11-22): it
    switches to the Pack Manager, opens that pack, selects the sticker alone (detail
    panel) and scrolls it into view, leaving Reorder mode if it was on; the Editor session
    stays as it is. If the sticker no longer exists (deleted, moved, or saved into the
    Library used before a Library change), the message line says so instead and nothing
    else happens.
  - After a thumbnail save the note reads "Thumbnail of “<pack>” saved as <file> (<size>).",
    with ", WEBP quality N" after the size when lossy, and a Pack Manager showing that pack
    shows the new thumbnail when its tab is shown again. Its **Show in Pack Manager** link
    works like the sticker's: it opens that pack and selects the thumbnail slot alone (its
    panel). If the pack no longer exists (deleted since, or it belongs to the Library used
    before a Library change), the message line says so instead and nothing else happens.
  - PNG is encoded once at the best lossless compression: it has no quality knob. WEBP is
    lossless when that fits the cap, otherwise lossy at the highest quality that fits (alpha
    stays lossless); the quality is found automatically, there is no quality slider.
  - **Over the size cap** (owner decision 2026-11-21): a PNG over the cap says so (its size
    and the limit) in the shared dialog, **Save as WEBP** / **Cancel** (Cancel, the default,
    returns to the save dialog with "Not saved: …"). If even WEBP at its lowest quality is
    over the cap, nothing is saved: the save dialog closes and the shared dialog says, in
    the owner's words (owner decision 2026-11-22): "Congratulations, you've somehow managed
    to make an image so weird that even WEBP at its lowest quality won't save below
    {limit}. Go back to the editor and try to fix it, or fuck it all and start over. Up to
    you." ({limit} is the active constraint set's size cap, e.g. 512 KB.) **Maybe I can fix
    it**, the default, returns to the Editor; **Nah fuck it** (red) closes the session at
    once, without the unsaved-changes question: the button is the discard choice. Unlike
    the other two-option dialogs (§2: action first), this one puts **Maybe I can fix it**
    first (owner decision 2026-11-22).
  - Dev-only test hook (owner approved 2026-11-22): in a debug build (`bun run tauri dev`),
    the environment variable `SPM_DEBUG_SAVE_CAP_KB` set to a whole number of KB (at least
    1) replaces the size cap the Rust save holds the file to, for PNG and the WEBP quality
    search alike, so the "even WEBP" dialog can be reached by hand; it then names that cap.
    Other values are ignored with a warning on stderr. Release builds compile it out; the
    Editor's readout and Save blocking always use the real limits.
- **Saving is blocked unless constraints are met** — no warn-and-proceed path:
  - Sticker mode: longest side exactly **512 px** and file ≤ **512 KB**.
  - Thumbnail mode: exactly **100×100 px** and file ≤ **128 KB**, PNG/WEBP.
  - Both halves are checked in Rust on what is actually written: the flattened size, then
    the encoded bytes (KB = 1024 bytes). Saving a thumbnail (Thumbnail mode's target, the
    pack's thumbnail slot) came with Thumbnail mode (SPM-12); the Rust checks cover the
    thumbnail constraint set.
- The live readout shows how far the canvas is off the constraint set. **Fit in 512** and
  **Cover 512** fix it in one click in both modes; **Long side 512** also does in Sticker mode.
- In Thumbnail mode **Long side 100** is greyed out (visible but disabled, with the reason in
  its tooltip: a thumbnail must be exactly 100×100, so use Fit in 100), so the top row, the
  panels and the status strip keep identical geometry in both modes (owner decision
  2026-11-20; geometry line 2026-11-25). The one exception is the Emoji tab, hidden in
  Thumbnail mode (§Layout).
- Closing the editor with unsaved changes warns first. Unfinished, non-conforming work
  cannot be parked — there is deliberately no scratch/draft save location. Closing a CLEAN
  session whose origin sticker no longer exists (deleted, sent away with Move, or the
  Library changed) also asks first — "Sticker no longer exists", **Close anyway** /
  **Keep editing** (Keep editing the default), because closing would discard the only
  remaining copy (owner decision 2026-11-23); the save dialog's Replace option decides
  with the same existence check, opening another image from the Pack Manager asks the
  same, and a session without an origin (a plain file) never warns. A clean session whose
  origin sticker is still in its pack but whose image FILE was deleted from the Library
  folder asks too, with its own question (owner decisions 2026-12-09 and 2026-12-10, SPM-124;
  the copy is owner-vetoable at the Mac check): "Sticker file is missing" — "The image file of
  the sticker this session was editing is no longer in the Library folder. Closing the editor
  discards this copy of the image. To put the file back, keep editing and save with Replace."
  — with the same **Close anyway** / **Keep editing** buttons. Rust looks at the folder fresh
  for this (the pack view's Missing flag is only as new as the last explicit check), while
  Close, the held window close, the held app quit and the save dialog's Replace all ask the
  one lookup, which answers three ways: the sticker is there, is there with its file missing,
  or is gone. A deleted sticker is "gone", whatever became of its file. Replace stays
  allowed for a missing file: replacing writes the file back (Rust-tested, also across a
  PNG↔WEBP change).
- **Closing the window and quitting the app** ask first while the Editor has unsaved changes or a
  clean session's origin sticker is gone or its image file is missing (SPM-115, owner 2026-12-08;
  the gone-origin question and Windows, owner 2026-12-09): the window's close button, Alt+F4 and the
  taskbar's Close on Windows, and on macOS the red close button, Cmd+Q, the app menu's Quit and the
  Dock's Quit — every way out.
  On macOS a Cmd+Q reaches the app menu before the web view sees it (owner 2026-12-09): a page stuck
  in a script cannot swallow the press, so the quit is held and asked about exactly as it is on a
  live page, and the key's autorepeats are still one press. The same shared dialog with the same
  wording (Discard / Keep editing, Keep editing the default, Esc); **Discard** closes the window or
  quits at once, without a second question, **Keep editing** and Esc leave the app running with the
  session, its edits and its undo trail intact. **A clean session whose origin sticker no longer
  exists** is asked too (owner 2026-12-09), in exactly the
  cases the Editor's own Close asks: the same "Sticker no longer exists" question, **Close anyway**
  / **Keep editing** (Keep editing the default), because closing or quitting discards the last copy
  of the image — and, when the sticker is still in its pack but its image file is missing from the
  Library folder, the Close's "Sticker file is missing" question instead (owner 2026-12-10,
  SPM-124), same buttons and the same ⌘Q note on a quit; a dirty session gets the unsaved-changes
  question only, and a plain file or a Thumbnail mode session never asks. With nothing to ask about
  — no unsaved changes and no origin sticker, or one still in the Library with its file — the window
  closes and the app quits at once, as it always did. The question appears over whichever screen is
  showing: a session survives switching tabs, so quitting from the Pack Manager discards it just the
  same. There is never more than one of these questions on screen — one question at a time (owner
  2026-12-09): the unsaved-changes question and "Sticker no longer exists" and "Sticker file is
  missing" share one slot, so a close or quit raised while either one is already up — the Editor's
  own Close, opening another image, the Pack Manager's open — joins the question that is showing,
  with that question's wording, instead of opening the other kind above it, and its one answer
  answers both, so Discard (or Close anyway) discards and lets the close or quit through while Keep
  editing and Esc keep the session and drop it. While any dialog is open the Editor's
  editing shortcuts do nothing (owner 2026-12-09), so the session cannot change under a question
  being answered about it: undo, redo, the tool keys, Cut, Delete, a pasted image and Esc all do
  nothing there — the Esc that closes a dialog is the dialog's own and does not reach the canvas —
  while Ctrl+S still saves — whichever way the question was raised (owner 2026-12-09) — and a key
  typed into a field inside the dialog is untouched. Another question being open (a save, Settings)
  changes nothing: this one still shows above it. A save is never started from this question — it
  offers exactly the two choices the Editor's own Close offers, and no Save button (owner
  2026-12-09: a Save from here could overwrite an existing sticker by accident). **A second close or
  quit while the question is on screen counts as Discard** (owner 2026-12-09): it performs the held
  request exactly as Discard
  does — a held close closes the window and the app exits, a held quit exits — without asking again,
  and whichever of the two questions is up. Every way in counts: the red close button, Cmd+W and
  Window > Close, the red X, Alt+F4 and the taskbar's Close, and Cmd+Q or Quit chosen again from the
  app menu or the Dock. The owner's reason: if the page has a rendering problem and only the window
  controls are visible, the user must still be able to close the app without Force Quit. A second
  press counts once the page has reported that question on screen, or — for a page that never
  reports it — once 2 seconds have passed since the request was held; before that it is held and the
  question is asked again, which is what repairs a question the page lost. A page that reloads drops
  the request altogether, so the next press on the new page takes a fresh question and is asked
  rather than discarded unseen. Holding the key down is still one press (a key repeat is not another
  Cmd+Q). While a quit is the request the question on screen is asking about, the question says so
  under its buttons — a small muted line, **Press ⌘Q a second time to quit** (owner 2026-12-09) —
  appearing on a question already open the moment a quit joins it; a question raised by the red
  close button alone, or by the Editor with no quit in it, carries no such line (it names ⌘Q, so a
  close's question has none, though a second close discards just the same).
- Thumbnail mode is the same editor with a canvas that starts at 100×100 (instead of
  512×512) and the thumbnail constraint set. Sizing tools 1, 2 and 4 take their side from
  the active constraint set: in Thumbnail mode they are **Fit in 100**, **Cover 100** and
  **Long side 100** (greyed out, see above) (owner decision 2026-11-20); free resize is the
  same in both modes.

## 7. Constraints quick reference

| Thing | Rule | Enforcement |
|---|---|---|
| Sticker dimensions | one side exactly 512 px, other ≤512 px | hard block on save, drop-in, bulk import |
| Sticker file | PNG or WEBP, ≤512 KB | hard block on save, drop-in, bulk import |
| Thumbnail | exactly 100×100 px, PNG/WEBP, ≤128 KB | hard block on save |
| Editor import | ≤2000×2000 | dialog: scale-to-fit or abort |
| Emoji string | 1–20 emoji | warn only |
| Pack size | ≤120 stickers | warn only |
| Pack size, hard cap | ≤999 stickers | adding past it is refused whole (import, Send to pack, Editor save) |
| Title | 1–64 chars | validate |
| Short name | a-z A-Z 0-9 _, starts with letter, no `__`, ≤64; unique in Library; not a Windows reserved name | validate; locked when Live |

## 8. Out of scope for v1 (future seams)

The v1 seams were triaged for v2 on 2026-11-27 (`.scratch/v2-path/issues/04-future-seams.md`); none
entered v2:

- Bot API sync, custom emoji packs (100×100), video .WEBM, Editor project files / scratch
  saves: the §9 v3 lot.
- Sticker version history: the §9 v4 lot.
- Animated .TGS, DB reconstruction from orphaned files, export/prep folders: §9 Rejected ideas.

## 9. Deferred decisions

- **UX**: decided — see the §5 command map (SPM-4, 2026-11-19).
- **Engineering (each gets an ADR at implementation time)**: ONNX runtime placement
  (Rust vs webview) — ADR-0006 (SPM-7, accepted; owner decisions built in): Rust `ort`
  with ISNet; canvas library choice — decided, see ADR-0005 (SPM-5: Konva in the webview
  for interaction, Rust crates for one-shot pixel work and encoding); crash-safe rename
  mechanics — decided, see ADR-0004 (SPM-2).
- Small UX defaults assumed unless preferences emerge: system fonts + size/color for text;
  color/width for outline; color/radius/softness for glow; strength/radius for warp.

### Ignored edge cases
Known rough edges the owner has looked at and chosen not to fix for now (each with its date).
- Editor, Lasso: drawing a freehand stroke while panning with the middle button at the same
  time can give a messy outline, because the view lags the pointer slightly during the pan
  (owner, 2026-11-22: rare combination, not worth fixing now).

### v2 plan
Triaged with the owner on 2026-11-27/28 in the Wayfinder map `.scratch/v2-path/map.md`. Each entry's
decision and reasoning live in its map ticket; its work lives in the named Trekker epic and
task. Order: React adoption, then the shadcn/ui pass, then the four UX epics (Pack Manager
interactions, Editor tools and layers, Real clipboard, Emoji fonts), the Editor icon pass last
(`.scratch/v2-path/issues/09-group-v2-survivors.md`). Four Rust-only tasks, marked **v1.1**, run alongside
the React port and ship as v1.1.0 (SPM-73); v2.0.0 ships after the icon pass (SPM-74). When a
task lands, its behaviour moves into the spec body (§2–§6) and its entry leaves this list.

- **React adoption** (EPIC-4, SPM-41–52): the view layer moves to React 19 with today's look
  kept: CSS byte-identical, hand-ported, Konva vanilla behind a ref, no react-konva. Plan:
  `.scratch/v2-path/reactJS-implementation/plan.md`; ADR-0010; ticket `.scratch/v2-path/issues/08-look-and-feel.md`.
- **shadcn/ui pass** (EPIC-5, SPM-53–56), folding in the former "UI rework on shadcn/ui"
  (owner, 2026-11-27) and "Unified tone styles" (owner decision 2026-11-25) entries: real
  shadcn/ui as set up in §2 (View layer; SPM-53 delivered the setup, the colour variables
  and their measurement, and the Nova style; SPM-54 the Dialog, the Command pickers and the
  Tooltips; SPM-55 the shell, Settings and Pack Manager controls and the shared tone
  variants; SPM-56 the Editor's controls). SPM-93 (T5) then converted the remaining surfaces
  (first-run, effect sliders, Open image and the note link, colour swatches, Pack Manager dialog
  bodies, the disabled-Button tooltip); §2 lists what stays app-styled and why.
  ADR-0010; tickets `.scratch/v2-path/issues/05-shadcn-fit.md`, `.scratch/v2-path/issues/08-look-and-feel.md`.
- **Pack Manager interactions** (EPIC-6; ticket `.scratch/v2-path/issues/01-pack-manager-interactions.md`):
  - Double-click a sticker tile to go straight to Edit, skipping the Edit / Replace… / Cancel
    ask (the unsaved-changes dialog still applies) (SPM-57).
  - A right-click menu, built as a reusable app-wide component: it mirrors the detail panel's
    commands for one selected sticker and the aggregate panel's for several; right-clicking
    outside the selection selects that tile first (SPM-57).
  - Click-and-hold a tile (~500ms by default, adjustable in Settings) to start a reorder drag;
    holding a selected tile drags the whole selection as one block (group-drag reorder). The
    Reorder toggle stays, and in toggle mode a selected tile also drags the whole selection
    (SPM-58).
  - An emoji picker button next to the Emoji String field, drawing with the app's chosen
    emoji font from bundled offline data (owner, 2026-11-21) (SPM-59).
- **Editor tools and layers** (EPIC-7; ticket `.scratch/v2-path/issues/02-editor-tools-and-layers.md`):
  - All eight selection-box handles resize, each keeping the aspect ratio and anchored on its
    opposite point (SPM-61).
  - Whole-pixel landing with no modifier key: moves, resizes and Rectangle selection corners
    land on whole pixels (the whole-pixel half of the 2026-11-21 "Shift-drag snap" entry; its
    grid half went to the v3 lot) (SPM-61).
  - Custom canvas resize: type width × height, centre anchor, nothing scaled (SPM-62).
  - A text-to-image button in the Text category, not the action grid: its subject is one text
    layer, like Edit text; it changes neither the stack count nor the layer order, and it
    mirrors the effects' Apply commit (owner, 2026-11-21 and 2026-11-25) (SPM-60).
  - Mirror a layer left ↔ right and top ↔ bottom, image layers only (SPM-60).
  - Crop a layer to its visible content (owner, 2026-11-23) (SPM-60).
  - Layer locking: a locked layer cannot be picked on the canvas, moved, painted or effected;
    it stays selectable from the layer list; whole-image tools still affect it (SPM-64).
  - An Editor right-click menu on the reusable menu component (SPM-65).
  - Editor defaults in Settings: the full set of tool fields plus a "Reset Editor defaults"
    button; each Editor session starts from them, and changes made inside the Editor never
    write back (SPM-66).
- **Real clipboard** (EPIC-8; tickets `.scratch/v2-path/issues/06-image-clipboard.md`,
  `.scratch/v2-path/issues/07-real-clipboard.md`): Ctrl+C copies the selected pixels or
  layer(s) to the system clipboard; Ctrl+X becomes a standard cut that leaves a transparent
  hole; Ctrl+V pastes the app's own last copy in place at full fidelity; the Paste button reads
  through Rust; the in-app Cut button becomes **Lift to new layer** (Ctrl+Shift+J, the new
  layer named "Lifted"); **Copy image** in the Pack Manager; an owner hand test of paste
  targets on Windows before shipping (SPM-68).
- **Emoji fonts** (EPIC-9; ticket `.scratch/v2-path/issues/03-emoji-fonts.md`):
  - The emoji font library: the app keeps its own `fonts/` folder in the app-config directory,
    copies a picked custom emoji font into it and lists the copies as entries in the Settings
    Emoji font dropdown (add/remove, pick once, reuse forever); today's stored path moves into
    the library once. This reverses SPM-17's store-the-path-not-a-copy decision, which is the
    point (owner, 2026-11-24) (SPM-71).
- **Editor icon pass** (EPIC-10, SPM-72; last). SPM-15's deferred visual polish (the owner's
  framing from the design rounds: icons are the last touch). Settled
  scope: the four session actions **Undo**, **Redo**, **Save…**, **Close** become icons in
  the top row (owner decision 2026-11-25, CMT-404); the seven renamed sizing and crop
  controls — Fit in 512, Cover 512, Long side 512, the free-resize cluster, Guide, Crop to
  {size} — stay text permanently (owner decision 2026-11-25). The left panel's tools
  (the ~21 tool controls) go icon-only, and the four tab leaves' labels become icons,
  ending the accepted overhang past the 192px panel (owner accepted the overhang only
  until then, CMT-407). The sizing trio's diagram icons — a square holding the image, a
  square overflowed by it, a plain image — are proposed but **UNDECIDED** until the owner
  sees them rendered at the icon pass (owner, 2026-11-25, CMT-414/415); the four session
  icons should free roughly 50px of top-row headroom at the 1100px floor. New icons come
  from `lucide-react` (24×24 outline, currentColor, matching the existing inline set in
  `src/icons.ts`, rendered at 1.05em; the eyedropper is the one filled exception), and icon-only controls keep the §2
  tooltip contract and a descriptive accessible name — the N1 blessing: the icon-only
  eyedropper's aria stays the description, never the bare tool name.

  The process is AGENTS.md's Icons rule, and it is not optional: every proposal is
  rendered at its real toolbar size first and judged — pixel math where fidelity is the
  question (bounds within the viewBox, overlap against a reference), the owner's eyes
  where taste is. No model can view images, so verification is by measurement and the
  owner sees a rendered sheet before anything visual lands (owner, 2026-11-23,
  CMT-300/301).

  Reference material: the approved design page `spm15-v7-mockup.html` and its
  predecessors `spm15-mockup.html` (the current-UI v1), `spm15-v2-mockup.html` and
  `spm15-v4-mockup.html`–`spm15-v6-mockup.html` sit untracked in the repo root (v3
  retired); they are design artifacts, never committed. Serve the repo root with
  `python3 -m http.server 8931 --bind 0.0.0.0` and open
  `http://localhost:8931/spm15-v7-mockup.html` in the desktop pane — direct
  `file://wsl.localhost` pages stopped loading after the 2026-11-25 desktop update
  (CMT-419). Stop the server when the visual work ends.

  Additions from the v2 triage (ticket `.scratch/v2-path/issues/08-look-and-feel.md`): the new
  controls of Editor tools and layers (mirror, crop to content, text-to-image, lock, canvas
  resize) join the pass; `lucide-react` replaces new inline icons, and the existing 11 icons
  of `src/icons.ts` are ported as-is unless one clashes on the rendered sheet.

### v2 parking lot (UX)
Empty: every entry was triaged on 2026-11-27/28 into the v2 plan above, the v3 or v4 lot, or
Rejected ideas (owner rule, CMT-667).

### v3 parking lot
Entries dated 2026-11-27/28 came from the v2 triage; their reasoning lives in the map's tickets
(`.scratch/v2-path/map.md`).
- The mouse back button navigates back, at least from the Pack view to the Pack list (owner,
  2026-11-26; built once in SPM-26 and removed before it shipped - commit 28f8118 has the
  working version). Open questions: which screens it acts on (also back to the Pack view from
  the Editor or Settings?), what it does while a dialog is open, WebView2's own history
  navigation on that button, and whether the forward button does anything.
- Pack Manager: in Reorder mode the sticker images wiggle (as on phone home screens),
  instead of or as well as the green tint (owner, 2026-11-21: animations are a bigger job).
- Editor, warp: hold Alt to pinch (shrink) instead of bulge (owner, 2026-11-22).
- Editor: a screen-wide colour sampler for the eyedropper, beyond the canvas. Needs Rust
  screen capture: capture, DPI, multi-monitor, an overlay window (owner, 2026-11-23) (in v3
  maybe Electron's EyeDropper; v3 notes).
- Editor: speech bubbles, e.g. with Konva's Label and Tag (owner, 2026-11-22).
- Editor: arrows and shapes (owner, 2026-11-22).
- Editor: text along a curve, e.g. with Konva's TextPath (owner, 2026-11-22).
- Editor: colour filters (owner, 2026-11-22).
- Pack Manager: a trash/recovery area for deleted stickers, through a "staging area" (or
  "unassigned stickers") place where recovered stickers that don't go back to their original
  pack could land (~2–3 sessions plus design; owner, 2026-11-27).
- Editor: a grid with snapping: a grid overlay, its settings, and a modifier that does not
  clash with Shift (Shift+click toggles a layer in or out of the selection) (~1–1.5; the grid
  half of the 2026-11-21 Shift-drag snap entry; owner, 2026-11-27).
- Editor: a Settings UI for rebinding the single-key tool shortcuts (§6; the bindings already
  sit in a data-driven table) (SPM-15, CMT-400; owner, 2026-11-28).
- Emoji fonts: woff2 custom fonts on the canvas (~0.5; does not serve the owner's font; owner,
  2026-11-27).
- Emoji fonts: auto-slim at import: for a CBDT font over the 512 MiB cap, keep the largest strike that
  fits and store that copy (~1). The owner's one such font is already slimmed by hand with
  `.scratch/v2-path/assets/keep_strike.py`, so v2's clear over-limit message suffices (owner, 2026-11-27).
- Bot API sync (~4–6; may slip to v4). The model is shaped for it (Draft/Live and the Short
  Name lock anticipate it). Telegram rules found while costing it: a bot can manage only packs
  it created, so packs made through @Stickers (every Live pack today) can never sync, and a
  bot-created pack's Short Name must end in `_by_<botname>`, which changes the Short Name rules
  and the Draft-to-Live step. It also needs bot-token storage, Rust HTTP calls, a schema change
  recording each sticker's Telegram file id and sync state, a local-versus-remote diff, and
  error/rate-limit handling (owner, 2026-11-27).
- A manual sync to-do list for Live packs: changes made to a Live pack (e.g. moving stickers)
  add the operations to perform in @Stickers to a to-do list, shown when the owner presses a
  button to sync the pack by hand. A more viable goal than Bot API sync; its scope (which
  changes are tracked, how items are ticked off) is decided when it is planned (owner's idea,
  2026-11-27).
- Custom emoji packs (100×100) (~2–3): a pack type on Pack, a schema migration, per-type size
  rules and validation, an Editor target size (Thumbnail mode already produces 100×100),
  per-type Upload list wording (owner, 2026-11-27).
- Video .WEBM stickers (~3–4): import a video or GIF, trim, scale and encode (VP9, at most 3 s,
  512 px, 256 KB, no audio) with a bundled ffmpeg (+~80 MB installer); no frame editing (owner,
  2026-11-27).
- Editor project files / scratch saves (~2): save an unfinished Editor session (layers, text,
  effects) and resume it later; reverses §6's deliberate "no scratch/draft save location"
  (owner, 2026-11-27).
- A macOS port of the app (until now only §1's "Windows v1; macOS later" and ADR-0001; Linux
  stays ADR-0001's "maybe") (owner, 2026-11-28).
- Apple AI options on macOS: parked as v3, not folded into v2, to avoid feature creep (owner,
  2026-12-09). The research, measurements, comparison sheet and sources are in
  `.scratch/apple-ai/research.md`; re-check the APIs when a v3 plan picks one up.
  - Background removal through Apple Vision subject lifting (macOS 14+): about 12 ms instead
    of ISNet's ~620 ms, no 179 MB download, cleaner on most of the test photos; it finds no
    subject more readily. Open: drawings and anime art untested; ISNet kept as a fallback
    or dropped on macOS; raising the macOS minimum from 11 to 14. If ISNet stays, its Core ML
    backend cut it to 130–280 ms.
  - Tap-to-segment (macOS 27): select an object by a click, box or scribble and refine it with
    include/exclude points, for when Remove background finds nothing or the wrong subject.
  - Pick one subject among several: click the subject to keep (macOS 14+, from the same
    Vision result as background removal).
  - Emoji suggestions: Apple's on-device language model looks at the sticker and proposes its
    Emoji String, maybe pack titles (macOS 27 image input; only where Apple Intelligence is
    on, so always optional).
  - Image Playground: generate a new image as a sticker source (Apple's system sheet; needs
    Apple Intelligence).
  - AI upscaling of small sources to 512 px (VideoToolbox super-resolution, macOS 26;
    prototype first).
  - Low value, listed for completeness: text recognition on meme captions, translation,
    Writing Tools in text fields, pasting a Genmoji as an image layer.
- A from-scratch rebuild of the app on Electron, carrying over the lessons learned so far (owner
  is considering it, 2026-12-11). Decided for v3 (owner, 2026-12-13): everything is rewritten in
  TypeScript and no Rust code is carried over; Skia-level text, emoji and effects come with
  Chromium (outline and glow may look different; v3 notes below). It reverses ADR-0001, which
  chose Tauri over Electron mainly for install size (Electron ~200–300 MB). v3 must still open
  the owner's existing Libraries: the contract is `docs/library-format.md`, with sample
  Libraries in `tests/fixtures/library-format/`. What v3 can drop and what it must rebuild are
  listed in the v3 notes below.

### v3 notes
Preparation for the Electron rebuild (owner decision 2026-12-13, SPM-128): a reference list,
checked against the code and the tracker on 2026-12-13. Paths are under `src-tauri/src/`
unless they start with `src/`.

**Workarounds v3 can drop.** Each exists only because of WebKit/WKWebView, WebView2 or Tauri.
- Emoji font swaps for WebKit (SPM-117, on its branch, owner-tested 2026-12-12; SPM-126):
  WebKit fills COLRv1 clip boxes as rectangles, so SPM-117 replaced both bundled fonts, for
  the DOM and the canvas alike: Noto as a COLRv1 + OT-SVG build, Twemoji as COLRv0
  (`Twemoji_COLRv0.ttf`). WebKit draws that Noto from its SVG table. SPM-126 (owner decision
  2026-12-13) then drops COLR from the Noto file and adds a U+FE0F glyph, so WebKit stops
  drawing emoji followed by U+FE0F (🏳️‍🌈 ❤️ 1️⃣) from Apple Color Emoji: the bundled Noto
  becomes SVG-only. Chromium draws COLRv1 itself and cannot draw OT-SVG, so v3 must not carry
  the SVG-only Noto over: ship one COLRv1 file per bundled style (the system style ships
  none), returning to the original 5 MB `Noto-COLRv1.ttf` from upstream or this repo's
  history.
- The Rust COLRv1 painter (`editor/emoji.rs`) and its bugs (SPM-126: Noto 🔥 blank, mirrored
  and flattened gradients): Rust paints emoji because it draws the text. SPM-126 (in progress,
  not yet merged, branch `feat/spm-126-resvg-noto`) is making the canvas draw Noto from the
  OT-SVG table via resvg, with a patched font that fixes 18 glyphs whose `<use>` fill was
  overridden by a hard-coded fill; v3 drops that too. v3 draws emoji with Chromium (Skia).
- Soft text previews (SPM-127): the canvas shows Rust's scale-1 raster enlarged (ADR-0005
  SPM-9 amendment). v3 draws text on the canvas at device resolution.
- Planned Rust emulation of CoreText emoji details (SPM-121, todo; SPM-120 folded in): strike
  choice by effective size (today the layout size picks the strike, ADR-0005 SPM-79
  amendment), Apple's `trak` advance, the 1/8 em drop of the installed Apple Color Emoji (built
  and reverted in SPM-79). None of it is in the code; v3 never needs it, since Chromium on the
  Mac draws the system emoji font through the same engine as the DOM.
- ADR-0005's hybrid split for text (Rust lays out and rasterises text so the view, the size
  measurement, merge, Crop and save agree whatever the webview draws): in v3 one Chromium
  canvas does all of them, so the agreement comes free. The rule it protected stays: measure
  the layer by the same renderer that draws its output (see Text below).
- No-shaping layout with rustybuzz for emoji runs only (`editor/text.rs:16-20`, SPM-79) and
  the planned SPM-116 (GPOS kerning, ligatures, complex scripts): Chromium shapes with HarfBuzz.
- Pixels over IPC as raw RGBA frames (ADR-0005; the frame of `clipboard.rs:5-8`; ADR-0008's
  preview round trip): most pixel work can run in the renderer or a worker in v3, with no
  boundary to cross. Background removal is the exception if it uses onnxruntime-node, which
  runs in the main or a utility process, so a boundary remains; onnxruntime-web in a worker
  avoids it.
- WebKit wheel heuristics (SPM-114, SPM-118): the macOS mouse line step of 4 + 1/4096 px
  (`src/editor/view/scroll.ts:34-60`) and pinch as WebKit `gesturestart` events
  (`src/editor/view/stage.ts:313-318`, `:407-411`) are certain drops, and so is the stepper's
  sticky fast-spin burst (slider rows and number fields, SPM-118,
  `src/editor/view/wheel-steps.ts:10-17`). The Adaptive rule (wheel zooms, trackpad pans) and
  its Settings override (Adaptive/Pan/Zoom) stay. Chromium's signals on the Mac, from its source
  (research 2026-12-13, `docs/research/2026-12-13-v3-chromium.md` §3): for a mouse wheel,
  `wheelDeltaY` is the raw notch count × 120, unaccelerated, while `deltaY` is accelerated; a
  trackpad (any continuous device) gives `wheelDeltaY === -3 * deltaY` exactly;
  `WheelEvent.momentum` marks inertial trackpad events (Chrome 151+, Electron 44+); pinch is a
  wheel with `ctrlKey` set while Control is not physically down, zoom `exp(-deltaY/100)`;
  `deltaMode` is always 0 on the Mac; pages get no gesture phase; Electron's `scroll-touch-*`
  events were removed in 23. Detection order: pinch, then `momentum`, then the −3× identity
  (trackpad), then a nonzero multiple of 120 (mouse, one step per notch), then today's magnitude
  guess. `scroll.ts` already has the 120 rule (`:80`) behind the WebKit ones, and pinch as
  ctrl+wheel (`:26-27`, `:40-41`). The Settings override stays because smooth-scrolling mouse
  drivers send continuous events and read as a trackpad. If these signals hold, SPM-125's
  problem (a fast mouse spin pans in Adaptive, as acceleration grows deltaY) goes away: the
  notch count ignores acceleration. All of it must first be confirmed by recording real Mac
  events in an Electron build (slow notch, fast spin, swipe, flick, pinch, Ctrl+notch, page zoom
  ≠ 1) and kept as fixtures; `tests/fixtures/wheel-mac/` are WebKit's.
- The macOS `terminate:` interception (ADR-0012, `quit_commands.rs:229`): AppKit quits reach
  no Tauri event. With it goes the swapped `-[NSApplication sendEvent:]`
  (`quit_commands.rs:14-20`), which hands Cmd+Q to the main menu before the web view, because
  a page stuck in a script swallowed the quit (SPM-115 Mac check row 11). Electron's
  `before-quit` and window `close` events can be cancelled; the guard's rules stay (below).
  Chromium may also offer key equivalents to the renderer first (unverified), so a stuck page
  swallowing Cmd+Q must be re-tested.
- Native drag-out through the `drag` crate (`drag_commands.rs:52-77`, Windows OLE; SPM-80 for
  the Mac): Electron has `webContents.startDrag`. Keep the rule that the page names only a
  sticker or pack id and the main process resolves the path (`drag_commands.rs:5-9`).
- The reason the eyedropper avoids the EyeDropper API (`src/editor/view/eyedropper.ts:1-8`):
  WebView2's had no working sampler. The canvas pick itself stays (Eyedropper below). If
  Electron's EyeDropper works on the Mac, it could add the screen-wide sampler from the v3
  parking lot as an optional extra (research 2026-12-13).
- Platform sniffing from the user agent (`src/emoji-style.ts:25-26`): Electron knows the
  platform directly.
- Tauri bindings in the TypeScript: file drops through `getCurrentWebview().onDragDropEvent`
  with paths (`src/views/editor/EditorApp.tsx:258-270`,
  `src/pack-manager/view/pack-view.tsx:745-760`; Electron gives `File` objects, paths via
  `webUtils.getPathForFile`); the native title bar themed by `getCurrentWindow().setTheme`
  (`src/theme.ts:39-42`; Electron's `nativeTheme.themeSource`); the `tauri-plugin-dialog`
  pickers (`src/dialog-seam.ts`). The behaviour behind them stays (below; Pickers).
- The e2e seams (ADR-0011): the faked Tauri backend for headless Chromium, the `e2e-seams`
  cargo feature (picker answers, `e2e_seams.rs:50`; crash points, `library/files.rs:202-208`)
  and the WebView2 driver overrides. Playwright drives Electron itself: testing the renderer
  in Chromium is solid; only launching the app through `_electron` is marked experimental
  (owner, 2026-12-13). Keep a crash-point hook in some form: the rename engine's
  recovery is tested by killing it between phases.
- Build-time glue: static ONNX Runtime plus clang's compiler-rt on macOS, and the Windows
  manifest embedding (`src-tauri/build.rs`).
- Not dropped, though input-related: the IME guard in the pack picker
  (`src/components/picker.tsx:80`) is needed in every browser. The custom emoji font cap
  (512 MiB, `commands.rs:171`, measured for WKWebView, SPM-79) must be re-measured for
  Chromium, whose font sanitiser (OTS) drops the AAT `morx` table Apple's `.ttc` needs (the
  reason of the 2026-11-27 `.ttc` rejection, Rejected ideas; ADR-0005 SPM-79 amendment). The v3
  lot's "woff2 custom fonts on the canvas" comes free: Chromium decodes woff2 in `FontFace`.

**Behaviour v3 must reproduce in TypeScript.** Everything the Rust side does that is product
behaviour. Where a rule lives only in code, it is stated here.
- Library: the whole on-disk contract, operations, crash-safe renames, recovery, upgrade on
  open and desync detection: `docs/library-format.md` (§1.1, §2-§8: the Library folder and
  how it is created and re-pointed, layout, file names, database and upgrade on open, pack
  rules, crash-safe renames and recovery, image and Emoji String rules, concurrency, desync
  and tolerance; ADR-0002, ADR-0003, ADR-0004, ADR-0007). Its Open questions list what no doc
  settles yet and record owner decisions not yet built.
- App config: `config.json` keys, defaults and the never-reset rule (`docs/library-format.md`
  §1.2; `config.rs`). Where v3 stores it is new. It follows the same rule as `library.db`
  (owner, 2026-12-13): v3 reads old config files, and may change the format for its own
  versions without backward compatibility.
- Import (§6 Import and canvas): .jpg/.jpeg/.jfif/.png/.webp, decoded by content, so .jfif and
  misnamed files open as what they are (`editor/import.rs:46-47`); EXIF orientation applied,
  sides swapped for the rotated ones (`editor/import.rs:46-80`); over 2000 px, "Scale to fit"
  uses Lanczos3, alpha-aware, sides rounded and at least 1 px (`editor/import.rs:109-116`).
  Pasted images follow the same rules.
- Placement, shared by merge, Crop, Cut and save: a layer is drawn translate, then rotate, then
  scale, about its top-left; bounds within 0.001 px of a whole pixel snap to it, then round
  outward (`editor/placement.rs:1-7`, `:90-91`, `:130-131`); a layer drawn below 1:1 is first
  shrunk to its drawn size with Lanczos3, then placed with bilinear sampling
  (`editor/placement.rs:166-170`).
- Text (§6 Text; ADR-0005 SPM-9 and SPM-20 amendments): the layer's box is the layout box
  (widest line by the lines' height) grown to every bit of ink, fallback and emoji included,
  rounded out to whole pixels, so "longest side exactly 512" holds for text; font size is the
  CSS em size; line height is the font's ascent + descent + line gap (CSS `normal`); lines
  split at `\n`, left-aligned (`editor/text.rs:16-27`). The text outline is stroked behind the
  fill with round joins, its width the reach beyond the ink in the layer's own px (stroke twice
  as wide); colour emoji are never stroked; a box that grows shifts the transform so the text
  stays put (`editor/text.rs:29-38`). Emoji are never drawn as monochrome outlines: a font in
  the style's chain that has only a monochrome glyph is skipped (`editor/emoji.rs:8-13`).
  Merge, Crop and save rasterise text again at the layer's transform, so scaled text is sharp.
- Outline and fuzzy glow (§6 Outline; ADR-0008: the preview is Apply's own code). Outline and
  glow may look different in v3: use what Skia/Chromium offers rather than port the exact effect
  code below (owner, 2026-12-13). v1's effect, for reference: both grow a mask from the alpha
  silhouette and draw it behind the layer, normal blending, so opaque pixels never change.
  Outline: Euclidean distance transform, anti-aliased edge, rounded corners. Glow (colour,
  radius, softness, opacity): grow by `radius × (1 − softness)`, then three box blurs over the
  rest, blur radius rounded to whole px and at least 1 when soft; drawn at its opacity
  (`editor/effects.rs:16`). Sizes are document px divided by the layer's scale; the layer grows
  by the reach on every side and gets a new top-left (`editor/effects.rs:10-30`). Outline on a
  text layer restyles the text instead (SPM-18).
- Warp/bulge brush (§6 Enlarge selected parts): already TypeScript; carry over.
- Cut and Delete with a selection (§6 Cut / paste / resize; ADR-0009): the selection maps into
  the layer's own grid through the inverse transform; a pixel is in when its centre is inside
  (even-odd), and moves whole, no resampling, so a cutout put back recomposes the original
  exactly; the cutout is the bounding box of the selected visible pixels
  (`editor/cut.rs:7-15`).
- Wand (§6; SPM-22, SPM-24): 4-connected flood fill from the clicked pixel in the layer's grid;
  a pixel matches when visible and no RGB channel differs from the clicked sample by more than
  the tolerance (percent of full range); coverage 255 inside, 128 on the boundary ring, but
  full coverage at the layer's own edge; cut and hole alphas are exact complements
  (`editor/wand.rs:6-19`).
- Selection composition (§6; SPM-23): add takes the stronger coverage, subtract removes the
  contribution's coverage (floored at none); polygons rasterise at pixel centres, 255 inside,
  128 on the feather ring, 255 throughout with Feather off (`editor/compose.rs:7-19`).
- Merge (§6 Merge selected layers): one layer covering the union of the placed layers; text
  rasterised at its transform (`editor/merge.rs:1-5`).
- Crop (§6 Crop and sizing): the page plans it (`src/editor/model/document.ts` `planCrop`); a
  crossing layer is cut to the whole pixels inside the box; a layer with nothing visible left
  is discarded in the same undo step, text included (`editor/crop.rs:1-13`).
- Save (§6 Save; ADR-0005): flatten bottom to top, clipping everything outside the canvas;
  sticker or thumbnail rules on the canvas size; PNG encoded once at best compression; WEBP
  lossless first (effort 75), then lossy at the highest quality 0-100 that fits, alpha lossless;
  nothing fits means nothing written (`editor/encode.rs:1-6`, `:33-64`); the file is then
  validated again by the Library like any import (`save_commands.rs:163-202`). Canvas WEBP,
  measured in Chromium (research 2026-12-13, `docs/research/2026-12-13-v3-chromium.md` §1):
  `toBlob('image/webp', 1.0)` is truly lossless (any other quality is lossy, and quality is the
  only control: no alpha quality or sharp YUV). The loss is at the canvas input, which stores
  8-bit premultiplied pixels: opaque pixels and alpha stay exact, but straight RGB moves by at
  most 127 at alpha 1–15, 8 at 16–63, 2 at 64–191, 1 at 192–254 and 0 at 255. Composited over
  black or white that is under 1/255, invisible on a sticker; it shows only if a later step
  raises faint edge pixels' alpha, or in exact pixel comparisons. It happens once, so repeated
  saves do not drift. A canvas created with `colorType: 'float16'` (Chrome 137+, every current
  Electron) is exact end to end. v3 options for exact output: float16 canvases may be the
  preferred route (owner, 2026-12-13); libwebp fed straight pixels (WASM, or e.g. `sharp` in the
  main or a utility process) is the alternative. GIMP's WEBP export is bit-exact from straight
  8-bit pixels, like today's Rust export.
- Straight alpha: Rust keeps straight RGBA8 throughout, and background removal multiplies alpha
  only, never colours, so the refine brush restores them exactly (`ml/matting.rs:86-88`). An
  8-bit canvas rounds the colour of low-alpha pixels (the numbers under Save); v3 keeps such
  pixels in float16 canvases (maybe the preferred route, owner 2026-12-13) or outside a canvas
  wherever exactness matters.
- Background removal (§6 Background removal; ADR-0006). Likely replaced by Apple's Vision
  subject lifting (the v3 parking lot's Apple options; owner, 2026-12-13). If ISNet stays: ISNet
  general use, pinned URL, SHA-256 and size (`ml/model.rs:25-34`); downloaded once to
  `<file>.part`, renamed in only when both match, cancellable (`ml/download.rs:82-101`). Input:
  the layer stretched to 1024², alpha ignored, divided by its brightest channel value, then (x −
  0.5) / 1 (`ml/matting.rs:12-16`); output min-max normalised, a flat map keeping everything
  (`ml/matting.rs:44-47`); the mask resized back with Lanczos3 and multiplied into alpha; a
  result with nothing visible is the "nothing found" error (`ml/mod.rs:96-110`).
- Clipboard (§2; ADR-0005 clipboard amendment): set and get an image; the controls are SPM-68
  (todo). Ctrl+V also takes copied image files (ADR-0005 clipboard amendment).
- Close/quit guard (§6; ADR-0012): the page keeps the main process told whether a close must be
  asked about (unsaved changes, or an origin sticker that may be gone or may have lost its file);
  one held request at a time; once the page reports the question shown, a second close or quit acts
  as Discard; before that report, a second press after a 2 s grace also goes through, so a frozen
  page cannot trap the owner (`quit_guard.rs:1-30`, `:55`); a freshly loaded page drops a held
  request (`quit_guard.rs:30-33`); a Discard also clears the guarded flag, so a request during the
  teardown passes (`:38-42`). A page stuck in a script must not swallow Cmd+Q (SPM-115 Mac check row
  11): re-test in Electron (drop list above).
- Emoji Strings: strip to emoji on save and count by grapheme clusters
  (`docs/library-format.md` §7.3).
- Pack Manager file actions: Open in explorer (Finder on the Mac) shows a sticker or the
  thumbnail with its file selected (§4) and opens a pack's folder without selecting anything
  (§5 Pack list; `pack_commands.rs:349-372`); the Upload list's drag-out (§5 Upload list);
  sticker and thumbnail bytes served by id, never by a path the page names.
- Font list (§6 Text): every system family by its English name when it has one, sorted
  case-insensitively, each once, feeds the font dropdown (`editor/text.rs:150-158`). v3's
  source is the Local Font Access API, with Electron granting `local-fonts` (owner,
  2026-12-13); the list must show newly installed fonts.
- File drops (§5 Bulk import; §6 Drop an image on the Editor): the Editor's and the Pack view's
  drop targets and their plans (`src/views/editor/EditorApp.tsx:258-270`,
  `src/pack-manager/view/pack-view.tsx:745-760`), rebuilt on Electron's drag events.
- Pickers (§5, §6; `docs/library-format.md` §1.1): the native file pickers with their filters
  and multi-select as they set them; every picker goes through `openNativePicker`
  (`src/dialog-seam.ts:48`): `src/api.ts:98-140`, the Editor's image picker
  (`src/editor/api.ts:65-73`, §6), `src/pack-manager/api.ts:170-179` and the thumbnail picker
  (`src/pack-manager/view/pack-view.tsx:545-553`). The Library picker asks for the `library.db`
  file, checks its name exactly and passes its parent folder (`src/api.ts:143-174`). Electron's
  `dialog.showOpenDialog` takes the same options.
- Theme: the native title bar follows the theme override (`src/theme.ts:39-42`). The override
  lives in the webview's `localStorage` (`docs/library-format.md` §1.2), so it does not carry
  over.
- Eyedropper (§6 Layers and tools, the colour pickers): the canvas pick as specified there: a
  loupe with the zoomed pixels and the #rrggbb, the composited pixel as shown (effect preview
  included, guides excluded), a fully transparent spot refused, an open text edit kept with its
  caret, wheel zoom and pan working during the pick (`src/editor/view/eyedropper.ts`). v3
  keeps this bespoke canvas pick (research 2026-12-13, `docs/research/2026-12-13-v3-chromium.md`
  §2). Chromium's EyeDropper API on macOS is the system sampler (NSColorSampler), with no flag
  or permission (unverified on the owner's Mac). It returns the on-screen colour,
  display-managed (about ±1 per channel, unverified), and cannot be confined to the canvas; it
  includes guides and overlays, cannot refuse a transparent spot (it returns the checkerboard
  colour), and its loupe cannot be styled. It could be an optional extra for picking colours
  from outside the app. No maintained library samples our own canvas with these rules.

**Known bugs v3 must fix.** Accepted in v1/v2 by the owner, left for the rewrite.
- Mixed emoji styles on save (SPM-119, owner 2026-12-13): with two text layers in different
  emoji styles, the canvas shows each in its own style, but the saved sticker draws both in
  the currently selected style. Left for v3.
- Noto highlights on the canvas (SPM-126, owner 2026-12-13): the shiny parts of some Noto
  emoji contrast slightly less on the canvas (resvg) than in the edit view; accepted as close
  enough. v3 draws both with Chromium.
- Focus after a drop into Telegram Desktop (SPM-132, owner 2026-12-13): after dragging a
  sticker out into a Telegram chat, 3-4 clicks are needed to bring the app back (Finder drops
  and drags from Finder into Telegram need one). Cause not found; v3 drags with Electron's own
  `startDrag`, so recheck it there before assuming it is gone.

### v4 parking lot
- Editor: a "deep fry" tool: colour filters, grain, noise and the like in one go (owner,
  2026-11-22).
- Sticker version history: keep earlier versions of a sticker's image to restore (~2–3 plus
  storage growth). The owner is considering rejecting it, and parks it further down the line
  for now (owner, 2026-11-27).

### Rejected ideas
Ideas the owner has ruled out, each with the reason and date (the 2026-11-27 rulings' reasoning
lives in the map's tickets, `.scratch/v2-path/map.md`).
- Pack Manager: bulk emoji-set: unnecessary (owner, by 2026-11-20).
- Emoji fonts: `.ttc` emoji font support. The .ttc emoji font worth having is Apple's, whose
  ligatures (skin tones, flags, keycaps, ZWJ sequences) live only in AAT `morx`, which
  WebView2's sanitiser (OTS) drops (the canvas now applies `morx`, SPM-79); converted .ttf builds with
  GSUB cover it (owner, 2026-11-27).
- Emoji fonts: SVG-in-OpenType emoji fonts on the canvas. COLR builds of the same artwork cover
  it; not worth an SVG renderer in the text path (owner, 2026-11-27). Revised 2026-12-12
  (SPM-126, owner decision): the bundled Noto alone is drawn from its OT-SVG table with resvg,
  since the hand-written COLRv1 painter mis-drew its transforms and gradients (and since
  2026-12-13 the font carries no COLR at all); custom and system fonts stay as rejected here.
- Animated .TGS stickers. Lottie vector animation needs a vector animation editor, a different
  app from this raster editor (owner, 2026-11-27).
- DB reconstruction from orphaned files. Back up the Library folder, which holds the database;
  a rebuild would recover only packs (folder = Short Name) and order (ADR-0003 filenames), not
  titles, emoji, status or the thumbnail: too little to be worth it (owner, 2026-11-27).
- Export/prep folders. ADR-0003's order-encoded filenames already put Library files in pack
  order for dragging into @Stickers, so no export step is needed (owner, 2026-11-27).

## 10. Draft work packages (filed as SPM-1 to SPM-12)

1. **Scaffold**: Tauri app skeleton (Rust + TS), Windows build, SQLite, first-run library
   chooser, settings (path display, manual re-point, fresh-library creation).
2. **Library core (Rust)**: schema (packs/stickers/thumbnail/emoji/status), order-encoded
   filenames, crash-safe renames, desync detection (pack open, manual refresh and each show of the Pack list), Missing state.
3. **Pack Manager UI**: pack list/create, Draft/Live toggle + short-name lock, pack view
   (Normal/Reorder modes, detail + aggregate panels, thumbnail slot), emoji edit/copy,
   explorer reveal, delete semantics, 120 warning, bulk import with validation.
4. **Per-sticker command UX design pass** — completed 2026-11-19; command map in §5.
5. **Editor foundation**: import pipeline + 2000 cap dialog, view fit, layers, undo/redo,
   drag/pan/zoom, merge selected layers, flatten-on-save plumbing.
6. **Crop & sizing**: box overlay, destructive crop, four sizing tools, live readout.
7. **Background removal**: ONNX placement ADR, offline auto removal, refine brush.
8. **Effects**: outline, fuzzy glow, warp/bulge (layer-targeted).
9. **Cut/paste/resize + text tool**.
10. **Save pipeline**: target-pack picker, PNG/WEBP encoding, hard-block validation (both
    modes), unsaved-changes close warning.
11. **Replace and Send-to-pack flows**: validated drop-in, slot-preserving replace,
    unified Send to pack (single/bulk, two-phase atomicity, source renumbering), Missing
    replacement and Missing-slot deletion.
12. **Thumbnail mode**: 100×100 editor mode + thumbnail CRUD in pack view.

Dependency spine (wired in Trekker): 1 → 2 → 3; 5 → 6/7/8/9; 2+6+9 → 10 (save does not wait for 7/8, owner 2026-11-21); 2+10 → 11; 5+10 → 12;
4 gated the final shape of 3's per-sticker surface (resolved).
