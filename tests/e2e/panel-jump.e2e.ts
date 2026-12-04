// Regression test SPM-102 (owner finding after the Windows pass, 2026-12-02):
// the side panels jumped when changing tabs. Two causes, both measured:
//  1. the selected leaf is semibold, a bold label is wider, so the selected leaf
//     and every leaf after it changed x/width on each switch (Select 51.0 -> 55.9
//     wide, the Paint leaf then starting 4.9px further right, and so on);
//  2. the scroll mode (SPM-95, `data-scroll`) followed the SHOWN tab, and a
//     scrollbar that takes 15-17px (Windows) narrowed the contents of the tabs
//     that spill against the ones that fit: at the 1100x600 floor the left
//     panel's Select and Text tabs were 175px wide, Paint and Effects 190px.
// Nothing outside the swapped content may move or resize. The scrollbar half
// needs a browser that draws scrollbars (the harness default hides them), hence
// `classicScrollbars`.
import { expect } from "bun:test";
import { e2e } from "./harness/test";
import { FIX, type Ed } from "./harness/editor";

type Box = { left: number; top: number; width: number; height: number };
type Snap = {
  aside: Box;
  strip: Box;
  body: Box;
  bodyClientWidth: number;
  triggers: Box[];
  /** The shown section's first child (the heading, the layer-actions grid...). */
  first: Box;
};

const TOLERANCE = 0.01;

/** The tab and panel ids of each side (`editor-tool-tab-select`, `editor-layer-panel-layers`...). */
const PREFIX = { ".editor-tools": "editor-tool", ".editor-layers": "editor-layer" } as const;

/** The ids of the sections that are actually shown: exactly one, and it must be the clicked tab's. */
async function shownSections(e: Ed, aside: ".editor-tools" | ".editor-layers"): Promise<string[]> {
  return e.page
    .locator(`${aside} .editor-tools-body`)
    .evaluate((body) =>
      [...body.querySelectorAll("[role=tabpanel]")].filter((s) => !(s as HTMLElement).hidden).map((s) => s.id),
    );
}

/** The ids of the leaves the tab row marks selected (one only). */
async function selectedLeaves(e: Ed, aside: ".editor-tools" | ".editor-layers"): Promise<string[]> {
  return e.page
    .locator(`${aside} .editor-tabrow`)
    .evaluate((row) => [...row.querySelectorAll("[role=tab]")].filter((b) => b.getAttribute("aria-selected") === "true").map((b) => b.id));
}

async function snap(e: Ed, aside: ".editor-tools" | ".editor-layers"): Promise<Snap> {
  return e.page.locator(aside).evaluate((root) => {
    const box = (el: Element): Box => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    };
    const body = root.querySelector(".editor-tools-body") as HTMLElement;
    const shown = [...body.children].find((c) => !(c as HTMLElement).hidden)!;
    return {
      aside: box(root),
      strip: box(root.querySelector(".editor-tabrow")!),
      body: box(body),
      bodyClientWidth: body.clientWidth,
      triggers: [...root.querySelectorAll(".editor-tabrow [role=tab]")].map(box),
      first: box(shown.firstElementChild!),
    };
  });
}

/** x and width equal (a leaf's height may differ by design). */
const sameX = (a: Box, b: Box): boolean =>
  (["left", "width"] as const).every((k) => Math.abs(a[k] - b[k]) <= TOLERANCE);
/** The whole box equal. */
const sameBox = (a: Box, b: Box): boolean => sameX(a, b) && (["top", "height"] as const).every((k) => Math.abs(a[k] - b[k]) <= TOLERANCE);

/**
 * Visits every tab twice over (forward, then backward, so each ordered pair of
 * neighbours is crossed) and compares each snapshot with the first.
 */
async function assertStable<T extends string>(
  e: Ed,
  aside: ".editor-tools" | ".editor-layers",
  tabs: readonly T[],
  open: (tab: T) => Promise<void>,
  where: string,
): Promise<void> {
  const order = [...tabs, ...[...tabs].reverse()];
  await open(order[0]!);
  await e.settle(200);
  const at = (tab: T) => `${where}, ${tab} against ${order[0]}`;
  const expectShown = async (tab: T): Promise<void> => {
    const leaf = `${PREFIX[aside]}-tab-${tab.toLowerCase()}`;
    const panel = `${PREFIX[aside]}-panel-${tab.toLowerCase()}`;
    expect(await shownSections(e, aside), `${at(tab)}: the click shows ${panel} and nothing else`).toEqual([panel]);
    expect(await selectedLeaves(e, aside), `${at(tab)}: the click selects ${leaf} and nothing else`).toEqual([leaf]);
    // The section really is populated, not an empty box that happens to be visible.
    expect(await e.page.locator(`#${panel} > *`).count(), `${at(tab)}: ${panel} has its content`).toBeGreaterThan(0);
  };
  await expectShown(order[0]!);
  const base = await snap(e, aside);
  for (const tab of order.slice(1)) {
    await open(tab);
    await e.settle(200);
    const now = await snap(e, aside);
    // The click's outcome first: a dead click would leave the previous section showing.
    await expectShown(tab);
    expect(sameBox(now.aside, base.aside), `${at(tab)}: the panel box moved or resized`).toBe(true);
    expect(sameBox(now.strip, base.strip), `${at(tab)}: the tab strip moved or resized`).toBe(true);
    expect(sameBox(now.body, base.body), `${at(tab)}: the body box moved or resized`).toBe(true);
    expect(now.bodyClientWidth, `${at(tab)}: the body's content width changed (a scrollbar appeared or went)`).toBe(base.bodyClientWidth);
    expect(now.triggers.length).toBe(base.triggers.length);
    now.triggers.forEach((t, i) => {
      // x and width never change; the height differs only by design (the selected leaf is the taller one).
      expect(sameX(t, base.triggers[i]!), `${at(tab)}: tab ${i} changed x/width (${JSON.stringify(base.triggers[i])} -> ${JSON.stringify(t)})`).toBe(true);
    });
    expect(sameX(now.first, base.first), `${at(tab)}: the first content element moved sideways or changed width`).toBe(true);
    expect(Math.abs(now.first.top - base.first.top), `${at(tab)}: the first content element moved vertically`).toBeLessThanOrEqual(TOLERANCE);
  }
}

const LEFT = ["Select", "Paint", "Effects", "Text"] as const;
const RIGHT = ["Layers", "Actions", "Emoji"] as const;

for (const viewport of [{ width: 1350, height: 1000 }, { width: 1100, height: 600 }]) {
  const size = `${viewport.width}x${viewport.height}`;
  e2e(
    `[SPM-102] left tools panel at ${size}: switching Select / Paint / Effects / Text moves and resizes nothing outside the swapped content`,
    async (e) => {
      await e.openImage(FIX.photo);
      await assertStable(e, ".editor-tools", LEFT, (t) => e.toolTab(t), `left ${size}`);
    },
    { viewport, classicScrollbars: true },
  );
  e2e(
    `[SPM-102] right panel at ${size}: switching Layers / Actions / Emoji moves and resizes nothing outside the swapped content`,
    async (e) => {
      await e.openImage(FIX.photo);
      await assertStable(e, ".editor-layers", RIGHT, (t) => e.layerTab(t), `right ${size}`);
    },
    { viewport, classicScrollbars: true },
  );
}

/**
 * One screenshot pixel, in CSS pixels, as the page paints it. Playwright's clip is 1x1 CSS px and
 * createImageBitmap decodes it in the page, so the colour is what the window shows — not what a
 * computed style or a hit test says should be there.
 */
async function pixelAt(e: Ed, x: number, y: number): Promise<string> {
  const shot = (await e.page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString("base64");
  return e.page.evaluate(async (dataUrl) => {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return `rgb(${d[0]}, ${d[1]}, ${d[2]})`;
  }, `data:image/png;base64,${shot}`);
}

/**
 * Owner finding, 2026-12-02: the top-left corner of each side panel was square
 * while the other three were rounded (the body's radius was `0 8px 8px 8px`).
 * Measured on the old code: the body's top-left computed radius was 0px, and
 * the element at that corner was the body itself, so nothing rounded it.
 *
 * Pinned by pixels, not by a hit test: the pixel 1px inside the body's own top-left box lies
 * outside its rounded curve (radius 8 puts it ~9.2px from the curve's centre), so it must show the
 * page background the panel sits on. A hit test cannot see this: a square corner painted by a
 * pointer-transparent element behind the body makes elementFromPoint report that element, and any
 * background it paints there passes a "not the body" check while the window still shows a square.
 */
for (const theme of ["light", "dark"] as const) {
  for (const [aside, name] of [[".editor-tools", "left tools"], [".editor-layers", "right"]] as const) {
    e2e(`[SPM-102] ${name} panel, ${theme} theme: all four corners carry the same radius, and the body's top-left corner pixel shows the page behind the rounded curve, not a square fill`, async (e) => {
      await e.page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await e.openImage(FIX.photo);
      const g = await e.page.locator(aside).evaluate((root) => {
        const body = root.querySelector(".editor-tools-body") as HTMLElement;
        const cs = getComputedStyle(body);
        const radii = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(parseFloat);
        const b = body.getBoundingClientRect();
        const panel = root.getBoundingClientRect();
        // The page background beside the panel, at the body's own row, 8px below the tab leaves
        // (they overhang the panel's right edge). Both panels have bare page background to their
        // left — the content padding, or the 12px workspace gap for the right panel — and that is
        // what the rounded corner lets show through.
        const beside = panel.left >= 6 ? panel.left - 4 : panel.right + 4;
        return { radii, fill: cs.backgroundColor, corner: { x: Math.round(b.left + 1), y: Math.round(b.top + 1) }, behind: { x: Math.round(beside), y: Math.round(b.top + 8) } };
      });
      expect(g.radii[0], "the radius is > 0").toBeGreaterThan(0);
      expect(g.radii.every((v) => v === g.radii[0]), `the four radii are equal: ${g.radii}`).toBe(true);
      const corner = await pixelAt(e, g.corner.x, g.corner.y);
      const behind = await pixelAt(e, g.behind.x, g.behind.y);
      expect(behind, `the sample beside the panel (${g.behind.x}, ${g.behind.y}) is the page background, not the body's own ${g.fill}`).not.toBe(g.fill);
      expect(corner, `the pixel at the body's top-left +1,+1 (${corner}) falls through the rounded curve to the page background, not the body's square ${g.fill}`).toBe(behind);
    }, { viewport: { width: 1350, height: 1000 } });
  }
}

/**
 * The scroll mode counts only sections whose tab can be shown: in a Thumbnail
 * session the Emoji tab is hidden, so its tabpanel (172px at this height, against
 * a 132px body, measured) must not turn the right panel's scroll mode on while
 * Layers and Actions fit. A sticker session at the same size is the control.
 * 400px is below the 1100x600 window minimum (tauri.conf.json), so this guards the
 * mechanism rather than reproducing a user-visible case at real sizes; at 600+ nothing spills.
 */
e2e("[SPM-102] right panel: the hidden Emoji tab's section never turns the scroll mode on (Thumbnail session), while it does in a sticker session", async (e) => {
  await e.openImage(FIX.photo);
  const scroll = () => e.page.locator(".editor-layers .editor-tools-body").evaluate((el) => (el as HTMLElement).dataset.scroll ?? null);
  expect(await scroll(), "control: with the Emoji tab shown, its taller section spills").toBe("1");
  await e.btn("Close").click();
  await e.page.waitForSelector(".editor-empty:not([hidden])");
  await e.openPack("Cats");
  await e.openThumbnailSession();
  await e.settle(300);
  expect(await e.page.locator("#editor-layer-tab-emoji").isHidden(), "the Emoji tab is hidden in a Thumbnail session").toBe(true);
  expect(await scroll(), "an unreachable Emoji section leaves the scroll mode off").toBe(null);
}, { viewport: { width: 1100, height: 400 } });
