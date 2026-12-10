// The queue of scroll restyles behind a drawing one (SPM-118).
import { expect, test } from "bun:test";
import { enqueueRestyle, type QueuedRestyle } from "../src/editor/app/restyle-queue";

const SESSION = {};
const step = (burst: string | null, patch: QueuedRestyle["patch"], ids: string[] = ["a"]): QueuedRestyle => ({ session: SESSION, ids, patch, burst });

test("consecutive steps of one burst on the same layers merge, the newest value winning", () => {
  const q: QueuedRestyle[] = [];
  enqueueRestyle(q, step("b1", { fontSize: 10 }));
  enqueueRestyle(q, step("b1", { fontSize: 11 }));
  expect(q).toEqual([step("b1", { fontSize: 11 })]);
});

test("a different burst, a burst-less change or other layers keep their own entry, in order", () => {
  const q: QueuedRestyle[] = [];
  enqueueRestyle(q, step("b1", { fontSize: 11 }));
  enqueueRestyle(q, step("b2", { outline: null }));
  enqueueRestyle(q, step(null, { color: "#fff" }));
  enqueueRestyle(q, step(null, { color: "#000" }));
  enqueueRestyle(q, step("b3", { fontSize: 5 }, ["a"]));
  enqueueRestyle(q, step("b3", { fontSize: 6 }, ["c"]));
  expect(q.map((e) => [e.burst, e.ids[0]])).toEqual([["b1", "a"], ["b2", "a"], [null, "a"], [null, "a"], ["b3", "a"], ["b3", "c"]]);
});

test("a merged entry does not alias the caller's patch", () => {
  const q: QueuedRestyle[] = [];
  const first = step("b1", { fontSize: 10 });
  enqueueRestyle(q, first);
  enqueueRestyle(q, step("b1", { fontSize: 12 }));
  expect(first.patch).toEqual({ fontSize: 10 });
});
