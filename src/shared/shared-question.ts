// One question at a time (SPM-115, SPEC §6; owner 2026-12-09): the Editor's
// Unsaved changes question is asked from four places — Close, Open instead,
// the Pack Manager's open, and the close/quit guard — and any two of them can
// meet. An asker that arrives while the question is up joins the open one
// instead of stacking an identical question on top, and the one answer answers
// every asker: the sharing of a promise, not a new dialog.
//
// The Editor's two questions — Unsaved changes and "Sticker no longer exists" —
// share one slot between them (`sharedQuestionSlot`), because the rule is that
// no two of them are ever on screen: a close or quit that arrives under either
// joins that one, with its own wording, rather than opening the other kind
// above it.

/** The one open question, if any: what every asker of a slot shares. */
interface Slot<T> {
  open: Promise<T> | null;
}

/**
 * The question `ask` opens, or the one already open in `slot`. The slot is
 * cleared before any asker sees the answer, so the flows that resume from it (a
 * discard that ends the session, a close or quit) can ask again without joining
 * a question that has already closed. A question that fails frees the slot too.
 */
function askOnce<T>(slot: Slot<T>, ask: () => Promise<T>): Promise<T> {
  if (slot.open) return slot.open;
  const question = ask();
  slot.open = question.then(
    (answer) => {
      slot.open = null;
      return answer;
    },
    (error: unknown) => {
      slot.open = null;
      throw error;
    },
  );
  return slot.open;
}

/**
 * Wrap `ask` so that its question is one at a time: while a call is in flight,
 * a further call returns that same promise — so one answer reaches every
 * asker, and no second copy of the question opens. The next call after it
 * resolves asks afresh.
 */
export function sharedQuestion<T>(ask: () => Promise<T>): () => Promise<T> {
  const slot: Slot<T> = { open: null };
  return (): Promise<T> => askOnce(slot, ask);
}

/**
 * Several questions of different kinds with one slot between them: while any
 * one of them is open, a call for another kind returns that open question's
 * promise rather than opening a second question, so no two of them are ever on
 * screen together and the one answer answers the askers of both. Each kind
 * keeps its own wording, because each still opens its own question.
 */
export function sharedQuestionSlot<T, K extends string>(
  asks: Readonly<Record<K, () => Promise<T>>>,
): Record<K, () => Promise<T>> {
  const slot: Slot<T> = { open: null };
  const shared = {} as Record<K, () => Promise<T>>;
  for (const kind of Object.keys(asks) as K[]) {
    shared[kind] = (): Promise<T> => askOnce(slot, asks[kind]);
  }
  return shared;
}
