// The shared Command picker (src/components/picker.tsx) where SPM-98 found it
// broken, and SPM-102's row flushness (rows edge to edge in the popup, square):
// the Editor's save dialog pack picker, and the font picker that shares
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

/** Twelve numbered packs (so the ten-row PageDown step has room), the long-Titled one, and the seed's Cats. */
const seedPacks = (e: Ed) =>
  // addPack is async (one addSticker per sticker): await it, or the dialog loads half-built packs
  e.backend(async (b) => {
    for (let n = 1; n <= 12; n++) await b.addPack(`Pack ${n}`, `pack_${n}`, 2);
    // the page has no access to the test's own constants: the Title is spelled out
    await b.addPack("A pack whose Title runs on far past the picker's one narrow line", "long", 1);
    // one Live pack, so the badge cell is checked against both statuses
    b.packs.find((p: any) => p.title === "Pack 2").status = "live";
  });

/** The save dialog with its pack field's list open. Seeds first: the dialog loads the packs once, on mount. */
async function openPackList(e: Ed): Promise<void> {
  await e.openImage(FIX.square);
  await seedPacks(e);
  await e.openSave();
  await e.packField.click();
  await e.packItems.first().waitFor();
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
  const items = e.packItems;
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
  const items = e.packItems;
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
  await e.backend(async (b) => {
    await b.addPack("Dogs", "dogs", 2);
  });
  await e.openSave();
  const save = e.saveButton;
  expect(await save.isDisabled(), "no pack chosen yet").toBe(true);
  expect(await e.title(save)).toBe("Choose a pack to save into");
  await e.packField.click();
  const items = e.packItems;
  await items.first().waitFor();
  await press(e, "ArrowDown");
  const [index] = await highlight(items);
  const title = (await items.nth(index).locator(".pm-target-title").innerText()).trim();
  await press(e, "Enter");
  expect(await e.packField.inputValue(), "the field shows the picked pack's Title").toBe(title);
  await e.packPopup.waitFor({ state: "hidden" });
  expect(await save.isEnabled(), "and Save is live").toBe(true);
  expect(await e.title(save), "no disability reason left").toBe("");
});

e2e("[SPM-98] one line per pack in the four old columns, a long Title ellipsizes, the list is the field's width", async (e) => {
  await openPackList(e);
  // the pre-shadcn list was exactly the field's box (min-w-full let it grow to its content)
  const field = (await e.saveDialog.locator("[data-picker=pack] [data-slot=command-input-wrapper]").boundingBox())!;
  const popup = (await e.packPopup.boundingBox())!;
  expect(Math.abs(popup.width - field.width), "the list is the field's width, not its content's").toBeLessThan(0.5);
  const rows = await e.packItems.evaluateAll((els) =>
    els.map((el) => {
      const spans = Array.from(el.querySelectorAll(":scope > .pack-combo-option > span")) as HTMLElement[];
      const rects = spans.map((s) => s.getBoundingClientRect());
      const title = spans[0] as HTMLElement;
      return {
        text: (title.textContent ?? "").trim(),
        cells: spans.map((s) => (s.textContent ?? "").trim()),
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
    expect(row.cells.filter((cell) => cell !== "").length, `${row.text}: four cells, none blank`).toBe(4);
    expect(row.cells[2], `${row.text}: the third cell is the pack's sticker count`).toMatch(/^\d+ stickers?$/);
    expect(row.cells[3], `${row.text}: the fourth cell is the pack's Draft/Live badge`).toMatch(/^(Draft|Live)$/);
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
  // Each cell carries ITS pack's value, column by column (PackOption: Title, Short Name,
  // sticker count, badge). The page's Cats (3 stickers), a seeded pack (2) and the
  // long-Titled one (1) differ in the count cell, and all three differ in Title and
  // Short Name, so a swapped, copied or recomputed value fails here.
  const expected: Record<string, string[]> = {
    Cats: ["Cats", "cats", "3 stickers", "Draft"],
    "Pack 1": ["Pack 1", "pack_1", "2 stickers", "Draft"],
    "Pack 2": ["Pack 2", "pack_2", "2 stickers", "Live"],
    [LONG]: [LONG, "long", "1 sticker", "Draft"],
  };
  for (const [title, cells] of Object.entries(expected)) {
    const row = rows.find((r) => r.text === title);
    if (!row) throw new Error(`${title} is not listed: ${rows.map((r) => r.text).join(" | ")}`);
    expect(row.cells, `${title}: Title, Short Name, sticker count and badge, each from this pack`).toEqual(cells);
  }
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

/** What the owner sees of a list's rows: their ends against the list's inner edges, their rounding, the popup's clip. */
async function rowEnds(popup: Locator) {
  return popup.evaluate((el) => {
    const list = el.querySelector("[cmdk-list]") as HTMLElement;
    const listLeft = list.getBoundingClientRect().left + list.clientLeft;
    const listRight = listLeft + list.clientWidth;
    const popupBox = el.getBoundingClientRect();
    const border = parseFloat(getComputedStyle(el).borderLeftWidth);
    const rows = [...el.querySelectorAll("[cmdk-item]")] as HTMLElement[];
    return {
      popupInnerLeft: popupBox.left + border,
      popupInnerRight: popupBox.right - border,
      listLeft,
      listRight,
      popupOverflow: getComputedStyle(el).overflow,
      popupRadius: getComputedStyle(el).borderTopLeftRadius,
      rows: rows.map((r) => {
        const b = r.getBoundingClientRect();
        const cs = getComputedStyle(r);
        return {
          left: b.left,
          right: b.right,
          radii: [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius],
        };
      }),
    };
  });
}

function expectFlush(ends: Awaited<ReturnType<typeof rowEnds>>, what: string): void {
  expect(ends.rows.length, `${what}: rows are listed`).toBeGreaterThan(2);
  expect(ends.popupOverflow, `${what}: the popup clips its square rows to its own rounded corners`).toBe("hidden");
  expect(parseFloat(ends.popupRadius), `${what}: the popup keeps its rounded corners`).toBeGreaterThan(0);
  expect(Math.abs(ends.listLeft - ends.popupInnerLeft), `${what}: no inset between the popup's frame and the list`).toBeLessThan(0.5);
  expect(Math.abs(ends.listRight - ends.popupInnerRight), `${what}: the list reaches the popup's right frame`).toBeLessThan(0.5);
  for (const [i, row] of ends.rows.entries()) {
    expect(Math.abs(row.left - ends.listLeft), `${what}: row ${i} starts at the list's left edge`).toBeLessThan(0.5);
    expect(Math.abs(row.right - ends.listRight), `${what}: row ${i} ends at the list's right edge`).toBeLessThan(0.5);
    expect(row.radii, `${what}: row ${i} is square`).toEqual(["0px", "0px", "0px", "0px"]);
  }
}

/** One shadow layer, with the offset/blur/spread numbers and the colour a computed `box-shadow` spells out. */
type ShadowLayer = { color: string; x: number; y: number; blur: number; spread: number; inset: boolean };

/** The highlight's inset layers: `inset 3px 0 var(--accent-ink)` is the row's left-edge accent bar. */
async function insetBars(row: Locator): Promise<{ ink: string; bars: ShadowLayer[] }> {
  return row.evaluate((el) => {
    // A computed custom property keeps its authored token, so resolve --accent-ink through a probe.
    const probe = document.createElement("span");
    probe.style.color = "var(--accent-ink)";
    el.appendChild(probe);
    const ink = getComputedStyle(probe).color;
    probe.remove();
    const layers = getComputedStyle(el)
      .boxShadow.split(/,(?![^(]*\))/)
      .map((layer) => layer.trim())
      .filter((layer) => layer !== "" && layer !== "none");
    const bars = layers.flatMap((layer) => {
      const m = layer.match(/^(.*?)\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+inset$/);
      return m ? [{ color: m[1]!, x: +m[2]!, y: +m[3]!, blur: +m[4]!, spread: +m[5]!, inset: true }] : [];
    });
    return { ink, bars };
  });
}

e2e("[SPM-102] the pickers' rows are flush with the dropdown's sides: square, no side inset, the highlight spans the full width, the accent bar stays", async (e) => {
  await openPackList(e);
  const items = e.packItems;
  expectFlush(await rowEnds(e.packPopup), "pack picker");
  // The highlighted row's accent bar: 3px of --accent-ink down its LEFT edge, inset (picker.tsx's
  // data-[selected=true]:shadow-[inset_3px_0_var(--accent-ink)]). Any other inset, any other
  // colour, or the bar on every row, fails.
  await press(e, "ArrowDown");
  const [index] = await highlight(items);
  const { ink, bars } = await insetBars(items.nth(index));
  expect(bars, `the highlighted row's one inset bar, in the theme's accent ink (${ink})`).toEqual([
    { color: ink, x: 3, y: 0, blur: 0, spread: 0, inset: true },
  ]);
  const plain = await insetBars(items.nth((index + 1) % (await items.count())));
  expect(plain.bars, "a row that is not highlighted carries no inset bar").toEqual([]);
});

e2e("[SPM-102] the font picker (the same Picker) has the same flush, square rows", async (e) => {
  await e.openImage(FIX.photo);
  await e.toolTab("Text");
  await e.fontPicker.input.click();
  await e.fontPicker.options.first().waitFor();
  await e.settle();
  expectFlush(await rowEnds(e.fontPicker.popup), "font picker");
});

/** A badge's text-centre minus its pill-centre, measured with a Range over the text node. */
const BADGE_OFFSET = (el: Element) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  let text: Node | null = null;
  while ((node = walker.nextNode())) if ((node.textContent ?? "").trim()) { text = node; break; }
  const range = document.createRange();
  range.selectNodeContents(text!);
  const t = range.getBoundingClientRect();
  const p = el.getBoundingClientRect();
  return { off: t.left + t.width / 2 - (p.left + p.width / 2), left: p.left, width: p.width };
};

e2e("[SPM-112] the picker's rows: Draft and Live badge text is centred in the pill, the badges and the right-aligned counts line up for both statuses", async (e) => {
  await openPackList(e);
  const rows = await e.packItems.evaluateAll((els, fn) => {
    const measure = new Function("el", `return (${fn})(el)`) as (el: Element) => { off: number; left: number; width: number };
    return els.map((el) => {
      const spans = Array.from(el.querySelectorAll(":scope > .pack-combo-option > span")) as HTMLElement[];
      return { badgeText: (spans[3]!.textContent ?? "").trim(), badge: measure(spans[3]!), countRight: spans[2]!.getBoundingClientRect().right };
    });
  }, BADGE_OFFSET.toString());
  expect(new Set(rows.map((r) => r.badgeText))).toEqual(new Set(["Draft", "Live"]));
  for (const r of rows) expect(Math.abs(r.badge.off), `${r.badgeText}: text centred in its pill`).toBeLessThanOrEqual(0.5);
  const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
  expect(spread(rows.map((r) => r.countRight)), "count right edges equal").toBeLessThanOrEqual(0.5);
  expect(spread(rows.map((r) => r.badge.left)), "badge left edges equal").toBeLessThanOrEqual(0.5);
});
