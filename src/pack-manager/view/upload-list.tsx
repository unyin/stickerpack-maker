// The Upload list dialog (SPEC §5, SPM-21; owner decisions 2026-11-25): every
// sticker in pack order with its Emoji String, to upload them through
// @Stickers, plus the thumbnail last. It is a dialog over the pack view, not a
// pack view mode, built on the app's shared dialog
// (src/react/app-dialog.tsx), so dialogOpen() is true while it is open and the
// pack view ignores file drops.
//
// The dialog's content is one React body: the notes, the error line and the
// rows. The orchestrator stays a plain async function: it opens the dialog and
// then focuses, resets the scroll and measures the width — `openDialog`
// renders inside `flushSync`, so the rows exist on the line after it returns.
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { Icon } from "../../react/Icon";
import { Tip } from "../../components/Tip";
import { useMounted } from "../../react/use-mounted";
import { errorMessage } from "../../ui";
import { openDialog } from "../../react/app-dialog";
import {
  dragSticker,
  dragThumbnail,
  revealSticker,
  revealThumbnail,
  type PackView,
  type StickerView,
} from "../api";
import { fileManagerText } from "../../platform";
import { packSizeText } from "../model/messages";
import {
  DRAG_TITLE,
  draftNote,
  THUMBNAIL_NOTE,
  uploadDialogWidth,
  uploadEntries,
  type FileTarget,
  type UploadEntry,
} from "../model/upload-list";
import { CopyButton, measureEmojiGlyph, useEmojiSave } from "./emoji-field";
import { PreviewImage, type Previews } from "./previews";

/** What the dialog asks of the pack view. */
export interface UploadListHost {
  /** Save a sticker's Emoji String like the detail panel does; resolves with the stored string (non-emoji stripped), rejects with the reason. */
  saveEmoji(sticker: StickerView, emojiString: string): Promise<string>;
}

/** Pointer travel (px) before a press on a preview becomes a drag. */
const DRAG_THRESHOLD = 4;

/** Used when the emoji glyph cannot be measured (see measureEmojiGlyph): about the box's font size. */
const GLYPH_FALLBACK_RATIO = 1.25;

/** Open the Upload list; resolves when it is closed. */
export async function openUploadList(view: PackView, previews: Previews, host: UploadListHost): Promise<void> {
  const entries = uploadEntries(view);
  // The dialog itself chooses no focus target (`initialFocus: () => false`):
  // the list's first enabled Open in explorer button takes the focus, Close
  // when none is enabled (SPEC §5), once the rows exist below.
  const handle = openDialog(
    "Upload list",
    <UploadListBody view={view} entries={entries} previews={previews} host={host} />,
    [{ label: "Close", value: "close", variant: "secondary" }],
    "close",
    { className: "ul-dialog", initialFocus: () => false },
  );

  // `openDialog` renders inside `flushSync`, so the rows exist here: everything
  // below measures the rendered list, in this function and not in an effect
  // (unlike the panels' fit).
  const list = handle.dialog.querySelector<HTMLElement>(".ul-list")!;
  const firstOpen = list.querySelector<HTMLElement>(".ul-open:not(:disabled):not([aria-disabled='true'])");
  (firstOpen ?? handle.buttons.get("close"))?.focus({ preventScroll: true });
  list.scrollTop = 0;

  // The preferred width fits ten emoji per row at the emoji font's measured
  // width: re-fitted when fonts finish loading. The emoji-font Setting cannot
  // change while this modal is open, so opening is the only other time.
  const fit = () => fitWidth(handle.dialog, list);
  fit();
  void document.fonts.ready.then(fit);

  await handle.result;
}

/**
 * The dialog's content: the notes, the error line and the list of entries, in
 * today's order and with today's nodes — no wrapper element (the dialog body
 * is the root's container). `error` is this component's state: the rows report
 * their failures here, and the line is empty (and so hidden) otherwise.
 */
function UploadListBody({
  view,
  entries,
  previews,
  host,
}: {
  view: PackView;
  entries: UploadEntry[];
  previews: Previews;
  host: UploadListHost;
}) {
  const [error, setError] = useState("");
  // A save or a reveal can answer after the dialog was closed and its body
  // unmounted: the answer names a line that is gone with it, so it is dropped.
  const live = useMounted();
  const showError = (err: unknown): void => {
    if (live.current) setError(errorMessage(err));
  };
  const clearError = (): void => {
    if (live.current) setError("");
  };
  const draft = draftNote(view.pack.status);
  // A warning, informational: it blocks nothing (SPEC §3).
  const size = packSizeText(view.stickers.length);
  return (
    <>
      {draft !== null && <p className="ul-note muted">{draft}</p>}
      {size !== null && (
        <p className="ul-note warn tone-warning tone-surface" role="status">
          {size}
        </p>
      )}
      <p className="message ul-error" role="alert">
        {error === "" ? null : error}
      </p>
      <ol className="ul-list" aria-label="Stickers in pack order">
        {entries.map((entry) =>
          entry.kind === "sticker" ? (
            <StickerRow
              key={`sticker:${entry.sticker.id}`}
              entry={entry}
              previews={previews}
              host={host}
              showError={showError}
              clearError={clearError}
            />
          ) : (
            <ThumbnailRow key="thumbnail" entry={entry} previews={previews} showError={showError} clearError={clearError} />
          ),
        )}
      </ol>
    </>
  );
}

/** A row that carries a sticker: the list's rows without the thumbnail's. */
type StickerEntry = Extract<UploadEntry, { kind: "sticker" }>;

/** One sticker's row: its position, preview, Open in explorer, Emoji String box and copy button. */
function StickerRow({
  entry,
  previews,
  host,
  showError,
  clearError,
}: {
  entry: StickerEntry;
  previews: Previews;
  host: UploadListHost;
  showError: (err: unknown) => void;
  clearError: () => void;
}) {
  const sticker = entry.sticker;
  // The stored Emoji String: a save error puts it back in the box.
  const [lastStored, setLastStored] = useState(sticker.emojiString);
  // A save can answer after the dialog was closed and this row unmounted: the
  // box and the stored string go with it, so the answer is dropped.
  const live = useMounted();
  const inputRef = useEmojiSave((value) => {
    clearError();
    host.saveEmoji(sticker, value).then(
      (stored) => {
        if (!live.current) return;
        setLastStored(stored);
        if (inputRef.current) inputRef.current.value = stored; // stripped to its emoji, as saved
      },
      (err) => {
        if (inputRef.current) inputRef.current.value = lastStored;
        showError(err);
      },
    );
  });
  return (
    <li className={entryClass(entry.missingReason)}>
      <span className="pm-pos">{`#${sticker.position}`}</span>
      <EntryPreview
        entry={entry}
        previews={previews}
        start={() => {
          clearError();
          return drag(entry.target).catch(showError);
        }}
      />
      <EntryOpen entry={entry} clearError={clearError} showError={showError} />
      <span className="ul-copy-cell">
        <CopyButton getText={() => inputRef.current!.value} label={`Copy the Emoji String of #${sticker.position} to the clipboard`} />
      </span>
      <div className="ul-emoji-wrap">
        <Textarea
          ref={inputRef}
          className="pm-emoji-input"
          rows={2}
          spellCheck={false}
          aria-label={`Emoji String for #${sticker.position}`}
          defaultValue={sticker.emojiString}
        />
      </div>
    </li>
  );
}

/** The thumbnail's last row: no #N, copy button or emoji box, and its note instead. */
function ThumbnailRow({
  entry,
  previews,
  showError,
  clearError,
}: {
  entry: UploadEntry;
  previews: Previews;
  showError: (err: unknown) => void;
  clearError: () => void;
}) {
  return (
    <li className={entryClass(entry.missingReason, "thumb")}>
      <span />
      <EntryPreview
        entry={entry}
        previews={previews}
        start={() => {
          clearError();
          return drag(entry.target).catch(showError);
        }}
      />
      <EntryOpen entry={entry} clearError={clearError} showError={showError} />
      <span />
      <span className="ul-thumb-note">{THUMBNAIL_NOTE}</span>
    </li>
  );
}

/**
 * The entry's Open in explorer button: disabled with its reason as the tooltip
 * when the file is Missing (§2 — the blocker reason replaces the description).
 */
function EntryOpen({
  entry,
  clearError,
  showError,
}: {
  entry: UploadEntry;
  clearError: () => void;
  showError: (err: unknown) => void;
}) {
  const reason = entry.missingReason;
  return (
    <Tip text={reason ?? fileManagerText().fileTitle}>
      <Button
        variant="outline"
        className="ul-open"
        type="button"
        aria-label={entry.explorerLabel}
        disabled={reason !== null}
        onClick={() => {
          clearError();
          reveal(entry.target).catch(showError);
        }}
      >
        <Icon name="external" />
      </Button>
    </Tip>
  );
}

/** The entry's image; a drag handle unless its file is Missing. */
function EntryPreview({
  entry,
  previews,
  start,
}: {
  entry: UploadEntry;
  previews: Previews;
  start: () => Promise<unknown>;
}) {
  const missing = entry.missingReason !== null;
  const cellRef = useRef<HTMLSpanElement>(null);
  // `start` closes over this row's error writers, which a re-render replaces;
  // the listeners below are attached once, so they call it through a ref and
  // never run the closure of the first render.
  const latestStart = useRef(start);
  useEffect(() => {
    latestStart.current = start;
  });
  // The OS drag-out is imperative and attaches to this rendered cell, once: no
  // added host node, and the listeners die with the cell on unmount.
  useEffect(() => {
    if (missing) return;
    makeDragHandle(cellRef.current!, () => latestStart.current());
  }, []);
  return (
    <Tip text={entry.missingReason ?? DRAG_TITLE}>
      <span ref={cellRef} className={missing ? "ul-prev" : "ul-prev draggable"}>
        {missing ? (
          <div className="pm-missing-art tone-warning tone-surface">Missing</div>
        ) : (
          <PreviewImage promise={previewUrl(entry.target, previews)} alt={entry.imageAlt} className="pm-tile-img" />
        )}
      </span>
    </Tip>
  );
}

/** The CSS classes of an entry's row. A Missing entry's dashed warning boundary
 *  is the shared warning tone; the row's resting border is the app's own
 *  (.ul-entry:not(.tone-outline) in pack-manager.css). */
function entryClass(missingReason: string | null, ...extra: string[]): string {
  return ["ul-entry", ...extra, missingReason ? "missing tone-warning tone-outline" : ""].filter(Boolean).join(" ");
}

/** The one place an entry's file target meets the app's reveal and drag commands. */
const reveal = (target: FileTarget) => (target.kind === "thumbnail" ? revealThumbnail(target.packId) : revealSticker(target.id));
const drag = (target: FileTarget) => (target.kind === "thumbnail" ? dragThumbnail(target.packId) : dragSticker(target.id));

/** The entry's cached preview promise, from whichever cache holds it. */
function previewUrl(target: FileTarget, previews: Previews): Promise<string | null> {
  return target.kind === "thumbnail" ? previews.thumbnailOf(target.packId, target.format) : previews.sticker(target.id, target.format);
}

/**
 * Press and move on `cell` starts a native file drag (`start`), once the
 * pointer has travelled DRAG_THRESHOLD px, so a plain click does nothing. The
 * webview's own HTML5 drag of the image is suppressed: the OS drag replaces it.
 */
function makeDragHandle(cell: HTMLElement, start: () => Promise<unknown>): void {
  let press: { id: number; x: number; y: number } | null = null;
  const release = () => {
    if (press && cell.hasPointerCapture(press.id)) cell.releasePointerCapture(press.id);
    press = null;
  };
  cell.addEventListener("dragstart", (e) => e.preventDefault());
  cell.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY };
    cell.setPointerCapture(e.pointerId); // moves keep arriving if the pointer outruns the 56px box
  });
  cell.addEventListener("pointermove", (e) => {
    if (!press || e.pointerId !== press.id) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_THRESHOLD) return;
    release();
    void start();
  });
  cell.addEventListener("pointerup", release);
  cell.addEventListener("pointercancel", release);
}

/**
 * Set the dialog's preferred width: ten emoji per row in the first emoji box,
 * plus everything else across the dialog (padding, the fixed columns, the
 * list's scrollbar), measured from the live layout. CSS caps it at the
 * viewport (`.ul-dialog`), and the emoji column shrinks instead.
 */
function fitWidth(dialog: HTMLElement, list: HTMLElement): void {
  const box = list.querySelector<HTMLTextAreaElement>("textarea");
  if (!box?.isConnected) return;
  const cs = getComputedStyle(box);
  const glyph = measureEmojiGlyph(cs.fontSize, cs.fontFamily) ?? parseFloat(cs.fontSize) * GLYPH_FALLBACK_RATIO;
  // The box's own chrome: padding, border and the reserved scrollbar gutter.
  const gutter = Math.max(0, box.offsetWidth - box.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth));
  const boxChrome = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) + gutter;
  const contentNow = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const dialogChrome = dialog.getBoundingClientRect().width - contentNow - boxChrome;
  dialog.style.setProperty("--ul-w", `${Math.ceil(uploadDialogWidth(glyph, boxChrome, dialogChrome))}px`);
}
