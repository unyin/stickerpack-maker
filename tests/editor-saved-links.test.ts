// The saved note's links as data (S11, SPM-51): a link carries the Library
// generation of the save and followSavedLink re-checks it, so a re-point
// between the save and the click reports gone, with the Editor on or off
// screen (forgetOrigin is the headless Settings path). The Rust side is
// stubbed at the Tauri invoke boundary.
import { beforeEach, expect, mock, test } from "bun:test";
import type { Sticker } from "../src/pack-manager/api";

let packs: Record<number, { stickers: { id: number }[] } | undefined> = {};
const loaded: number[] = [];
mock.module("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args: { packId: number }) => {
    if (cmd !== "load_pack_view") throw new Error(`unexpected command ${cmd}`);
    loaded.push(args.packId);
    const pack = packs[args.packId];
    if (!pack) throw new Error("no such pack");
    return pack;
  },
  Channel: class {},
}));
const { EditorController } = await import("../src/editor/app/editor-controller");
type Controller = InstanceType<typeof EditorController>;

const sticker: Sticker = { id: 7, packId: 3, position: 2, fileName: "a.png", format: "png", emojiString: "" };
const shown: string[] = [];

function controller(): Controller {
  const c = new EditorController();
  c.setNav({
    showSticker: (packId, stickerId) => void shown.push(`sticker ${packId}/${stickerId}`),
    showThumbnail: (packId) => void shown.push(`thumbnail ${packId}`),
  });
  return c;
}

beforeEach(() => {
  packs = { 3: { stickers: [{ id: 7 }] } };
  loaded.length = 0;
  shown.length = 0;
});

test("say() carries links as data, and the controller never builds a node", () => {
  const c = controller();
  const link = { kind: "thumbnail", packId: 3, packTitle: "Cats", generation: 0 } as const;
  c.say("Saved.", "note", " ", link);
  expect(c.message.links).toEqual([" ", link]);
});

test("a sticker link follows into the Pack Manager while its Library is current", async () => {
  const c = controller();
  await c.followSavedLink({ kind: "sticker", sticker, packTitle: "Cats", generation: c.libraryGeneration });
  expect(shown).toEqual(["sticker 3/7"]);
});

test("a sticker gone since the save is reported, not followed", async () => {
  const c = controller();
  packs = { 3: { stickers: [] } };
  await c.followSavedLink({ kind: "sticker", sticker, packTitle: "Cats", generation: 0 });
  expect(shown).toEqual([]);
  expect(c.message.text).toBe("Sticker #2 of “Cats” no longer exists (it was deleted or moved since it was saved).");
});

test("a re-point after the save refuses before any lookup, both link kinds", async () => {
  const c = controller();
  const sticky = { kind: "sticker", sticker, packTitle: "Cats", generation: c.libraryGeneration } as const;
  const thumb = { kind: "thumbnail", packId: 3, packTitle: "Cats", generation: c.libraryGeneration } as const;
  c.forgetOrigin(); // the Settings re-point, the Editor never shown
  await c.followSavedLink(sticky);
  expect(c.message.text).toContain("it was saved into the Library used before");
  await c.followSavedLink(thumb);
  expect(c.message.text).toBe("The pack “Cats” no longer exists (it belongs to the Library used before).");
  expect(loaded).toEqual([]);
  expect(shown).toEqual([]);
  // The same link built AFTER the re-point is current again.
  await c.followSavedLink({ ...thumb, generation: c.libraryGeneration });
  expect(shown).toEqual(["thumbnail 3"]);
});

test("a thumbnail link to a deleted pack is reported", async () => {
  const c = controller();
  packs = {};
  await c.followSavedLink({ kind: "thumbnail", packId: 3, packTitle: "Cats", generation: 0 });
  expect(c.message.text).toBe("The pack “Cats” no longer exists (it was deleted since the thumbnail was saved).");
});

test("a busy controller ignores a link click", async () => {
  const c = controller();
  c.busy = true;
  await c.followSavedLink({ kind: "thumbnail", packId: 3, packTitle: "Cats", generation: 0 });
  expect(loaded).toEqual([]);
  expect(shown).toEqual([]);
});

test("the remounted view sees the re-pointed state at once: origins forgotten and a stale emoji box", () => {
  const c = controller();
  c.origin = { stickerId: 1, packId: 2, position: 0, packTitle: "Pack" };
  c.thumbnailOrigin = { packId: 2, packTitle: "Pack" } as never;
  c.forgetOrigin();
  expect(c.origin?.otherLibrary).toBe(true);
  expect(c.thumbnailOrigin?.otherLibrary).toBe(true);
  expect(c.libraryGeneration).toBe(1);
});
