// The unsaved-changes guard on window close and app quit (SPM-115, SPEC §6):
// its decisions, pure and free of Tauri/DOM so they are unit-tested
// (tests/quit-guard.test.ts). src/quit-guard.ts wires them to the Rust side
// and to the Editor's existing question.

/** What an incoming close/quit request needs from the front end. */
export type QuitRequestOutcome =
  /** Ask: show the Editor's unsaved-changes question, and answer Rust with it. */
  | { readonly kind: "ask" }
  /** Nothing is unsaved (or the request is stale): let Rust close or quit at once. */
  | { readonly kind: "proceed" }
  /** A question is already up for an earlier request: this one changes nothing. */
  | { readonly kind: "ignore" };

/**
 * The Editor's unsaved-changes flag as Rust must see it: one session at a
 * time, and with none open there is nothing to lose, so the app closes and
 * quits exactly as it did before the guard existed.
 */
export function quitGuardDirty(session: { readonly isDirty: boolean } | null): boolean {
  return session !== null && session.isDirty;
}

/**
 * What the guard does with one held request from Rust. Rust only holds a
 * request while it believes there is something to ask about, but the flag
 * reaches it asynchronously, so the front end decides again from the session
 * in front of it: a request that arrives after the changes were saved or
 * discarded proceeds without a question.
 */
export function quitGuardOutcome(dirty: boolean, asking: boolean): QuitRequestOutcome {
  if (asking) return { kind: "ignore" };
  return dirty ? { kind: "ask" } : { kind: "proceed" };
}

/**
 * The question's answer as the guard's: **Discard** (the question's action,
 * the destructive one) discards the changes and lets the close or quit
 * happen; **Keep editing**, its safe default, and Esc, leave the app open
 * with the session untouched.
 */
export function quitGuardAnswer(discard: boolean): "proceed" | "stay" {
  return discard ? "proceed" : "stay";
}
