// The save pipeline's rules and wording (src/editor/save.ts, SPM-10):
// when Save is blocked, the owner's size flow, and the messages.
import { expect, test } from "bun:test";
import limits from "../src/shared/limits.json";
import { KB } from "../src/shared/units";
import { startCanvas, STICKER, THUMBNAIL } from "../src/editor/model/constraints";
import {
  declinedText,
  exhaustedText,
  originAfterSave,
  originCloseQuestion,
  pngTooLargeText,
  replaceLabel,
  resolveOrigin,
  saveRefusal,
  showStickerLink,
  showThumbnailLink,
  stickerGoneText,
  thumbnailGoneText,
  thumbnailSavedText,
  runSave,
  saveBlocker,
  savedText,
  SAVE_MID_STROKE,
  type SaveFormat,
  type SaveOutcome,
  type TooLarge,
} from "../src/editor/save";
import type { Pack } from "../src/pack-manager/api";
import { EditorController } from "../src/editor/app/editor-controller";
import { addRasterLayer, centeredPlacement, newDocument } from "../src/editor/model/document";
import { EditorSession } from "../src/editor/model/session";
import { blankImage } from "./editor-fixtures";

const S = limits.sticker.side;
const T = limits.thumbnail.side;

test("Sticker mode saves only with the longest side exactly the sticker side", () => {
  expect(saveBlocker({ width: S, height: S }, STICKER)).toBeNull();
  expect(saveBlocker({ width: S, height: 1 }, STICKER)).toBeNull();
  expect(saveBlocker({ width: 1, height: S }, STICKER)).toBeNull();
  const over = saveBlocker({ width: S + 88, height: 400 }, STICKER);
  expect(over).toContain("Save is blocked");
  expect(over).toContain("88 px over");
  expect(over).toContain(`Fit in ${S} or Long side ${S}`);
  expect(saveBlocker({ width: S - 1, height: S - 1 }, STICKER)).toContain("1 px under");
});

test("a save attempted mid-brush-stroke is refused and never reaches the dialog; after the stroke ends it proceeds", () => {
  // The seam both save entry points (Save…, Ctrl+S) go through (SPM-7): a
  // mid-press stroke's pixels are painted live but not in the model yet, so
  // even a canvas that passes the rule is refused before the dialog could
  // open on a snapshot without them.
  const canvas = { width: S, height: S };
  expect(saveRefusal(true, canvas, STICKER)).toBe(SAVE_MID_STROKE);
  expect(SAVE_MID_STROKE).toStartWith("Save is blocked:");
  expect(SAVE_MID_STROKE).toContain("operation");
  expect(SAVE_MID_STROKE).toContain("first");
  // After the release only the canvas rule decides again, and it passes.
  expect(saveRefusal(false, canvas, STICKER)).toBeNull();
});

test("a save attempted mid-warp-drag is refused and never reaches the dialog; after the release it proceeds", () => {
  // The same seam as a brush stroke, now covering SPM-8: a warp press lives
  // in the stage's brushing flag, its bulge previewed live but committed to
  // the model only at release, so even a canvas that passes the rule is
  // refused before the dialog could open on a snapshot without it.
  const canvas = { width: S, height: S };
  expect(saveRefusal(true, canvas, STICKER)).toBe(SAVE_MID_STROKE);
  expect(SAVE_MID_STROKE).toContain("Warp");
  expect(SAVE_MID_STROKE).not.toContain("stroke");
  // After the release only the canvas rule decides again, and it passes.
  expect(saveRefusal(false, canvas, STICKER)).toBeNull();
});

test("Thumbnail mode saves only exactly square, and only Fit is offered as the fix", () => {
  expect(saveBlocker({ width: T, height: T }, THUMBNAIL)).toBeNull();
  const off = saveBlocker({ width: T, height: T + 2 }, THUMBNAIL)!;
  expect(off).toContain("height 2 px over");
  expect(off).toContain(`Fit in ${T} fixes it`);
  expect(off).not.toContain("Long side");
});

const sticker = { id: 9, packId: 2, position: 4, fileName: "004.png", format: "png" as const, emojiString: "" };
const saved = (format: SaveFormat): SaveOutcome => ({
  kind: "saved",
  sticker: { ...sticker, format, fileName: `004.${format}` },
  bytes: 2048,
  quality: format === "webp" ? 80 : null,
});
const tooLarge = (format: SaveFormat): TooLarge => ({ kind: "tooLarge", format, bytes: (limits.sticker.maxKilobytes + 88) * KB, maxKilobytes: limits.sticker.maxKilobytes });

/** A scripted flow: what each save returns, and the user's answer to the WEBP offer. */
function flow(outcomes: Partial<Record<SaveFormat, SaveOutcome>>, accept: boolean) {
  const log: string[] = [];
  return {
    log,
    flow: {
      save: async (f: SaveFormat) => {
        log.push(`save ${f}`);
        return outcomes[f]!;
      },
      offerWebp: async () => {
        log.push("offer");
        return accept;
      },
    },
  };
}

test("a save that fits is saved in the chosen format, with no question", async () => {
  for (const f of ["png", "webp"] as const) {
    const { log, flow: fl } = flow({ [f]: saved(f) }, false);
    const result = await runSave(f, fl);
    expect(result).toEqual({ kind: "saved", outcome: saved(f) as never });
    expect(log).toEqual([`save ${f}`]);
  }
});

test("a PNG over the cap offers WEBP, and saves as WEBP when accepted", async () => {
  const { log, flow: fl } = flow({ png: tooLarge("png"), webp: saved("webp") }, true);
  expect((await runSave("png", fl)).kind).toBe("saved");
  expect(log).toEqual(["save png", "offer", "save webp"]);
});

test("a PNG over the cap with the offer declined saves nothing", async () => {
  const { log, flow: fl } = flow({ png: tooLarge("png") }, false);
  expect(await runSave("png", fl)).toEqual({ kind: "declined", outcome: tooLarge("png") });
  expect(log).toEqual(["save png", "offer"]);
});

test("a WEBP over the cap even at the lowest quality is exhausted, chosen or offered", async () => {
  const direct = flow({ webp: tooLarge("webp") }, true);
  expect((await runSave("webp", direct.flow)).kind).toBe("exhausted");
  expect(direct.log).toEqual(["save webp"]);
  const offered = flow({ png: tooLarge("png"), webp: tooLarge("webp") }, true);
  expect(await runSave("png", offered.flow)).toEqual({ kind: "exhausted", outcome: tooLarge("webp") });
});

test("errors from the save reject the flow", async () => {
  const fl = { save: async () => Promise.reject("Not saved: bad size."), offerWebp: async () => true };
  await expect(runSave("png", fl)).rejects.toBe("Not saved: bad size.");
});

test("the size messages say how large and what the limit is", () => {
  const cap = `${limits.sticker.maxKilobytes} KB limit`;
  expect(pngTooLargeText(tooLarge("png")).join(" ")).toContain(`${limits.sticker.maxKilobytes + 88}.0 KB, over the ${cap}`);
  expect(pngTooLargeText(tooLarge("png")).join(" ")).toContain("WEBP");
  expect(declinedText(tooLarge("png"))).toStartWith("Not saved:");
  expect(exhaustedText(limits.sticker.maxKilobytes)).toBe(
    "Congratulations, you've somehow managed to make an image so weird that even WEBP at its lowest " +
      `quality won't save below ${limits.sticker.maxKilobytes} KB. Go back to the editor and try to fix it, ` +
      "or fuck it all and start over. Up to you.",
  );
  expect(exhaustedText(limits.thumbnail.maxKilobytes)).toContain(`below ${limits.thumbnail.maxKilobytes} KB.`);
});

test("the saved note names the file, the slot, the pack and the size", () => {
  const out = saved("webp") as Extract<SaveOutcome, { kind: "saved" }>;
  const note = savedText(out, "Cats", { kind: "append", packId: 2 });
  expect(note).toBe("Saved as 004.webp, sticker #4 of “Cats” (2.0 KB, WEBP quality 80). Give it an Emoji String in the Emoji tab or the Pack Manager.");
  const png = saved("png") as Extract<SaveOutcome, { kind: "saved" }>;
  expect(savedText(png, "Cats", { kind: "append", packId: 2 })).not.toContain("quality");
  const withEmoji = { ...png, sticker: { ...png.sticker, emojiString: "🐱" } };
  expect(savedText(withEmoji, "Cats", { kind: "replace", stickerId: 9 })).toBe("Replaced #4 in “Cats”.");
});

const origin = { stickerId: 9, packId: 2, position: 4, packTitle: "Cats" };
const viewWith = (stickers: { id: number; position: number; format: "png" | "webp" }[], title = "Cats") =>
  ({ pack: { title }, stickers }) as unknown as import("../src/pack-manager/api").PackView;

test("the origin sticker is found where it is now, or reported gone", () => {
  // Reordered within its pack, pack renamed: still the same sticker.
  expect(resolveOrigin(origin, viewWith([{ id: 9, position: 2, format: "webp" }], "Kittens"))).toEqual({
    position: 2,
    packTitle: "Kittens",
    format: "webp",
    fileMissing: false,
  });
  // Deleted or moved to another pack, or the pack is gone: never another slot.
  const gone = resolveOrigin(origin, viewWith([{ id: 8, position: 4, format: "png" }]));
  expect("gone" in gone && gone.gone).toContain("Sticker #4 of “Cats” no longer exists");
  expect("gone" in resolveOrigin(origin, null)).toBe(true);
  expect(replaceLabel({ position: 2, packTitle: "Kittens" })).toBe("Replace #2 in “Kittens”");
});

test("after a save the session edits the saved sticker, and a replace says so", () => {
  const out = saved("png") as Extract<SaveOutcome, { kind: "saved" }>;
  expect(originAfterSave(out, "Cats")).toEqual({ stickerId: 9, packId: 2, position: 4, packTitle: "Cats" });
  expect(savedText(out, "Cats", { kind: "replace", stickerId: 9 })).toBe("Replaced #4 in “Cats”.");
});

test("after a Library change the origin sticker is reported, not looked up", () => {
  const gone = resolveOrigin({ ...origin, otherLibrary: true }, viewWith([{ id: 9, position: 4, format: "png" }]));
  expect("gone" in gone && gone.gone).toContain("belongs to the Library used before");
});

test("the origin lookup tells a missing file from a gone sticker, and Replace stays allowed for the file (SPM-124)", () => {
  // Rust's fresh look at the file (`filePresent`) is the third input; the sticker row is in the view either way.
  const there = viewWith([{ id: 9, position: 2, format: "webp" }]);
  expect(resolveOrigin(origin, there, true)).toEqual({ position: 2, packTitle: "Cats", format: "webp", fileMissing: false });
  const noFile = resolveOrigin(origin, there, false);
  expect(noFile, "still the same sticker, so it has a slot and a format to replace into").toEqual({
    position: 2,
    packTitle: "Cats",
    format: "webp",
    fileMissing: true,
  });
  expect("gone" in noFile, "a missing file is not 'gone': the save dialog's Replace option stays enabled").toBe(false);
  // The sticker's own absence wins over the file question.
  expect("gone" in resolveOrigin(origin, viewWith([]), false)).toBe(true);
  expect("gone" in resolveOrigin(origin, null, false)).toBe(true);
  expect("gone" in resolveOrigin({ ...origin, otherLibrary: true }, there, true)).toBe(true);
});

test("only a clean session whose origin is gone or whose file is missing warns on close (owner decisions 2026-11-23, 2026-12-10)", () => {
  // The same existence notion as the save dialog's Replace option: gone
  // (deleted or moved), another Library, file missing, or present.
  const deleted = resolveOrigin(origin, viewWith([]));
  expect(originCloseQuestion(origin, deleted)).toBe("gone");
  const otherLibrary = resolveOrigin({ ...origin, otherLibrary: true }, viewWith([{ id: 9, position: 4, format: "png" }]));
  expect(originCloseQuestion(origin, otherLibrary)).toBe("gone");
  const present = resolveOrigin(origin, viewWith([{ id: 9, position: 2, format: "png" }]));
  expect(originCloseQuestion(origin, present)).toBeNull();
  // The sticker is still in its pack but its file was deleted: its own question.
  const fileMissing = resolveOrigin(origin, viewWith([{ id: 9, position: 2, format: "png" }]), false);
  expect(originCloseQuestion(origin, fileMissing)).toBe("fileMissing");
  // No origin (a plain file, never saved into a slot): never warns.
  expect(originCloseQuestion(null, deleted)).toBeNull();
  expect(originCloseQuestion(null, fileMissing)).toBeNull();
});

test("Close: a dirty session with a gone origin asks only the unsaved-changes question; a clean one asks the gone one", async () => {
  // The controller's real closeSession, with a recording dialogs port: the owner discards unsaved changes, and
  // keeps editing when told the origin is gone. The origin belongs to another Library, so the shared lookup
  // (originNow) calls it gone without asking the core.
  const asked: string[] = [];
  const answer = (name: string, yes: boolean) => async () => (asked.push(name), yes);
  const controller = new EditorController();
  controller.attachDialogs({
    confirmScaleToFit: answer("scale", false),
    confirmDiscard: answer("discard", true),
    confirmCloseOriginGone: answer("origin gone", false),
    confirmCloseOriginFileMissing: answer("file missing", false),
    confirmWebp: answer("webp", false),
    confirmGiveUp: answer("give up", false),
    confirmModelDownload: answer("model", false),
  });
  const start = () => {
    const session = new EditorSession(newDocument(blankImage(4), "image", startCanvas(STICKER)));
    controller.session = session;
    controller.origin = { ...origin, otherLibrary: true };
    return session;
  };

  const dirty = start();
  dirty.apply("Add image as layer", (doc) => addRasterLayer(doc, blankImage(2), "Layer", centeredPlacement(doc, blankImage(2))));
  expect(dirty.isDirty, "the session has an unsaved change").toBe(true);
  expect(await controller.closeSession(), "Discard closes it").toBe(true);
  expect(asked, "a dirty session's own question decides; the gone-origin one never follows it").toEqual(["discard"]);
  expect(controller.session).toBeNull();

  asked.length = 0;
  const clean = start();
  expect(clean.isDirty).toBe(false);
  expect(await controller.closeSession(), "Keep editing keeps the clean session").toBe(false);
  expect(asked, "a clean session with a gone origin asks before closing").toEqual(["origin gone"]);
  expect(controller.session).toBe(clean);
});

test("a save under a dialog's question runs while that question's asker holds busy, and leaves the busy bracket to it", async () => {
  // SPM-115 Mac check row 10: the Close is a `run` command, so it holds `busy`
  // for as long as its own question is up — and `run` refuses a second action
  // there, which is what made Ctrl+S dead under a Close's question while it
  // worked under a quit's. `saveUnderDialog` runs the save outside that
  // bracket: the bracket, and the stage's interactivity with it, stay the
  // asker's, and the session ends up as saved (or refused) as any Ctrl+S makes it.
  const asked: string[] = [];
  let release!: () => void;
  const question = new Promise<boolean>((resolve) => (release = () => resolve(false)));
  const controller = new EditorController();
  controller.attachDialogs({
    confirmScaleToFit: async () => false,
    confirmDiscard: async () => (asked.push("discard"), question),
    confirmCloseOriginGone: async () => false,
    confirmCloseOriginFileMissing: async () => false,
    confirmWebp: async () => false,
    confirmGiveUp: async () => false,
    confirmModelDownload: async () => false,
  });
  // A canvas the sticker rule refuses, so the save stops before its dialog
  // (this suite has no DOM) and says why — the one message both Ctrl+S paths give.
  const session = new EditorSession(newDocument(blankImage(4), "image", { width: 10, height: 10 }));
  controller.session = session;
  session.apply("Add image as layer", (doc) => addRasterLayer(doc, blankImage(2), "Layer", centeredPlacement(doc, blankImage(2))));
  expect(session.isDirty).toBe(true);

  const closing = controller.run(async () => void (await controller.closeSession()));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(asked, "the Close is waiting on its question").toEqual(["discard"]);
  expect(controller.busy, "and holds busy while it waits").toBe(true);

  await controller.saveUnderDialog();
  expect(controller.busy, "the save left the asker's busy bracket alone").toBe(true);
  expect(controller.message.text, "a blocked save says the same thing under a question").toStartWith("Save is blocked:");
  expect(session.isDirty, "and nothing was saved").toBe(true);

  release();
  await closing;
  expect(controller.busy, "the Close's own finally is the one that releases busy").toBe(false);
  expect(controller.session, "Keep editing kept the session").toBe(session);
});

test("a save that throws under a dialog's question announces its error line at once", async () => {
  // SPM-115 review r10 (P20): `run` renders the error it catches in its own
  // finally, and `saveUnderDialog` has no later notify of its own — so its catch
  // announces too, or the line waits for the asker's own finally, after the
  // question is answered.
  const rendered: string[] = [];
  const controller = new EditorController();
  controller.subscribe(() => rendered.push(controller.message.text));
  controller.saveSession = async () => {
    throw "Not saved: bad size.";
  };
  await controller.saveUnderDialog();
  expect(controller.message.text).toBe("Not saved: bad size.");
  expect(rendered, "the start's clearing and the error line, each rendered as it is written").toEqual([
    "",
    "Not saved: bad size.",
  ]);
});

test("a Close whose session ended under its question closes cleanly, with no error line", async () => {
  // SPM-115 review r10 (S30): a save runs under the Close's own question now, and
  // one that ends in "give up" ends the session there. Discard then resumes a
  // Close with no session left: it has closed, and it reports nothing.
  const asked: string[] = [];
  let release!: () => void;
  const question = new Promise<boolean>((resolve) => (release = () => resolve(true))); // Discard
  const controller = new EditorController();
  controller.attachDialogs({
    confirmScaleToFit: async () => false,
    confirmDiscard: async () => (asked.push("discard"), question),
    confirmCloseOriginGone: async () => false,
    confirmCloseOriginFileMissing: async () => false,
    confirmWebp: async () => false,
    confirmGiveUp: async () => false,
    confirmModelDownload: async () => false,
  });
  const session = new EditorSession(newDocument(blankImage(4), "image", startCanvas(STICKER)));
  controller.session = session;
  session.apply("Add image as layer", (doc) => addRasterLayer(doc, blankImage(2), "Layer", centeredPlacement(doc, blankImage(2))));
  expect(session.isDirty, "the session has an unsaved change").toBe(true);

  const closing = controller.run(async () => void (await controller.closeSession()));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(asked, "the Close is waiting on its question").toEqual(["discard"]);
  expect(controller.busy, "and holds busy while it waits").toBe(true);

  controller.endSession(); // what the save's "give up" answer does under the question
  expect(controller.session).toBeNull();

  release(); // Discard
  await closing;
  expect(controller.message.text, "nothing to report: there is nothing left to close").toBe("");
  expect(controller.busy, "and the Close's own finally releases busy").toBe(false);
});

test("the saved note's link names the sticker; a gone sticker is reported", () => {
  const out = saved("png") as Extract<SaveOutcome, { kind: "saved" }>;
  expect(showStickerLink(out.sticker, "Cats")).toEqual({
    text: "Show in Pack Manager",
    label: "Show in Pack Manager: sticker #4 of “Cats”",
  });
  expect(stickerGoneText(4, "Cats")).toBe("Sticker #4 of “Cats” no longer exists (it was deleted or moved since it was saved).");
  expect(stickerGoneText(4, "Cats", true)).toContain("saved into the Library used before");
});

const pack = (thumbnail: string | null): Pack => ({
  id: 2,
  title: "Cats",
  shortName: "cats",
  status: "draft",
  thumbnail,
  folderRenameFrom: null,
});

test("a thumbnail save's note names the file, the pack and the size", () => {
  expect(thumbnailSavedText(pack("thumbnail.png"), 2 * KB, 80)).toBe(
    "Thumbnail of “Cats” saved as thumbnail.png (2.0 KB, WEBP quality 80).",
  );
  // A lossless save has no quality to name.
  expect(thumbnailSavedText(pack("thumbnail.webp"), 900, null)).toBe(
    "Thumbnail of “Cats” saved as thumbnail.webp (900 bytes).",
  );
});

test("the thumbnail note's link names the pack; a gone pack is reported", () => {
  expect(showThumbnailLink("Cats")).toEqual({
    text: "Show in Pack Manager",
    label: "Show in Pack Manager: thumbnail of “Cats”",
  });
  expect(thumbnailGoneText("Cats")).toBe(
    "The pack “Cats” no longer exists (it was deleted since the thumbnail was saved).",
  );
  expect(thumbnailGoneText("Cats", true)).toContain("it belongs to the Library used before");
});
