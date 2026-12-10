// The Editor's state bridge (SPM-47, plan.md contract #4): the module-level
// singleton that holds the state the el()-built view used to keep in
// buildEditor()'s closure, and notifies its subscribers once per command. No
// React, no DOM: every Editor component reads `version` through
// useControllerVersion / useControllerZoom (src/views/editor/store.ts) and
// reads these fields when they render; the commands themselves live in
// ./commands. Handlers a view registers (keydown, drag-drop, stage callbacks)
// are event paths and may call commands; nothing here is effect-driven.
//
// The store is the accepted mutable-snapshot shape: a command writes its
// fields, bumps `version` and notifies once, at its end.
// useSyncExternalStore(subscribe, () => controller.version) reads it, wrapped
// by useControllerVersion / useControllerZoom in src/views/editor/store.ts.
import { loadPackView, setEmojiString } from "../../pack-manager/api";
import type { StickerOrigin } from "../../shared/sticker-origin";
import type { ThumbnailOrigin } from "../../shared/thumbnail-origin";
import { errorMessage } from "../../ui";
import { applyEffect } from "../api";
import { BRUSH_SIZE } from "../model/brush";
import { STICKER, type ConstraintSet } from "../model/constraints";
import { layerIndex, layerInput, type ResizeSide, type TextStyle } from "../model/document";
import { nextEffectBasis, outlineTextPatch, type EffectBasis, type EffectResult } from "../model/effects";
import { SessionEmoji, type EmojiStore } from "../model/emoji";
import type { EditorSession } from "../model/session";
import type { QueuedRestyle } from "./restyle-queue";
import { DEFAULT_FONT_SIZE, DEFAULT_TEXT_COLOR, type NextStyle } from "../model/text";
import type { CanvasTool } from "../model/tools";
import { TOLERANCE } from "../model/wand";
import { WARP_DEFAULTS } from "../model/warp";
import type { SaveFormat } from "../save";
import { EffectPreview } from "../view/effect-preview";
import type { ViewTransform } from "../view/geometry";
import type { EditorStage } from "../view/stage";
import type { TextEditOverlay } from "../view/text-edit";
import {
  EditorCommands,
  type EditorDialogs,
  type EditorMessage,
  type EditorNav,
  type EffectControlsPort,
  type RightTab,
  type ToolsPanelTab,
  type WandPress,
  type WarpInProgress,
} from "./commands";

// The shared vocabulary lives with the commands and is re-exported here, so
// the view talks to one module.
export { surfacedTab, TOOL_PANEL } from "./commands";
export type {
  EditorDialogs,
  EditorMessage,
  EditorNav,
  EffectControlsPort,
  RightTab,
  SavedLink,
  ToolsPanelTab,
} from "./commands";

/**
 * One Editor session at a time (SPEC §6), as a subscribable store: the
 * commands write these fields, the view's single render pass reads them, and
 * `version` bumps once per notify so React can read it as a snapshot from S08
 * on. Nothing here touches the DOM: the view renders, the controller decides.
 */
export class EditorController extends EditorCommands {
  // The active constraint set (SPEC §6-7): Sticker mode for a sticker
  // session, Thumbnail mode (SPM-12) for a pack's thumbnail session. It is
  // session state: never changed mid-session, only on open and close.
  constraints: ConstraintSet = STICKER;
  session: EditorSession | null = null;
  stage: EditorStage | null = null;
  // The typing overlay of the mounted Editor (S08): CanvasPanel creates it per
  // mount and registers it here, the way attachStage registers the stage, so
  // the React panels and the keyboard ladder reach it without owning it.
  // Null while the Editor is not mounted.
  textOverlay: TextEditOverlay | null = null;
  // The Text tab's style controls and their eyedroppers while TextControls is
  // mounted (SPM-87): a blur into one parks an open edit instead of ending it.
  // Registered like textOverlay; empty while the controls are not mounted.
  styleCluster: readonly HTMLElement[] = [];
  // The stage's last zoom/pan, saved by CanvasPanel's cleanup on a pure
  // unmount and restored into the rebuilt stage (S08). Reset to null by every
  // session start and end, so a new session fits as ever.
  viewTransform: ViewTransform | null = null;
  // The stage's brush radius source (S08), so CanvasPanel never reads into the
  // EffectControls island: written where the radius changes.
  warpRadius: number = WARP_DEFAULTS.radius;
  // The stage view's zoom (scale), on its own channel (subscribeView): it
  // changes on every pan/zoom frame and must not re-render the Editor.
  zoom = 1;
  busy = false;
  // A restyle that a scroll step started is drawing (SPM-118, owner 2026-12-10):
  // busy as far as the document goes, but the Size and Outline fields stay
  // enabled (the pointer must not flash to not-allowed) and later steps queue
  // here (see restyle-queue.ts) instead of being dropped; null when none runs.
  scrollQueue: QueuedRestyle[] | null = null;
  // A save is running (SPM-115): its own mark, so a Ctrl+S under a dialog's
  // question — which runs while the question's asker holds `busy` — still
  // starts only one save.
  saving = false;
  // The crop box overlay is on by default (owner, 2026-11-20).
  showBox = true;
  // What the left button does on the canvas: move layers, or draw the cut selection.
  tool: CanvasTool = "move";
  // The text layer the open overlay edits (null: new text), to keep it placed as the view moves.
  // beginTextEdit writes it and commitTextEdit/cancelTextEdit clear it (SPM-87).
  overlayLayerId: string | null = null;
  // The style the open text edit will commit, null when no edit is open
  // (SPM-87): a Text-tab control used mid-edit writes here, never to the
  // document, its history or nextStyle, so Enter lands the text and every
  // style change made during the edit as ONE undo step, carrying that style
  // into the next-text style, while Esc drops them all.
  editStyle: TextStyle | null = null;
  // The installed font families, loaded once (null while loading), and why
  // there are none. Never changed after loading.
  fonts: readonly string[] | null = null;
  fontsProblem: string | null = null;
  // The style the next new text gets: the text controls edit it while no
  // text layer is selected. A new text starts with no outline (SPM-18).
  nextStyle: NextStyle = { fontFamily: "", fontSize: DEFAULT_FONT_SIZE, color: DEFAULT_TEXT_COLOR, outline: null };
  // The save dialog starts on the last save's format (SPM-10); its pack comes from packMemory.
  lastFormat: SaveFormat = "png";
  // Which side of the whole image the free-resize field sets (CMT-152):
  // interface state like lastFormat, kept across sessions.
  freeSide: ResizeSide = "longest";
  // The sticker this session edits when the Pack Manager's Edit opened it, else null (SPM-10).
  origin: StickerOrigin | null = null;
  // The pack whose thumbnail a Thumbnail mode session saves into (SPM-12), else null.
  thumbnailOrigin: ThumbnailOrigin | null = null;
  // Counts Library changes, so a saved note's link knows its sticker is from an old one.
  libraryGeneration = 0;
  // The session's Emoji String (SPEC §6 Layout, Emoji tab; SPM-15): staged for
  // a fresh image, written through when the session edits an origin sticker.
  // The tab's box (slice D3) reads and commits through it.
  emoji: SessionEmoji | null = null;
  // The Rust side of that box: the pack view's sticker and the Pack Manager's
  // own emoji command (set_emoji_string — reuse, not a second command).
  readonly emojiStore: EmojiStore = {
    read: async (packId, stickerId) => {
      const view = await loadPackView(packId);
      const sticker = view.stickers.find((s) => s.id === stickerId);
      if (!sticker) throw new Error(`sticker ${stickerId} is not in its pack`);
      return sticker.emojiString;
    },
    write: async (stickerId, emojiString) => (await setEmojiString(stickerId, emojiString)).emojiString,
  };
  // The warp press in progress, if any.
  warp: WarpInProgress | null = null;
  // What the Outline/Glow tool was chosen on: the document and its target.
  // A change of either discards the preview AND returns to Move (owner
  // decisions 2026-11-22, CMT-243 and after).
  basis: EffectBasis | null = null;
  brushSize: number = BRUSH_SIZE.initial;
  // The wand tool's tolerance (SPM-22): how far each colour channel may
  // drift from the clicked sample, as a percent of full range.
  tolerance: number = TOLERANCE.initial;
  // The selection's 1-px feather, on by default (owner decision 2026-11-24):
  // a checkbox beside the tolerance. It governs every contribution a
  // selection is built from — a wand fill, and since SPM-23 a Rectangle or
  // Lasso polygon composed onto one — from the next one on.
  feathered = true;
  // The message-line text of a model download in progress, null when none
  // runs: Save's disabled tooltip and a mid-download Ctrl+S say it (SPEC §6,
  // §2: a disabled control shows its reason).
  downloadNote: string | null = null;
  // The Emoji leaf's last applied hidden state; null until the first session.
  emojiLeafHidden: boolean | null = null;
  /** The wand press in progress, if any: what it selects from, and its drag. */
  wand: WandPress | null = null;

  // ---- View state the commands write and the render pass applies ----

  /**
   * The message row's state (SPEC §6): `say()` writes it, the render pass
   * draws it. `run()` clears the line (and its tone) with `say("")` before an
   * action, so the error `run()`'s catch writes always shows in the error tone.
   */
  message: EditorMessage = { text: "", tone: "error", links: [] };
  /**
   * The active left tool tab: a tab click, a non-Move `setTool` (the Move hotkey's
   * exception included) or text editing writes it — `surfaceLeftTab`'s doc lists the
   * writers.
   */
  leftTab: ToolsPanelTab = "select";
  /** The active right panel tab. */
  rightTab: RightTab = "layers";
  /** A committed Emoji String waiting for the box to show it, else null. */
  emojiDraft: string | null = null;
  /** A wand drag's tolerance waiting for the field to show it, else null. */
  toleranceValue: number | null = null;
  /** Whether Cancel download shows: a background model download is running. */
  cancelDownloadShown = false;

  // ---- The store ----

  /**
   * Bumps once per notify. `useSyncExternalStore`'s snapshot from S08 on: the
   * accepted mutable-snapshot pattern (plan.md contract #4).
   */
  version = 0;
  private readonly listeners = new Set<() => void>();
  /** The nesting depth of commands: only the outermost notifies (contract #4). */
  private depth = 0;
  /** What the Editor asks of the app shell: the saved note's links (SPM-10, SPM-12). */
  nav: EditorNav | null = null;
  /** The view's shared dialogs, null until its module init registers them (attachDialogs). */
  private dialogsPort: EditorDialogs | null = null;
  /** The session forwarder's unsubscribe, re-taken on every attachStage (step 2). */
  private forwarderUnsub: (() => void) | null = null;
  private readonly viewListeners = new Set<() => void>();
  private readonly endListeners = new Set<() => void>();

  /**
   * The live outline/glow preview, drawn by Rust with Apply's own code
   * (ADR-0008). On a text layer the Outline branch (SPM-18) previews the
   * RESTYLED TEXT — the very render Apply commits — so the preview is the
   * result there too: the layer keeps its glyphs and gains a ring, shown
   * through the same override the pixel effects draw into. No closure may
   * capture a stage instance: `show` reads the current stage, so a preview
   * survives a stage rebuild.
   */
  readonly preview = new EffectPreview<EffectResult>(
    async (req) => {
      const layer = req.doc.layers[layerIndex(req.doc, req.layerId)];
      const patch = outlineTextPatch(req.effect, layer);
      if (patch) {
        // The transform the model's setTextStyle will land (anchoredTransform):
        // the box grows around the text, so the preview shows it at its
        // final place, not where the old box's corner was.
        const drawn = await this.outlinedTextRender(patch.layer, patch.outline);
        return { image: drawn.render.image, transform: drawn.transform };
      }
      return applyEffect(layerInput(layer), req.effect);
    },
    (req, result) => this.stage?.setOverride(req && result ? { id: req.layerId, ...result } : null),
    (err) => this.say(errorMessage(err)),
  );

  /**
   * The view's EffectControls island, through the port it registers right
   * after constructing it (`attachEffectControls`). Every command that reads
   * the settings needs a session, and a session needs the view that builds
   * the stage, so the port is always attached by then.
   */
  declare effects: EffectControlsPort;

  /** Listen for changes; returns the unsubscribe function (useSyncExternalStore's shape). */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Reach the app shell's navigation (the saved note's links). Registration only: no notify. */
  setNav(nav: EditorNav): void {
    this.nav = nav;
  }

  /**
   * Run `body` as one command (plan.md contract #4): a command called from
   * inside another only marks the controller dirty, and the outermost one
   * notifies once, at its exit. The bracket covers synchronous code only —
   * never hold it across an `await`, so every async continuation (a progress
   * tick, editAsync's commit, a `.then`, a tab click mid-run) is its own
   * outermost command and notifies at once.
   */
  protected command<T>(body: () => T): T {
    this.depth++;
    try {
      return body();
    } finally {
      // The pre-notify step runs inside the bracket, before the decrement, on
      // every path: the effect-basis discard is a normalisation, so it happens
      // in the command and never in a render or an effect.
      this.preNotify();
      this.depth--;
      if (this.depth === 0) this.flush();
    }
  }

  /**
   * The one notify a command ends with once its fields are written.
   */
  protected announce(): void {
    this.command(() => {});
  }

  private flush(): void {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  /**
   * Today's effect-basis check, before every notify and inside the bracket
   * (editor.ts:2360–2366 at 11bacb6): if the document or the target changed
   * under an active Outline/Glow tool, the tool drops to Move; else the next
   * basis is stored. It reads the session that just notified, so it can never
   * read a stale one.
   */
  private preNotify(): void {
    const current = this.session;
    // The Emoji leaf's rule (S10, from refresh() at 11bacb6): the leaf hides in
    // Thumbnail mode and is recomputed on EVERY notify from the session's
    // mode, never set once, so a Thumbnail session handing off to a Sticker
    // session brings it back. The panel goes back to Layers whenever the
    // visible tab set changes. Guarded on a session: at 11bacb6 the rule ran only
    // after refresh()'s no-session return, and endSession resets `constraints`
    // to STICKER, so an unguarded recompute would flip the leaf on Close and
    // send a reopened Thumbnail session from Actions to Layers.
    if (current) {
      const emojiHidden = this.constraints.mode === "thumbnail";
      if (emojiHidden !== this.emojiLeafHidden) {
        this.emojiLeafHidden = emojiHidden;
        this.rightTab = "layers";
      }
    }
    const basis = this.basis;
    if (!current || !basis) return;
    const next = nextEffectBasis(basis, current.doc, current.selection);
    if (next === "discard") this.setTool("move"); // drops `basis` itself: Move keeps none
    else this.basis = next;
  }

  /**
   * The stage the view just built for the session (CanvasPanel's stage effect,
   * on a session start or a remount): the
   * stage's lifecycle registration with the controller, not a command — but
   * it bumps the version and notifies through the depth counter, so whatever
   * renders from the stage (crop box, size blockers) catches up. Called right
   * after `new EditorStage(...)`, so the stage's own session listener is
   * already in the set and the forwarder lands after it: on every session
   * change the canvas redraws first and the render pass measures current
   * content.
   */
  attachStage(stage: EditorStage): void {
    this.stage = stage;
    // unsubscribe + subscribe moves the forwarder last in the session's Set.
    this.forwarderUnsub?.();
    const session = this.session;
    this.forwarderUnsub = session ? session.subscribe(() => this.sessionChanged()) : null;
    this.announce();
  }

  /**
   * The stage's inverse (S08's teardown): no forwarder, no stage. Like
   * attachStage, the stage's registration rather than a command (contract #4's
   * lifecycle exception); it notifies through the depth counter, so inside
   * endSession it adds none.
   */
  detachStage(): void {
    this.forwarderUnsub?.();
    this.forwarderUnsub = null;
    this.stage = null;
    this.announce();
  }

  /** Register the mounted Editor's typing overlay (S08). Registration only: no notify. */
  attachTextOverlay(overlay: TextEditOverlay): void {
    this.textOverlay = overlay;
  }

  /** Register the mounted Text controls' style cluster (SPM-87). Registration only: no notify. */
  attachStyleCluster(cluster: readonly HTMLElement[]): void {
    this.styleCluster = cluster;
  }

  /** Its inverse; a no-op when `cluster` is no longer the registered one. Registration only: no notify. */
  detachStyleCluster(cluster: readonly HTMLElement[]): void {
    if (this.styleCluster === cluster) this.styleCluster = [];
  }

  /** Save the stage's view on unmount so a remount restores it (S08). Registration only: no notify, no version bump. */
  saveViewTransform(view: ViewTransform): void {
    this.viewTransform = view;
  }

  /** Its inverse; a no-op when `overlay` is no longer the registered one. Registration only: no notify. */
  detachTextOverlay(overlay: TextEditOverlay): void {
    if (this.textOverlay === overlay) this.textOverlay = null;
  }

  /**
   * The stage view's zoom changed: the zoom label's own channel. Not a
   * command and never bumps `version` (contract #4): the stage reports every
   * pan and zoom frame, and none may re-render the Editor.
   */
  setZoom(scale: number): void {
    this.zoom = scale;
    for (const listener of this.viewListeners) listener();
  }

  /** Listen for zoom changes; returns the unsubscribe function. */
  subscribeView(listener: () => void): () => void {
    this.viewListeners.add(listener);
    return () => this.viewListeners.delete(listener);
  }

  /** Register the view's EffectControls island (step 6). Registration only: no notify. */
  attachEffectControls(effects: EffectControlsPort): void {
    this.effects = effects;
  }

  /**
   * Register the view's six shared dialogs (the app layer's dialogs port).
   * src/views/editor.ts does this at its own module init, and it is statically
   * imported by src/shell.tsx, so the port is in place at app boot — before
   * any entry point can start a command that asks a question. Registration
   * only: no notify.
   */
  attachDialogs(dialogs: EditorDialogs): void {
    this.dialogsPort = dialogs;
  }

  /**
   * The dialogs port, which must be registered before a command can ask:
   * reading it unregistered throws by name rather than letting the command
   * skip the question or fail on a bare undefined call.
   */
  get dialogs(): EditorDialogs {
    const port = this.dialogsPort;
    if (!port) {
      throw new Error("Editor dialogs port not registered — src/views/editor.ts must register it at module init");
    }
    return port;
  }

  /** The view's session-end handler: CanvasPanel closes the text overlay it owns. */
  subscribeSessionEnd(listener: () => void): () => void {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  }

  protected emitSessionEnd(): void {
    for (const listener of this.endListeners) listener();
  }

  /**
   * A session change arrives through the forwarder: inside a command it only
   * marks the controller dirty (the enclosing command notifies at its exit);
   * one outside any command (a stage-driven edit) is its own notify, with the
   * pre-notify step inside that bracket.
   */
  private sessionChanged(): void {
    if (this.depth === 0) this.announce();
  }
}

/** The Editor's one controller: module state that outlives every view build. */
export const editorController = new EditorController();
