// The Emoji tab's content (S10, SPM-50): the session's Emoji String in a fixed
// five-row box (SPEC §6 Layout). It never resizes; its internal scrollbar is
// the overflow safety valve only. Validation is warn-only and lands in the
// message row (the controller's commitEmoji says it).
//
// The textarea is UNCONTROLLED on purpose (focus preservation): never give it
// a `value` prop. A layout effect after every render syncs it from the
// session's box, under the same activeElement guard the old refresh() had, so
// a re-render never clobbers half-typed input. SPM-56: it is the shadcn
// Textarea; the fixed five-row height stays the app's own (.editor-emoji-input).
import { useLayoutEffect, useRef } from "react";
import { Textarea } from "../../components/ui/textarea";
import { editorController as controller } from "../../editor/app/editor-controller";
import { Tip } from "../../components/Tip";
import { blockedTitle } from "./titles";

const EMOJI_STEM = "Emoji String";

export function EmojiPanel() {
  const input = useRef<HTMLTextAreaElement>(null);
  const busy = controller.busy;
  const emoji = controller.emoji;
  // A blocked box (a gone or other-Library origin) stays visible, disabled with
  // its reason as the tooltip (§2).
  const block = emoji?.blocked ?? null;
  useLayoutEffect(() => {
    const box = input.current;
    // Like today's pass, nothing runs with no session open.
    if (!box || !controller.session) return;
    // What the session's box holds now; the typed text wins while the box has focus.
    if (emoji && document.activeElement !== box) box.value = emoji.value;
    // A just-committed string wins over the box's own value and is dropped
    // here, unguarded: today's commit wrote it straight into the input. The
    // consume of a pending value is silent (plan.md contract #4): no notify.
    if (controller.emojiDraft !== null) {
      box.value = controller.emojiDraft;
      controller.emojiDraft = null;
    }
  });
  return (
    <>
      <label className="editor-emoji-label" htmlFor="editor-emoji-input">
        {EMOJI_STEM}
      </label>
      <Tip
        text={blockedTitle(
          EMOJI_STEM,
          block?.message || null,
          `${EMOJI_STEM} — Enter or leaving the box commits it; 1–20 emoji (a warning shows past 20), empty allowed`,
        )}
      >
        <Textarea
          ref={input}
          className="editor-emoji-input"
          id="editor-emoji-input"
          rows={5}
          spellCheck={false}
          aria-label={EMOJI_STEM}
          disabled={busy || emoji === null || block !== null}
          onKeyDown={(e) => {
            // Enter commits and gives up focus, so the editor's shortcuts work at
            // once (the house rule); a textarea must never take a newline here.
            if (e.key !== "Enter" || e.shiftKey) return;
            e.preventDefault();
            e.currentTarget.blur(); // the blur handler commits
          }}
          onBlur={(e) => void controller.commitEmoji(e.currentTarget.value)}
        />
      </Tip>
      <p className="editor-hint muted">
        1–20 emoji — a warning shows past 20; empty is allowed. The box holds five rows and never resizes.
      </p>
    </>
  );
}
