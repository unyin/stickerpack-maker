// The one origin lookup (originNow, SPM-124): the sticker is there, is there with
// its image file missing, or is gone — and the Editor's Close, which asks a
// different question for each, built on it. The Library's two commands are
// faked at the IPC edge; everything above them is the real code.
import { beforeEach, expect, mock, test } from "bun:test";

interface FakeLibrary {
  /** The pack's stickers as load_pack_view reports them (null: the pack is gone). */
  stickers: { id: number; position: number; format: "png" | "webp"; missing: boolean }[] | null;
  /** What sticker_file_present answers: a fresh look, or a rejection. */
  filePresent: boolean | "reject";
}
const lib: FakeLibrary = { stickers: [], filePresent: true };
const calls: string[] = [];
mock.module("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string) => {
    calls.push(cmd);
    if (cmd === "load_pack_view") {
      if (lib.stickers === null) throw "pack 2 does not exist";
      return { pack: { title: "Cats" }, stickers: lib.stickers };
    }
    if (cmd === "sticker_file_present") {
      if (lib.filePresent === "reject") throw "sticker 9 does not exist";
      return lib.filePresent;
    }
    throw new Error(`unexpected command ${cmd}`);
  },
  Channel: class {},
}));

const { originNow } = await import("../src/editor/view/save-dialog");
const { originCloseQuestion } = await import("../src/editor/save");
const { EditorController } = await import("../src/editor/app/editor-controller");
const { EditorSession } = await import("../src/editor/model/session");
const { newDocument } = await import("../src/editor/model/document");
const { startCanvas, STICKER } = await import("../src/editor/model/constraints");
const { blankImage } = await import("./editor-fixtures");

const origin = { stickerId: 9, packId: 2, position: 4, packTitle: "Cats" };
const row = (over: Partial<FakeLibrary["stickers"] & object[number]> = {}) => ({ id: 9, position: 2, format: "webp" as const, missing: false, ...over });

beforeEach(() => {
  calls.length = 0;
  lib.stickers = [row()];
  lib.filePresent = true;
});

test("a present sticker with its file is found where it is now", async () => {
  expect(await originNow(origin)).toEqual({ position: 2, packTitle: "Cats", format: "webp", fileMissing: false });
  expect(originCloseQuestion(origin, await originNow(origin))).toBeNull();
});

test("a sticker whose file was deleted is still the sticker, with its file reported missing", async () => {
  lib.filePresent = false;
  const now = await originNow(origin);
  expect(now).toEqual({ position: 2, packTitle: "Cats", format: "webp", fileMissing: true });
  expect(originCloseQuestion(origin, now)).toBe("fileMissing");
});

test("the fresh look decides, not the pack view's remembered Missing flag", async () => {
  // The view was last checked with the file missing; it is back on disk now.
  lib.stickers = [row({ missing: true })];
  lib.filePresent = true;
  expect(await originNow(origin)).toMatchObject({ fileMissing: false });
  // And the other way round: the view says present, the file went since.
  lib.stickers = [row({ missing: false })];
  lib.filePresent = false;
  expect(await originNow(origin)).toMatchObject({ fileMissing: true });
});

test("a failed fresh look falls back to the pack view's Missing flag", async () => {
  lib.filePresent = "reject";
  lib.stickers = [row({ missing: true })];
  expect(await originNow(origin)).toMatchObject({ fileMissing: true });
  lib.stickers = [row({ missing: false })];
  expect(await originNow(origin)).toMatchObject({ fileMissing: false });
});

test("a sticker missing from its pack, or a pack that is gone, is gone and the file is never asked about", async () => {
  lib.stickers = [row({ id: 8 })];
  let now = await originNow(origin);
  expect("gone" in now && now.gone).toContain("no longer exists");
  expect(originCloseQuestion(origin, now)).toBe("gone");
  lib.stickers = null;
  now = await originNow(origin);
  expect(originCloseQuestion(origin, now)).toBe("gone");
  expect(calls, "no file lookup for a sticker that is not in the Library").not.toContain("sticker_file_present");
});

test("an origin from the Library used before is gone without asking the Library", async () => {
  const now = await originNow({ ...origin, otherLibrary: true });
  expect(originCloseQuestion(origin, now)).toBe("gone");
  expect(calls).toEqual([]);
});

test("Close asks the missing-file question for a clean session whose file is gone, and the gone one when the sticker is", async () => {
  const asked: string[] = [];
  let answer = false;
  const ask = (name: string) => async () => (asked.push(name), answer);
  const controller = new EditorController();
  controller.attachDialogs({
    confirmScaleToFit: ask("scale"),
    confirmDiscard: ask("discard"),
    confirmCloseOriginGone: ask("gone"),
    confirmCloseOriginFileMissing: ask("file missing"),
    confirmWebp: ask("webp"),
    confirmGiveUp: ask("give up"),
    confirmModelDownload: ask("model"),
  });
  const start = () => {
    controller.session = new EditorSession(newDocument(blankImage(4), "image", startCanvas(STICKER)));
    controller.origin = origin;
  };

  // File present: closes with no question.
  start();
  expect(await controller.closeSession()).toBe(true);
  expect(asked).toEqual([]);
  expect(controller.session).toBeNull();

  // File missing: its own question; Keep editing keeps the session.
  lib.filePresent = false;
  start();
  const kept = controller.session;
  expect(await controller.closeSession(), "Keep editing").toBe(false);
  expect(asked).toEqual(["file missing"]);
  expect(controller.session).toBe(kept);

  // Close anyway ends it.
  answer = true;
  expect(await controller.closeSession()).toBe(true);
  expect(asked).toEqual(["file missing", "file missing"]);
  expect(controller.session).toBeNull();

  // Sticker gone: the original question, not the new one.
  asked.length = 0;
  lib.stickers = [];
  start();
  expect(await controller.closeSession()).toBe(true);
  expect(asked).toEqual(["gone"]);

  // No origin: no lookup, no question, even with the file "missing".
  asked.length = 0;
  calls.length = 0;
  controller.session = new EditorSession(newDocument(blankImage(4), "image", startCanvas(STICKER)));
  controller.origin = null;
  expect(await controller.closeSession()).toBe(true);
  expect(asked).toEqual([]);
  expect(calls).toEqual([]);
});
