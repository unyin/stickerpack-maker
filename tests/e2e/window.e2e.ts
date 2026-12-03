// Regression tests SPM-108 (test overhaul W3, audit item G21): the window sizes
// and layout jumps outside the Editor. The owner dislikes UI jumps of any kind,
// so these measure bounding boxes before and after a hover or a notice.
// The sizes come from src-tauri/tauri.conf.json (Tauri's width/height and
// min sizes are the webview's inner size); tests/window-config.test.ts pins them.
import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { e2e } from "./harness/test";
import { FIX } from "./harness/editor";
import { Pm } from "./harness/pack-manager";

const conf = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "src-tauri", "tauri.conf.json"), "utf8")).app.windows[0];
const SIZES = [
  { name: "default", width: conf.width, height: conf.height },
  { name: "minimum", width: conf.minWidth, height: conf.minHeight },
];

/** What spills out of the window: page-level overflow, and every shown button whose box leaves the window sideways. */
function overflow(pm: Pm): Promise<{ page: [number, number]; buttons: string[] }> {
  return pm.page.evaluate(() => {
    const root = document.documentElement;
    const buttons = Array.from(document.querySelectorAll("button"))
      .filter((b) => b.getClientRects().length > 0 && getComputedStyle(b).visibility !== "hidden")
      .filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && (r.left < 0 || r.right > window.innerWidth + 0.5);
      })
      .map((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim());
    return { page: [root.scrollWidth - window.innerWidth, root.scrollHeight - window.innerHeight], buttons };
  });
}

e2e("[SPM-108] the app at its default (1350×1000) and minimum (1100×600) window sizes: no screen spills out of the window", async (e) => {
  const pm = new Pm(e);
  expect(SIZES.map((s) => [s.width, s.height])).toEqual([
    [1350, 1000],
    [1100, 600],
  ]);
  await e.openImage(FIX.photo);
  for (const size of SIZES) {
    await pm.page.setViewportSize({ width: size.width, height: size.height });
    await pm.settle(300);
    const screens: [string, () => Promise<void>][] = [
      ["Editor", () => e.tab("Editor")],
      ["Pack list", () => pm.showList()],
      ["Pack view", () => pm.openByRowClick("Cats")],
      ["Settings", () => pm.showSettings()],
    ];
    for (const [screen, show] of screens) {
      await show();
      await pm.settle(300);
      expect({ size: size.name, screen, ...(await overflow(pm)) }).toEqual({ size: size.name, screen, page: [0, 0], buttons: [] });
    }
  }
  await pm.showList();
  await pm.listRoot.getByRole("button", { name: "New pack…" }).click();
  await pm.dialog.waitFor({ timeout: 5000 });
  const clipped = await pm.dialog.evaluate(async (dialog) => {
    // Measure the dialog's final box after its entrance animation.
    await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
    const box = dialog.getBoundingClientRect();
    return {
      outside: box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth,
      overflow: [dialog, dialog.querySelector(".app-dialog-body")!].some(
        (el) => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth,
      ),
      controlsOutside: [...dialog.querySelectorAll("input, button")].some((control) => {
        const r = control.getBoundingClientRect();
        return r.top < box.top || r.bottom > box.bottom || r.left < box.left || r.right > box.right;
      }),
    };
  });
  expect(clipped).toEqual({ outside: false, overflow: false, controlsOutside: false });
});

/** Move the mouse onto the control's centre, as the owner would: unlike Locator.hover, it never scrolls anything into view. */
async function pointAt(pm: Pm, target: import("playwright").Locator): Promise<void> {
  const r = (await target.boundingBox())!;
  await pm.page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
}

/** The boxes of `selector`'s matches, rounded to 0.1 px. */
function boxes(pm: Pm, selector: string): Promise<number[][]> {
  return pm.page.$$eval(selector, (els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 10) / 10);
    }),
  );
}

e2e("[SPM-108] no layout jumps in the Pack Manager and Settings: hovering rows and buttons, and a notice or message appearing, move nothing", async (e) => {
  const pm = new Pm(e);
  await pm.run(async (b) => {
    const id = b.addPackRow("Dogs", "dogs");
    await b.addSticker(id, 512, 512, "🐶");
  }, null);
  // The default window, so every part measured below is on screen and hovering scrolls nothing.
  await pm.page.setViewportSize({ width: conf.width, height: conf.height });
  await pm.showList();
  const listParts = "li.pm-pack-row, li.pm-pack-row button, li.pm-pack-row [data-slot=badge], .pm-pack-count";
  const list = await boxes(pm, listParts);
  for (const target of ["li.pm-pack-row", "li.pm-pack-row button"]) {
    const all = pm.page.locator(target);
    for (let i = 0; i < (await all.count()); i++) {
      await pointAt(pm, all.nth(i));
      await pm.settle(120);
      expect(await boxes(pm, listParts)).toEqual(list);
    }
  }
  await pm.page.mouse.move(0, 0);

  const listBox = await boxes(pm, ".pm-pack-list");
  const reservedLines = await pm.listRoot.locator(".pm-list-message, .pm-notice").evaluateAll((lines) =>
    lines.map((line) => {
      const style = getComputedStyle(line);
      return {
        height: line.getBoundingClientRect().height,
        reservedHeight: Number.parseFloat(style.minHeight),
        margins: [style.marginTop, style.marginBottom],
      };
    }),
  );
  expect(reservedLines).toHaveLength(2);
  for (const line of reservedLines) {
    expect(line.height).toBeCloseTo(line.reservedHeight, 1);
    expect(line.margins).toEqual(["0px", "0px"]);
  }
  await pm.run((b) => void b.dbFailures.set("reorderPacks", "database is locked"), null);
  await pm.dragRow("Dogs", "Cats");
  expect(await pm.listMessage()).toBe("cannot reorder packs: database is locked");
  expect(await boxes(pm, ".pm-pack-list")).toEqual(listBox);
  await pm.row("Dogs").getByRole("button", { name: "Delete" }).click();
  await pm.clickDialog("Delete pack");
  expect(await pm.listNotice()).toBe("Deleted “Dogs”.");
  // The list loses a row, so compare its origin rather than its height.
  expect((await boxes(pm, ".pm-pack-list"))[0].slice(0, 2)).toEqual(listBox[0].slice(0, 2));

  // The pack view: hovering the header's and the panel's buttons, then the Refresh notice appearing.
  await pm.openByRowClick("Cats");
  const ids = await pm.run((b) => b.stickerIds(b.packs[0].id), null);
  await pm.tile(ids[0]).click();
  await pm.settle(250);
  const viewParts = ".pm-grid, .pm-tile, .pm-panel, .pm-panel-actions button";
  const view = await boxes(pm, viewParts);
  const buttons = pm.page.locator(".pm-panel-actions button, .pm-header-status button");
  for (let i = 0; i < (await buttons.count()); i++) {
    await pointAt(pm, buttons.nth(i));
    await pm.settle(120);
    expect(await boxes(pm, viewParts), `hovering ${await buttons.nth(i).innerText()}`).toEqual(view);
  }
  await pm.page.mouse.move(0, 0);
  await pm.refreshButton.click();
  await pm.settle(400);
  expect(await pm.notice()).toBe("Checked the pack folder: every file is in place.");
  expect(await boxes(pm, viewParts)).toEqual(view);

  // Settings: a card's message line filling in moves no card.
  await pm.showSettings();
  const cards = await boxes(pm, ".card");
  await e.answerDialog("D:\\Restored\\notes.txt");
  await pm.page.locator('.card button:has-text("Re-point to another Library…")').click();
  await pm.settle(500);
  expect(await pm.cardMessage("Library path")).toBe("Please select the library.db file inside your Library folder.");
  expect(await boxes(pm, ".card")).toEqual(cards);
});

e2e("[SPM-108] only Custom reserves space for a font problem; filling it does not move Settings content below it", async (e) => {
  const pm = new Pm(e);
  await pm.page.setViewportSize({ width: conf.width, height: conf.height });
  await pm.showSettings();
  const fontProblem = pm.card("Emoji font").locator(".emoji-font-problem");
  expect(await pm.emojiSelect.inputValue()).toBe("android");
  expect(await fontProblem.boundingBox()).toBeNull();

  await pm.run((b) => b.addFontFile("C:\\fixtures\\emoji.ttf"), null);
  await e.answerDialog("C:\\fixtures\\emoji.ttf");
  await pm.emojiSelect.selectOption("custom");
  const repick = pm.card("Emoji font").getByText("Choose another file…");
  await repick.waitFor({ timeout: 5000 });
  const below = ".card:has([aria-label='Emoji font']) > p:last-child, .card:has([aria-label='Emoji font']) ~ .card";
  const before = await boxes(pm, below);
  expect(before.length).toBeGreaterThan(1);
  expect(await pm.cardMessages("Emoji font")).toEqual([]);
  await pm.run((b) => {
    b.customEmojiFontPath = "C:\\fixtures\\absent.ttf";
    b.addLibraryDir("D:\\Restored");
  }, null);
  await e.answerDialog("D:\\Restored\\library.db");
  await pm.page.getByRole("button", { name: "Re-point to another Library…" }).click();
  await pm.page.getByText(/^The custom emoji font could not be loaded/).waitFor({ timeout: 5000 });
  expect(await pm.cardMessages("Emoji font")).toEqual([
    "The custom emoji font could not be loaded; showing Android emoji instead. " +
      "cannot read C:\\fixtures\\absent.ttf: The system cannot find the file specified. (os error 2)",
  ]);
  expect(await boxes(pm, below)).toEqual(before);

  await pm.emojiSelect.selectOption("windows");
  await repick.waitFor({ state: "hidden", timeout: 5000 });
  expect(await pm.emojiSelect.inputValue()).toBe("windows");
  expect(await fontProblem.boundingBox()).toBeNull();
});
