// The restyles that scroll steps queue while an earlier scroll restyle is still drawing
// (SPM-118). Each entry carries the layers it was aimed at when the step arrived and its
// own scroll burst, so it replays as the History entry it would have been. Only consecutive
// steps of one burst on the same session and layers merge (the newest value of each key
// wins); anything else keeps its place in the order.
import type { NextStyle } from "../model/text";

export interface QueuedRestyle {
  /** The session the step was aimed at: a replay in another session drops it. */
  session: object;
  ids: readonly string[];
  patch: Partial<NextStyle>;
  burst: string | null;
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

/** Append `entry`, merging it into the last one when that is the same burst on the same session and layers. */
export function enqueueRestyle(queue: QueuedRestyle[], entry: QueuedRestyle): void {
  const last = queue[queue.length - 1];
  if (last && entry.burst !== null && last.burst === entry.burst && last.session === entry.session && sameIds(last.ids, entry.ids)) {
    last.patch = { ...last.patch, ...entry.patch };
    return;
  }
  queue.push({ ...entry });
}
