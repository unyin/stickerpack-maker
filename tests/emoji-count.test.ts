// The shared emoji-count cases (src/shared/emoji-count-cases.json), run against the
// webview's counter and the e2e fake backend's counter. The Rust core runs the
// same file in stickers.rs, so the three counters cannot drift apart unnoticed.
import { expect, test } from "bun:test";
import cases from "../src/shared/emoji-count-cases.json";
import { emojiCount } from "../src/pack-manager/model/emoji";
import { emojiCount as fakeEmojiCount } from "./e2e/fake/backend";

interface Case {
  name: string;
  text: string;
  repeat?: number;
  count: number;
}

const all = cases.cases as Case[];

const textOf = (c: Case) => c.text.repeat(c.repeat ?? 1);

test("the shared cases cover the documented sequence kinds and the 1-20 bounds", () => {
  expect(all.length).toBeGreaterThan(40);
  const counts = new Set(all.filter((c) => c.text === "😀" && c.repeat).map((c) => c.count));
  for (const n of [1, 20, 21]) expect(counts.has(n)).toBe(true);
});

for (const c of all) {
  test(`emojiCount: ${c.name}`, () => {
    expect(emojiCount(textOf(c))).toBe(c.count);
  });
}

for (const c of all) {
  test(`e2e fake backend emojiCount: ${c.name}`, () => {
    expect(fakeEmojiCount(textOf(c))).toBe(c.count);
  });
}
