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

const near = (a: Box, b: Box): boolean =>
  (["left", "width"] as const).every((k) => Math.abs(a[k] - b[k]) <= TOLERANCE);
const same = (a: Box, b: Box): boolean => near(a, b) && (["top", "height"] as const).every((k) => Math.abs(a[k] - b[k]) <= TOLERANCE);

/**
 * Visits every tab twice over (forward, then backward, so each ordered pair of
 * neighbours is crossed) and compares each snapshot with the first.
 */
async function assertStable(
  e: Ed,
  aside: ".editor-tools" | ".editor-layers",
  tabs: readonly string[],
  open: (tab: string) => Promise<void>,
  where: string,
): Promise<void> {
  const order = [...tabs, ...[...tabs].reverse()];
  await open(order[0]!);
  await e.settle(200);
  const base = await snap(e, aside);
  for (const tab of order.slice(1)) {
    await open(tab);
    await e.settle(200);
    const now = await snap(e, aside);
    const at = `${where}, ${tab} against ${order[0]}`;
    expect(same(now.aside, base.aside), `${at}: the panel box moved or resized`).toBe(true);
    expect(same(now.strip, base.strip), `${at}: the tab strip moved or resized`).toBe(true);
    expect(same(now.body, base.body), `${at}: the body box moved or resized`).toBe(true);
    expect(now.bodyClientWidth, `${at}: the body's content width changed (a scrollbar appeared or went)`).toBe(base.bodyClientWidth);
    expect(now.triggers.length).toBe(base.triggers.length);
    now.triggers.forEach((t, i) => {
      // x and width never change; the height differs only by design (the selected leaf is the taller one).
      expect(near(t, base.triggers[i]!), `${at}: tab ${i} changed x/width (${JSON.stringify(base.triggers[i])} -> ${JSON.stringify(t)})`).toBe(true);
    });
    expect(near(now.first, base.first), `${at}: the first content element moved sideways or changed width`).toBe(true);
    expect(Math.abs(now.first.top - base.first.top), `${at}: the first content element moved vertically`).toBeLessThanOrEqual(TOLERANCE);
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
      await assertStable(e, ".editor-tools", LEFT, (t) => e.toolTab(t as (typeof LEFT)[number]), `left ${size}`);
    },
    { viewport, classicScrollbars: true },
  );
  e2e(
    `[SPM-102] right panel at ${size}: switching Layers / Actions / Emoji moves and resizes nothing outside the swapped content`,
    async (e) => {
      await e.openImage(FIX.photo);
      await assertStable(e, ".editor-layers", RIGHT, (t) => e.layerTab(t as (typeof RIGHT)[number]), `right ${size}`);
    },
    { viewport, classicScrollbars: true },
  );
}
