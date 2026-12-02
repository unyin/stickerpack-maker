// The text-editing overlay (ADR-0005: Konva's documented pattern): a
// <textarea> laid over the canvas where the text layer is, styled with the
// layer's font, size and colour. Focus stays in the textarea while typing,
// so the Editor's shortcuts (Delete, undo/redo, Esc) act on the text, never
// on the layers: the Editor's keydown handler skips TEXTAREA targets, and
// the textarea's own Ctrl+Z is the browser's text undo.
//
// Enter commits, Shift+Enter starts a new line, Esc cancels; clicking
// elsewhere (blur) commits. The text is rendered in Rust once committed.
// The one style the overlay cannot show is the outline (SPM-18): a Rust
// stroke on the glyph outlines, it appears on the committed canvas render,
// not while typing — a deliberate omission (SPEC §6), not an oversight.
//
// SPM-87: a blur to one of the Text tab's style controls PARKS the edit
// instead of committing it — the overlay stays open and unfocused while the
// control restyles the text being edited, and the control hands focus back
// (refocus) so typing continues. Every other blur commits as before.
import { overlayFontFamily, type OverlayPlacement } from "./geometry";

/** The style fields the overlay can show; the outline is a Rust stroke, committed render only (SPEC §6). */
export interface OverlayStyle {
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly color: string;
}

export interface TextEditRequest extends OverlayStyle {
  readonly text: string;
  /** Line spacing in px at scale 1 (the Rust layout's), or null for CSS `normal`. */
  readonly lineHeight: number | null;
  readonly placement: OverlayPlacement;
}

export interface TextEditHandlers {
  /** The edited text (may be blank: the caller decides what that means). */
  commit(text: string): void;
  cancel(): void;
  /**
   * True when a blur to `target` parks the edit instead of committing it:
   * the target is one of the Text tab's style controls (SPM-87).
   */
  parks?(target: EventTarget | null): boolean;
}

/** The typing overlay's class: how the stage tells it from any other textarea (SPM-90). */
export const TEXT_EDIT_CLASS = "editor-text-edit";

export class TextEditOverlay {
  private textarea: HTMLTextAreaElement | null = null;
  /** The open overlay's commit/cancel decision, so a view-driven commit ends it the same way. */
  private finish: ((commit: boolean) => void) | null = null;
  /** Marks the open overlay as decided, so removing it (blur) does not commit. */
  private settle: (() => void) | null = null;
  /** True while the open overlay lost focus to a Text-tab style control (SPM-87). */
  private parked = false;
  /** The style the open overlay shows now: the live-restyle guard. */
  private shownStyle: OverlayStyle | null = null;

  /**
   * `onWheel` gets the wheel events that land on the open overlay: it sits
   * above the canvas, so without it the wheel would not zoom while the
   * pointer is over the text.
   */
  constructor(
    private readonly host: HTMLElement,
    private readonly onWheel: (e: WheelEvent) => void,
  ) {}

  get isOpen(): boolean {
    return this.textarea !== null;
  }

  /** True when the open overlay lost focus to a Text-tab style control (SPM-87). */
  get isParked(): boolean {
    return this.parked;
  }

  /** True when `target` is the open overlay's own textarea: a press there is typing, not a click elsewhere. */
  owns(target: EventTarget | null): boolean {
    return this.textarea !== null && target === this.textarea;
  }

  /** Open the overlay (closing any open one without a decision) and focus it. */
  open(request: TextEditRequest, handlers: TextEditHandlers): void {
    this.close();
    const area = document.createElement("textarea");
    area.className = TEXT_EDIT_CLASS;
    area.value = request.text;
    area.spellcheck = false;
    area.setAttribute("aria-label", "Text");
    area.wrap = "off";
    Object.assign(area.style, {
      fontFamily: overlayFontFamily(request.fontFamily),
      fontSize: `${request.fontSize}px`,
      lineHeight: request.lineHeight === null ? "normal" : `${request.lineHeight}px`,
      color: request.color,
    });
    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      const text = area.value;
      if (this.textarea === area) this.close();
      if (commit) handlers.commit(text);
      else handlers.cancel();
    };
    this.finish = finish;
    this.settle = () => (done = true);
    area.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
      } else if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        finish(true);
      }
    });
    area.addEventListener("blur", (e) => {
      // A blur to a Text-tab style control parks the edit (SPM-87): the
      // overlay stays open and unfocused while the control restyles the text
      // being edited. Any other blur commits, as it always did.
      if (handlers.parks?.(e.relatedTarget)) {
        this.parked = true;
        return;
      }
      finish(true);
    });
    area.addEventListener("focus", () => (this.parked = false)); // clicking back in resumes typing
    area.addEventListener("input", () => this.fit(area));
    area.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault(); // zoom the canvas, never scroll the text box
        this.onWheel(e);
      },
      { passive: false },
    );
    this.host.appendChild(area);
    this.textarea = area;
    this.shownStyle = { fontFamily: request.fontFamily, fontSize: request.fontSize, color: request.color };
    this.place(request.placement);
    this.fit(area);
    area.focus();
    area.select();
  }

  /** Commit the open edit as the blur would (SPM-87): a press outside the overlay, or a style control handing focus outside its cluster, ends it. */
  commitOpen(): void {
    this.finish?.(true);
  }

  /** Cancel the open edit as Esc does (SPM-87): a parked edit's Esc path, which no key inside the textarea owns. */
  cancelOpen(): void {
    this.finish?.(false);
  }

  /**
   * Hand focus back to the open textarea after a style control restyled the
   * text being edited (SPM-87), with the caret where it was — not a fresh
   * selection — so typing continues.
   */
  refocus(): void {
    const area = this.textarea;
    if (!area) return;
    this.parked = false;
    area.focus();
  }

  /**
   * Restyle the open overlay live, as the text controls change the pending
   * edit style (SPM-87): family, size and colour, re-fitted when the metrics
   * change. The style the overlay shows is tracked here (the CSSOM would
   * re-serialise the colours, so the DOM is no guard), so an unchanged style
   * costs nothing. The line height falls back to CSS `normal` on a family or
   * size change, because the new metrics are unknown until Rust renders the
   * text — the same accepted approximation as a new text's overlay (SPEC §6).
   * The outline never shows here: it is a Rust stroke on the committed render.
   */
  restyle(style: OverlayStyle): void {
    const area = this.textarea;
    const shown = this.shownStyle;
    if (!area || !shown) return;
    const metrics = shown.fontFamily !== style.fontFamily || shown.fontSize !== style.fontSize;
    if (!metrics && shown.color === style.color) return;
    this.shownStyle = { fontFamily: style.fontFamily, fontSize: style.fontSize, color: style.color };
    Object.assign(area.style, {
      fontFamily: overlayFontFamily(style.fontFamily),
      fontSize: `${style.fontSize}px`,
      color: style.color,
      ...(metrics ? { lineHeight: "normal" } : {}),
    });
    if (metrics) this.fit(area);
  }

  /** Move the open overlay, e.g. when the view is panned or zoomed while typing. */
  place(p: OverlayPlacement): void {
    if (!this.textarea) return;
    const centre = p.centred ? " translate(-50%, -50%)" : "";
    Object.assign(this.textarea.style, {
      left: `${p.left}px`,
      top: `${p.top}px`,
      transform: `rotate(${p.rotation}deg) scale(${p.scale})${centre}`,
    });
  }

  /** Remove the overlay without committing or cancelling. */
  close(): void {
    const area = this.textarea;
    this.settle?.();
    this.settle = null;
    this.finish = null;
    this.parked = false;
    this.shownStyle = null;
    this.textarea = null;
    area?.remove();
  }

  /** Grow the textarea to its content (in unscaled px; the CSS transform scales it). */
  private fit(area: HTMLTextAreaElement): void {
    area.style.width = "0px";
    area.style.height = "0px";
    const em = parseFloat(area.style.fontSize) || 16;
    area.style.width = `${area.scrollWidth + em / 2}px`;
    area.style.height = `${area.scrollHeight}px`;
  }
}
