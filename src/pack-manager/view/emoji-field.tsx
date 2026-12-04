// What the detail panel's Emoji String box and the Upload list's boxes share
// (SPEC §5): measuring an emoji glyph, the save-on-change / Enter-ends-the-edit
// wiring, and the copy button with its feedback.
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Icon } from "../../react/Icon";
import { Tip } from "../../components/Tip";
import { useMounted } from "../../react/use-mounted";

const COPY_TITLE = "Copy to clipboard";

/** Ordinary single-codepoint emoji drawn by the emoji font; no flags (two boxed letters in Segoe UI Emoji) or VS16 sequences (text-style base glyph). */
const EMOJI_WIDTH_SAMPLES = ["😀", "👍", "🤔", "😎"];

/** A measured glyph outside these multiples of the font size is not a real measurement (see measureEmojiGlyph). */
const EMOJI_GLYPH_MIN_RATIO = 0.8;
const EMOJI_GLYPH_MAX_RATIO = 1.6;

/**
 * The width of one emoji glyph in the given font, or null when it cannot be
 * measured. An emoji font draws its glyphs at one width, but the width differs
 * between fonts (Segoe UI Emoji, Noto, Twemoji), so measure a few ordinary
 * emoji in the box's own font and take the widest. A canvas that rejects the
 * font measures in its 10px default, so a glyph far narrower than the font
 * size (or far wider: it would overflow) is not a real measurement.
 */
export function measureEmojiGlyph(fontSize: string, fontFamily: string): number | null {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return null;
  ctx.font = `${fontSize} ${fontFamily}`;
  const widest = Math.max(...EMOJI_WIDTH_SAMPLES.map((e) => ctx.measureText(e).width));
  const size = parseFloat(fontSize);
  return widest >= size * EMOJI_GLYPH_MIN_RATIO && widest <= size * EMOJI_GLYPH_MAX_RATIO ? widest : null;
}

/**
 * The ref of an Emoji String box, wired as the box's own handlers were: it
 * saves when it changes (blur), and Enter ends the edit (the core strips
 * everything that is not an emoji, so there are no line breaks to type). React's
 * `onChange` fires per keystroke, so this listens to the native `change` event
 * instead. `save` is read through a ref, so a re-render neither re-subscribes
 * the listeners nor leaves one calling a stale closure.
 */
export function useEmojiSave(save: (value: string) => void) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  });
  useEffect(() => {
    const input = inputRef.current!;
    const changed = (): void => latest.current(input.value);
    const pressed = (e: KeyboardEvent): void => {
      if (e.key === "Enter") {
        e.preventDefault(); // no line breaks in an Emoji String
        input.blur();
      }
    };
    input.addEventListener("change", changed);
    input.addEventListener("keydown", pressed);
    return () => {
      input.removeEventListener("change", changed);
      input.removeEventListener("keydown", pressed);
    };
  }, []);
  return inputRef;
}

/**
 * The small square icon-only copy button of an Emoji String, and its polite
 * live region (the icon swap alone is invisible to screen readers), as one
 * fragment so a caller places them where the two nodes went before. `getText`
 * reads the box's value when the button is pressed; `label` is its accessible
 * name. Briefly shows the copy result: check icon and a green button on
 * success, a red button on failure.
 */
export function CopyButton({ getText, label }: { getText: () => string; label: string }) {
  // `flash`: the feedback showing, null once it has restored to the plain button.
  const [flash, setFlash] = useState<{ text: string; ok: boolean } | null>(null);
  // Per button, like the node it restores. Unmounting clears the pending timer
  // and stops the clipboard's answer from setting state, so a dialog closed
  // mid-flash never writes a component that is gone.
  const live = useMounted();
  const restore = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    return () => {
      clearTimeout(restore.current);
    };
  }, []);
  const show = (text: string, ok: boolean): void => {
    if (!live.current) return;
    clearTimeout(restore.current); // a second click restarts the timer instead of leaving "Copied" stuck
    setFlash({ text, ok });
    restore.current = setTimeout(() => setFlash(null), 1200);
  };
  return (
    <>
      <Tip text={flash === null ? COPY_TITLE : flash.text}>
        <Button
          variant={flash === null ? "outline" : flash.ok ? "success" : "destructive"}
          className="pm-copy"
          type="button"
          aria-label={label}
          onClick={() => {
            void navigator.clipboard.writeText(getText()).then(
              () => show("Copied", true),
              () => show("Copy failed", false),
            );
          }}
        >
          <Icon name={flash !== null && flash.ok ? "check" : "copy"} />
        </Button>
      </Tip>
      <span className="sr-only" role="status">
        {flash === null ? null : flash.text}
      </span>
    </>
  );
}
