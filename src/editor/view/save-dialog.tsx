// The Editor's save dialogs (SPEC §6 Save, SPM-10/12): where the image goes
// and the format, PNG or WEBP, per save. A session opened with the Pack
// Manager's Edit offers, at the top, to replace that sticker (the default) or
// to save as a new sticker; a session from an image file only saves new
// stickers, into the pack chosen in the pack picker (owner decisions
// 2026-11-22); a Thumbnail mode session (SPM-12) saves the pack's thumbnail,
// the pack itself already chosen. Saving itself runs in `submit`, so a
// refusal can stay in the dialog. The pack picker is the Pack Manager's
// (PackPickerField), and its styles come with it.
//
// Both dialogs are React bodies of the shared dialog (src/react/app-dialog
// .tsx). The body owns its state; the dialog's Save button is the dialog's,
// so its disabled state and its reason are synced through the handle, and the
// button's press lands back on the body's own `save` through the ref.
import "../../pack-manager/pack-manager.css";
import "../editor.css";
import { createRef, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Tip } from "../../components/Tip";
import { errorMessage } from "../../ui";
import { openDialog, type DialogHandle } from "../../react/app-dialog";
import { loadPackView, stickerFilePresent, type PackSummary, type PackView } from "../../pack-manager/api";
import { PackPickerField, type PackPickerHandle } from "../../pack-manager/view/dialogs";
import { initialFocus } from "../../pack-manager/model/pack-memory";
import type { ConstraintSet } from "../model/constraints";
import { FORMAT_LABEL, replaceLabel, resolveOrigin, type OriginLookup, type OriginNow, type SaveFormat } from "../save";
import type { StickerOrigin } from "../../shared/sticker-origin";
import type { ThumbnailOrigin } from "../../shared/thumbnail-origin";

/**
 * The PNG/WEBP toggle row, shared by the sticker and thumbnail save dialogs:
 * one radio group set to `format`. The pair renders as a segmented control
 * (SPEC §6 Save, owner 2026-11-25) — one rectangle split into two tinted
 * halves — while the radios underneath stay the real control, so arrow keys,
 * tab order and the screen-reader semantics are unchanged.
 */
function FormatToggle({ format, onChange }: { format: SaveFormat; onChange: (format: SaveFormat) => void }) {
  return (
    <div className="editor-save-format" role="radiogroup" aria-label="Format">
      {(["png", "webp"] as const).map((value) => (
        // Visually hidden but focusable: sr-only keeps the radio in the tab order
        // and in the group; its label paints the state.
        <label className="editor-format-half" key={value}>
          <input
            type="radio"
            name="save-format"
            value={value}
            className="sr-only"
            checked={format === value}
            onChange={() => onChange(value)}
          />
          {FORMAT_LABEL[value]}
        </label>
      ))}
    </div>
  );
}

/** The note under the format toggle, the same in both dialogs. */
function formatHint(limit: string): string {
  return `PNG keeps every pixel. WEBP is smaller: it keeps every pixel when that fits in ${limit}, and otherwise lowers the quality only as far as the limit needs.`;
}

/** Where the save goes: over the origin sticker, or a new sticker in a pack. */
export type SaveChoice = { readonly format: SaveFormat } & (
  | { readonly kind: "replace"; readonly origin: StickerOrigin; readonly now: OriginNow }
  | { readonly kind: "new"; readonly pack: PackSummary }
);

export interface SaveDialogOptions {
  readonly constraints: ConstraintSet;
  /** The format to start on when there is no origin sticker to take it from. */
  readonly format: SaveFormat;
  /** The sticker this session edits (opened with Edit), or null. */
  readonly origin: StickerOrigin | null;
  /**
   * The Emoji String a new sticker would carry (the Emoji tab's value,
   * SPM-15); "" shows the without-emoji hint. The view pass (D3) restyles
   * this dialog; the hint's condition is data, not layout.
   */
  readonly emojiString: string;
  /**
   * Save with the choice. Resolve null to close the dialog, or a line to
   * show in it while it stays open (e.g. "Not saved: …"). A rejection shows
   * its message and the dialog stays open too.
   */
  submit(choice: SaveChoice, setFormat: (format: SaveFormat) => void): Promise<string | null>;
}

/**
 * Where the origin sticker is now, or why it cannot be replaced: the ONE
 * lookup the save dialog (Replace gone, SPEC §6), the Editor's clean-close
 * warning (owner decision 2026-11-23) and the quit guard (SPM-115) all ask, so
 * they can never disagree. Three-way (SPM-124): the sticker is there, is there
 * with its file missing from the Library folder (Rust looks at the folder
 * fresh; the pack view's Missing flag is only as new as the last explicit
 * check), or is gone.
 */
export async function originNow(origin: StickerOrigin): Promise<OriginLookup> {
  // Never look an old Library's pack id up in the new one.
  if (origin.otherLibrary) return resolveOrigin(origin, null);
  let view: PackView;
  try {
    view = await loadPackView(origin.packId);
  } catch {
    return resolveOrigin(origin, null); // the pack is gone (or unreadable)
  }
  const row = view.stickers.find((s) => s.id === origin.stickerId);
  if (!row) return resolveOrigin(origin, view);
  let filePresent: boolean;
  try {
    filePresent = await stickerFilePresent(origin.stickerId);
  } catch {
    filePresent = !row.missing; // the fresh look failed: the last check's word stands
  }
  return resolveOrigin(origin, view, filePresent);
}

/** What a save dialog's body exposes its orchestrator: its own Save. */
interface SaveBodyHandle {
  save(): Promise<boolean>;
}

/** Open the save dialog; resolves when it closes (what happened is `submit`'s to report). */
export async function saveDialog(options: SaveDialogOptions): Promise<void> {
  const body = createRef<SaveBodyHandle>();
  const handle = openDialog<"save" | "cancel">(
    "Save sticker",
    (opened) => <StickerSaveBody ref={body} handle={opened} options={options} />,
    [
      { label: "Save", value: "save", variant: "primary", action: () => body.current?.save() ?? Promise.resolve(false) },
      { label: "Cancel", value: "cancel" },
    ],
    "cancel",
    // The body takes the focus itself, once the origin lookup and the pack list
    // have answered: Save when a pack is already chosen, else the pack field
    // (SPEC §6 Save).
    { initialFocus: () => false },
  );
  await handle.result;
}

/** The sticker save dialog's body: the Replace/new choice, the pack picker, the format and the message line. */
function StickerSaveBody({
  ref,
  handle,
  options,
}: {
  ref?: Ref<SaveBodyHandle>;
  handle: DialogHandle<"save" | "cancel">;
  options: SaveDialogOptions;
}) {
  const { origin } = options;
  const [target, setTarget] = useState<"replace" | "new">(origin === null ? "new" : "replace");
  const [format, setFormat] = useState<SaveFormat>(options.format);
  /** Where the origin sticker is now (a replace's slot), or null while checking. */
  const [now, setNow] = useState<OriginNow | null>(null);
  /** Why the origin sticker cannot be replaced (SPEC §6): Replace is disabled and Save as a new sticker selected. */
  const [gone, setGone] = useState<string | null>(null);
  const [pack, setPack] = useState<PackSummary | null>(null);
  const [message, setMessage] = useState("");
  const picker = useRef<PackPickerHandle>(null);
  /** A format picked by hand is never overridden by the origin sticker's own. */
  const picked = useRef(false);
  const replacing = target === "replace" && origin !== null;
  const limit = `${options.constraints.maxKilobytes} KB`;
  const emojiHint = options.emojiString === "" ? "without emoji" : "with its emoji";

  // Why Save is disabled (SPEC §2: a disabled control shows the reason), or null.
  useEffect(() => {
    const save = handle.buttons.get("save");
    if (!save) return;
    const why = !replacing
      ? pack === null
        ? "Choose a pack to save into"
        : null
      : now === null
        ? "Checking the sticker…"
        : null;
    save.disabled = why !== null;
    save.title = why ?? "";
  }, [replacing, pack, now]);

  // The initial focus on Save waits for the render that enables it: the start
  // state below lands in the same tick as the focus, and a still-disabled
  // button would refuse it, leaving the focus nowhere (SPM-107/G8). A Save that
  // stays blocked (the origin is gone) hands the focus to the pack field.
  const [focusSave, setFocusSave] = useState(false);
  useEffect(() => {
    if (!focusSave) return;
    setFocusSave(false);
    const save = handle.buttons.get("save");
    if (save && !save.disabled) save.focus();
    else picker.current?.focus();
  }, [focusSave]);

  // The dialog's start state, once: where the origin sticker is now, and the
  // pack list's remembered pack. Then the initial focus (SPEC §6 Save).
  useEffect(() => {
    let live = true;
    void (async () => {
      const [found] = await Promise.all([
        origin === null ? Promise.resolve(null) : originNow(origin),
        picker.current!.loaded(),
      ]);
      if (!live) return;
      if (found && "gone" in found) {
        // Never write to another slot: only a new sticker is left (owner decision 2026-11-22).
        setGone(found.gone);
        setTarget("new");
        setMessage(found.gone);
      } else if (found) {
        setNow(found);
        // A replace keeps the sticker's format unless changed here (not overriding a pick made meanwhile).
        if (!picked.current) setFormat(found.format);
      }
      if (replacing || initialFocus("save", picker.current!.selected() !== null) === "submit") {
        setFocusSave(true);
      } else picker.current!.focus();
    })();
    return () => {
      live = false;
    };
  }, []);

  const save = async (): Promise<boolean> => {
    let choice: SaveChoice;
    if (replacing && origin && now !== null) choice = { kind: "replace", origin, now, format };
    else {
      const chosen = picker.current!.selected();
      if (replacing || !chosen) return false;
      choice = { kind: "new", pack: chosen, format };
    }
    setMessage("");
    try {
      const stay = await options.submit(choice, setFormat);
      if (stay !== null) {
        setMessage(stay);
        return false;
      }
      return true;
    } catch (err) {
      setMessage(errorMessage(err));
      return false;
    }
  };
  useImperativeHandle(ref, () => ({ save }));

  return (
    <>
      {origin !== null ? (
        <div className="editor-save-target" role="radiogroup" aria-label="Save as">
          {/* A disabled Replace shows why (SPEC §2): the styled tip, carried by
              the label, which stays hoverable while the radio it wraps is the
              disabled control. */}
          <Tip text={gone ?? undefined}>
            <label className="pm-check">
              <input
                type="radio"
                name="save-target"
                value="replace"
                checked={replacing}
                disabled={gone !== null}
                onChange={() => setTarget("replace")}
              />{" "}
              <span>{replaceLabel(now ?? origin)}</span>
            </label>
          </Tip>
          <label className="pm-check">
            <input type="radio" name="save-target" value="new" checked={!replacing} onChange={() => setTarget("new")} />{" "}
            Save as a new sticker
          </label>
        </div>
      ) : null}
      <div className="editor-save-pack" hidden={replacing}>
        <p className="field-label">Pack</p>
        <PackPickerField
          ref={picker}
          onChange={() => setPack(picker.current?.selected() ?? null)}
          onError={setMessage}
        />
        <p className="muted pm-hint">{`The sticker goes to the end of the pack, ${emojiHint}.`}</p>
      </div>
      <p className="field-label">Format</p>
      <FormatToggle
        format={format}
        onChange={(next) => {
          picked.current = true;
          setFormat(next);
        }}
      />
      <p className="muted pm-hint">{formatHint(limit)}</p>
      <div className="message" role="alert">
        {message}
      </div>
    </>
  );
}

export interface ThumbnailSaveOptions {
  readonly constraints: ConstraintSet; // THUMBNAIL
  readonly format: SaveFormat;
  /** The pack whose thumbnail this session saves into. */
  readonly origin: ThumbnailOrigin;
  submit(choice: { readonly format: SaveFormat }, setFormat: (format: SaveFormat) => void): Promise<string | null>;
}

/**
 * Open the thumbnail save dialog (SPM-12): the pack is already chosen (the
 * session's origin), so it shows the pack's current title and only the format
 * is picked. Saving runs in `submit` like the sticker dialog's, so a refusal
 * stays in the dialog.
 */
export async function thumbnailSaveDialog(options: ThumbnailSaveOptions): Promise<void> {
  const body = createRef<SaveBodyHandle>();
  const handle = openDialog<"save" | "cancel">(
    "Save thumbnail",
    (opened) => <ThumbnailSaveBody ref={body} handle={opened} options={options} />,
    [
      { label: "Save", value: "save", variant: "primary", action: () => body.current?.save() ?? Promise.resolve(false) },
      { label: "Cancel", value: "cancel" },
    ],
    "cancel",
  );
  await handle.result;
}

/** The thumbnail save dialog's body: the pack's current title, the format and the message line. */
function ThumbnailSaveBody({
  ref,
  handle,
  options,
}: {
  ref?: Ref<SaveBodyHandle>;
  handle: DialogHandle<"save" | "cancel">;
  options: ThumbnailSaveOptions;
}) {
  const { origin } = options;
  /** Why Save is disabled (SPEC §2: the reason shows in its tooltip), or null. */
  const stopped = origin.otherLibrary ? "The pack belongs to the Library used before, so the thumbnail cannot be saved." : null;
  // The pack's title as the session took it, replaced by the current one once
  // the open lookup answers (like the sticker dialog's Replace label).
  const [title, setTitle] = useState(origin.packTitle);
  const [blocked, setBlocked] = useState<string | null>(stopped);
  const [format, setFormat] = useState<SaveFormat>(options.format);
  const [message, setMessage] = useState(stopped ?? "");
  const limit = `${options.constraints.maxKilobytes} KB`;

  useEffect(() => {
    const save = handle.buttons.get("save");
    if (!save) return;
    save.disabled = blocked !== null;
    save.title = blocked ?? "";
  }, [blocked]);

  // Look the pack up (never an old Library's id), showing its current title.
  useEffect(() => {
    if (origin.otherLibrary) return;
    let live = true;
    void (async () => {
      try {
        const view = await loadPackView(origin.packId);
        if (!live) return;
        setTitle(view.pack.title);
        // The pack is inherently chosen: Save starts focused, like the sticker
        // dialog with a pack pre-chosen, so Enter saves at once.
        handle.buttons.get("save")?.focus();
      } catch {
        if (!live) return;
        const reason = `The pack “${origin.packTitle}” no longer exists, so the thumbnail cannot be saved.`;
        setBlocked(reason);
        setMessage(reason);
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const save = async (): Promise<boolean> => {
    setMessage("");
    try {
      const stay = await options.submit({ format }, setFormat);
      if (stay !== null) {
        setMessage(stay);
        return false;
      }
      return true;
    } catch (err) {
      setMessage(errorMessage(err));
      return false;
    }
  };
  useImperativeHandle(ref, () => ({ save }));

  return (
    <>
      <div className="editor-save-pack">
        <p className="field-label">Pack</p>
        <p>{`“${title}”`}</p>
      </div>
      <p className="field-label">Format</p>
      <FormatToggle format={format} onChange={setFormat} />
      <p className="muted pm-hint">{formatHint(limit)}</p>
      <div className="message" role="alert">
        {message}
      </div>
    </>
  );
}
