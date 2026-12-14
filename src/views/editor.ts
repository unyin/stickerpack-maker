// The Editor (SPEC §6, SPM-5 foundation): one session at a time. With no
// session, "Open image" starts one; while open, "Add image as layer" and
// pasting (Cmd/Ctrl+V) bring in other images; "Close" ends it (warning on unsaved
// changes). The session survives switching tabs: the view is built once.
// SPM-9 adds the text tool, the cut selection tools and paste; SPM-8 the
// effect tools (outline, fuzzy glow, warp/bulge); SPM-7 the background
// removal and its Erase/Restore refine brushes; SPM-10 the save pipeline
// (Save…, Cmd/Ctrl+S); SPM-12 the Thumbnail mode sessions the Pack Manager's
// thumbnail slot opens; SPM-22 the magic-wand selection; SPM-23 the selection
// composing across the three selection tools.
//
// SPM-47 moved every piece of state and every command into the EditorController
// singleton (src/editor/app/); S08-S11 (SPM-48..51) made the view React
// (src/views/editor/: EditorApp, Toolbar, ToolsPanel, RightPanel, TextControls,
// StatusStrip). S12 (SPM-52) deleted the last hand-built view (the confirm* dialog
// bodies still build their markup with the el helper).
//
// What stays here: the lazy builder of the effect settings store
// (EffectControls, ported to React controls in SPM-56), the hook layer the shell
// and the Pack Manager call, and the dialogs the commands ask through the
// controller.
import { createElement, Fragment } from "react";
import "../editor/editor.css";
import { IMPORT_MAX_SIDE, type ImageInfo } from "../editor/api";
import { editorController, type EditorNav } from "../editor/app/editor-controller";
import { EXHAUSTED_TITLE } from "../editor/save";
import { megabytes } from "../editor/view/download-text";
import { isMacPlatform, isPrimaryModifier } from "../platform";
import { EffectControls } from "../editor/view/effect-controls";
import { confirmChoice } from "../react/app-dialog";
import { QuitNote } from "../react/quit-note-line";
import { sharedQuestionSlot } from "../shared/shared-question";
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
  confirmCloseOriginFileMissing,
  confirmWebp,
  confirmGiveUp,
  confirmModelDownload,
});

/**
 * The Editor-level store, built once and cached: EffectControls, the effect
 * tools' settings (the React EffectControls panel in the tools panel reads and
 * writes them). The font picker and eyedroppers are embedded by TextControls
 * and the effect panel itself, not held here.
 */
interface EditorParts {
  /** The effect tools' settings island: one instance per app run, so a remount keeps the typed values. */
  readonly effectControls: EffectControls;
}

/**
 * The lazy builder of the Editor-level store (EffectControls); built
 * once and reused so the settings it holds survive tab switches. No mount side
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

  // The effect tools' settings island (SPM-8).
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

/**
 * The Editor's two questions, one slot between them (owner 2026-12-09): no two
 * of them are ever on screen together. An asker that arrives while either one
 * is up joins that question — its wording, its buttons — rather than opening
 * the other kind above it, and its one answer answers both. Each ask is still
 * its own question with its own copy.
 */
const askEditorQuestion = sharedQuestionSlot<boolean, "unsavedChanges" | "originGone" | "originFileMissing">({
  unsavedChanges: (): Promise<boolean> =>
    confirmChoice(
      "Unsaved changes",
      createElement("p", null, "The editor has unsaved changes. Do you want to discard these or continue editing?"),
      { actionLabel: "Discard", keepLabel: "Keep editing", danger: true, actionNote: createElement(QuitNote) },
    ),
  originGone: (): Promise<boolean> =>
    confirmChoice(
      "Sticker no longer exists",
      createElement(
        "p",
        null,
        "The sticker this session was editing is no longer in the Library. Closing the editor discards this copy of the image.",
      ),
      { actionLabel: "Close anyway", keepLabel: "Keep editing", danger: true, actionNote: createElement(QuitNote) },
    ),
  originFileMissing: (): Promise<boolean> =>
    confirmChoice(
      "Sticker file is missing",
      createElement(
        "p",
        null,
        "The image file of the sticker this session was editing is no longer in the Library folder. " +
          "Closing the editor discards this copy of the image. To put the file back, keep editing and save with Replace.",
      ),
      { actionLabel: "Close anyway", keepLabel: "Keep editing", danger: true, actionNote: createElement(QuitNote) },
    ),
});

/**
 * The unsaved-changes question, worded for both Close and opening another
 * image — and, since SPM-115, for a held window close or app quit, which asks
 * through this same function. One at a time (owner 2026-12-09): a second asker
 * that arrives while it is up joins the open question, and its one answer
 * answers both — the gone-origin question too, since the two share one slot
 * (`askEditorQuestion`), so a quit under the Editor's "Sticker no longer
 * exists" joins that question instead of stacking this one on top of it.
 *
 * The line under the buttons is the quit guard's (SPM-115, owner 2026-12-09): it
 * says a second ⌘Q quits, and shows only while a QUIT is the request this
 * question is asking about — so it appears on this very question the moment a
 * quit joins it, and a red-button close alone never gets it.
 */
export function confirmDiscard(): Promise<boolean> {
  return askEditorQuestion.unsavedChanges();
}

/**
 * The clean-session close question when the origin sticker is gone (owner
 * decision 2026-11-23, CMT-291; the copy is owner-vetoable at the re-test
 * and lives here, in one place): closing discards this copy of the image.
 * Since SPM-115 a held window close or app quit asks it too, when the request
 * is a clean session whose origin is gone (owner 2026-12-09) — and one at a
 * time, the same way as the unsaved-changes question, which it shares a slot
 * with: a close or quit raised under either question joins that question, so
 * the two are never on screen together.
 *
 * The line under the buttons is the quit guard's, exactly as on
 * `confirmDiscard`: when a quit is the request this question is asking about,
 * its Close anyway is the Discard a second ⌘Q gives, so the question says so.
 */
export function confirmCloseOriginGone(): Promise<boolean> {
  return askEditorQuestion.originGone();
}

/**
 * The clean-session close question when the origin sticker is still in the
 * Library but its image FILE is missing from the Library folder (SPM-124, owner
 * 2026-12-10; the copy is owner-vetoable at the Mac check and lives here, in
 * one place): closing discards this copy of the image, which may be the last.
 * Its own wording, not "Sticker no longer exists" — the sticker is still in its
 * pack — with the same buttons and the same quit note, and the same shared slot
 * as the other two questions, so a close or quit raised under any of them joins
 * that one. A held window close or app quit asks it too (quit guard).
 */
export function confirmCloseOriginFileMissing(): Promise<boolean> {
  return askEditorQuestion.originFileMissing();
}

/** The model's first Remove background asks before its one-time download (ADR-0006); Cancel is the safe choice. */
export function confirmModelDownload(sizeBytes: number): Promise<boolean> {
  return confirmChoice(
    "Download the background removal model?",
    createElement(
      Fragment,
      null,
      createElement("p", null, `Background removal needs a one-time download of its model (${megabytes(sizeBytes)}).`),
      createElement("p", null, "After that it works offline. You can cancel the download while it runs."),
    ),
    { actionLabel: "Download", keepLabel: "Cancel" },
  );
}

/**
 * Even WEBP is too large (owner decision 2026-11-22, the owner's copy):
 * "Maybe I can fix it", the default, returns to the Editor; "Nah fuck it"
 * closes the Editor at once, unsaved changes and all. Resolves true for that.
 */
export function confirmGiveUp(text: string): Promise<boolean> {
  return confirmChoice(EXHAUSTED_TITLE, createElement("p", null, text), {
    actionLabel: "Nah fuck it",
    keepLabel: "Maybe I can fix it",
    danger: true,
    keepFirst: true, // the owner's order (2026-11-22), unlike the other dialogs
  });
}

/** Cmd/Ctrl+S: Save. EditorApp's keyboard ladder is its caller. */
export function isSaveShortcut(e: KeyboardEvent, mac: boolean = isMacPlatform()): boolean {
  return isPrimaryModifier(e, mac) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "s";
}

/** A PNG over the size cap (owner decision 2026-11-21): offer WEBP; Cancel, the safe choice, keeps the dialog. */
export function confirmWebp(body: readonly string[]): Promise<boolean> {
  return confirmChoice(
    "Too large as PNG",
    createElement(Fragment, null, ...body.map((line) => createElement("p", { key: line }, line))),
    { actionLabel: "Save as WEBP", keepLabel: "Cancel" },
  );
}

/** The import cap question (SPEC §6); Cancel, the safe choice, aborts the import. */
export function confirmScaleToFit(info: ImageInfo): Promise<boolean> {
  const side = `${IMPORT_MAX_SIDE}×${IMPORT_MAX_SIDE}`;
  return confirmChoice(
    "Image too large",
    createElement(
      Fragment,
      null,
      createElement("p", null, `This image is ${info.width}×${info.height}, larger than ${side}.`),
      createElement(
        "p",
        null,
        `Scale it to fit within ${side}? The longest side becomes ${IMPORT_MAX_SIDE} and the aspect ratio is kept.`,
      ),
    ),
    { actionLabel: "Scale to fit", keepLabel: "Cancel" },
  );
}
