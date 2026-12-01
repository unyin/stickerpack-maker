// The Editor (SPEC §6, SPM-5 foundation): one session at a time. With no
// session, "Open image" starts one; while open, "Add image as layer" and
// pasting (Ctrl+V) bring in other images; "Close" ends it (warning on unsaved
// changes). The session survives switching tabs: the view is built once.
// SPM-9 adds the text tool, the cut selection tools and paste; SPM-8 the
// effect tools (outline, fuzzy glow, warp/bulge); SPM-7 the background
// removal and its Erase/Restore refine brushes; SPM-10 the save pipeline
// (Save…, Ctrl+S); SPM-12 the Thumbnail mode sessions the Pack Manager's
// thumbnail slot opens; SPM-22 the magic-wand selection; SPM-23 the selection
// composing across the three selection tools.
//
// SPM-47 splits this view in two: every piece of state and every command now
// lives in the EditorController singleton (src/editor/app/), and this file
// keeps the el() DOM build and the handlers that own DOM (the text
// controls).
//
// S08 (SPM-48) mounts the Editor as a React root (src/views/editor/): the
// canvas half, the message row, the empty state, the keyboard ladder and the
// drag-drop registration are React's now. This file is the lazy builder of the
// one not-yet-ported el() piece (EffectControls), which ToolsPanel embeds.
//
// S09 (SPM-49) ports the toolbar, the tools panel and the status strip to JSX
// (src/views/editor/Toolbar.tsx, ToolsPanel.tsx, StatusStrip.tsx); S11 (SPM-51)
// the Text section (TextControls.tsx, text-overlay.ts) and the saved-note links;
// S10 (SPM-50) the right panel (RightPanel.tsx).
// What stays here: the effect settings island, the hook layer the shell and the
// Pack Manager call, and the dialogs the commands ask through the controller.
import "../editor/editor.css";
import { IMPORT_MAX_SIDE, type ImageInfo } from "../editor/api";
import { editorController, type EditorNav } from "../editor/app/editor-controller";
import { EXHAUSTED_TITLE } from "../editor/save";
import { megabytes } from "../editor/view/download-text";
import { EffectControls } from "../editor/view/effect-controls";
import { confirmChoice } from "../dialog";
import { el } from "../ui";
import type { StickerOrigin } from "../shared/sticker-origin";
import type { ThumbnailOrigin } from "../shared/thumbnail-origin";

let parts: EditorParts | null = null;

// The commands reach this module's dialogs through the controller's dialogs
// port, registered here at module init: a static import in the app layer
// would close views/editor.ts -> editor-controller.ts -> commands.ts ->
// views/editor.ts, and this module is statically imported by src/shell.tsx,
// so the port is in place at app boot. Both entry points into the Editor
// (openFileInEditor, openThumbnailFileInEditor) live below in this same
// module, so registration always precedes a command that asks a question.
editorController.attachDialogs({
  confirmScaleToFit,
  confirmDiscard,
  confirmCloseOriginGone,
  confirmWebp,
  confirmGiveUp,
  confirmModelDownload,
});

/**
 * The still-el() piece of the Editor, built once and cached: EffectControls (an
 * island the React ToolsPanel embeds the blocks of).
 */
export interface EditorParts {
  /** The effect tools' settings island: one instance per app run, so a remount keeps the typed values. */
  readonly effectControls: EffectControls;
}

/**
 * The lazy builder of the Editor's el() pieces (only the Text section and
 * EffectControls survive); built once and reused so the
 * panels (and the settings they hold) survive tab switches. No mount side
 * effect, and the hook layer below works before it ever runs: the Editor
 * itself mounts as `EditorApp`, which calls this. Opening a file calls it too,
 * while the Pack Manager is showing, so the commands have the effect settings
 * they read.
 */
export function renderEditor(): EditorParts {
  parts ??= buildEditor();
  return parts;
}

function buildEditor(): EditorParts {
  // The Editor's one state bridge (SPM-47): every field and command below
  // lives there, so the view only renders what it says and calls its methods.
  const controller = editorController;

  // Cut selection tools and paste (SPM-9).
  const effectControls = new EffectControls({
    change: () => controller.effectSettingsChanged(),
    pick: (apply) => controller.stage?.beginColorPick(apply),
    apply: () => void controller.run(() => controller.applyEffectTool()),
    cancel: () => controller.setTool("move"),
  });
  // The island stays the view's; the commands reach it through the port
  // (SPM-47 step 6), so the settings live in one place and no closure holds
  // the DOM. The live outline/glow preview itself belongs to the controller.
  controller.attachEffectControls({
    effect: (kind) => effectControls.effect(kind),
    warp: () => effectControls.warp,
    setWarp: (settings) => effectControls.setWarp(settings),
  });
  void controller.loadFonts();

  return { effectControls };
}

/**
 * The shell tells the Editor how to reach the other views (the saved note's
 * links). Registration only: no notify.
 */
export function setEditorNav(nav: EditorNav): void {
  editorController.setNav(nav);
}

/**
 * The Library changed: a session opened with Edit no longer replaces its
 * sticker, whose id belongs to the old Library; its save dialog says so and
 * it can still save as a new sticker. This works with the Editor never
 * shown — the controller is module state, so the notify has no subscriber
 * and no DOM is touched.
 */
export function forgetEditorOrigin(): void {
  editorController.forgetOrigin();
}

/**
 * Open the image at `path` in the Editor, as Open image would (import cap
 * dialog included): the Pack Manager's Edit and "open in editor" (SPM-3).
 * One session at a time. In order (owner decision 2026-11-21): an open
 * session asks first, while the caller's view is still showing — unsaved
 * changes, or the gone-origin question for a clean one (owner decision
 * 2026-11-23); then `showEditor` switches to the Editor either way (the
 * canvas must be on screen to measure itself); then, unless the user kept
 * editing, the file opens. `origin` is the sticker it is (Edit): saving then
 * offers to replace it (owner decision 2026-11-22). The view is built lazily
 * here — for the effect-settings port the commands read, not for the hook,
 * which is module state and works before the Editor has ever been shown.
 */
export function openFileInEditor(path: string, showEditor: () => void, origin?: StickerOrigin): Promise<void> {
  renderEditor();
  return editorController.openFile(path, showEditor, origin);
}

/**
 * Open the image at `path` in the Editor's Thumbnail mode (SPM-12): the
 * pack view's thumbnail slot sends a new image or a copy of a pack sticker.
 * Saving the session replaces the pack's thumbnail. One session at a time:
 * an open session is asked its questions first, as Open image asks them
 * (unsaved changes, or the gone-origin question for a clean sticker session
 * whose origin is gone). The thumbnail session itself never gets the
 * gone-origin question: a thumbnail is not an origin sticker (deliberate;
 * SPEC §6's warning is about stickers).
 */
export function openThumbnailFileInEditor(path: string, showEditor: () => void, origin: ThumbnailOrigin): Promise<void> {
  renderEditor();
  return editorController.openThumbnailFile(path, showEditor, origin);
}

/** The unsaved-changes question, worded for both Close and opening another image. */
export function confirmDiscard(): Promise<boolean> {
  return confirmChoice(
    "Unsaved changes",
    [el("p", {}, "The editor has unsaved changes. Do you want to discard these or continue editing?")],
    { actionLabel: "Discard", keepLabel: "Keep editing", danger: true },
  );
}

/**
 * The clean-session close question when the origin sticker is gone (owner
 * decision 2026-11-23, CMT-291; the copy is owner-vetoable at the re-test
 * and lives here, in one place): closing discards this copy of the image.
 */
export function confirmCloseOriginGone(): Promise<boolean> {
  return confirmChoice(
    "Sticker no longer exists",
    [el("p", {}, "The sticker this session was editing is no longer in the Library. Closing the editor discards this copy of the image.")],
    { actionLabel: "Close anyway", keepLabel: "Keep editing", danger: true },
  );
}

/** The model's first Remove background asks before its one-time download (ADR-0006); Cancel is the safe choice. */
export function confirmModelDownload(sizeBytes: number): Promise<boolean> {
  return confirmChoice(
    "Download the background removal model?",
    [
      el("p", {}, `Background removal needs a one-time download of its model (${megabytes(sizeBytes)}).`),
      el("p", {}, "After that it works offline. You can cancel the download while it runs."),
    ],
    { actionLabel: "Download", keepLabel: "Cancel" },
  );
}

/**
 * Even WEBP is too large (owner decision 2026-11-22, the owner's copy):
 * "Maybe I can fix it", the default, returns to the Editor; "Nah fuck it"
 * closes the Editor at once, unsaved changes and all. Resolves true for that.
 */
export function confirmGiveUp(text: string): Promise<boolean> {
  return confirmChoice(EXHAUSTED_TITLE, [el("p", {}, text)], {
    actionLabel: "Nah fuck it",
    keepLabel: "Maybe I can fix it",
    danger: true,
    keepFirst: true, // the owner's order (2026-11-22), unlike the other dialogs
  });
}

/** Ctrl+S (Cmd+S): Save. EditorApp's keyboard ladder is its caller. */
export function isSaveShortcut(e: KeyboardEvent): boolean {
  return (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s";
}

/** A PNG over the size cap (owner decision 2026-11-21): offer WEBP; Cancel, the safe choice, keeps the dialog. */
export function confirmWebp(body: readonly string[]): Promise<boolean> {
  return confirmChoice("Too large as PNG", body.map((line) => el("p", {}, line)), {
    actionLabel: "Save as WEBP",
    keepLabel: "Cancel",
  });
}

/** The import cap question (SPEC §6); Cancel, the safe choice, aborts the import. */
export function confirmScaleToFit(info: ImageInfo): Promise<boolean> {
  const side = `${IMPORT_MAX_SIDE}×${IMPORT_MAX_SIDE}`;
  return confirmChoice(
    "Image too large",
    [
      el("p", {}, `This image is ${info.width}×${info.height}, larger than ${side}.`),
      el(
        "p",
        {},
        `Scale it to fit within ${side}? The longest side becomes ${IMPORT_MAX_SIDE} and the aspect ratio is kept.`,
      ),
    ],
    { actionLabel: "Scale to fit", keepLabel: "Cancel" },
  );
}
