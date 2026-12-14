// The Editor's commands (SPM-47): every controller method a view event, a
// keyboard shortcut or an async continuation enters. A command writes
// controller state and notifies once, at its end (plan.md contract #4, the
// depth bracket in ./editor-controller); it never writes the view's mounted
// DOM — the React view renders what the commands decide. The message
// row's `links` are controller-state data (strings and `SavedLink`s, S11 step
// 4): the saved note's link is data captured at save time, and the view renders
// it as a button that calls `followSavedLink`. The
// split from editor-controller.ts (state + store + lifecycle) is the phase
// file's ~600-LOC rule, not a design choice: the method bodies are the same
// ones the el() view kept in buildEditor()'s closure.
import { createElement, Fragment } from "react";
import { openDialog } from "../../react/app-dialog";
import { loadPackView, type Sticker } from "../../pack-manager/api";
import { markStickerFileChanged, markThumbnailChanged } from "../../pack-manager/model/changed-files";
import { packMemory } from "../../pack-manager/model/pack-memory";
import { primaryShortcutLabel } from "../../platform";
import { baseName } from "../../shared/path";
import type { StickerOrigin } from "../../shared/sticker-origin";
import type { ThumbnailOrigin } from "../../shared/thumbnail-origin";
import { errorMessage } from "../../ui";
import {
  backgroundModelStatus,
  composeSelection,
  cropImages,
  cutImage,
  downloadBackgroundModel,
  eraseMask,
  eraseRegion,
  importImage,
  importPasted,
  liftMask,
  listFonts,
  mergeImages,
  pickImageFile,
  probeImage,
  probePasted,
  removeImageBackground,
  renderText,
  saveImage,
  wandSelect,
  type DownloadProgress,
  type ImageInfo,
} from "../api";
import { backgroundTarget, refineLayerPixels } from "../model/background";
import { startCanvas, STICKER, THUMBNAIL, type ConstraintSet } from "../model/constraints";
import {
  addRasterLayer,
  addTextLayer,
  anchoredTransform,
  centeredPlacement,
  cropBox,
  cropClipInputs,
  cropLayers,
  cutLayer,
  deleteLayers,
  docToLocal,
  IDENTITY,
  layerIndex,
  layerInput,
  mergeLayers,
  moveLayer,
  newDocument,
  nextLayerId,
  planCrop,
  resizeSideProblem,
  resizeToSide,
  restyledTexts,
  sameOutline,
  setLayerImage,
  setTextStyle,
  setTextStyles,
  textStyleOf,
  type CropAction,
  type CutResult,
  type Doc,
  type OutlineStyle,
  type Point,
  type RasterLayer,
  type Rect,
  type ResizeSide,
  type TextLayer,
  type TextRender,
  type TextStyle,
  type Transform,
  textLayersOf,
} from "../model/document";
import { enqueueRestyle, type QueuedRestyle } from "./restyle-queue";
import {
  cantOpenMessage,
  DROP_BUSY_NOTE,
  DROP_DIALOG_TITLE,
  dropDialogBody,
  dropDialogButtons,
  dropNote,
  type DropChoice,
  type DropOutcome,
  type DropPlan,
} from "../model/drop";
import {
  applyEffectResult,
  effectBasis,
  effectKindOf,
  effectTarget,
  effectTextNotice,
  outlineTextPatch,
  warpTarget,
  type Effect,
  type EffectBasis,
  type EffectKind,
  type EffectResult,
} from "../model/effects";
import { SessionEmoji, type EmojiStore } from "../model/emoji";
import type { RgbaImage } from "../model/image";
import {
  contributionsOf,
  mergeSelection,
  NOTHING_TO_CUT,
  NOTHING_TO_ERASE,
  wandCommitMode,
  type ComposedRegion,
  type Contribution,
  type ContributionOp,
  type PolyContribution,
  type Region,
  type WandContribution,
} from "../model/region";
import { EditorSession } from "../model/session";
import { defaultFontFamily, isBlankText, nextStyleAfter, type NextStyle } from "../model/text";
import type { CanvasTool } from "../model/tools";
import {
  moveWandGesture,
  NOTHING_TO_SELECT_OUTSIDE,
  NOTHING_TO_SELECT_TRANSPARENT,
  refillStepOf,
  startWandGesture,
  traceOutlines,
  wandReadout,
  type WandGesture,
  type WandMask,
  type WandMode,
} from "../model/wand";
import { moveWarpGesture, startWarpGesture, warpReadout, type WarpGesture, type WarpSettings } from "../model/warp";
import {
  declinedText,
  exhaustedText,
  originAfterSave,
  originCloseQuestion,
  pngTooLargeText,
  runSave,
  saveRefusal,
  savedText,
  stickerGoneText,
  thumbnailGoneText,
  thumbnailSavedText,
  type SaveFormat,
  type Saved,
  type SavedThumbnail,
  type SaveOutcome,
  type SaveTarget,
  type TooLarge,
} from "../save";
import { downloadProgressText } from "../view/download-text";
import type { EffectPreview, PreviewRequest } from "../view/effect-preview";
import {
  cropBlocker,
  cropTextNotice,
  cutBlocker,
  deleteBlocker,
  eraseBlocker,
  mergeBlocker,
  type ViewTransform,
} from "../view/geometry";
import { originNow, saveDialog, thumbnailSaveDialog } from "../view/save-dialog";
import { WarpPress } from "../view/warp-brush";
import type { EditorStage } from "../view/stage";

/**
 * The six shared dialogs as the commands see them. The functions are the view
 * module's — they build el() markup, and their copy is owner-vetoable in one
 * place there — so src/views/editor.ts registers them with the controller at
 * its own module init (`attachDialogs`), and the commands call the port. A
 * static import would close the cycle views/editor.ts -> editor-controller.ts
 * -> commands.ts -> views/editor.ts, which drags the whole view and the Tauri webview module
 * into every consumer of the controller store (its unit tests included) and
 * leaves this file unsafe to enter first. The call starts the dialog
 * synchronously: a command asks its question before it awaits anything else.
 */
export interface EditorDialogs {
  /** The import cap question (SPEC §6): scale the image down to fit, or Cancel the import. */
  confirmScaleToFit(info: ImageInfo): Promise<boolean>;
  /** The unsaved-changes question, worded for both Close and opening another image. */
  confirmDiscard(): Promise<boolean>;
  /** The clean session's close question when its origin sticker is gone (CMT-291). */
  confirmCloseOriginGone(): Promise<boolean>;
  /** The clean session's close question when the origin sticker is there but its file is missing (SPM-124). */
  confirmCloseOriginFileMissing(): Promise<boolean>;
  /** A PNG over the size cap: offer WEBP (owner decision 2026-11-21). */
  confirmWebp(body: readonly string[]): Promise<boolean>;
  /** Even WEBP is too large: back to the Editor, or give up on the session (owner decision 2026-11-22). */
  confirmGiveUp(text: string): Promise<boolean>;
  /** The background removal model's one-time download question (ADR-0006). */
  confirmModelDownload(sizeBytes: number): Promise<boolean>;
}

/** The left tools panel's categories (SPEC §6 Layout): one visible at a time. */
export type ToolsPanelTab = "select" | "paint" | "effects" | "text";

/** The right panel's tabs (SPEC §6 Layout, SPM-15 D3): one visible at a time. */
export type RightTab = "layers" | "actions" | "emoji";

/**
 * The category a tool surfaces when it is activated (SPEC §6 Layout). The
 * reverse direction does not exist: a tab click shows its category and never
 * changes the tool. Move is the one tool that never surfaces its tab, so its
 * entry is read only by the keyboard-shortcut path (see `setToolByShortcut`).
 */
export const TOOL_PANEL: Record<CanvasTool, ToolsPanelTab> = {
  move: "select",
  rect: "select",
  lasso: "select",
  wand: "select",
  erase: "paint",
  restore: "paint",
  warp: "paint",
  outline: "effects",
  glow: "effects",
};

/**
 * The left tab a tool activation surfaces, or null for none (SPEC §6 Layout,
 * owner decision 2026-11-30, SPM-88). Move is the one tool that never surfaces
 * its tab: every other tool surfaces its category when activated, by button or
 * shortcut, while Move's button and every automatic return to Move (Cut, an
 * effect Cancel or Apply, a discarded preview, a text edit ending) leave the
 * left panel where it is. The shortcut path is the one exception, and it reads
 * TOOL_PANEL.move itself (`setToolByShortcut`).
 */
export function surfacedTab(tool: CanvasTool): ToolsPanelTab | null {
  return tool === "move" ? null : TOOL_PANEL[tool];
}

/**
 * A saved note's link as data (owner decision 2026-11-22, SPM-12): what the
 * link's label and its click need, and the Library generation it was saved
 * into. The generation is captured when the note is shown (never re-read at
 * render or click), so a re-point between the save and the click is refused.
 */
export type SavedLink =
  | { readonly kind: "sticker"; readonly sticker: Sticker; readonly packTitle: string; readonly generation: number }
  | { readonly kind: "thumbnail"; readonly packId: number; readonly packTitle: string; readonly generation: number };

/**
 * The message row as state (SPEC §6): the wording, the tone, and the `extra`
 * strings and saved-note links a note carries after its text.
 */
export interface EditorMessage {
  readonly text: string;
  readonly tone: "error" | "note";
  readonly links: readonly (SavedLink | string)[];
}

/** What the Editor asks of the app shell. */
export interface EditorNav {
  /** Switch to the Pack Manager showing this sticker (the saved note's link). */
  showSticker(packId: number, stickerId: number): void;
  /** Switch to the Pack Manager showing the pack's thumbnail slot (the saved note's link). */
  showThumbnail(packId: number): void;
}

/**
 * The view's EffectControls island as the commands see it (SPEC §6, SPM-8):
 * the settings stay where EffectControls keeps them, so there is no mirrored
 * copy to drift. `buildEditor()` (src/views/editor.ts) registers this port
 * right after it constructs the island, before any session can exist.
 */
export interface EffectControlsPort {
  /** The current settings of one effect kind. */
  effect(kind: EffectKind): Effect;
  /** The warp brush's current settings. */
  warp(): WarpSettings;
  /** Take the warp settings a drag ended with (sliders and readouts follow). */
  setWarp(settings: WarpSettings): void;
}

/** A warp press being painted: its pixels and its gesture. */
export interface WarpInProgress {
  readonly press: WarpPress;
  gesture: WarpGesture;
}

/** A wand press being filled (SPM-22; composed since SPM-23): what it selects from, and its drag. */
export interface WandPress {
  readonly layerId: string;
  /** The target's pixels when the press began; every fill runs on this snapshot. */
  readonly image: RgbaImage;
  readonly transform: Transform;
  /** How the click combines with the selection already on the canvas. */
  readonly mode: WandMode;
  /** The selection's contributions the press composes onto (empty for a replacing click). */
  readonly base: readonly Contribution[];
  gesture: WandGesture;
  /** The tolerance of the last committed fill. */
  filled: number;
  /**
   * The selection state this press's own step landed (undefined before the
   * first landed fill, and null for a step that emptied the selection), so
   * its refills amend that step — never one this press no longer owns.
   */
  stepped: Region | null | undefined;
  /** Counts fills; the latest wins when a drag outruns the IPC. */
  fills: number;
}

/**
 * The Editor's commands, mixed into `EditorController` (./editor-controller):
 * the state they read and write is declared here and lives there, so the two
 * halves are one class at runtime and one type to every caller.
 */
export abstract class EditorCommands {
  // The state the controller owns (./editor-controller); declared here so the
  // commands type-check against it without a second copy.
  declare constraints: ConstraintSet;
  declare session: EditorSession | null;
  declare stage: EditorStage | null;
  declare viewTransform: ViewTransform | null;
  declare warpRadius: number;
  declare busy: boolean;
  /** Steps queued behind a scroll-started restyle that is drawing; null when none is (SPM-118). */
  declare scrollQueue: QueuedRestyle[] | null;
  /**
   * Error lines say() has written, ever: run() compares it across an action to tell a
   * refusal from success. It counts every error said while the action awaits, its own or
   * not (a refused typed entry, a blocked shortcut), so such an overlap counts as a failure
   * too; for a scroll restyle that only drops its queued steps, the complaint staying shown.
   */
  private errorsSaid = 0;
  /** A scroll-started restyle is drawing: Size and Outline width stay enabled, later steps queue. */
  get scrollRestyling(): boolean {
    return this.scrollQueue !== null;
  }
  /**
   * A save is running (`saveSession`'s own one-at-a-time mark): `busy` cannot
   * carry it, because a save under a dialog's question runs while the asker
   * that raised the question holds `busy` (SPM-115, `saveUnderDialog`).
   */
  declare saving: boolean;
  declare showBox: boolean;
  declare tool: CanvasTool;
  declare overlayLayerId: string | null;
  declare editStyle: TextStyle | null;
  declare fonts: readonly string[] | null;
  declare fontsProblem: string | null;
  declare nextStyle: NextStyle;
  declare lastFormat: SaveFormat;
  declare freeSide: ResizeSide;
  declare origin: StickerOrigin | null;
  declare thumbnailOrigin: ThumbnailOrigin | null;
  declare libraryGeneration: number;
  declare emoji: SessionEmoji | null;
  declare readonly emojiStore: EmojiStore;
  declare warp: WarpInProgress | null;
  declare basis: EffectBasis | null;
  declare brushSize: number;
  declare tolerance: number;
  declare feathered: boolean;
  declare downloadNote: string | null;
  declare emojiLeafHidden: boolean | null;
  declare wand: WandPress | null;
  declare message: EditorMessage;
  declare leftTab: ToolsPanelTab;
  declare rightTab: RightTab;
  declare emojiDraft: string | null;
  declare toleranceValue: number | null;
  declare cancelDownloadShown: boolean;
  declare readonly preview: EffectPreview<EffectResult>;
  declare effects: EffectControlsPort;
  declare nav: EditorNav | null;

  /**
   * The view's dialogs, through the port it registers at its module init
   * (./editor-controller's `attachDialogs`). A command that needs one before
   * that registration fails loudly here instead of skipping the question.
   */
  abstract get dialogs(): EditorDialogs;

  // The store and the view's registrations (./editor-controller).
  protected abstract command<T>(body: () => T): T;
  protected abstract announce(): void;
  protected abstract emitSessionEnd(): void;
  abstract detachStage(): void;

  /**
   * Show a line in the message area: an error or blocked-action reason in
   * red, or a neutral note (`"note"`, e.g. after Crop converted text).
   * `run()` clears the line (and its tone) with `say("")` before an action,
   * so the error `run()`'s catch writes always shows in the error tone.
   */
  say(text: string, tone: "error" | "note" = "error", ...extra: (SavedLink | string)[]): void {
    if (tone === "error" && text !== "") this.errorsSaid++;
    this.command(() => {
      this.message = { text, tone, links: extra };
    });
  }

  /**
   * The message line's two writes as state: the text alone,
   * the links emptied, and the tone untouched — so an action that said a
   * neutral note before throwing keeps the note tone for its error, exactly
   * as today.
   */
  private setMessageText(text: string): void {
    this.message = { text, tone: this.message.tone, links: [] };
  }

  /** Undo and redo take the neutral note back with them (owner decision 2026-11-22); errors stay. */
  clearNote(): void {
    if (this.message.tone === "note") this.say("");
  }

  /**
   * Run an async action with one-at-a-time busy handling and error reporting.
   * Resolves true when the action completed without an error: false when it threw,
   * an error line was said while it ran (editAsync's stale-layers refusal says one;
   * see errorsSaid for errors said by others meanwhile), or run() refused as busy.
   * Callers that don't care ignore it.
   */
  async run(action: () => Promise<void>): Promise<boolean> {
    if (this.busy) return false;
    const saidBefore = this.errorsSaid;
    let ok = true;
    this.busy = true;
    this.stage?.setInteractive(false); // nothing is edited while an action works
    // Its own notifies are exactly two: the start bracket below (busy on, after
    // say("")) and the finally's. What the action's continuations notify during
    // the run is theirs, not run()'s.
    try {
      const working = this.command(() => {
        // The line and its tone go as the action starts (the text cleared), so
        // a note never carries over into the action's error (nested).
        this.say("");
        // The action's synchronous prefix runs inside this bracket; its first
        // await exits it, so everything after that notifies on its own.
        return action();
      });
      await working;
    } catch (err) {
      this.setMessageText(errorMessage(err)); // the old helper's catch: the text alone, the tone untouched
      ok = false;
    } finally {
      this.busy = false;
      this.stage?.setInteractive(true);
      this.announce(); // run's second own notify (busy off)
    }
    return ok && this.errorsSaid === saidBefore;
  }

  /**
   * Cmd/Ctrl+S while a dialog holds the Editor's keyboard (SPEC §6): the same save
   * `run(() => saveSession())` performs, for the one case `run` refuses it —
   * the question is the CLOSE's own, and the Close is a `run` command that
   * stays busy while it waits on that question (owner 2026-12-09, SPM-115 Mac
   * check row 10). A quit's question costs no busy, which is why Cmd/Ctrl+S already
   * worked there and not under a Close, an Open or a Pack Manager open.
   *
   * So the save runs outside that bracket: `run`'s busy flag and the stage's
   * interactivity stay the asker's (`busy` is true throughout, and the dialog
   * gate blocks every other key), while `saveSession`'s own mark keeps it to
   * one save — a second Cmd/Ctrl+S under the question opens no second dialog — and
   * this wrapper gives it `run`'s start-of-action clearing of the message and
   * its error line.
   */
  async saveUnderDialog(): Promise<void> {
    try {
      this.say(""); // as run()'s start does, so a note never colours the save's error
      await this.saveSession();
    } catch (err) {
      this.setMessageText(errorMessage(err));
      // run() renders its error line in its own finally; this wrapper has no
      // later notify of its own, so the line would wait for the asker's.
      this.announce();
    }
  }

  /**
   * The async edit pattern: snapshot the document, await Rust on it, and if
   * the document is still that snapshot commit the result, else refuse with
   * a message (a result computed from a stale document must not be applied).
   * `work` resolving null means there is nothing to apply (e.g. cancelled).
   * `onStale` is either the refusal wording, completing "The layers changed
   * while {doing}; nothing was {done}." (results computed from the snapshot:
   * merge, crop, cut, restyle), or "ignore" for work that never reads it
   * (paste, new text), which commits against the current document.
   */
  async editAsync<T>(
    current: EditorSession,
    onStale: { doing: string; done: string } | "ignore",
    work: (doc: Doc) => Promise<T | null>,
    commit: (result: T, doc: Doc) => void,
  ): Promise<void> {
    const doc = current.doc;
    const result = await work(doc);
    if (result === null) return;
    if (onStale === "ignore") {
      commit(result, current.doc);
      return;
    }
    if (current.doc !== doc) {
      this.say(`The layers changed while ${onStale.doing}; nothing was ${onStale.done}. Try again.`);
      return;
    }
    commit(result, doc);
  }

  /**
   * Decode an image with the import cap rule (SPEC §6): an image over the
   * cap needs "Scale to fit" in the shared dialog; Cancel aborts (null).
   */
  private async importWithCap(
    info: ImageInfo,
    decode: (scaleToFit: boolean) => Promise<RgbaImage>,
  ): Promise<RgbaImage | null> {
    if (info.exceedsCap && !(await this.dialogs.confirmScaleToFit(info))) return null;
    return decode(info.exceedsCap);
  }

  /** Pick an image and decode it, asking first when it exceeds the import cap. */
  private async pickAndImport(given?: string): Promise<{ image: RgbaImage; name: string } | null> {
    const path = given ?? (await pickImageFile());
    if (!path) return null;
    const image = await this.importWithCap(await probeImage(path), (scale) => importImage(path, scale));
    return image ? { image, name: baseName(path) } : null;
  }

  /**
   * Start the one session with `picked`: adopt the mode's constraint set and
   * origins, then hand the stage's build to the view (the wiring both entry
   * modes share, in one place). The set's mode decides which origin is
   * meaningful. The invariant the entry points keep: showEditor() runs before
   * the file opens, so the canvas can measure itself.
   */
  startSession(
    picked: { image: RgbaImage; name: string },
    set: ConstraintSet,
    stickerFrom: StickerOrigin | null,
    thumbnailFrom: ThumbnailOrigin | null,
  ): void {
    this.command(() => {
      this.constraints = set;
      this.origin = stickerFrom;
      this.thumbnailOrigin = thumbnailFrom;
      this.emoji = new SessionEmoji(
        stickerFrom
          ? {
              kind: "origin",
              stickerId: stickerFrom.stickerId,
              packId: stickerFrom.packId,
              otherLibrary: stickerFrom.otherLibrary ?? false,
            }
          : { kind: "staged" },
        this.emojiStore,
      );
      const startedEmoji = this.emoji;
      // An origin sticker's string is read once; the box shows it when it
      // arrives (a gone origin disables the box with its reason). A staged
      // session resolves at once and paints the empty box.
      void startedEmoji.load().then(() => {
        if (this.emoji === startedEmoji) this.announce(); // was refresh()
      });
      this.session = new EditorSession(newDocument(picked.image, picked.name, startCanvas(set)));
      // A new session fits as ever: no view carried over from the last one.
      // The stage is the view's too: CanvasPanel builds it in an effect keyed
      // on session identity, once this command's notify has rendered, and
      // registers it back (attachStage).
      this.viewTransform = null;
    });
  }

  /** Open an image as a sticker session; false when nothing opened (one already open, or cancelled). */
  async openImage(path?: string, from: StickerOrigin | null = null): Promise<boolean> {
    if (this.session) return false; // one session at a time: Close first
    const picked = await this.pickAndImport(path);
    if (!picked) return false;
    this.startSession(picked, STICKER, from, null);
    return true;
  }

  /** Add an image as a layer (the picker's, or the dropped `path`); false when cancelled. */
  async addImageAsLayer(path?: string): Promise<boolean> {
    const current = this.session;
    if (!current) return false;
    const picked = await this.pickAndImport(path);
    if (!picked) return false;
    const id = nextLayerId(current.doc);
    current.apply("Add image as layer", (doc) => addRasterLayer(doc, picked.image, picked.name, centeredPlacement(doc, picked.image)));
    current.select(id);
    return true;
  }

  /**
   * Close the session, then run `open` (Open instead and the Pack Manager's
   * hooks share it): both questions go through closeSession, unsaved changes
   * first, and the gone-origin one for a clean session (owner decision
   * 2026-11-23). `showEditor` runs either way, so Keep editing shows the
   * open image. False when the questions kept the session or `open` opened
   * nothing.
   */
  async closeThenOpen(open: () => Promise<boolean>, showEditor?: () => void): Promise<boolean> {
    const closed = await this.closeSession();
    showEditor?.();
    return closed && (await open());
  }

  /**
   * Open the image at `path` in Thumbnail mode (SPM-12): the canvas starts
   * at the thumbnail side square and the session saves into `from`'s pack.
   * One session at a time, guaranteed by the hook that calls here.
   */
  async openThumbnail(path: string, from: ThumbnailOrigin): Promise<boolean> {
    if (this.session) return false; // one session at a time: Close first
    const picked = await this.pickAndImport(path);
    if (!picked) return false;
    this.startSession(picked, THUMBNAIL, null, from);
    return true;
  }

  async mergeSelected(): Promise<void> {
    const current = this.session;
    if (!current || mergeBlocker(current.selection)) return;
    await this.editAsync(
      current,
      { doing: "merging", done: "merged" },
      async (doc) => {
        // Bottom to top, as they are drawn; text goes as text and Rust rasterises it (SPM-9).
        const chosen = doc.layers.filter((l) => current.selection.includes(l.id));
        return { chosen, placed: await mergeImages(chosen.map(layerInput)) };
      },
      ({ chosen, placed }, doc) => {
        const id = nextLayerId(doc);
        current.apply("Merge layers", (d) =>
          mergeLayers(
            d,
            chosen.map((l) => l.id),
            placed.image,
            { ...IDENTITY, x: placed.x, y: placed.y },
          ),
        );
        current.select(id);
      },
    );
  }

  /**
   * Crop (SPEC §6): discard every layer's content outside the box as ONE
   * undo step. Layers crossing the box edge are re-rendered in Rust; layers
   * entirely outside it are removed. The canvas size and the view stay.
   */
  async cropToBox(): Promise<void> {
    const current = this.session;
    if (!current || this.cropState(current.doc).blocker) return;
    await this.editAsync(
      current,
      { doing: "cropping", done: "cropped" },
      async (doc) => {
        // Text crossing the box edge is rasterised and clipped like an image (SPM-9).
        const plan = this.cropState(doc).plan;
        const clips = cropClipInputs(doc, plan);
        const images = clips.length > 0 ? await cropImages(clips) : [];
        return { plan, byId: new Map(clips.map((c, i) => [c.id, images[i]])) };
      },
      ({ plan, byId }, doc) => {
        current.apply("Crop", (d) => cropLayers(d, plan, byId));
        // A text layer Rust dropped as fully transparent was not converted, so it is not counted.
        const notice = cropTextNotice(doc, plan, byId);
        if (notice) this.say(notice, "note");
      },
    );
  }

  /**
   * The crop box, Crop's plan and its blocker for a document: the ONE place
   * they are computed. The render pass feeds the overlay, the label and the
   * button from it, and Crop runs from it, so all four use the same box.
   */
  cropState(doc: Doc): { box: Rect; plan: CropAction[]; blocker: string | null } {
    const box = cropBox(doc, this.constraints.side);
    const plan = planCrop(doc, box);
    return { box, plan, blocker: cropBlocker(plan, box) };
  }

  toggleBox(): void {
    this.command(() => {
      this.showBox = !this.showBox;
      this.stage?.setCropGuidesVisible(this.showBox);
    });
  }

  /**
   * End the session, asking first when it has unsaved changes, or when a clean
   * session's origin sticker is gone or its image file is missing (Close, and
   * opening another image from the Pack Manager). Resolves false when the user
   * keeps editing, so the session stays.
   */
  async closeSession(): Promise<boolean> {
    if (!this.session) return true;
    // An unapplied effect preview alone is not a change (CMT-186): it is dropped.
    if (this.session.isDirty && !(await this.dialogs.confirmDiscard())) return false;
    // A save can run under that question now (Cmd/Ctrl+S, SPM-115 Mac check row 10),
    // and one that ends in "give up" ends the session there: the session is read
    // again after the await, and none left means there is nothing to close.
    const session = this.session;
    if (!session) return true;
    // A CLEAN session whose origin sticker is gone (deleted, sent away with
    // Move, or the Library changed) asks before closing throws its last
    // copy away (owner decision 2026-11-23), and so does one whose sticker is
    // still there but whose image FILE was deleted from the Library folder
    // (SPM-124, owner 2026-12-10), with its own wording. The save dialog's own
    // lookup decides, so Replace-gone and these warnings can never disagree; a
    // dirty session never reaches here (its warning has decided), and one
    // without an origin (a plain file, never saved into a slot) never warns. A
    // Thumbnail mode session deliberately never warns either: its origin is
    // a pack, not the only copy of an image (SPEC §6 warns for origin
    // stickers only), and `origin` stays null there.
    const origin = this.origin;
    const question = !session.isDirty && origin ? originCloseQuestion(origin, await originNow(origin)) : null;
    if (question !== null) {
      const keepGoing =
        question === "gone" ? this.dialogs.confirmCloseOriginGone() : this.dialogs.confirmCloseOriginFileMissing();
      if (!(await keepGoing)) return false;
      // The same can happen under this second question: read it again, so a
      // session already gone is not ended a second time.
      if (!this.session) return true;
    }
    this.endSession();
    return true;
  }

  /** End the session at once, unsaved changes included (the caller has asked). */
  endSession(): void {
    this.command(() => {
      this.preview.request(null);
      this.warp = null;
      this.basis = null;
      this.origin = null;
      this.thumbnailOrigin = null;
      this.emoji = null;
      // The text overlay is the view's (SPM-47): its handler closes it here,
      // where today's close() ran, before the stage goes. An open edit goes
      // with it, pending style and all (SPM-87): that handler closes the
      // overlay without a commit or a cancel, so the state is cleared here.
      this.editStyle = null;
      this.overlayLayerId = null;
      this.emitSessionEnd();
      // The stage goes from the controller at once; CanvasPanel's cleanup
      // destroys the instance once this command's notify has rendered.
      this.viewTransform = null;
      // The session goes before the stage detaches: detachStage's nested
      // notify runs the pre-notify step, whose Emoji-leaf rule is guarded on a
      // session and must not see the reset constraints with one still open.
      this.session = null;
      // Back to the default set: the toolbar's labels and rules read it. Reset
      // only once the session is gone, so a command a session-end listener
      // fires synchronously cannot recompute the Emoji leaf against STICKER.
      this.constraints = STICKER;
      this.detachStage();
      this.tool = "move";
      // The no-session UI shows at once: the effect bar hides and no tool
      // button stays pressed (SPM-8). run()'s closing notify covers the
      // button-and-close paths, but ending a session must not depend on it.
    });
  }

  // ---- Save (SPM-10) ----

  /**
   * The over-cap save flow both modes share (owner decision 2026-11-21,
   * CMT-144): save in `format` to `target`; a PNG over the cap offers WEBP.
   * Resolves the saved outcome; the line that keeps the save dialog open
   * (nothing was saved: the PNG was declined); or null when the dialog
   * should close without a save because the cap was exhausted -
   * `onExhausted` then received the outcome for the question that follows
   * the dialog. The target decides the saved outcome's kind, so the caller
   * narrows it.
   */
  private async saveTo(
    doc: Doc,
    format: SaveFormat,
    target: SaveTarget,
    setFormat: (format: SaveFormat) => void,
    onExhausted: (outcome: TooLarge) => void,
  ): Promise<SaveOutcome | string | null> {
    const result = await runSave(format, {
      save: (f) => saveImage(doc, f, target, this.emoji?.forSave(target.kind) ?? ""),
      offerWebp: async (outcome) => {
        const ok = await this.dialogs.confirmWebp(pngTooLargeText(outcome));
        if (ok) setFormat("webp");
        return ok;
      },
    });
    if (result.kind === "declined") return declinedText(result.outcome);
    if (result.kind === "exhausted") {
      onExhausted(result.outcome);
      return null; // the save dialog closes; the question below follows
    }
    return result.outcome;
  }

  /**
   * Save (SPEC §6, hard-blocked): the save dialog picks the pack and the
   * format; Rust flattens what is inside the canvas, encodes it within the
   * size cap and appends it to the pack. A PNG over the cap offers WEBP; a
   * WEBP over the cap even at its lowest quality sends the user back to the
   * Editor (owner decision 2026-11-21, CMT-144). A save clears the unsaved
   * changes; the session stays open. A Thumbnail mode session (SPM-12) runs
   * the same flow into the pack's thumbnail instead: the pack is already
   * chosen, so its dialog picks only the format.
   */
  async saveSession(): Promise<void> {
    const current = this.session;
    // One save at a time, whichever entry point started it: `run` refuses a
    // second one while it holds busy, but a save under a dialog's question
    // runs outside that bracket (`saveUnderDialog`), so the mark that keeps a
    // second Cmd/Ctrl+S from stacking another Save dialog has to be the save's own.
    if (!current || this.saving) return;
    // A mid-press stroke — Erase/Restore (SPM-7) or Warp (SPM-8) — owns pixels
    // the model does not have yet: the dialog would save the document without
    // them, and the stroke's release would commit them under it. Both save
    // entry points refuse here (owner decision 2026-11-23); the canvas rule
    // follows once no stroke runs.
    const refusal = saveRefusal(this.stage?.strokeInProgress() ?? false, current.doc, this.constraints);
    if (refusal) return this.say(refusal);
    const doc = current.doc;
    this.saving = true;
    try {
      await this.saveByDialog(current, doc);
    } finally {
      this.saving = false;
    }
  }

  /**
   * `saveSession`'s dialog half: the Emoji load the dialog's hint reads, the
   * dialog itself and the questions that follow it. Separate so the save's
   * one-at-a-time mark brackets it and nothing else.
   */
  private async saveByDialog(current: EditorSession, doc: Doc): Promise<void> {
    // The Emoji tab's value the dialog's hint reads; for an origin session a
    // "Save as a new sticker" carries the sticker's own string (SPEC §6).
    await this.emoji?.load();
    let exhausted: TooLarge | null = null;
    if (this.constraints.mode === "thumbnail") {
      // Thumbnail mode (SPM-12): the pack is the session's origin, already
      // chosen; only the format is picked. The over-cap flow is the same
      // owner decision as a sticker save (CMT-144).
      const from = this.thumbnailOrigin;
      if (!from) return; // unreachable: a thumbnail session always has one
      await thumbnailSaveDialog({
        constraints: this.constraints,
        format: this.lastFormat,
        origin: from,
        submit: async (choice, setFormat) => {
          const { format } = choice;
          const target: SaveTarget = { kind: "thumbnail", packId: from.packId };
          const saved = await this.saveTo(doc, format, target, setFormat, (outcome) => {
            exhausted = outcome;
          });
          // Nothing was saved: the declined line stays in the dialog, or the exhausted
          // null closes it for the give-up question below.
          if (saved === null || typeof saved === "string") return saved;
          const outcome = saved as SavedThumbnail; // the target decides the saved kind; TS cannot see it
          // The open pack view must not keep showing the old thumbnail picture.
          markThumbnailChanged(outcome.pack.id);
          this.lastFormat = format;
          // An Erase, Restore or Warp press could commit under this dialog; the
          // mid-stroke refusal above makes that known path impossible. The
          // check stays as defence in depth for anything unforeseen.
          if (current.doc === doc) current.markSaved();
          this.say(
            thumbnailSavedText(outcome.pack, outcome.bytes, outcome.quality),
            "note",
            " ",
            this.thumbnailLink(outcome.pack.id, outcome.pack.title),
          );
          return null;
        },
      });
    } else {
      await saveDialog({
        constraints: this.constraints,
        format: this.lastFormat,
        origin: this.origin,
        emojiString: this.emoji?.forSave("append") ?? "",
        submit: async (choice, setFormat) => {
          const { format } = choice;
          const target: SaveTarget =
            choice.kind === "replace"
              ? { kind: "replace", stickerId: choice.origin.stickerId }
              : { kind: "append", packId: choice.pack.id };
          const packTitle = choice.kind === "replace" ? choice.now.packTitle : choice.pack.title;
          const saved = await this.saveTo(doc, format, target, setFormat, (outcome) => {
            exhausted = outcome;
          });
          // Nothing was saved: the declined line stays in the dialog, or the exhausted
          // null closes it for the give-up question below.
          if (saved === null || typeof saved === "string") return saved;
          const outcome = saved as Saved; // the target decides the saved kind; TS cannot see it
          packMemory.lastSavedPackId = outcome.sticker.packId;
          this.lastFormat = outcome.sticker.format;
          // The open pack view must not keep showing the old picture of a replaced sticker.
          if (target.kind === "replace") markStickerFileChanged(outcome.sticker.id);
          // The session now edits the saved sticker: the next save replaces it (design decision 2026-11-22).
          this.origin = originAfterSave(outcome, packTitle);
          // …and its Emoji String is the box's value from now on (SPEC §6 Layout, SPM-15).
          this.emoji?.afterSave(outcome.sticker);
          // An Erase, Restore or Warp press could commit under this dialog; the
          // mid-stroke refusal above makes that known path impossible. The
          // check stays as defence in depth for anything unforeseen.
          if (current.doc === doc) current.markSaved();
          this.say(savedText(outcome, packTitle, target), "note", " ", this.stickerLink(outcome.sticker, packTitle));
          return null;
        },
      });
    }
    // Even WEBP at its lowest quality is too large (owner decision 2026-11-22):
    // back to the Editor, or give up on this session without the unsaved-changes question.
    // Its limit is the cap Rust held the save to: the constraint set's (or the debug override's).
    // (`submit` sets `exhausted` in a callback, which TypeScript's narrowing cannot see.)
    const tooLarge = exhausted as TooLarge | null;
    if (tooLarge && (await this.dialogs.confirmGiveUp(exhaustedText(tooLarge.maxKilobytes))) && this.session === current) {
      this.endSession();
    }
  }

  // ---- Cut and paste (SPM-9) ----

  /**
   * Choose the canvas tool. Every non-Move activation surfaces that tool's
   * category (SPEC §6 Layout): the buttons land here, and the single-key
   * shortcuts reach it through `setToolByShortcut`. A tool whose category
   * already shows re-shows it, as today's direct tab write did.
   *
   * Move never surfaces its tab (owner decision 2026-11-30, SPM-88): its
   * toolbar button, and every automatic return to Move — Cut, an Outline or
   * Glow Cancel or Apply, a discarded preview, a text edit ending — leave the
   * left panel where it is. The keyboard-shortcut path (`setToolByShortcut`)
   * is the only Move path that surfaces Select.
   */
  setTool(next: CanvasTool): void {
    this.command(() => {
      this.tool = next;
      this.basis = this.session && effectKindOf(next) ? effectBasis(this.session.doc, this.session.selection) : null;
      this.stage?.setTool(next);
      const tab = surfacedTab(next);
      if (tab) this.surfaceLeftTab(tab);
    });
  }

  /**
   * The tool shortcuts' path to `setTool` (SPEC §6 Layout): the same change,
   * plus the one exception to the Move rule — pressing Move's own shortcut (V)
   * surfaces Select (owner decision 2026-11-30, SPM-88). This is the ONLY Move
   * path that moves the left panel; `setTool("move")` itself never does. One
   * command for the pair, so the view renders once (as `openTextEditing`).
   */
  setToolByShortcut(next: CanvasTool): void {
    this.command(() => {
      this.setTool(next);
      if (next === "move") this.surfaceLeftTab(TOOL_PANEL.move);
    });
  }

  /**
   * Opening text editing: the pointer tool goes to Move and the Text tab
   * surfaces, in one command — the view renders once for the pair, as today's
   * single pass did. It surfaces Text even though the pointer tool stays Move
   * (SPEC §6 Layout): the panel follows the active editing surface. Move writes
   * no tab itself, so Text is the pass's one write, and closing the overlay
   * leaves the panel where it is (`endTextEdit`, which never surfaces Move —
   * owner decision 2026-11-30, SPM-88). The view opens through `beginTextEdit`,
   * which nests this.
   */
  openTextEditing(): void {
    this.command(() => {
      this.setTool("move");
      this.surfaceLeftTab("text");
    });
  }

  /**
   * Open a text edit (SPM-87): the layer the overlay edits (null for a new
   * text) and the PENDING style the edit will commit — the layer's own, or
   * the next new text's. Selecting the layer and opening the editing surface
   * (Move + the Text tab) nest in this one command, so the whole open is one
   * notify and one render, as `openTextEditing` alone was. False, with
   * nothing written, when there is no session or `id` is no text layer.
   */
  beginTextEdit(id: string | null): boolean {
    const current = this.session;
    if (!current) return false;
    const layer = id === null ? null : current.doc.layers.find((l) => l.id === id);
    if (layer === undefined || (layer !== null && layer.kind !== "text")) return false;
    this.command(() => {
      this.overlayLayerId = id;
      this.editStyle = layer ? textStyleOf(layer) : { ...this.nextStyle, text: "" };
      if (layer) current.select(layer.id);
      this.openTextEditing();
    });
    return true;
  }

  /**
   * End the edit surface without deciding anything (SPM-87): no pending
   * style, no overlay layer, the edited layer drawn again. The left panel
   * stays where it is, on Text, where opening the edit put it: an edit always
   * ends on Move, and Move never surfaces its own tab (`surfacedTab`, owner
   * decision 2026-11-30, SPM-88) — the panel follows the active editing
   * surface, and that surface has just closed (SPEC §6 Layout). One command:
   * the commit and the cancel each go on with their own work.
   */
  private endTextEdit(): void {
    if (this.editStyle === null && this.overlayLayerId === null) return; // no edit open: nothing to end
    this.command(() => {
      this.editStyle = null;
      this.overlayLayerId = null;
      this.stage?.setEditing(null);
      const tab = surfacedTab(this.tool);
      if (tab) this.surfaceLeftTab(tab);
    });
  }

  /**
   * The typing overlay's commit (Enter, or a committing blur): end the edit
   * surface and land the text with EVERY style change made during the edit as
   * ONE undo step (SPM-87, owner decision 2026-11-30) — "Restyle text" for an
   * existing layer, "Add text" for a new one. The mid-edit changes never
   * touched the document, so the one step is the whole edit. Blank text
   * creates or changes nothing, its style changes discarded with it; text and
   * style both unchanged land no step and no Rust round-trip at all.
   *
   * A committed non-blank edit carries its style changes into the next-text
   * style, exactly as a restyle of a selected layer does (owner decision
   * 2026-11-30, SPEC §6): only the fields the edit changed carry over, and
   * the write rides the commit's own render pass, so it adds no notify.
   */
  commitTextEdit(text: string): void {
    const current = this.session;
    const style = this.editStyle;
    const id = this.overlayLayerId;
    this.endTextEdit();
    if (!current || !style || isBlankText(text)) return;
    const committed: TextStyle = { ...style, text };
    if (id === null) {
      // A new text opened from the next-text style, so that style is the
      // "before" its changes carry over from.
      this.carryTextStyle({ ...this.nextStyle, text }, committed);
      void this.run(() => this.addText(committed));
      return;
    }
    const layer = current.doc.layers.find((l) => l.id === id);
    if (!layer || layer.kind !== "text") return;
    // The layer is still the pre-edit document's (mid-edit changes never
    // reached it), so its own style is the "before" of every change.
    const from = textStyleOf(layer);
    this.carryTextStyle(from, committed);
    const patch = this.textPatch(from, committed);
    if (patch) void this.run(() => this.restyleLayers([id], patch));
  }

  /**
   * The typing overlay's Esc: end the edit surface and write nothing
   * (SPM-87). The mid-edit style changes go with it — the document never saw
   * them, and the next-text style is exactly as it was before the edit
   * opened (owner decision 2026-11-30, SPEC §6), so the next new text does not
   * inherit the abandoned restyle.
   */
  cancelTextEdit(): void {
    this.endTextEdit();
  }

  /**
   * Write one committed edit's style changes into the next-text style, as a
   * restyle of a selected layer writes its own change there (SPEC §6, owner
   * decision 2026-11-30): only the fields `style` changes in `from` carry
   * over, so an unchanged field keeps whatever the next text already had.
   */
  private carryTextStyle(from: TextStyle, style: TextStyle): void {
    const patch = this.styleChange(from, style);
    if (patch) this.nextStyle = nextStyleAfter(this.nextStyle, patch);
  }

  /**
   * The style fields (font family, size, colour, outline) `style` changes in
   * `from`, or null when it changes none: the text patch's style-only half.
   */
  private styleChange(from: TextStyle, style: TextStyle): Partial<NextStyle> | null {
    const patch: { fontFamily?: string; fontSize?: number; color?: string; outline?: OutlineStyle | null } = {};
    if (style.fontFamily !== from.fontFamily) patch.fontFamily = style.fontFamily;
    if (style.fontSize !== from.fontSize) patch.fontSize = style.fontSize;
    if (style.color !== from.color) patch.color = style.color;
    if (!sameOutline(from.outline, style.outline)) patch.outline = style.outline;
    return Object.keys(patch).length > 0 ? patch : null;
  }

  /**
   * The fields `style` changes in `from`, text included, or null when it
   * changes none (outlines compare by the model's own value rule,
   * `sameOutline`): what the commit's ONE step carries, and why an unchanged
   * edit lands no step. Its style-only half is `styleChange`, which the
   * next-text carry-over uses.
   */
  private textPatch(from: TextStyle, style: TextStyle): Partial<TextStyle> | null {
    // A writable copy of TextStyle's own fields: the style's are readonly.
    const patch: { text?: string; fontFamily?: string; fontSize?: number; color?: string; outline?: OutlineStyle | null } = {
      ...this.styleChange(from, style),
    };
    if (style.text !== from.text) patch.text = style.text;
    return Object.keys(patch).length > 0 ? patch : null;
  }

  /**
   * Surface one left tools category: a tab click, the T shortcut, `setTool`
   * (every non-Move tool), the tool shortcuts' Move exception and opening text
   * editing all write it; ToolsPanel renders the tab straight from `leftTab`.
   */
  surfaceLeftTab(name: ToolsPanelTab): void {
    this.command(() => {
      this.leftTab = name;
    });
  }

  /**
   * Surface one right panel tab: a tab click writes it (one notify, even for
   * the tab already shown). RightPanel renders `rightTab`, and its lists reveal
   * on every render and on a switch; the Emoji-leaf rule can override it in the
   * pre-notify step.
   */
  surfaceRightTab(name: RightTab): void {
    this.command(() => {
      this.rightTab = name;
    });
  }

  /**
   * A live effect-settings change (EffectControls' own `change`): the settings
   * stay in the island, so the command has no body beyond its notify. From S08
   * on the brush radius, the effect bar's update and the preview request run in
   * version-keyed effects, so a slider change must bump the version.
   */
  effectSettingsChanged(): void {
    this.command(() => {
      this.syncWarpRadius();
    });
  }

  /** The stage's brush radius source: follows the effects port's warp radius. */
  private syncWarpRadius(): void {
    this.warpRadius = this.effects.warp().radius;
  }

  /** The free-resize side-kind choice (CMT-152): its label re-renders from it. */
  setFreeSide(side: ResizeSide): void {
    this.command(() => {
      this.freeSide = side;
    });
  }

  /** The refine brush's size (SPM-7): the stage's ring follows it. */
  setBrushSize(size: number): void {
    this.command(() => {
      this.say(""); // a valid size replaces an earlier complaint, as any command does
      this.brushSize = size;
      this.stage?.setBrushSize(size);
    });
  }

  /** The wand's tolerance field (SPM-22). */
  setTolerance(value: number): void {
    this.command(() => {
      this.say(""); // a valid tolerance replaces an earlier complaint, as any command does
      this.tolerance = value;
    });
  }

  /** The selection's feather checkbox: it governs the next contribution (SPM-23). */
  setFeathered(on: boolean): void {
    this.command(() => {
      this.feathered = on;
    });
  }

  /**
   * The cut a selection takes from one raster layer (SPM-9; the wand since
   * SPM-22; composed since SPM-23): a plain Rectangle/Lasso moves its whole
   * pixels, while a floating selection merges into the layer's own grid
   * first — the apply is authoritative there, the preview grid was
   * display only — so a wand fill is used where it was drawn and a polygon
   * rasterises like a plain one's.
   */
  private async cutFor(source: RasterLayer, region: Region): Promise<CutResult> {
    if (region.kind !== "compose") return cutImage(source.image, source.transform, region.points);
    return liftMask(source.image, source.transform, await this.composeMaskFor(source, region, NOTHING_TO_CUT));
  }

  /**
   * The coverage a composed selection merges into `source`'s own pixel grid
   * (SPM-23): a merge that comes back empty is refused with `nothing`, the
   * calling tool's own wording. Callers handle a plain Rectangle/Lasso region
   * with their whole-pixel primitive instead.
   */
  private async composeMaskFor(source: RasterLayer, region: ComposedRegion, nothing: string): Promise<WandMask> {
    const mask = await composeSelection(source.image.width, source.image.height, source.transform, region.contributions);
    if (mask.width === 0 || mask.height === 0) throw new Error(nothing);
    return mask;
  }

  /**
   * Cut (SPM-9, the wand since SPM-22, composed since SPM-23): the selected
   * pixels of the cut selection's layer move into a new floating layer at
   * the same spot, as ONE undo step; the pixel work is Rust's. The selection
   * is used up, and the Move tool comes back so the cutout can be dragged
   * and resized at once.
   */
  async cutSelection(): Promise<void> {
    const current = this.session;
    if (!current || cutBlocker(current.doc, current.selection, current.region)) return;
    const region = current.region!;
    await this.editAsync(
      current,
      { doing: "cutting", done: "cut" },
      async (doc) => {
        // The blockers gated exactly one selected image layer: Cut lifts from it.
        const source = doc.layers[layerIndex(doc, current.selection[0])];
        if (source.kind !== "raster") return null;
        return { source, cut: await this.cutFor(source, region) };
      },
      ({ source, cut }, doc) => {
        const id = nextLayerId(doc);
        current.apply("Cut", (d) => cutLayer(d, source.id, cut));
        current.clearRegion();
        current.select(id);
        this.setTool("move");
      },
    );
  }

  /** Add a pasted image (encoded bytes) as a new layer, centred, under the import cap rule. */
  async pasteImage(bytes: Uint8Array): Promise<void> {
    const current = this.session;
    if (!current) return;
    await this.editAsync(
      current,
      "ignore",
      () => probePasted(bytes).then((info) => this.importWithCap(info, (scale) => importPasted(bytes, scale))),
      (image, doc) => {
        const id = nextLayerId(doc);
        current.apply("Paste image", (d) => addRasterLayer(d, image, "Pasted image", centeredPlacement(d, image)));
        current.select(id);
      },
    );
  }

  /** The Paste button: read an image from the clipboard where the webview allows it. */
  async pasteFromButton(): Promise<void> {
    let blob: Blob | null = null;
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) {
          blob = await item.getType(type);
          break;
        }
      }
    } catch {
      this.say(`The clipboard can't be read here: press ${primaryShortcutLabel("paste")} to paste an image.`);
      return;
    }
    if (!blob) {
      this.say(`No image data on the clipboard. Copied an image file? Press ${primaryShortcutLabel("paste")}.`);
      return;
    }
    await this.pasteImage(new Uint8Array(await blob.arrayBuffer()));
  }

  // ---- Effects (SPM-8) ----

  /**
   * What the preview should show now: the active effect tool's settings on
   * its target layer in the current document, or nothing. Read on every
   * render pass, so switching tool or layer, undo/redo and any edit discard
   * an unapplied preview and draw a fresh one if the tool is still active
   * (CMT-185, CMT-186); it never enters the document or its history.
   */
  previewRequest(): PreviewRequest | null {
    const kind = effectKindOf(this.tool);
    const current = this.session;
    if (!current || !kind) return null;
    const target = effectTarget(current.doc, current.selection);
    return "id" in target ? { doc: current.doc, layerId: target.id, effect: this.effects.effect(kind) } : null;
  }

  /**
   * The Outline tool's preview and Apply on a text layer (SPM-18): the
   * style it sets, the Rust render of it, and the transform the model's
   * setTextStyle will land for that render (anchoredTransform) — the one
   * place both callers share, so the preview IS the result. Apply commits
   * style + render and lets setTextStyle do its own anchoring; the
   * transform here is what the preview override shows.
   */
  async outlinedTextRender(text: TextLayer, outline: OutlineStyle): Promise<{ style: TextStyle; render: TextRender; transform: Transform }> {
    const style: TextStyle = { ...textStyleOf(text), outline };
    const render = await renderText(style);
    return { style, render, transform: anchoredTransform(text.transform, text.render.metrics, render.metrics) };
  }

  /**
   * Apply (CMT-183): bake the previewed effect into the layer's pixels as
   * ONE undo step: the very result the preview shows (or, when the settings
   * just changed, the one being drawn). The Move tool comes back, as after
   * Cut, and the left panel stays where it is — Move never surfaces its tab
   * (owner decision 2026-11-30, SPM-88).
   * Since SPM-18, Outline on a TEXT layer commits a STYLE change
   * instead: the layer keeps its text and its place, one undo step, no
   * conversion note — only Glow on text still bakes pixels.
   */
  async applyEffectTool(): Promise<void> {
    const current = this.session;
    const kind = effectKindOf(this.tool);
    const req = this.previewRequest();
    if (!current || !kind || !req) return;
    const layer = req.doc.layers[layerIndex(req.doc, req.layerId)];
    // The Outline tool on a text layer (SPM-18): the same render the
    // preview showed, committed as the layer's outline style.
    if (outlineTextPatch(req.effect, layer)) {
      await this.editAsync(
        current,
        { doing: "drawing the outline", done: "applied" },
        async (doc) => {
          const live = doc.layers[layerIndex(doc, req.layerId)];
          const patch = outlineTextPatch(req.effect, live);
          if (!patch) return null; // it stopped being a text layer under the snapshot
          return await this.outlinedTextRender(patch.layer, patch.outline);
        },
        ({ style, render }) => {
          this.setTool("move"); // drops the preview first: the styled text replaces it
          current.apply("Outline", (d) => setTextStyle(d, req.layerId, style, render));
        },
      );
      return;
    }
    await this.editAsync(
      current,
      { doing: `drawing the ${kind}`, done: "applied" },
      () => this.preview.result(req),
      (result) => {
        this.setTool("move"); // drops the preview first: the baked pixels replace it
        current.apply(kind === "glow" ? "Glow" : "Outline", (d) => applyEffectResult(d, req.layerId, result));
        const notice = effectTextNotice(layer, kind);
        if (notice) this.say(notice, "note");
      },
    );
  }

  /**
   * A warp press starts (SPM-8, CMT-243): ONE bulge at the press point,
   * painted live into a copy of the target layer. Nothing is painted until
   * it is clear what the press is: a drag grows the bulge from the pointer's
   * distance (so it never jumps from the bar's size), a click gets the bar's
   * values on release.
   */
  beginWarp(at: Point, shift: boolean): void {
    const current = this.session;
    if (!current || !this.stage || this.busy || this.warp) return;
    const target = warpTarget(current.doc, current.selection);
    if ("blocker" in target) {
      this.say(target.blocker);
      return;
    }
    const layer = current.doc.layers[layerIndex(current.doc, target.id)];
    if (layer.kind !== "raster") return; // narrows the type: warpTarget already refused text
    this.say("");
    this.warp = { press: new WarpPress(layer), gesture: startWarpGesture(at, this.effects.warp(), shift) };
    this.stage.setOverride({ id: layer.id, image: this.warp.press.canvas, transform: layer.transform });
  }

  /** The pointer moved during a warp press: a drag sets the radius, or with Shift the strength. */
  continueWarp(at: Point, shift: boolean): void {
    const warp = this.warp;
    if (!warp || !this.stage) return;
    const before = warp.gesture;
    const g = moveWarpGesture(before, at, shift, this.stage.view().scale);
    warp.gesture = g;
    if (!g.dragged) return;
    this.stage.setBrushGesture({ center: g.center, radius: g.radius, readout: warpReadout(g) });
    if (!before.dragged || g.radius !== before.radius || g.strength !== before.strength) {
      warp.press.place(g.center, g.radius, g.strength);
      this.stage.redraw();
    }
  }

  /** A warp press ends: its pixels become the layer's as ONE undo step (CMT-148). */
  endWarp(): void {
    this.command(() => {
      const finished = this.warp;
      this.warp = null;
      const current = this.session;
      if (!finished || !current) return;
      this.stage?.setOverride(null);
      this.stage?.setBrushGesture(null);
      const { press, gesture: g } = finished;
      if (g.dragged) {
        this.effects.setWarp({ radius: g.radius, strength: g.strength }); // for the next click
        this.syncWarpRadius();
      }
      else press.place(g.center, g.radius, g.strength); // a click: the bar's values
      const image = press.finish();
      const layer = press.layer;
      // The target layer changed mid-press (e.g. Cmd/Ctrl+Z): the bulge was painted on old pixels, so it is dropped.
      const stale = current.doc.layers.find((l) => l.id === layer.id) !== layer;
      if (image && stale) this.say("The layers changed while warping; the bulge was dropped. Try again.");
      if (image && !stale) current.apply("Warp", (d) => setLayerImage(d, layer.id, image));
      // no new state to redraw from, but the bar's values may have changed
    });
  }

  // ---- Magic wand (SPM-22): a click selects colour-similar pixels ----

  /**
   * A Rectangle/Lasso draw released with Shift or Alt over an existing
   * selection (SPM-23): the polygon joins the selection's stack, which is
   * merged again over its preview grid (`mergeSelection`, SPM-24) for its dashed outline, as one step.
   * An emptied stack is a step to none, so the step-undo restores it.
   */
  composeShape(op: ContributionOp, points: readonly Point[]): void {
    const current = this.session;
    if (!current || this.busy) return;
    const region = current.region;
    if (!region) return; // the stage only composes onto a selection already drawn
    const contribution: PolyContribution = {
      kind: "poly",
      op,
      feather: this.feathered,
      points,
      // The active tool names the step in the Actions list (SPM-15): the
      // polygon alone cannot tell a lasso from a rectangle.
      shape: this.tool === "rect" ? "rectangle" : "lasso",
    };
    const contributions = [...contributionsOf(region, this.feathered), contribution];
    void this.run(async () => current.commitRegion(await mergeSelection(contributions, composeSelection)));
  }

  /**
   * A wand press begins (owner decisions 2026-11-24; composed across tools
   * since SPM-23): the target follows the effects tools (the selected image
   * layer, else the base image) and becomes the layer selection, so Cut and
   * Delete act on what the click selected. A plain click replaces the
   * selection; with a selection drawn, Shift adds the clicked region to it
   * and Alt subtracts it — whatever tool or layer built it. With no
   * selection on the canvas every modifier acts as a plain click.
   */
  beginWand(at: Point, mods: { shift: boolean; alt: boolean }): void {
    const current = this.session;
    if (!current || !this.stage || this.busy || this.wand) return;
    const target = backgroundTarget(current.doc, current.selection);
    if ("reason" in target) {
      this.say(target.reason);
      return;
    }
    const layer = target.layer;
    const local = docToLocal(layer.transform, at);
    if (local.x < 0 || local.y < 0 || local.x >= layer.image.width || local.y >= layer.image.height) {
      this.say(NOTHING_TO_SELECT_OUTSIDE);
      return;
    }
    const base = ((local.y | 0) * layer.image.width + (local.x | 0)) * 4;
    if (layer.image.pixels[base + 3] === 0) {
      this.say(NOTHING_TO_SELECT_TRANSPARENT);
      return;
    }
    const region = current.region;
    const mode = wandCommitMode(region, mods);
    if (current.selection.length !== 1 || current.selection[0] !== layer.id) current.select(layer.id);
    this.say("");
    this.wand = {
      layerId: layer.id,
      image: layer.image,
      transform: layer.transform,
      mode,
      base: region ? contributionsOf(region, this.feathered) : [],
      gesture: startWandGesture(at, this.tolerance),
      filled: this.tolerance,
      stepped: undefined,
      fills: 0,
    };
    void this.fillWand(this.wand, this.tolerance);
  }

  /** The pointer moved during a wand press: a drag sets the tolerance, and the layer re-fills per step. */
  continueWand(at: Point): void {
    const press = this.wand;
    if (!press || !this.stage) return;
    const before = press.gesture;
    const g = moveWandGesture(before, at, this.stage.view().scale);
    press.gesture = g;
    if (!g.dragged) return;
    this.stage.setWandReadout(wandReadout(g));
    // Each re-fill round-trips the layer's pixels, so a drag pays a handful
    // of fills (one per step), not one per integer of tolerance.
    if (g.tolerance !== before.tolerance && refillStepOf(g.tolerance) !== refillStepOf(before.tolerance)) {
      void this.fillWand(press, g.tolerance);
    }
  }

  /**
   * A wand press ends: the drag's tolerance becomes the bar's value. The
   * field's write is pending state the render pass applies under its focus
   * guard, and the command notifies even when no re-fill follows, so the
   * value shows at once.
   */
  endWand(): void {
    const finished = this.wand;
    this.wand = null;
    this.stage?.setWandReadout(null);
    if (!finished) return;
    const g = finished.gesture;
    if (!g.dragged) return;
    this.command(() => {
      this.tolerance = g.tolerance;
      this.toleranceValue = g.tolerance;
    });
    if (g.tolerance !== finished.filled) void this.fillWand(finished, g.tolerance);
  }

  /**
   * Fill from the press's clicked spot at `tolerance` and commit what its
   * mode leaves (SPM-23): a replacing click stores its fill as a
   * one-contribution floating selection (today's own mask, no merge round
   * trip); an adding or subtracting click appends the live fill to the
   * press's snapshot and merges the stack over its preview grid (`mergeSelection`, SPM-24). The last fill
   * wins (a drag may request several), and a fill whose target's pixels
   * changed underneath is dropped.
   */
  private async fillWand(press: WandPress, atTolerance: number): Promise<void> {
    const id = ++press.fills;
    try {
      const mask = await wandSelect(press.image, press.transform, press.gesture.seed, atTolerance, this.feathered);
      if (press.fills !== id) return; // a newer fill superseded this one
      press.filled = atTolerance;
      const current = this.session;
      const layer = current?.doc.layers.find((l) => l.id === press.layerId);
      if (!current || !layer || layer.kind !== "raster" || layer.image !== press.image) {
        this.say("The layers changed while selecting; nothing was selected. Try again.");
        return;
      }
      const fill: WandContribution = { kind: "wand", op: "add", transform: press.transform, mask };
      // The press's FIRST landed fill is one selection step (pushing the
      // pre-press selection); every refill amends that same step, so a
      // tolerance drag is one step, not one per refill (SPM-23, owner
      // decision 2026-11-24). A fill that never landed leaves no step, and a
      // step that died mid-drag (Esc, a document change) is not amended: the
      // next fill is a fresh step.
      const amend = press.stepped !== undefined && current.region === press.stepped;
      if (press.mode === "replace") {
        const region: ComposedRegion = { kind: "compose", contributions: [fill], outlines: traceOutlines(mask, press.transform) };
        if (amend) current.amendRegion(region);
        else current.commitRegion(region);
        press.stepped = region;
        return;
      }
      const contributions: Contribution[] = [...press.base, { ...fill, op: press.mode }];
      const region = await mergeSelection(contributions, composeSelection);
      if (press.fills !== id) return; // a newer fill superseded this one mid-merge
      if (amend) current.amendRegion(region);
      else current.commitRegion(region);
      press.stepped = region;
    } catch (error) {
      this.say(errorMessage(error));
    }
  }

  // ---- Background removal (SPM-7, ADR-0006) ----

  /**
   * Remove background: Rust runs the model on the target layer (the selected
   * image layer, or the base image) and the result is ONE undo step that
   * keeps the original pixels for the Restore brush. The first use downloads
   * the model, after asking. Notes show progress in the neutral tone; any
   * failure replaces them in the error tone.
   */
  async removeBackground(): Promise<void> {
    const current = this.session;
    if (!current || "reason" in backgroundTarget(current.doc, current.selection)) return;
    try {
      if (!(await this.ensureBackgroundModel())) return;
      this.say("Removing the background…", "note");
      await this.editAsync(
        current,
        { doing: "removing the background", done: "changed" },
        async (doc) => {
          const target = backgroundTarget(doc, current.selection);
          if ("reason" in target) throw new Error(target.reason);
          return { id: target.layer.id, image: await removeImageBackground(target.layer.image) };
        },
        ({ id, image }) => {
          current.apply("Remove background", (d) => refineLayerPixels(d, id, image));
          this.say("");
        },
      );
    } catch (err) {
      // the old helper would keep the neutral note tone set by "Removing the background…", so say errors again in the error tone.
      this.say(errorMessage(err));
    }
  }

  /**
   * True when the model is ready: already cached, or downloaded now after
   * the user agreed. Cancel in the dialog, or Cancel download, leaves it be.
   */
  private async ensureBackgroundModel(): Promise<boolean> {
    const status = await backgroundModelStatus();
    if (status.downloaded) return true;
    if (!(await this.dialogs.confirmModelDownload(status.sizeBytes))) return false;
    // One report drives both the message line and the disabled Save's tooltip
    // (SPEC §6, §2: a disabled control shows its reason). A tick is its own
    // command: it arrives outside run()'s brackets, so it renders at once and
    // the note and Save's title never lag the download.
    const reportProgress = (p: DownloadProgress): void => {
      this.command(() => {
        this.downloadNote = downloadProgressText(p);
        this.say(this.downloadNote, "note");
      });
    };
    reportProgress({ received: 0, total: status.sizeBytes });
    // Progress reports travel apart from the command's reply: one arriving
    // after it must not bring the button or the progress note back.
    let active = true;
    try {
      // Cancel download appears with Rust's first report, sent once the
      // download has begun (and its cancel flag is cleared), so a press is never lost.
      const outcome = await downloadBackgroundModel((p) => {
        if (!active) return;
        this.cancelDownloadShown = true;
        reportProgress(p);
      });
      if (outcome === "cancelled") {
        this.say("The model download was cancelled.", "note");
        return false;
      }
      return true;
    } finally {
      active = false;
      this.downloadNote = null;
      this.cancelDownloadShown = false;
      // The model's inference wait is a generic busy action: Save shows its
      // canvas reason again (or its normal title) until run()'s closing notify.
    }
  }

  // ---- Text (SPM-9) ----

  async addText(style: TextStyle): Promise<void> {
    const current = this.session;
    if (!current) return;
    await this.editAsync(
      current,
      "ignore",
      () => renderText(style),
      (render, doc) => {
        const id = nextLayerId(doc);
        current.apply("Add text", (d) => addTextLayer(d, style, render, centeredPlacement(d, render.image)));
        current.select(id);
      },
    );
  }

  /** Re-render text layers with a style change, as ONE undo step. */
  async restyleLayers(ids: readonly string[], patch: Partial<TextStyle>, burst: string | null = null): Promise<void> {
    const current = this.session;
    if (!current) return;
    await this.editAsync(
      current,
      { doing: "drawing the text", done: "changed" },
      async (doc) => {
        const styles = restyledTexts(doc, ids, patch);
        const renders = await Promise.all(styles.map((c) => renderText(c.style)));
        return styles.map((c, i) => ({ ...c, render: renders[i] }));
      },
      (changes) => current.apply("Restyle text", (d) => setTextStyles(d, changes), burst),
    );
  }

  /**
   * A text control changed (SPEC §6): restyle the selected text layers, if
   * any, and keep the change for the next new text either way. While a text
   * edit is open the change goes into the pending edit style ONLY (SPM-87,
   * owner decision 2026-11-30): the text being edited restyles live in the
   * overlay, the document and its history stay untouched, and the next-text
   * style is left alone — the commit carries the edit's style changes into it,
   * while Esc (and a blank commit) drops them with the edit. `burst` keys a run
   * of scroll steps that History keeps as ONE undo step (SPM-118).
   */
  restyle(patch: Partial<NextStyle>, burst: string | null = null): void {
    const edit = this.editStyle;
    if (edit) {
      this.command(() => {
        this.editStyle = { ...edit, ...patch };
      });
      return; // the render pass restyles the open overlay from it
    }
    this.nextStyle = nextStyleAfter(this.nextStyle, patch);
    const session = this.session;
    const ids = session ? session.selectedTexts.map((l) => l.id) : [];
    if (this.scrollQueue) {
      // A scroll-started restyle is still drawing (SPM-118): queue this step
      // against the layers it was aimed at, to apply in order when that run ends.
      if (session && ids.length > 0) enqueueRestyle(this.scrollQueue, { session, ids, patch, burst });
      return;
    }
    if (ids.length > 0) {
      if (burst !== null && !this.busy) this.scrollQueue = [];
      void this.run(() => this.restyleLayers(ids, patch, burst)).then((ok) => this.drainScrollQueue(ok));
    } else this.announce(); // was refresh(): the new style shows in the controls
  }

  /**
   * Replay the queued scroll steps one run at a time, then lift the scroll-restyle
   * mark (always, even if a replay throws). A run that failed (`startedOk` false for
   * the original, run()'s result for each replay) stops the drain and drops the rest:
   * run() clears the message line as each action starts, so going on would wipe the
   * error that run just wrote.
   */
  private async drainScrollQueue(startedOk: boolean): Promise<void> {
    const queue = this.scrollQueue;
    if (!queue) return;
    try {
      if (!startedOk) queue.length = 0;
      for (let entry = queue.shift(); entry; entry = queue.shift()) {
        // A step aimed at another session, or at layers an undo removed, is dropped.
        const doc = this.session?.doc;
        if (!doc || this.session !== entry.session || textLayersOf(doc, entry.ids).length === 0) continue;
        if (!(await this.run(() => this.restyleLayers(entry.ids, entry.patch, entry.burst)))) break;
      }
    } finally {
      this.scrollQueue = null;
      this.announce(); // the fields were not disabled while it ran: sync their values
    }
  }

  /** Load the installed fonts once (Rust scans them); the text tool waits for them. */
  async loadFonts(): Promise<void> {
    try {
      const families = await listFonts();
      const first = defaultFontFamily(families);
      if (first === null) this.fontsProblem = "No fonts were found on this computer.";
      else {
        this.fonts = families;
        this.nextStyle = { ...this.nextStyle, fontFamily: first };
      }
    } catch (err) {
      this.fontsProblem = `The installed fonts could not be listed: ${errorMessage(err)}`;
    }
    this.announce(); // was refresh(): the controls wait for the fonts
  }

  /**
   * Apply a sizing tool (SPEC §6) to the whole image: everything on the
   * canvas as one group, measured like a multi-layer selection. One undo
   * step. `label` is the action's name for the Actions panel (SPM-15), the
   * top row's own words: "Fit in 512", "Cover 100", "Free resize".
   */
  resizeWholeImage(label: string, tool: (doc: Doc, content: Rect) => Doc): void {
    const current = this.session;
    if (!current || !this.stage || this.busy) return;
    const content = this.stage.contentBounds();
    this.say("");
    try {
      current.apply(label, (doc) => tool(doc, content));
    } catch (err) {
      this.say(errorMessage(err));
    }
  }

  /** Sizing tool 3 (SPEC §6): free resize, the entered value is the chosen `freeSide`; the canvas stays. */
  freeResize(entered: number): void {
    const problem = resizeSideProblem(entered, this.freeSide);
    if (problem) {
      this.say(problem);
      return;
    }
    this.resizeWholeImage("Free resize", (doc, content) => resizeToSide(doc, content, entered, this.freeSide));
  }

  /** Why Delete cannot run right now: with a region drawn it erases, else it deletes layers. */
  deleteReasonOf(current: EditorSession): string | null {
    return current.region
      ? eraseBlocker(current.doc, current.selection, current.region)
      : deleteBlocker(current.doc, current.selection);
  }

  /** Delete the selected layers as one undoable step (SPEC §6); one layer always stays. */
  deleteSelected(): void {
    const current = this.session;
    if (!current || this.busy || deleteBlocker(current.doc, current.selection)) return;
    const chosen = [...current.selection];
    current.apply("Delete layers", (doc) => deleteLayers(doc, chosen));
  }

  /**
   * Delete (owner decision 2026-11-24): with a selection drawn it erases
   * the selection's pixels from the layer it belongs to, as ONE undo step
   * that keeps the layer's restore source (Restore brings them back); with
   * none drawn it deletes the selected layers.
   */
  deletePressed(): void {
    const current = this.session;
    if (!current) return;
    if (!current.region) return this.deleteSelected();
    const reason = this.deleteReasonOf(current);
    if (reason) {
      this.say(reason);
      return;
    }
    void this.run(() => this.eraseSelection());
  }

  /**
   * Erase the drawn selection's pixels in Rust (SPM-22, composed since
   * SPM-23): a floating selection merges into the one selected image layer's
   * own grid first (a wand fill used where it was drawn, a polygon
   * rasterised like a plain one's) and erases from its coverage, while a
   * plain Rectangle/Lasso erases its whole pixels. One undo step; the
   * layer's restore source is kept, so Restore brings the pixels back.
   */
  private async eraseSelection(): Promise<void> {
    const current = this.session;
    if (!current) return;
    const region = current.region;
    if (!region) return;
    await this.editAsync(
      current,
      { doing: "erasing", done: "erased" },
      async (doc) => {
        const source = doc.layers[layerIndex(doc, current.selection[0])];
        if (source.kind !== "raster") return null;
        return { id: source.id, hole: await this.eraseFor(source, region) };
      },
      ({ id, hole }) => {
        current.apply("Erase selection", (d) => refineLayerPixels(d, id, hole));
        current.clearRegion();
      },
    );
  }

  /**
   * The hole a selection leaves in one raster layer (SPM-22, composed since
   * SPM-23): a floating selection merges into the layer's own grid first and
   * each covered pixel keeps the uncovered share of its alpha; a plain
   * Rectangle/Lasso erases its whole pixels, exactly what Cut's hole leaves.
   */
  private async eraseFor(source: RasterLayer, region: Region): Promise<RgbaImage> {
    if (region.kind !== "compose") return eraseRegion(source.image, source.transform, region.points);
    return eraseMask(source.image, source.transform, await this.composeMaskFor(source, region, NOTHING_TO_ERASE));
  }

  moveSelected(step: number): void {
    const current = this.session;
    if (!current || current.selection.length !== 1) return;
    const id = current.selection[0];
    current.apply(step > 0 ? "Move layer up" : "Move layer down", (doc) => {
      const index = layerIndex(doc, id);
      const target = index + step;
      return target < 0 || target >= doc.layers.length ? doc : moveLayer(doc, id, target);
    });
  }

  /**
   * Commit the Emoji String box (SPEC §6 Layout): Enter or blur commits —
   * staged for a fresh image, written straight through for an origin
   * sticker — and the warn-only count warning shows in the message row
   * (never a block). A blur with no change is not a command and clears
   * nothing; a blocked box never writes. The typed value is the view's (the
   * box's own DOM); the stored result is state the next pass paints.
   */
  async commitEmoji(typed: string): Promise<void> {
    const current = this.emoji;
    if (!current || current.blocked || this.busy) return;
    if (typed === current.value) return; // nothing changed
    try {
      const stored = await current.commit(typed);
      this.command(() => {
        if (this.emoji !== current) return; // the session changed under the await
        this.emojiDraft = stored;
        const warning = current.warning;
        if (warning) this.say(warning, "note");
        else if (this.message.tone === "note") this.say(""); // the warning (or note) it replaced
      });
    } catch (err) {
      this.say(errorMessage(err));
    }
  }

  /**
   * The saved note's link (owner decision 2026-11-22) as data: the view shows
   * a link-styled button that follows it (`followSavedLink`), leaving this
   * session as it is. The Library generation is captured here, at save time.
   */
  private stickerLink(sticker: Sticker, packTitle: string): SavedLink {
    return { kind: "sticker", sticker, packTitle, generation: this.libraryGeneration };
  }

  /** The saved note's link for a thumbnail save (SPM-12), mirroring stickerLink. */
  private thumbnailLink(packId: number, packTitle: string): SavedLink {
    return { kind: "thumbnail", packId, packTitle, generation: this.libraryGeneration };
  }

  /**
   * A saved note's link was clicked: show the saved sticker (or the pack's
   * thumbnail slot) in the Pack Manager. A sticker or pack gone since (deleted,
   * moved, another Library) is reported here instead. Not through run(): that
   * clears the message line, and the note (with its link) should stay.
   */
  async followSavedLink(link: SavedLink): Promise<void> {
    if (this.busy) return;
    // Its ids belong to the Library it was saved into: never look them up in another.
    if (link.kind === "sticker") {
      const { sticker, packTitle } = link;
      if (link.generation !== this.libraryGeneration) {
        this.say(stickerGoneText(sticker.position, packTitle, true));
        return;
      }
      let present = false;
      try {
        present = (await loadPackView(sticker.packId)).stickers.some((s) => s.id === sticker.id);
      } catch {
        // the pack is gone too
      }
      if (!present) this.say(stickerGoneText(sticker.position, packTitle));
      else this.nav?.showSticker(sticker.packId, sticker.id);
    } else {
      const { packId, packTitle } = link;
      if (link.generation !== this.libraryGeneration) {
        this.say(thumbnailGoneText(packTitle, true));
        return;
      }
      try {
        await loadPackView(packId);
        this.nav?.showThumbnail(packId);
      } catch {
        // the pack is gone
        this.say(thumbnailGoneText(packTitle));
      }
    }
  }

  // ---- Drag and drop (SPM-27) ----

  /** The drop as the view's webview listener planned it (`dropPlan`, drop.ts). */
  async handleDrop(plan: DropPlan): Promise<void> {
    const note = (outcome: DropOutcome, name: string, more: boolean) => {
      const text = dropNote(outcome, name, more);
      if (text) this.say(text, "note");
    };
    switch (plan.kind) {
      case "ignore":
        return;
      case "busy":
        return this.say(DROP_BUSY_NOTE, "note");
      case "unsupported":
        return this.say(cantOpenMessage(plan.name, plan.more));
      case "open": {
        const { path, name, more } = plan;
        await this.run(async () => note((await this.openImage(path)) ? "opened" : "declined", name, more));
        return;
      }
      case "ask": {
        const { path, name, more, thumbnail } = plan;
        await this.run(async () => {
          const lines = dropDialogBody(name, thumbnail, this.thumbnailOrigin?.packTitle ?? "");
          // The body is React's: one muted-or-plain paragraph per line.
          const body = createElement(
            Fragment,
            null,
            ...lines.map((line) => createElement("p", line.muted ? { className: "muted" } : null, line.text)),
          );
          const choice = await openDialog<DropChoice>(DROP_DIALOG_TITLE, body, dropDialogButtons(thumbnail), "cancel", { defaultChoice: "cancel" }).result;
          if (choice === "layer") {
            note((await this.addImageAsLayer(path)) ? "added" : "declined", name, more);
          } else if (choice === "open") {
            // The same questions as the Pack Manager's hook; Keep editing leaves everything as it was.
            const opened = await this.closeThenOpen(() => this.openImage(path));
            note(opened ? (thumbnail ? "openedAsSticker" : "opened") : "declined", name, more);
          } else note("declined", name, more);
        });
        return;
      }
    }
  }

  // ---- The Pack Manager's hooks (SPM-3, SPM-12) ----

  /** An open session asks its questions first, then the Editor shows, then the file opens. */
  async openFile(path: string, showEditor: () => void, origin?: StickerOrigin): Promise<void> {
    await this.run(async () => {
      await this.closeThenOpen(() => this.openImage(path, origin ?? null), showEditor);
    });
  }

  /** The thumbnail slot's hook (SPM-12): the same questions, then Thumbnail mode. */
  async openThumbnailFile(path: string, showEditor: () => void, from: ThumbnailOrigin): Promise<void> {
    await this.run(async () => {
      await this.closeThenOpen(() => this.openThumbnail(path, from), showEditor);
    });
  }

  /**
   * The Library changed: a session opened with Edit no longer replaces its
   * sticker, whose id belongs to the old Library; its save dialog says so and
   * it can still save as a new sticker. Works with no view built: the state
   * changes and the notify has no subscriber.
   */
  forgetOrigin(): void {
    this.command(() => {
      const origin = this.origin;
      if (origin) this.origin = { ...origin, otherLibrary: true };
      // A thumbnail session's pack id is just as old: its save says so too.
      const thumbnailOrigin = this.thumbnailOrigin;
      if (thumbnailOrigin) this.thumbnailOrigin = { ...thumbnailOrigin, otherLibrary: true };
      // The Emoji tab's sticker id is old too: never look it up in the new Library (SPM-15).
      this.emoji?.forgetOrigin();
      this.libraryGeneration++; // a saved note's link now points into the old Library
    });
  }
}
