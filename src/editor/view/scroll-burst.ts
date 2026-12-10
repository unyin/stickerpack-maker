// A burst of scroll steps on one control is ONE History entry (SPM-118, owner
// decision 2026-12-10). The burst ends after BURST_IDLE_MS without a step on
// that control, when a different control is scrolled, or when `end()` is
// called (the pointer left the control). `touch` returns the burst's id: the
// same id for every step of one burst, a fresh one for the next.

/** Quiet time (ms) after which the next scroll step starts a new burst. */
export const BURST_IDLE_MS = 1000;

export interface BurstTracker {
  /** The id of the burst a step on `control` at `now` belongs to. */
  touch(control: string, now?: number): number;
  /** Close the open burst: the next step starts a new one. */
  end(): void;
}

export function createBurstTracker(idleMs: number = BURST_IDLE_MS): BurstTracker {
  let id = 0;
  let control: string | null = null;
  let last = -Infinity;
  return {
    touch(next, now = performance.now()) {
      if (next !== control || now - last > idleMs) id += 1;
      control = next;
      last = now;
      return id;
    },
    end() {
      control = null;
    },
  };
}
