// The note under the unsaved-changes question's Discard button (SPM-115, owner
// 2026-12-09): "Press ⌘Q a second time to quit". It is on screen only while a
// QUIT is the request that question is asking about, and it has to arrive on a
// question that is ALREADY open (the Editor's own, or a close's) the moment the
// quit does — no second dialog, no re-open. So the note is not passed into the
// dialog when it opens: it is a small observable fact the dialog's one note
// element subscribes to (src/react/quit-note.tsx), and src/quit-guard.ts is its
// only writer.
//
// Module state, no Tauri and no DOM, so a unit test can drive it.

let visible = false;
const listeners = new Set<() => void>();

/** Whether a quit is waiting under the question on screen. */
export function quitNoteVisible(): boolean {
  return visible;
}

/**
 * Say whether a quit is waiting under the question on screen. Idempotent: the
 * listeners hear about a change only, so a repeat request under the same quit
 * re-renders nothing.
 */
export function setQuitNoteVisible(next: boolean): void {
  if (next === visible) return;
  visible = next;
  for (const listener of listeners) listener();
}

/** Subscribe to changes of the note; returns the unsubscribe. */
export function subscribeQuitNote(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
