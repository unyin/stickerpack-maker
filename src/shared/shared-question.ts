// One question at a time (SPM-115, SPEC §6; owner 2026-12-09): the Editor's
// Unsaved changes question is asked from four places — Close, Open instead,
// the Pack Manager's open, and the close/quit guard — and any two of them can
// meet. An asker that arrives while the question is up joins the open one
// instead of stacking an identical question on top, and the one answer answers
// every asker: the sharing of a promise, not a new dialog.

/**
 * Wrap `ask` so that its question is one at a time: while a call is in flight,
 * a further call returns that same promise — so one answer reaches every
 * asker, and no second copy of the question opens. The next call after it
 * resolves asks afresh.
 *
 * The slot is cleared before any asker sees the answer, so the flows that
 * resume from it (a discard that ends the session, a close or quit) can ask
 * again without joining a question that has already closed.
 */
export function sharedQuestion<T>(ask: () => Promise<T>): () => Promise<T> {
  let inFlight: Promise<T> | null = null;
  return (): Promise<T> => {
    if (inFlight) return inFlight;
    const question = ask();
    inFlight = question.then(
      (answer) => {
        inFlight = null;
        return answer;
      },
      (error: unknown) => {
        inFlight = null;
        throw error;
      },
    );
    return inFlight;
  };
}
