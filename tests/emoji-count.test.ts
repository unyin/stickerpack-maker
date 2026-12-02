// The shared emoji-count cases (src/shared/emoji-count-cases.json), run against the
// webview's counter. The Rust core runs the same file in stickers.rs, so the two
// counters cannot drift apart unnoticed. A case may carry `tsCount` where this
// counter is known to disagree with the expected `count`; the test pins it.
import { expect, test } from "bun:test";
import cases from "../src/shared/emoji-count-cases.json";
import { emojiCount } from "../src/pack-manager/model/emoji";

interface Case {
  name: string;
  text: string;
  repeat?: number;
  count: number;
  tsCount?: number;
  rustCount?: number;
}

const all = cases.cases as Case[];

const textOf = (c: Case) => c.text.repeat(c.repeat ?? 1);

test("the shared cases cover the documented sequence kinds and the 1-20 bounds", () => {
  expect(all.length).toBeGreaterThan(40);
  const counts = new Set(all.filter((c) => c.text === "😀" && c.repeat).map((c) => c.count));
  for (const n of [1, 20, 21]) expect(counts.has(n)).toBe(true);
});

for (const c of all) {
  const expected = c.tsCount ?? c.count;
  test(`emojiCount: ${c.name}${c.tsCount === undefined ? "" : " (known difference)"}`, () => {
    expect(emojiCount(textOf(c))).toBe(expected);
  });
}

test("a pinned difference still differs from the expected count", () => {
  for (const c of all) {
    if (c.tsCount !== undefined) expect(c.tsCount).not.toBe(c.count);
  }
});
