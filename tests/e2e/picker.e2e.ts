// The shared Command picker (src/components/picker.tsx) where SPM-98 found it
// broken: the Editor's save dialog pack picker, and the font picker that shares
// the component. Arrow keys, one highlight for the mouse and the keys (SPM-10
// CMT-259/260/265), Enter picking, and one line per entry as before SPM-54.
import { expect } from "bun:test";
import type { Locator } from "playwright-core";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

/** A Title too long for the picker's one column: it must ellipsize, not wrap. */
const LONG = "A pack whose Title runs on far past the picker's one narrow line";
/** The picker's own PageDown step: ten rows. */
const PAGE = 10;

const packField = (e: Ed) => e.saveDialog.locator("[data-picker=pack] input");
const packPopup = (e: Ed) => e.saveDialog.locator("[data-picker-popup=pack]");
const packItems = (e: Ed) => e.saveDialog.locator("[data-picker-popup=pack] [cmdk-item]");

/** Twelve numbered packs (so the ten-row PageDown step has room), the long-Titled one, and the seed's Cats. */
const seedPacks = (e: Ed) =>
  e.backend((b) => {
    for (let n = 1; n <= 12; n++) b.addPack(`Pack ${n}`, `pack_${n}`, 2);
    // the page has no access to the test's own constants: the Title is spelled out
    b.addPack("A pack whose Title runs on far past the picker's one narrow line", "long", 1);
  });

/** The save dialog with its pack field's list open. Seeds first: the dialog loads the packs once, on mount. */
async function openPackList(e: Ed): Promise<void> {
  await e.openImage(FIX.square);
  await seedPacks(e);
  await e.openSave();
  await packField(e).click();
  await packItems(e).first().waitFor();
  await e.settle();
}

/** `[index of the highlighted item, how many carry data-selected]`: a second, independent highlight would show in the count. */
async function highlight(items: Locator): Promise<[number, number]> {
  const flags = await items.evaluateAll((els) => els.map((el) => el.getAttribute("data-selected") === "true"));
  return [flags.indexOf(true), flags.filter(Boolean).length];
}

/** One key press, then the frame it lands in. */
async function press(e: Ed, key: string): Promise<void> {
  await e.page.keyboard.press(key);
  await e.settle(80);
}

e2e("[SPM-98] the save dialog's pack picker: ArrowDown/ArrowUp/Home/End and PageDown/PageUp move the single highlight", async (e) => {
  await openPackList(e);
  const items = packItems(e);
  expect(await items.count(), "Cats, Pack 1-12 and the long one").toBe(14);
  const [start, startCount] = await highlight(items);
  expect(startCount, "one highlight at most before the first key").toBeLessThanOrEqual(1);
  await press(e, "ArrowDown");
  expect(await highlight(items), "ArrowDown takes the next item").toEqual([start + 1, 1]);
  await press(e, "ArrowDown");
  expect(await highlight(items), "and the next").toEqual([start + 2, 1]);
  await press(e, "ArrowUp");
  expect(await highlight(items), "ArrowUp comes back").toEqual([start + 1, 1]);
  await press(e, "End");
  expect(await highlight(items), "End is the last item").toEqual([13, 1]);
  await press(e, "Home");
  expect(await highlight(items), "Home is the first").toEqual([0, 1]);
  await press(e, "PageDown");
  expect(await highlight(items), "PageDown is the picker's ten-row step").toEqual([PAGE, 1]);
  await press(e, "PageUp");
  expect(await highlight(items), "PageUp comes back ten").toEqual([0, 1]);
});

e2e("[SPM-98] the pack picker keeps ONE highlight: hovering then ArrowDown moves that same highlight", async (e) => {
  await openPackList(e);
  const items = packItems(e);
  await items.nth(3).hover();
  await e.settle(80);
  expect(await highlight(items), "hover highlights the item under the pointer").toEqual([3, 1]);
  await press(e, "ArrowDown");
  expect(await highlight(items), "the key moves the hover highlight, it leaves no second one behind").toEqual([4, 1]);
  await press(e, "ArrowUp");
  expect(await highlight(items)).toEqual([3, 1]);
  // the one highlight is drawn: the selected item's fill differs from the rest
  const fills = await items.evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
  expect(fills[3], "the highlighted item is filled").not.toBe(fills[0]);
  expect(fills.filter((fill) => fill === fills[3]).length, "and only that one is").toBe(1);
});

e2e("[SPM-98] Enter picks the highlighted pack: the field shows its Title, the list closes, Save enables", async (e) => {
  await e.openImage(FIX.square);
  await e.backend((b) => {
    b.addPack("Dogs", "dogs", 2);
  });
  await e.openSave();
  const save = e.saveButton;
  expect(await save.isDisabled(), "no pack chosen yet").toBe(true);
  expect(await e.title(save)).toBe("Choose a pack to save into");
  await packField(e).click();
  const items = packItems(e);
  await items.first().waitFor();
  await press(e, "ArrowDown");
  const [index] = await highlight(items);
  const title = (await items.nth(index).locator(".pm-target-title").innerText()).trim();
  await press(e, "Enter");
  expect(await packField(e).inputValue(), "the field shows the picked pack's Title").toBe(title);
  await packPopup(e).waitFor({ state: "hidden" });
  expect(await save.isEnabled(), "and Save is live").toBe(true);
  expect(await e.title(save), "no disability reason left").toBe("");
});

e2e("[SPM-98] one line per pack in the four old columns, a long Title ellipsizes, the list is the field's width", async (e) => {
  await openPackList(e);
  // the pre-shadcn list was exactly the field's box (min-w-full let it grow to its content)
  const field = (await e.saveDialog.locator("[data-picker=pack] [data-slot=command-input-wrapper]").boundingBox())!;
  const popup = (await packPopup(e).boundingBox())!;
  expect(Math.abs(popup.width - field.width), "the list is the field's width, not its content's").toBeLessThan(0.5);
  const rows = await packItems(e).evaluateAll((els) =>
    els.map((el) => {
      const spans = Array.from(el.querySelectorAll(":scope > .pack-combo-option > span")) as HTMLElement[];
      const rects = spans.map((s) => s.getBoundingClientRect());
      const title = spans[0] as HTMLElement;
      return {
        text: (title.textContent ?? "").trim(),
        columns: spans.length,
        height: Math.round(el.getBoundingClientRect().height * 10) / 10,
        // one row: the four cells' boxes share a horizontal band (stacked ones would not overlap at all)
        oneRow: Math.max(...rects.map((r) => r.top)) < Math.min(...rects.map((r) => r.bottom)),
        // four columns, left to right
        lefts: rects.map((r) => Math.round(r.left)),
        titleHeight: Math.round(rects[0]!.height * 10) / 10,
        clipped: title.scrollWidth > title.clientWidth + 1,
        ellipsis: getComputedStyle(title).textOverflow,
        nowrap: getComputedStyle(title).whiteSpace,
      };
    }),
  );
  expect(rows.length).toBe(14);
  for (const row of rows) {
    expect(row.columns, row.text).toBe(4);
    expect(row.height, `${row.text}: one line of about 32px, not a stack`).toBeLessThan(40);
    expect(row.oneRow, `${row.text}: the four columns sit on one row`).toBe(true);
    for (let i = 1; i < row.lefts.length; i++) expect(row.lefts[i]!, `${row.text}: column ${i} is right of the one before`).toBeGreaterThan(row.lefts[i - 1]!);
  }
  const long = rows.find((row) => row.text === LONG);
  if (!long) throw new Error(`the long-Titled pack is not listed: ${rows.map((row) => row.text).join(" | ")}`);
  expect(long.clipped, "its Title is cut at the column's edge").toBe(true);
  expect(long.ellipsis, "with an ellipsis").toBe("ellipsis");
  expect(long.nowrap).toBe("nowrap");
  expect(long.titleHeight, "and stays on one line").toBeLessThan(28);
});

e2e("[SPM-98] the font picker (the same Picker): arrow keys move its one highlight, its entries are one line", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Text");
  const options = e.fontPicker.options;
  await e.fontPicker.input.click();
  await options.first().waitFor();
  await e.settle();
  const [start, startCount] = await highlight(options);
  expect(startCount, "one highlight at most when it opens").toBeLessThanOrEqual(1);
  await press(e, "ArrowDown");
  expect(await highlight(options), "ArrowDown moves the highlight").toEqual([start + 1, 1]);
  await press(e, "ArrowUp");
  expect(await highlight(options), "ArrowUp brings it back").toEqual([start, 1]);
  await press(e, "End");
  const total = await options.count();
  expect(await highlight(options), "End is the last font").toEqual([total - 1, 1]);
  await press(e, "Home");
  expect(await highlight(options), "Home is the first").toEqual([0, 1]);
  // one item is painted, here too (the fill used to reach every item, leaving no visible highlight)
  const fills = await options.evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
  expect(fills[0], "the highlighted font is filled").not.toBe(fills[1]);
  expect(fills.filter((fill) => fill === fills[0]).length, "and only that one is").toBe(1);
  // the font popup keeps its own 300px width, wider than its narrow field (the pack popup does not)
  const fontField = (await e.fontPicker.input.boundingBox())!;
  const fontPopup = (await e.fontPicker.popup.boundingBox())!;
  expect(Math.round(fontPopup.width)).toBe(300);
  expect(fontPopup.width, "wider than the field it drops from").toBeGreaterThan(fontField.width + 50);
  const lines = await options.evaluateAll((els) =>
    els.map((el) => {
      const entries = Array.from(el.children) as HTMLElement[];
      return {
        text: (el.textContent ?? "").trim(),
        entries: entries.length,
        height: Math.round(el.getBoundingClientRect().height * 10) / 10,
        entryHeight: Math.round(entries[0]!.getBoundingClientRect().height * 10) / 10,
      };
    }),
  );
  expect(lines.length, "the fonts are listed").toBeGreaterThan(2);
  for (const line of lines) {
    expect(line.entries, `${line.text}: one entry`).toBe(1);
    expect(line.height, `${line.text}: one line of about 32px`).toBeLessThan(40);
    expect(line.entryHeight, `${line.text}: a single line of text`).toBeLessThan(28);
  }
});
