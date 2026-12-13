// The shared limits file (src/shared/limits.json) that both the webview and
// the Rust core read: its values must match SPEC §7.
import { expect, test } from "bun:test";
import limits from "../src/shared/limits.json";

test("the shared limits match SPEC §7", () => {
  expect(limits).toMatchObject({
    importMaxSide: 2000,
    sticker: { side: 512, maxKilobytes: 512 },
    thumbnail: { side: 100, maxKilobytes: 128 },
    pack: { maxStickers: 120, hardMaxStickers: 999, titleMaxChars: 64, shortNameMaxChars: 64 },
    emojiString: { minEmoji: 1, maxEmoji: 20 },
  });
});
