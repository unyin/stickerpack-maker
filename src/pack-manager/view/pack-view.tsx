// The pack view (SPEC §5): header (Title, Short Name, Draft/Live), toolbar
// (Reorder toggle, Refresh, Add images), banners, the sticker grid with the
// thumbnail slot at its end, and the selection panel. Rules live in
// ../model; this file wires them to the DOM and the commands.
//
// `PackViewStore` holds the view's state and its commands outside React, in the
// EditorSession pattern (subscribe()/getSnapshot(), the snapshot a version
// counter), and `PackViewScreen` renders it through useSyncExternalStore.
// Commands are event-driven, never effect-driven, and publish once each — the
// depth bracket batches nested synchronous commands and is never held across
// an `await` (plan.md binding contract #4). The controller owns the store, so
// it outlives the root: the previews' blob URLs and the grid's scroll position
// survive a tab switch, as today's cached DOM did.
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { getCurrentWebview, type DragDropEvent } from "@tauri-apps/api/webview";
import { openNativePicker } from "../../dialog-seam";
import { Tip } from "../../components/Tip";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { Icon } from "../../react/Icon";
import { editorCanImport, IMPORT_EXTENSIONS } from "../../shared/import-extensions";
import { stickerOrigin, type StickerOrigin } from "../../shared/sticker-origin";
import type { ThumbnailOrigin } from "../../shared/thumbnail-origin";
import { dialogOpen, openDialog } from "../../react/app-dialog";
import { errorMessage } from "../../ui";
import { takeChangedStickers, takeChangedThumbnails } from "../model/changed-files";
import { emojiCountWarning, emojiWarning } from "../model/emoji";
import { importOrder } from "../model/import-order";
import {
  countWarningText,
  fileNameOf,
  importSummary,
  REVEAL_BUSY,
  REVEAL_GONE,
  SHORT_NAME_LOCKED,
  statusLabel,
  statusVariant,
  stickerCountText,
  thumbnailFormat,
  warningText,
} from "../model/messages";
import { escapeAction, selectionActive, toggleMode, type Mode } from "../model/modes";
import { rustTrim, shortNameProblem, titleProblem } from "../model/names";
import { packFactsOfView, readyToGoLive } from "../model/pack-issues";
import {
  clickSticker,
  clickThumbnail,
  modifiersOf,
  NO_SELECTION,
  panelFor,
  pruneSelection,
  type ClickModifiers,
  type SelectionState,
} from "../model/selection";
import { UPLOAD_LIST_TITLE, UPLOAD_READY_TITLE, uploadListBlocker } from "../model/upload-list";
import {
  checkStickerFile,
  deleteStickers,
  deleteThumbnail,
  importStickers,
  loadPackView,
  openPack,
  pickStickerFiles,
  reorderSticker,
  replaceSticker,
  revealPack,
  revealSticker,
  revealThumbnail,
  setEmojiString,
  setPackShortName,
  setPackStatus,
  setPackTitle,
  stickerFilePath,
  type FileError,
  type PackView,
  type StickerView,
} from "../api";
import {
  confirmGoLive,
  confirmRevertToDraft,
  confirmStickerDelete,
  confirmThumbnailDelete,
  editChoiceDialog,
  invalidFileDialog,
  ReservedLabel,
  sendDialog,
  stickerChoiceDialog,
  thumbnailSourceDialog,
} from "./dialogs";
import { AggregatePanel, DetailPanel, EmptyPanel, ThumbnailPanel, type PanelActions } from "./panels";
import { PreviewImage, Previews } from "./previews";
import { cancelReorderDrag, startReorderDrag, type ReorderDragHost } from "./reorder-drag";
import { openUploadList } from "./upload-list";

export interface PackViewHost {
  /**
   * The pack's Title and whether an action is running, reported whenever the
   * store publishes (the first report included): the top bar names the pack and
   * disables its back button while busy (SPM-26).
   */
  report(title: string, busy: boolean): void;
  /** Show the Editor with this image open; `origin` when it is this pack's sticker (Edit). */
  openInEditor(path: string, origin?: StickerOrigin): void;
  /** Show the Editor's Thumbnail mode with this image open (the pack's thumbnail session). */
  openThumbnailInEditor(path: string, origin: ThumbnailOrigin): void;
}

/**
 * One open pack's state and commands. Everything `render()` wrote lives in a
 * field here and is rendered from it, and every command is a method on this
 * class, so the whole view runs without a component being mounted.
 */
export class PackViewStore {
  /** The pack as last read; commands replace it whole. */
  view: PackView;
  /** Normal (selection shortcuts) or Reorder (drag moves one sticker at a time). */
  mode: Mode = "normal";
  selection: SelectionState = NO_SELECTION;
  /** One Library action runs at a time (`run()`'s gate). */
  busy = false;
  /** The info notice and the rejected files its Show… link opens: ONE state, so the list can never outlive its notice. */
  notice = "";
  rejected: FileError[] = [];
  /** The message line: a validation reason, an action's error, or REVEAL_BUSY. */
  message = "";
  /** Files are over the window: the drop zone highlights. */
  dropOver = false;
  /**
   * A reveal waiting for its commit to paint: the screen's layout effect
   * consumes it once, so the scroll lands before the frame does and a remount
   * (which finds none) never scrolls again.
   */
  pendingReveal: { id: number | null } | null = null;
  /** The grid's and the panel's scroll positions, kept across the root's unmount. */
  readonly scroll = { grid: 0, panel: 0 };
  /** The blob-URL cache, owned here so the URLs live as long as the open pack. */
  readonly previews = new Previews();

  /** The snapshot `useSyncExternalStore` compares; every field above is read off this object. */
  private version = 0;
  private readonly listeners = new Set<() => void>();
  /** Nested commands: only the outermost one publishes. */
  private depth = 0;

  readonly actions: PanelActions = {
    // Edit first asks Edit / Replace / Cancel (owner decision 2026-11-21).
    edit: (s) => this.startEdit(s),
    replace: (s) => void this.run(() => this.replace(s)),
    send: (stickers) => void this.run(() => this.send(stickers)),
    reveal: (s) => void this.run(() => revealSticker(s.id)),
    remove: (stickers) => void this.run(() => this.remove(stickers)),
    saveEmoji: (s, emojiString) => this.saveEmoji(s, emojiString),
    revealThumbnail: () => void this.run(() => revealThumbnail(this.packId)),
    editThumbnail: () => void this.run(() => this.editThumbnail()),
    removeThumbnail: () => void this.run(() => this.removeThumbnail()),
  };

  constructor(
    readonly packId: number,
    view: PackView,
    private readonly host: PackViewHost,
  ) {
    this.view = view;
    this.report();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): number => this.version;

  /**
   * Publish this command's changes: bump the version, then notify once
   * (plan.md binding contract #4). The snapshot is the counter, never this
   * object, so every publish re-renders; inside an enclosing command the
   * publish is left to that command's end. The host hears the pack's Title and
   * busy state here, where `render()` reported them — a notify that does more
   * than re-render, which is why this one is `publish()` and the controllers'
   * plain notify is `commit()`.
   */
  private publish(): void {
    if (this.depth > 0) return;
    this.version++;
    for (const listener of this.listeners) listener();
    this.report();
  }

  /**
   * Run one command: whatever it and the synchronous commands it calls change
   * publishes once, when it returns. The bracket covers synchronous code only.
   */
  private command(body: () => void): void {
    this.depth++;
    try {
      body();
    } finally {
      this.depth--;
      if (this.depth === 0) this.publish();
    }
  }

  /** The top bar's view of the pack (SPM-26). */
  private report(): void {
    this.host.report(this.view.pack.title, this.busy);
  }

  /**
   * Run one Library action at a time, routing errors into the message line.
   * `run()` publishes exactly twice — here and in its `finally`; a
   * continuation after an `await` publishes as its own command.
   */
  async run(action: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.message = ""; // the previous error goes as the action starts, as every action's start clears it
    this.publish();
    try {
      await action();
    } catch (err) {
      this.message = errorMessage(err);
    } finally {
      this.busy = false;
      this.publish();
    }
  }

  private setView(next: PackView): void {
    this.view = next;
    this.selection = pruneSelection(this.selection, this.order());
  }

  private order(): number[] {
    return this.view.stickers.map((s) => s.id);
  }

  private selected(): StickerView[] {
    return this.view.stickers.filter((s) => this.selection.ids.includes(s.id));
  }

  /** The info notice and the rejected files it owns: clearing the text drops them together. */
  private setNotice(text: string, rejected: FileError[] = []): void {
    this.notice = text;
    this.rejected = text ? rejected : [];
  }

  // ---- Header ----

  /** A keystroke in Title: the field's own validity and the reason in the message line. */
  typeTitle(input: HTMLTextAreaElement): void {
    // No `maxlength`: it counts UTF-16 units; the limit counts characters like the core.
    this.command(() => this.checkField(input, titleProblem(input.value)));
  }

  /** A keystroke in Short Name, as Title does it. */
  typeShortName(input: HTMLInputElement): void {
    this.command(() => this.checkField(input, shortNameProblem(input.value, { allowEmpty: false })));
  }

  private checkField(input: HTMLInputElement | HTMLTextAreaElement, problem: string | null): void {
    input.setAttribute("aria-invalid", String(problem !== null));
    this.message = problem ?? "";
  }

  /**
   * The Title field's change event: store the text, or show why not. The
   * stored Title is written back to the element captured at event time,
   * focused or not, so a rejected edit reverts in place — and a commit whose
   * answer arrives after the view unmounted writes a detached element instead
   * of throwing.
   */
  async commitTitle(input: HTMLTextAreaElement): Promise<void> {
    await this.run(async () => {
      try {
        const why = titleProblem(input.value);
        if (why) throw new Error(why); // blocked, reason shown in the message line
        this.view = { ...this.view, pack: await setPackTitle(this.packId, input.value) };
      } finally {
        input.value = this.view.pack.title;
        input.setAttribute("aria-invalid", "false");
      }
    });
  }

  /** The Short Name field's change event: renames the folder, so the cached previews go. */
  async commitShortName(input: HTMLInputElement): Promise<void> {
    await this.run(async () => {
      try {
        const why = shortNameProblem(input.value, { allowEmpty: false });
        if (why) throw new Error(why);
        this.view = { ...this.view, pack: await setPackShortName(this.packId, rustTrim(input.value)) };
        this.previews.clear(); // the folder moved
        if (this.view.pack.folderRenameFrom) {
          this.setNotice("The Short Name changed, but the folder could not be renamed yet (it may be open in Explorer). Close it and press Refresh.");
        }
      } finally {
        input.value = this.view.pack.shortName;
        input.setAttribute("aria-invalid", "false");
      }
    });
  }

  /** The Draft/Live button: confirm, then store (a Live pack locks the Short Name). */
  toggleStatus(): void {
    void this.run(async () => {
      const toLive = this.view.pack.status === "draft";
      const ok = toLive ? await confirmGoLive() : await confirmRevertToDraft();
      if (!ok) return;
      this.view = { ...this.view, pack: await setPackStatus(this.packId, toLive ? "live" : "draft") };
    });
  }

  /** The Upload list over this pack; someone done reordering may click it at once, so it ends Reorder first (owner, 2026-11-25). */
  openUpload(): void {
    if (this.mode === "reorder") this.setMode("normal");
    void openUploadList(this.view, this.previews, { saveEmoji: (sticker, emojiString) => this.persistEmoji(sticker, emojiString) });
  }

  /** Open the pack's folder in Explorer. */
  revealFolder(): void {
    void this.run(() => revealPack(this.packId));
  }

  // ---- Toolbar ----

  private setMode(next: Mode): void {
    this.command(() => {
      this.mode = next;
      // Selection belongs to Normal mode; Reorder starts from a clean slate.
      if (next === "reorder") this.selection = NO_SELECTION;
    });
  }

  toggleReorder(): void {
    this.setMode(toggleMode(this.mode));
  }

  /** Re-read the folder for files changed outside the app: an open check, so the previews go. */
  refresh(): void {
    void this.run(async () => {
      this.previews.clear();
      this.setView(await openPack(this.packId));
      const missing = this.view.stickers.filter((s) => s.missing).length;
      this.setNotice(missing ? `Checked the pack folder: ${missing} Missing.` : "Checked the pack folder: every file is in place.");
    });
  }

  /** Add sticker files at the end of the pack, through the file picker. */
  addImages(): void {
    void this.run(async () => {
      const paths = await pickStickerFiles(true, "Add stickers to this pack");
      if (paths.length) await this.importPaths(paths);
    });
  }

  // ---- Bulk import (SPEC §5) ----

  /** Import in natural filename order, whatever order the files came in (owner decision 2026-11-21). */
  private async importPaths(paths: string[]): Promise<void> {
    const result = await importStickers(this.packId, importOrder(paths));
    this.setView(result.view);
    this.setNotice(importSummary(result.addedIds.length, result.rejected.length), result.rejected);
  }

  /**
   * A webview file-drop event: highlight the drop zone while files are over it,
   * import what was dropped. The listener's guards (view gone, dialog open)
   * have already run.
   */
  dragDrop(payload: DragDropEvent): void {
    if (payload.type === "over" || payload.type === "enter") this.setDropOver(true);
    else if (payload.type === "leave") this.setDropOver(false);
    else if (payload.type === "drop") {
      this.setDropOver(false);
      if (payload.paths.length) void this.run(() => this.importPaths(payload.paths));
    }
  }

  private setDropOver(over: boolean): void {
    // `over` fires on every cursor move: only a change of state is worth a render.
    if (this.dropOver === over) return;
    this.command(() => {
      this.dropOver = over;
    });
  }

  // ---- Grid ----

  /** A click on a tile: replace, toggle or extend the selection (Normal mode only). */
  selectSticker(id: number, mods: ClickModifiers): void {
    if (!selectionActive(this.mode)) return;
    this.command(() => {
      this.selection = clickSticker(this.selection, this.order(), id, mods);
    });
  }

  /** A click on the thumbnail slot: selected on its own (Normal mode only). */
  selectThumbnail(): void {
    if (!selectionActive(this.mode)) return;
    this.command(() => {
      this.selection = clickThumbnail();
    });
  }

  /** A sticker was dropped on a new place: store the order, then say what moved. */
  moveSticker(id: number, from: number, position: number): void {
    void this.run(async () => {
      this.setView(await reorderSticker(id, position));
      this.setNotice(`Moved sticker #${from + 1} to #${position}; files renamed to match.`);
    });
  }

  // ---- Keyboard: Esc and Delete (SPEC §5) ----

  /** Esc and Delete, once the listener's guards (the view is gone, a dialog is open) passed. */
  keydown(e: KeyboardEvent): void {
    if (this.busy) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
    if (e.key === "Escape") {
      if (escapeAction(this.mode) === "exit-reorder") this.setMode("normal");
      else {
        this.command(() => {
          this.selection = NO_SELECTION;
        });
      }
    } else if (e.key === "Delete" && selectionActive(this.mode) && (this.selection.ids.length > 0 || (this.selection.thumbnail && this.view.pack.thumbnail))) {
      // The thumbnail slot deletes through its own confirmation (SPM-12); an
      // empty slot has nothing to delete, so its Delete key does nothing.
      if (this.selection.thumbnail) this.actions.removeThumbnail();
      else this.actions.remove(this.selected());
    } else return;
    e.preventDefault();
  }

  // ---- Notices ----

  /** Either of the banner's close controls: the notice and the files tied to it go. */
  dismissNotice(): void {
    this.command(() => this.setNotice(""));
  }

  /** The files an import rejected, each with its reason, in the shared dialog (SPEC §5). */
  showRejected(): void {
    const files = this.rejected;
    openDialog(
      "Not added",
      (dlg) => (
        <RejectedList
          files={files}
          onOpenInEditor={(path) => {
            // The Editor opens once the dialog is gone: close() settles on a
            // microtask (the press finishes bubbling with the guard on).
            void dlg.result.then(() => this.host.openInEditor(path));
            dlg.close("close");
          }}
        />
      ),
      [{ label: "Close", value: "close", variant: "primary" }],
      "close",
      { defaultChoice: "close" },
    );
  }

  // ---- Panel actions ----

  /** Edit first asks Edit / Replace / Cancel (owner decision 2026-11-21). */
  private startEdit(sticker: StickerView): void {
    void this.run(async () => {
      const choice = await editChoiceDialog(sticker.position);
      if (choice === "edit") {
        // Saving the session then offers to replace this sticker (owner decision 2026-11-22).
        this.host.openInEditor(await stickerFilePath(sticker.id), stickerOrigin(sticker, this.view.pack.title));
      } else if (choice === "replace") await this.replace(sticker);
    });
  }

  private async replace(sticker: StickerView): Promise<void> {
    const [path] = await pickStickerFiles(false, `Replace sticker #${sticker.position}`);
    if (!path) return;
    try {
      await checkStickerFile(path);
    } catch (err) {
      // Opened with the slot's origin, so saving offers to replace this sticker (SPEC §5).
      if (await invalidFileDialog(path, errorMessage(err))) this.host.openInEditor(path, stickerOrigin(sticker, this.view.pack.title));
      return;
    }
    const next = await replaceSticker(sticker.id, path);
    this.previews.forget(sticker.id);
    this.setView(next);
    this.setNotice(`Sticker #${sticker.position} replaced.`);
  }

  private async send(stickers: StickerView[]): Promise<void> {
    const sent = await sendDialog(this.packId, stickers);
    if (!sent) return;
    // The report first (SPEC §5: never silent): a reload that fails, e.g. while the
    // pending deletion is still blocked, puts its error in the message line beside it.
    this.setNotice(sent.text);
    if (sent.report.originalsDeleted) {
      // Moved stickers left this pack: reload the rows, no Missing scan.
      this.previews.clear();
      this.setView(await loadPackView(this.packId));
    }
  }

  private async remove(stickers: StickerView[]): Promise<void> {
    if (!(await confirmStickerDelete(stickers, this.previews))) return;
    this.setView(await deleteStickers(this.packId, stickers.map((s) => s.id)));
    this.setNotice(`Deleted ${stickerCountText(stickers.length)}.`);
  }

  /** Delete the thumbnail and its file, after the confirmation (SPM-12). */
  private async removeThumbnail(): Promise<void> {
    if (!(await confirmThumbnailDelete(this.view, this.previews))) return;
    this.previews.forgetThumbnail();
    this.setView(await deleteThumbnail(this.packId));
    this.setNotice("Thumbnail deleted.");
  }

  /** Make or replace the thumbnail (SPM-12): a new image, or a copy of a pack sticker, in the Editor's Thumbnail mode. */
  private async editThumbnail(): Promise<void> {
    const choice = await thumbnailSourceDialog(!!this.view.pack.thumbnail, this.view.stickers.length > 0);
    const origin: ThumbnailOrigin = { packId: this.packId, packTitle: this.view.pack.title };
    if (choice === "new") {
      const path = await this.pickImageFile("Choose an image for the thumbnail");
      if (path) this.host.openThumbnailInEditor(path, origin);
    } else if (choice === "sticker") {
      const sticker = await stickerChoiceDialog(this.view.stickers, this.previews);
      if (sticker) this.host.openThumbnailInEditor(await stickerFilePath(sticker.id), origin);
    }
  }

  /**
   * Native picker for one image to make the thumbnail from. Local twin of
   * the Editor's pickImageFile (editor/api.ts): it cannot be imported here
   * without crossing the view/tool boundary, but the import formats match.
   * Returns null when cancelled.
   */
  private async pickImageFile(title: string): Promise<string | null> {
    const selected = await openNativePicker({
      directory: false,
      multiple: false,
      title,
      filters: [{ name: "Images", extensions: IMPORT_EXTENSIONS }],
    });
    return typeof selected === "string" ? selected : null;
  }

  /**
   * The detail panel's save. Not behind the busy guard: the change event fires
   * on blur, often from the very click that starts another action, and must
   * never be dropped. The Rust LibraryLock serializes it with that action.
   * Resolves with the stored string (non-emoji stripped), or null when the
   * save failed (the message line shows the error).
   */
  private async saveEmoji(sticker: StickerView, emojiString: string): Promise<string | null> {
    try {
      return await this.persistEmoji(sticker, emojiString);
    } catch (err) {
      this.message = errorMessage(err);
      this.publish();
      return null;
    }
  }

  /**
   * Save a sticker's Emoji String into the Library and the view; resolves with
   * the stored string (the core strips everything that is not an emoji),
   * rejects with the reason.
   */
  private async persistEmoji(sticker: StickerView, emojiString: string): Promise<string> {
    const saved = await setEmojiString(sticker.id, emojiString);
    // The tiles' flags and the detail panel follow the edit.
    this.view = {
      ...this.view,
      stickers: this.view.stickers.map((x) =>
        x.id === saved.id ? { ...x, emojiString: saved.emojiString, emojiWarning: emojiCountWarning(saved.emojiString) } : x,
      ),
    };
    this.publish();
    return saved.emojiString;
  }

  // ---- Reveal ----

  /**
   * Show sticker `id` (the Editor's saved-note link), or the thumbnail slot
   * when `id` is null: re-read the pack unless `fresh` (just opened), then
   * Normal mode, that one alone selected (its panel), scrolled into view.
   * Runs like every pack action: one at a time, errors (and a sticker gone
   * meanwhile) in the message line.
   */
  reveal(id: number | null, fresh: boolean): void {
    // run() would skip it silently while another action works: say so instead.
    if (this.busy) {
      this.command(() => {
        this.message = REVEAL_BUSY;
      });
      return;
    }
    void this.run(async () => {
      if (!fresh) await this.reread();
      this.command(() => {
        // Design decision 2026-11-22: the link leaves Reorder mode and replaces the selection.
        this.mode = "normal";
        if (id === null) {
          // The thumbnail slot (SPM-12): selected on its own, its panel shown.
          this.selection = clickThumbnail();
        } else if (this.view.stickers.some((s) => s.id === id)) {
          this.selection = { ids: [id], thumbnail: false, anchor: id };
        } else {
          throw new Error(REVEAL_GONE);
        }
        this.pendingReveal = { id };
      });
    });
  }

  /** Re-read the pack, without a Missing scan (e.g. the Editor saved into it). */
  reload(): void {
    void this.run(() => this.reread());
  }

  /** Re-read the pack (no Missing scan); the Editor may have replaced a file, whose cached preview is stale. */
  private async reread(): Promise<void> {
    // Drain BEFORE the load: these changes are for this reading, and the
    // queues must be empty for the next one (the one caller of each take).
    for (const id of takeChangedStickers()) this.previews.forget(id);
    // A thumbnail the Editor replaced (SPM-12) is stale the same way.
    if (takeChangedThumbnails().includes(this.packId)) this.previews.forgetThumbnail();
    this.setView(await loadPackView(this.packId));
  }

  /** The controller is discarding this view: release its blob URLs. */
  destroy(): void {
    this.previews.clear();
  }
}

/** Open a pack (recovery + desync detection) and build its store. */
export async function buildPackView(packId: number, host: PackViewHost): Promise<PackViewStore> {
  return new PackViewStore(packId, await openPack(packId), host);
}

/**
 * The pack view's React tree: the el() markup, node for node, rendered from the
 * store. The grid `<ol>`, the panel `<aside>` and the root keep their identity
 * across renders — the drag modules re-query them per move.
 */
export function PackViewScreen({ store }: { store: PackViewStore }) {
  // Re-render on every store change; the snapshot is only the version counter,
  // so every field below is read from the store object itself.
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  const rootRef = useRef<HTMLElement>(null);
  const gridRef = useRef<HTMLOListElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const shortRef = useRef<HTMLInputElement>(null);
  // The drag host, rebuilt each render so `enabled()` reads the store's current
  // mode and busy state, and `grid` resolves off the ref: the one mounted `<ol>`.
  const hostRef = useRef<ReorderDragHost>(null!);
  hostRef.current = {
    get grid(): HTMLElement {
      return gridRef.current!;
    },
    enabled: () => store.mode === "reorder" && !store.busy,
    indexOf: (id) => store.view.stickers.findIndex((s) => s.id === id),
    drop: (id, from, position) => store.moveSticker(id, from, position),
  };

  // Title and Short Name are uncontrolled and have two writers, both today's:
  // this one runs on every commit (render() wrote both fields on every render)
  // and writes each field from the stored pack unless the field has focus, so a
  // background reload never clobbers a half-typed input.
  useLayoutEffect(() => {
    if (titleRef.current && document.activeElement !== titleRef.current) titleRef.current.value = store.view.pack.title;
    if (shortRef.current && document.activeElement !== shortRef.current) shortRef.current.value = store.view.pack.shortName;
  });

  // The other writer: the native change event (blur, or Enter's blur), which
  // commits the text. Its `finally` writes the stored value back to the element
  // captured at event time — a tab click's blur commits while this view is
  // unmounting, and the detached element takes the write harmlessly.
  useEffect(() => {
    const title = titleRef.current!;
    const short = shortRef.current!;
    const commitTitle = (e: Event): void => void store.commitTitle(e.currentTarget as HTMLTextAreaElement);
    const commitShortName = (e: Event): void => void store.commitShortName(e.currentTarget as HTMLInputElement);
    title.addEventListener("change", commitTitle);
    short.addEventListener("change", commitShortName);
    return () => {
      title.removeEventListener("change", commitTitle);
      short.removeEventListener("change", commitShortName);
    };
  }, [store]);

  // The grid's and the panel's scroll positions come back on mount: the root
  // unmounts on a tab switch now, where today's cached DOM kept them. The
  // scroll handlers keep the store's copy current; the unmount writes it once
  // more from the nodes, so nothing between the last event and the unmount is
  // lost.
  useLayoutEffect(() => {
    if (gridRef.current) gridRef.current.scrollTop = store.scroll.grid;
    if (panelRef.current) panelRef.current.scrollTop = store.scroll.panel;
    return () => {
      if (gridRef.current) store.scroll.grid = gridRef.current.scrollTop;
      if (panelRef.current) store.scroll.panel = panelRef.current.scrollTop;
    };
  }, [store]);

  // A pending reveal scrolls its tile into view once. Declared AFTER the
  // restore above, in this component, so it runs after it: React runs a
  // component's layout effects in declaration order, a child's before its
  // parent's. A remount finds no pending reveal, so it never scrolls again.
  useLayoutEffect(() => {
    const reveal = store.pendingReveal;
    if (reveal === null) return;
    store.pendingReveal = null;
    const grid = gridRef.current;
    const tile =
      reveal.id === null
        ? grid?.querySelector<HTMLElement>(".pm-thumb-slot")
        : grid?.querySelector<HTMLElement>(`.pm-tile[data-id="${reveal.id}"]`);
    tile?.scrollIntoView({ block: "nearest" });
  });

  // Esc and Delete (SPEC §5): registered while the view is mounted. The root's
  // ref is null once React unmounted it, so an event arriving between the
  // unmount and the listener's removal is ignored, as `root.isConnected` did.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (rootRef.current?.isConnected !== true || dialogOpen()) return;
      store.keydown(e);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [store]);

  // File drops (SPEC §5), with today's guard: ignored while a dialog is open.
  // `onDragDropEvent` resolves its unlisten asynchronously, so a cleanup that
  // runs first unlistens when it resolves.
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let gone = false;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        if (rootRef.current?.isConnected !== true || dialogOpen()) return;
        store.dragDrop(event.payload);
      })
      .then((stop) => {
        if (gone) stop();
        else unlisten = stop;
      })
      .catch(() => {});
    return () => {
      gone = true;
      unlisten?.();
    };
  }, [store]);

  // A drag in progress ends with the view (the el() view's destroy() did this).
  useEffect(() => () => cancelReorderDrag(), []);

  const { view, mode, selection } = store;
  const pack = view.pack;
  const live = pack.status === "live";
  const reorder = mode === "reorder";
  // Fixed width so nothing after it moves (why that width: .pm-sticker-count in
  // pack-manager.css). The warn state (tone + glyph + reasons) lives inside it.
  const countWarning = countWarningText(warningText(view.packSizeWarning), view.stickers.filter((x) => x.missing).length);
  const uploadBlocker = uploadListBlocker(view.stickers.length);
  const uploadDisabled = store.busy || uploadBlocker !== null;
  // The success tone (green fill, border and text; no size change) only while enabled and ready to go live.
  const ready = !uploadDisabled && readyToGoLive(packFactsOfView(view));
  const selected = view.stickers.filter((s) => selection.ids.includes(s.id));
  const panelKind = reorder ? "none" : panelFor(selection);
  // Stable keys replace the old document.activeElement guard: a render that
  // keeps the selection keeps the panel's nodes, so nothing rebuilds under the
  // cursor, and a new selection rebuilds it as replaceChildren did.
  const panelKey = `${panelKind}:${selection.thumbnail ? "thumbnail" : selected.map((s) => s.id).join(",")}`;

  return (
    <section
      ref={rootRef}
      className={["view", "pm-pack", store.busy ? "busy" : "", reorder ? "reorder" : ""].join(" ").trim()}
    >
      <div className="pm-header">
        <label className="pm-header-field">
          <span className="field-label">Title</span>
          {/* A one-row textarea, not an input: an input scrolls its text out of
              sight once it outgrows the box, and a full-length Title (64 chars,
              limits.json) is wider than the header's line at the 1100px floor,
              so the field wraps it onto a second row instead (owner, 2026-12-02,
              SPM-94). CSS gives it the input's look (pack-manager.css). */}
          <Textarea
            ref={titleRef}
            className="pm-title-input w-auto"
            rows={1}
            aria-label="Title"
            disabled={store.busy}
            onInput={(e) => store.typeTitle(e.currentTarget)}
            onKeyDown={(e) => {
              // Enter still ends the edit like an input's: no newline in a Title.
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
          />
        </label>
        <label className="pm-header-field pm-short-field">
          <span className="pm-field-head">
            <span className="field-label">Short Name</span>
            {/* Beside the "Short Name" label, so showing it never changes the header's height (owner, 2026-11-22). */}
            <Tip text={live ? SHORT_NAME_LOCKED : ""}>
              <span className="muted pm-lock-note">{live ? "🔒 Locked" : ""}</span>
            </Tip>
          </span>
          <Tip text={live ? SHORT_NAME_LOCKED : "Editable while Draft; renames the pack folder"}>
            <Input
              ref={shortRef}
              className="pm-mono w-auto"
              type="text"
              spellCheck={false}
              aria-label="Short Name"
              disabled={live || store.busy}
              onInput={(e) => store.typeShortName(e.currentTarget)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
          </Tip>
        </label>
        <div className="pm-header-status">
          <span>
            <Badge variant={statusVariant(pack.status)}>
              <ReservedLabel shown={statusLabel(pack.status)} other={statusLabel(live ? "draft" : "live")} />
            </Badge>
          </span>
          {/* Labels match the dialogs they open ("Go Live?" / "Revert to Draft?"); each reserves the other's width. */}
          <Tip
            text={
              live
                ? "The pack does not exist on Telegram (unlocks the Short Name)"
                : "The pack now exists on Telegram (locks the Short Name)"
            }
          >
            <Button
              variant="outline"
              type="button"
              disabled={store.busy}
              onClick={() => store.toggleStatus()}
            >
              <ReservedLabel shown={live ? "Revert to Draft" : "Go Live"} other={live ? "Go Live" : "Revert to Draft"} />
            </Button>
          </Tip>
          <Tip text={uploadBlocker ?? (ready ? UPLOAD_READY_TITLE : UPLOAD_LIST_TITLE)}>
            <Button
              variant={ready ? "success" : "outline"}
              type="button"
              disabled={uploadDisabled}
              onClick={() => store.openUpload()}
            >
              Upload…
            </Button>
          </Tip>
        </div>
      </div>
      {/* Reorder last: its label changes ("Done reordering"), so nothing may come after it (owner, 2026-11-22). */}
      <div className="pm-toolbar" role="toolbar">
        <Tip text="Check the pack folder for files changed outside the app">
          <Button variant="outline" type="button" disabled={store.busy} onClick={() => store.refresh()}>
            <Icon name="refresh" />
            Refresh
          </Button>
        </Tip>
        <Tip text="Add sticker files at the end of the pack (or drop them onto the pack)">
          <Button variant="outline" type="button" disabled={store.busy} onClick={() => store.addImages()}>
            Add images…
          </Button>
        </Tip>
        <Tip text={countWarning ?? ""}>
          {/* The warn state is the shared tone (tone-warning + tone-surface): it
              paints the text too, so no muted class rides along here; the border
              is always laid out, transparent while clean
              (.pm-sticker-count:not(.tone-surface) in pack-manager.css). The
              glyph hangs off the same tone class. */}
          <span
            className={countWarning === null ? "muted pm-sticker-count" : "pm-sticker-count tone-warning tone-surface"}
          >
            <span className="pm-count-text">{stickerCountText(view.stickers.length)}</span>
            <Icon name="warning" />
            <span className="sr-only">{countWarning === null ? "" : `. ${countWarning}`}</span>
          </span>
        </Tip>
        <Tip text="Open this pack's folder in Explorer">
          <Button variant="outline" type="button" disabled={store.busy} onClick={() => store.revealFolder()}>
            Open in explorer
            <Icon name="external" />
          </Button>
        </Tip>
        <Tip
          text={
            view.stickers.length < 2 && !reorder
              ? "Reordering needs at least two stickers"
              : "Drag stickers into a new order (Esc to finish)"
          }
        >
          <Button
            variant={reorder ? "default" : "outline"}
            type="button"
            aria-pressed={reorder}
            disabled={view.stickers.length < 2 && !reorder}
            onClick={() => store.toggleReorder()}
          >
            {reorder ? "Done reordering" : "Reorder"}
          </Button>
        </Tip>
      </div>
      {/* The reserved notification area (pack-manager.css .pm-notices): the message line and ONE info notice, above the grid. */}
      <div className="pm-notices">
        {/* Single-line with an ellipsis, so the full text is the tooltip. */}
        <Tip text={store.message}>
          <p className="message" role="alert">
            {store.message}
          </p>
        </Tip>
        <div className="pm-banners">
          {store.notice !== "" && (
            <div className="pm-banner pm-banner-info">
              <Tip text="Dismiss">
                <Button
                  variant="ghost"
                  className="pm-banner-close"
                  type="button"
                  aria-label="Dismiss this message"
                  onClick={() => store.dismissNotice()}
                >
                  <Icon name="close" />
                </Button>
              </Tip>
              <div className="pm-banner-main">
                <Tip text={store.notice}>
                  <span className="pm-banner-body" role="status">
                    {store.notice}
                  </span>
                </Tip>
                {store.rejected.length > 0 && (
                  <Tip text="Show… — List the files that were not added, with the reasons">
                    <Button variant="link" size="inline" className="pm-link" type="button" onClick={() => store.showRejected()}>
                      Show…
                    </Button>
                  </Tip>
                )}
              </div>
              <Button variant="link" size="inline" className="pm-link" type="button" onClick={() => store.dismissNotice()}>
                Dismiss
              </Button>
            </div>
          )}
        </div>
      </div>
      <div className={store.dropOver ? "pm-body drop-target" : "pm-body"}>
        <ol
          className="pm-grid"
          aria-label="Stickers in pack order"
          ref={gridRef}
          // The grid takes no keyboard focus (SPM-26): tiles are not focusable, so there is nothing to restore.
          onScroll={(e) => (store.scroll.grid = e.currentTarget.scrollTop)}
        >
          {view.stickers.map((sticker) => (
            <StickerTile
              key={sticker.id}
              sticker={sticker}
              selected={selection.ids.includes(sticker.id)}
              store={store}
              host={hostRef}
              reorder={reorder}
            />
          ))}
          <ThumbnailTile view={view} selected={selection.thumbnail} store={store} />
        </ol>
        <aside
          className="pm-panel"
          aria-label="Selection"
          ref={panelRef}
          onScroll={(e) => (store.scroll.panel = e.currentTarget.scrollTop)}
        >
          {panelKind === "detail" ? (
            <DetailPanel key={panelKey} sticker={selected[0]} previews={store.previews} actions={store.actions} />
          ) : panelKind === "aggregate" ? (
            <AggregatePanel key={panelKey} stickers={selected} actions={store.actions} />
          ) : panelKind === "thumbnail" ? (
            <ThumbnailPanel key={panelKey} view={view} previews={store.previews} actions={store.actions} />
          ) : (
            <EmptyPanel key={panelKey} reorder={reorder} />
          )}
        </aside>
      </div>
    </section>
  );
}

/**
 * One sticker tile: position, art (or the Missing art), and one flag (Missing
 * first: two don't fit on a tile, owner 2026-11-22). The <img> reads the
 * store's settled preview at render, so a remount paints it in its first frame.
 */
function StickerTile({
  sticker,
  selected,
  store,
  host,
  reorder,
}: {
  sticker: StickerView;
  selected: boolean;
  store: PackViewStore;
  host: RefObject<ReorderDragHost>;
  reorder: boolean;
}) {
  // Reorder mode tints every sticker tile with the shared success tone; a
  // Missing sticker keeps its warning boundary over that fill
  // (tone-warning-outline: it repaints the edge alone). At rest the warning
  // boundary is the warning tone's own outline.
  const missingTone = !sticker.missing ? "" : reorder ? "tone-warning-outline" : "tone-warning tone-outline";
  return (
    <li
      className={[
        "pm-tile",
        selected ? "selected" : "",
        sticker.missing ? "missing" : "",
        reorder ? "tone-success tone-surface" : "",
        missingTone,
      ]
        .join(" ")
        .trim()}
      data-id={String(sticker.id)}
      aria-selected={selected}
      aria-label={`Sticker ${sticker.position}${sticker.missing ? ", Missing" : ""}`}
      onClick={(e) => store.selectSticker(sticker.id, modifiersOf(e))}
      onPointerDown={(e) => startReorderDrag(e.nativeEvent, sticker.id, host.current)}
    >
      <span className="pm-pos">{String(sticker.position)}</span>
      {sticker.missing ? (
        <div className="pm-missing-art tone-warning tone-surface">Missing</div>
      ) : (
        <PreviewImage promise={store.previews.sticker(sticker.id, sticker.format)} alt={`Sticker ${sticker.position}`} className="pm-tile-img" />
      )}
      <span className="pm-flags">
        {sticker.missing ? (
          <Tip text="The file is not in the pack folder">
            <span className="pm-flag pm-flag-missing tone-warning tone-surface">⚠ Missing</span>
          </Tip>
        ) : sticker.emojiWarning ? (
          <Tip text={emojiWarning(sticker.emojiString) ?? ""}>
            <span className="pm-flag pm-flag-emoji tone-warning tone-surface">
              {sticker.emojiString === "" ? "No emoji" : "Emoji"}
            </span>
          </Tip>
        ) : null}
      </span>
    </li>
  );
}

/** The thumbnail slot, last in the grid: its own image, its empty states, or Missing (SPM-12). */
function ThumbnailTile({ view, selected, store }: { view: PackView; selected: boolean; store: PackViewStore }) {
  const name = view.pack.thumbnail;
  return (
    <li
      className={[
        "pm-tile",
        "pm-thumb-slot",
        selected ? "selected" : "",
        view.thumbnailMissing ? "missing tone-warning tone-outline" : "",
      ]
        .join(" ")
        .trim()}
      aria-selected={selected}
      aria-label="Thumbnail"
      onClick={() => store.selectThumbnail()}
    >
      <span className="pm-thumb-label">Thumbnail</span>
      {name && view.thumbnailFile ? (
        <PreviewImage promise={store.previews.thumbnailOf(store.packId, thumbnailFormat(name))} alt="Thumbnail" className="pm-tile-img" />
      ) : (
        <div className="pm-thumb-empty">{name ? "Missing" : "No thumbnail"}</div>
      )}
      {view.thumbnailMissing && (
        <span className="pm-flags">
          <span className="pm-flag pm-flag-missing tone-warning tone-surface">⚠ Missing</span>
        </span>
      )}
    </li>
  );
}

/** The rejected files, each with its reason; only the ones the Editor can import get the button (SPEC §5). */
function RejectedList({ files, onOpenInEditor }: { files: readonly FileError[]; onOpenInEditor: (path: string) => void }) {
  return (
    <ul className="pm-rejected-list">
      {files.map((rejected, index) => (
        <li key={`${index}:${rejected.path}`}>
          <span className="pm-mono">{fileNameOf(rejected.path)}</span>
          {` ${rejected.reason}. `}
          {editorCanImport(rejected.path) && (
            <Button variant="link" size="inline" className="pm-link" type="button" onClick={() => onOpenInEditor(rejected.path)}>
              Open in editor
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
