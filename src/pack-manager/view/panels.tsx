// The pack view's side panel (SPEC §5): one selection -> panel paradigm for
// stickers, Missing stickers, and the thumbnail. Single selection shows the
// detail panel, several the aggregate panel, the thumbnail slot its own.
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { Icon } from "../../react/Icon";
import { Tip } from "../../components/Tip";
import { useMounted } from "../../react/use-mounted";
import type { PackView, StickerView } from "../api";
import { fileManagerText, modifierClickLabel } from "../../platform";
import { emojiCount, emojiWarning, EMOJI_MAX } from "../model/emoji";
import {
  combinedSize,
  dimensionsText,
  formatBytes,
  MISSING_BANNER,
  MISSING_REASON,
  sendBlocker,
  stickerCountText,
  thumbnailFormat,
} from "../model/messages";
import { CopyButton, measureEmojiGlyph, useEmojiSave } from "./emoji-field";
import { PreviewImage, type Previews } from "./previews";

/** Box width in glyph widths: five per row fit, six do not, with room for spacing. */
const EMOJI_BOX_GLYPH_WIDTHS = 5.5;

/** First-paint width in px: EMOJI_BOX_GLYPH_WIDTHS × 30 px, about Segoe UI Emoji at 24 px. Keep in step with `.pm-emoji-input` in pack-manager.css. */
const EMOJI_BOX_FALLBACK_WIDTH = 165;

/** What the panels ask the pack view to do. */
export interface PanelActions {
  edit(sticker: StickerView): void;
  replace(sticker: StickerView): void;
  send(stickers: StickerView[]): void;
  reveal(sticker: StickerView): void;
  remove(stickers: StickerView[]): void;
  /** Save a sticker's Emoji String like the Upload list does; resolves with the stored string (non-emoji stripped), or null when the save failed (the message line shows the error). */
  saveEmoji(sticker: StickerView, emojiString: string): Promise<string | null>;
  revealThumbnail(): void;
  editThumbnail(): void;
  removeThumbnail(): void;
}

/**
 * One panel action: a disabled control shows its reason as its tooltip
 * (§2), so `reason` decides both; otherwise the tooltip is the description.
 * The three app classes map onto shadcn's variants (secondary -> outline,
 * primary -> default, danger -> destructive, which is the shared danger tone).
 */
function PanelAction({
  label,
  onClick,
  reason,
  title,
  variant = "secondary",
}: {
  label: ReactNode;
  onClick: () => void;
  reason: string | null;
  title: string;
  variant?: "secondary" | "primary" | "danger";
}) {
  const buttonVariant = variant === "primary" ? "default" : variant === "danger" ? "destructive" : "outline";
  return (
    <Tip text={reason ?? title}>
      <Button variant={buttonVariant} type="button" disabled={reason !== null} onClick={onClick}>
        {label}
      </Button>
    </Tip>
  );
}

/** The panel's label/value rows: a `dt` and a `dd` per pair, in the order given. */
function Meta({ rows }: { rows: Array<[string, string]> }) {
  return (
    <dl className="pm-meta">
      {rows.map(([key, value]) => (
        <Fragment key={key}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** Empty panel: how selection and import work. */
export function EmptyPanel({ reorder }: { reorder: boolean }) {
  return (
    <div className="pm-panel-empty">
      {reorder ? (
        <p>
          Reorder mode: drag a sticker to its new place, one at a time. Selection is off. Files are renamed to match.
          Press Esc or Done to finish.
        </p>
      ) : (
        <p>Click a sticker to see its details. {modifierClickLabel("+")} adds or removes one, Shift+click selects a range, Esc clears.</p>
      )}
      <p className="muted">Drop PNG or WEBP stickers onto the pack to add them at the end.</p>
    </div>
  );
}

/** Detail panel: one sticker (SPEC §5). */
export function DetailPanel({ sticker, previews, actions }: { sticker: StickerView; previews: Previews; actions: PanelActions }) {
  const files = fileManagerText();
  const missing = sticker.missing;
  // `emoji`: the box's text, so its count and warning follow every keystroke.
  // The box itself is uncontrolled: the handlers write its value, as they did.
  const [emoji, setEmoji] = useState(sticker.emojiString);
  // A save can answer after the panel was replaced or unmounted: the box and
  // its count go with it, so the answer is dropped.
  const live = useMounted();
  const boxRef = useEmojiSave((value) => {
    void actions.saveEmoji(sticker, value).then((stored) => {
      // A failed save leaves the typed text alone: the message line shows the error.
      if (stored === null || !live.current) return;
      const box = boxRef.current;
      // Typed on since: the text, the count and the warning are the user's now.
      if (!box || box.value !== value) return;
      box.value = stored; // stripped to its emoji, as saved
      setEmoji(stored);
      fitHeight(); // the shorter text shrinks the grown box back
    });
  });
  const warning = emojiWarning(emoji);

  // Grow instead of scrolling past 20 emoji: a scrollbar would narrow the box
  // and drop the rows to four emoji.
  const fitHeight = (): void => {
    const box = boxRef.current!;
    box.style.height = "";
    if (box.scrollHeight > box.clientHeight) {
      // content-box: style.height is the content height, so leave out the padding.
      const cs = getComputedStyle(box);
      box.style.height = `${box.scrollHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)}px`;
    }
  };
  // Once on screen (and again when fonts finish loading): size for five per row, then fit the height.
  const fit = (): void => {
    const box = boxRef.current;
    if (!box?.isConnected) return;
    // The font shorthand can compute to "" (a canvas then ignores it), so build it from its parts.
    const cs = getComputedStyle(box);
    box.style.width = `${emojiBoxWidth(cs.fontSize, cs.fontFamily)}px`;
    fitHeight();
  };
  useEffect(() => {
    const frame = requestAnimationFrame(fit);
    void document.fonts.ready.then(fit); // no-op after unmount: fit() returns once the box is gone
    return () => cancelAnimationFrame(frame);
  }, []);

  const missingReason = missing ? MISSING_REASON : null;

  return (
    <div className="pm-detail">
      {missing && (
        <div className="pm-banner pm-banner-warn tone-warning tone-surface" role="alert">
          <p>{MISSING_BANNER}</p>
          <div className="actions">
            <PanelAction
              label="Replace file…"
              onClick={() => actions.replace(sticker)}
              reason={null}
              title="Choose a valid sticker file to put in this slot"
              variant="primary"
            />
            <PanelAction
              label="Delete slot"
              onClick={() => actions.remove([sticker])}
              reason={null}
              title="Remove this slot; the stickers after it move up"
              variant="danger"
            />
          </div>
        </div>
      )}
      <div className="pm-detail-preview">
        {missing ? (
          <div className="pm-missing-art large tone-warning tone-surface">File Missing</div>
        ) : (
          <PreviewImage promise={previews.sticker(sticker.id, sticker.format)} alt={`Sticker ${sticker.position}`} className="pm-detail-img" />
        )}
      </div>
      <Meta
        rows={[
          ["Position", `#${sticker.position}`],
          ["Format", sticker.format.toUpperCase()],
          ["Dimensions", dimensionsText(sticker.file)],
          ["File size", sticker.file ? formatBytes(sticker.file.bytes) : "—"],
          ["File", sticker.fileName],
        ]}
      />
      <label className="field-label pm-emoji-label" htmlFor="pm-emoji-input">
        Emoji String
      </label>
      {/* Four rows of five: all 20 emoji show at once (owner, 2026-11-21);
          emojiBoxWidth sizes the box for five per row. No line breaks: Enter
          finishes, and the core strips every whitespace. */}
      <div className="pm-emoji-row">
        <Textarea
          ref={boxRef}
          id="pm-emoji-input"
          className={warning === null ? "pm-emoji-input" : "pm-emoji-input tone-warning tone-outline"}
          rows={4}
          spellCheck={false}
          placeholder="Type emoji, or Win+. for the emoji panel"
          defaultValue={sticker.emojiString}
          onInput={(e) => {
            setEmoji(e.currentTarget.value);
            fitHeight();
          }}
        />
        <div className="pm-emoji-side">
          <CopyButton getText={() => boxRef.current!.value} label="Copy the Emoji String to the clipboard" />
          <span className="pm-emoji-count" aria-live="polite">{`${emojiCount(emoji)} / ${EMOJI_MAX}`}</span>
        </div>
      </div>
      <p className="pm-warning-text tone-warning tone-text" aria-live="polite" hidden={warning === null}>
        {warning}
      </p>
      <div className="actions pm-panel-actions">
        <PanelAction label="Edit" onClick={() => actions.edit(sticker)} reason={missingReason} title="Open this sticker's image in the Editor" />
        <PanelAction
          label="Replace…"
          onClick={() => actions.replace(sticker)}
          reason={null}
          title="Replace the image with a valid sticker file; position and emoji stay"
        />
        <PanelAction
          label="Send to pack…"
          onClick={() => actions.send([sticker])}
          reason={sendBlocker([sticker])}
          title="Copy or move this sticker to another pack"
        />
        <PanelAction
          label={
            <>
              {files.button}
              <Icon name="external" />
            </>
          }
          onClick={() => actions.reveal(sticker)}
          reason={missingReason}
          title={files.panelFileTitle}
        />
        <PanelAction label="Delete" onClick={() => actions.remove([sticker])} reason={null} title="Delete this sticker (Delete key)" variant="danger" />
      </div>
    </div>
  );
}

/** Aggregate panel: several stickers; exactly Send to pack and Delete (SPEC §5). */
export function AggregatePanel({ stickers, actions }: { stickers: StickerView[]; actions: PanelActions }) {
  const files = fileManagerText();
  return (
    <div className="pm-aggregate">
      <h2>{`${stickerCountText(stickers.length)} selected`}</h2>
      <Meta rows={[["Combined size", combinedSize(stickers)]]} />
      <div className="actions pm-panel-actions">
        <PanelAction
          label="Send to pack…"
          onClick={() => actions.send(stickers)}
          reason={sendBlocker(stickers)}
          title="Copy or move these stickers to another pack"
        />
        <PanelAction label="Delete" onClick={() => actions.remove(stickers)} reason={null} title="Delete these stickers (Delete key)" variant="danger" />
      </div>
      <p className="muted pm-hint">{files.oneStickerHint}</p>
    </div>
  );
}

/** Thumbnail panel: the same paradigm minus emoji and position (SPEC §5). */
export function ThumbnailPanel({ view, previews, actions }: { view: PackView; previews: Previews; actions: PanelActions }) {
  const files = fileManagerText();
  const name = view.pack.thumbnail;
  const file = view.thumbnailFile;
  const format = thumbnailFormat(name);
  return (
    <div className="pm-thumb-panel">
      <h2>Thumbnail</h2>
      {view.thumbnailMissing && (
        <div className="pm-banner pm-banner-warn tone-warning tone-surface" role="alert">
          <p>{`Missing: ${name} is not in the pack folder.`}</p>
        </div>
      )}
      {file && name ? (
        <>
          <div className="pm-detail-preview">
            <PreviewImage promise={previews.thumbnailOf(view.pack.id, format)} alt="Thumbnail" className="pm-detail-img" />
          </div>
          <Meta
            rows={[
              ["Format", format.toUpperCase()],
              ["Dimensions", dimensionsText(file)],
              ["File size", formatBytes(file.bytes)],
              ["File", name],
            ]}
          />
        </>
      ) : name ? null : (
        <p className="muted">This pack has no thumbnail.</p>
      )}
      <div className="actions pm-panel-actions">
        <PanelAction
          label={name ? "Replace…" : "Create…"}
          onClick={() => actions.editThumbnail()}
          reason={null}
          title="Make this pack's thumbnail in the Editor, from a new image or a copy of a sticker"
        />
        {name ? (
          <PanelAction
            label="Delete"
            onClick={() => actions.removeThumbnail()}
            reason={null}
            title="Delete the thumbnail and its file; the pack's stickers are kept"
            variant="danger"
          />
        ) : null}
        <PanelAction
          label={
            <>
              {files.button}
              <Icon name="external" />
            </>
          }
          onClick={() => actions.revealThumbnail()}
          reason={file ? null : "There is no thumbnail file to show"}
          title={files.panelThumbnailTitle}
        />
      </div>
    </div>
  );
}

/**
 * Content width of the Emoji String box for five emoji per row (owner,
 * 2026-11-21). A textarea wraps by width, not by count, so size it from the
 * measured glyph: EMOJI_BOX_GLYPH_WIDTHS glyph widths fit five per row but not
 * six. Falls back when the glyph cannot be measured (measureEmojiGlyph).
 */
function emojiBoxWidth(fontSize: string, fontFamily: string): number {
  const glyph = measureEmojiGlyph(fontSize, fontFamily);
  return glyph === null ? EMOJI_BOX_FALLBACK_WIDTH : Math.ceil(glyph * EMOJI_BOX_GLYPH_WIDTHS);
}
