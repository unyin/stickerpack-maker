import { useSyncExternalStore } from "react";
import { quitNoteVisible, subscribeQuitNote } from "../shared/quit-note";

/**
 * The line under the unsaved-changes question's Discard button (SPM-115, owner
 * 2026-12-09): a second quit press quits at once, so the question says so. It
 * reads src/shared/quit-note.ts, which only the quit guard writes, so a quit
 * that joins a question already on screen makes the note appear in place.
 *
 * Look: the app's own hint text — the muted tone the other dialogs' hint lines
 * use (var(--muted), measured 5.9:1 on the dialog in Light and 7.2:1 in Dark).
 * Nothing at all when the held request is not a quit.
 */
export function QuitNote() {
  const visible = useSyncExternalStore(subscribeQuitNote, quitNoteVisible);
  if (!visible) return null;
  return (
    <p className="m-0 text-xs whitespace-nowrap text-muted-foreground" data-slot="quit-note">
      Press ⌘Q a second time to quit
    </p>
  );
}
